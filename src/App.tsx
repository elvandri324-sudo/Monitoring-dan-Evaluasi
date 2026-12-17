import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { AlertCircle, CheckCircle2, LogOut, ShieldAlert, X } from 'lucide-react';
import { auth } from './firebase';
import {
  batchDeleteFromFirestore,
  batchUpsertToFirestore,
  clearKnownDocMeta,
  CollectionName,
  deleteDocFromFirestore,
  ensureWorkspaceSeeded,
  getBttWorkspaceImportedFlag,
  markBttWorkspaceImportedFlag,
  resolveUserSessionFromFirebase,
  signInWithGoogleFirebase,
  signOutFirebase,
  subscribeWorkspaceCollections,
  upsertDocToFirestore,
  WorkspaceData,
} from './services/firebaseSync';
import {
  Project,
  Beneficiary,
  ActivityAttendance,
  Outcome,
  Output,
  Activity,
  Indicator,
  StatusProgress,
  TeamMember,
  KnowledgeProduct,
  StoryOfChange,
  MediaCoverage,
  ProjectLearning,
  MoVDocument,
  ReportItem,
  ReportStatus,
  UserAccount,
  ErrorReport,
  AccompaniedGroup,
  AccompaniedGroupMember,
} from './types';
import LoginPage from './components/LoginPage';
import AdminLayout, { AdminTabType } from './components/AdminLayout';
import DashboardOverview from './components/DashboardOverview';
import IndicatorChartsView from './components/IndicatorChartsView';
import LogframeManager from './components/LogframeManager';
import ActivityManager from './components/ActivityManager';
import BeneficiaryDatabase from './components/BeneficiaryDatabase';
import AccompaniedGroupManager from './components/AccompaniedGroupManager';
import ProjectTeamManager from './components/ProjectTeamManager';
import PublicationManager from './components/PublicationManager';
import LearningManager from './components/LearningManager';
import ReportManager from './components/ReportManager';
import MoVRepository from './components/MoVRepository';
import UserManagement from './components/UserManagement';
import ErrorReporting from './components/ErrorReporting';
import BeneficiaryFormModal from './components/BeneficiaryFormModal';
import ProjectFormModal from './components/ProjectFormModal';
import ReportGeneratorModal from './components/ReportGeneratorModal';
import DeleteProjectModal from './components/DeleteProjectModal';
import ActivityFormModal from './components/ActivityFormModal';
import AccountSettingsModal from './components/AccountSettingsModal';
import ImportCenter, { ImportCenterCommitParams } from './components/ImportCenter';
import {
  analyzeActivityBeneficiaryImport,
  bttRowsToRawRecords,
  BttCompactRow,
  buildProjectWithImportedActivities,
  reconcileBttActivityDates,
  reconcileDuplicateImportedActivities,
} from './utils/activityBeneficiaryImport';

const LEGACY_LOCAL_STORAGE_KEYS = [
  'simev_user_session_v3',
  'simev_user_session_v4',
  'simev_projects_v2',
  'simev_beneficiaries_v2',
  'simev_attendances_v2',
  'simev_accompanied_groups_v1',
  'simev_knowledge_products_v1',
  'simev_stories_of_change_v1',
  'simev_media_coverages_v1',
  'simev_learnings_v1',
  'simev_reports_v2',
  'simev_deliverables_v1',
  'simev_users_v1',
  'simev_error_reports_v1',
];

export default function App() {
  const [showLoginToast, setShowLoginToast] = useState(false);

  // Navigation state
  const [currentTab, setCurrentTab] = useState<AdminTabType>('dashboard');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('all');

  // Database-driven States (Populated exclusively in real time from Firebase Firestore)
  const [projects, setProjects] = useState<Project[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [attendances, setAttendances] = useState<ActivityAttendance[]>([]);
  const [knowledgeProducts, setKnowledgeProducts] = useState<KnowledgeProduct[]>([]);
  const [storiesOfChange, setStoriesOfChange] = useState<StoryOfChange[]>([]);
  const [mediaCoverages, setMediaCoverages] = useState<MediaCoverage[]>([]);
  const [learnings, setLearnings] = useState<ProjectLearning[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [accompaniedGroups, setAccompaniedGroups] = useState<AccompaniedGroup[]>([]);
  const [errorReports, setErrorReports] = useState<ErrorReport[]>([]);

  // Modals state
  const [showBeneficiaryModal, setShowBeneficiaryModal] = useState(false);
  const [editingBeneficiary, setEditingBeneficiary] = useState<Beneficiary | null>(null);

  const [showProjectModal, setShowProjectModal] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);

  const [showActivityModal, setShowActivityModal] = useState(false);
  const [editingActivity, setEditingActivity] = useState<Activity | null>(null);
  const [activityModalProjectId, setActivityModalProjectId] = useState<string>('');
  const [activityModalOutputId, setActivityModalOutputId] = useState<string>('');

  const [showReportModal, setShowReportModal] = useState(false);
  const [showAccountSettingsModal, setShowAccountSettingsModal] = useState(false);
  const [showUnifiedImportModal, setShowUnifiedImportModal] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);

  // Firebase Auth & Cloud Synchronization State
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [firebaseSyncing, setFirebaseSyncing] = useState(false);
  const [firebaseError, setFirebaseError] = useState<string | null>(null);
  const [firebaseAuthError, setFirebaseAuthError] = useState<{
    message: string;
    code: string | null;
  } | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [workspaceSyncedOnce, setWorkspaceSyncedOnce] = useState(false);
  const [bttAlreadySynced, setBttAlreadySynced] = useState(false);
  const [bttAutoSyncing, setBttAutoSyncing] = useState(false);
  const [bttSyncNotice, setBttSyncNotice] = useState<string | null>(null);

  const pendingWritesRef = useRef<number>(0);
  const lastLoginUpdatedUidRef = useRef<string | null>(null);
  const bttAutoImportAttemptedRef = useRef<string | null>(null);
  const bttMergeCheckedRef = useRef<string | null>(null);
  const bttDateReconciledRef = useRef<string | null>(null);
  const bttReconcileInFlightRef = useRef<boolean>(false);
  const loginToastTimerRef = useRef<number | null>(null);

  // Purge any legacy browser localStorage data keys so all browsers read exclusively from Firebase
  useEffect(() => {
    try {
      LEGACY_LOCAL_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    return () => {
      if (loginToastTimerRef.current !== null) {
        window.clearTimeout(loginToastTimerRef.current);
      }
    };
  }, []);

  const trackCloudWrite = useCallback((writePromise: Promise<unknown>) => {
    pendingWritesRef.current += 1;
    setFirebaseSyncing(true);
    writePromise
      .catch((err) => {
        setFirebaseError(err instanceof Error ? err.message : 'Gagal menyinkronkan data ke Firebase.');
      })
      .finally(() => {
        pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
        if (pendingWritesRef.current === 0) {
          setFirebaseSyncing(false);
        }
      });
  }, []);

  const upsertRecordToCloud = useCallback(
    <T extends { id: string }>(colName: CollectionName, item: T) => {
      trackCloudWrite(upsertDocToFirestore(colName, item));
    },
    [trackCloudWrite]
  );

  const batchUpsertRecordsToCloud = useCallback(
    <T extends { id: string }>(colName: CollectionName, items: T[]) => {
      if (items.length === 0) return;
      trackCloudWrite(batchUpsertToFirestore(colName, items));
    },
    [trackCloudWrite]
  );

  const deleteRecordFromCloud = useCallback(
    (colName: CollectionName, id: string) => {
      trackCloudWrite(deleteDocFromFirestore(colName, id));
    },
    [trackCloudWrite]
  );

  const batchDeleteRecordsFromCloud = useCallback(
    (colName: CollectionName, ids: string[]) => {
      if (ids.length === 0) return;
      trackCloudWrite(batchDeleteFromFirestore(colName, ids));
    },
    [trackCloudWrite]
  );

  useEffect(() => {
    let isCancelled = false;
    let unsubWorkspace: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      setAuthChecked(true);

      if (unsubWorkspace) {
        unsubWorkspace();
        unsubWorkspace = null;
      }

      if (!user || !user.emailVerified) {
        clearKnownDocMeta();
        lastLoginUpdatedUidRef.current = null;
        bttAutoImportAttemptedRef.current = null;
        bttMergeCheckedRef.current = null;
        bttDateReconciledRef.current = null;
        bttReconcileInFlightRef.current = false;
        setFirebaseUser(null);
        setFirebaseSyncing(false);
        setWorkspaceSyncedOnce(false);
        setBttAlreadySynced(false);
        setBttAutoSyncing(false);
        setProjects([]);
        setBeneficiaries([]);
        setAttendances([]);
        setAccompaniedGroups([]);
        setKnowledgeProducts([]);
        setStoriesOfChange([]);
        setMediaCoverages([]);
        setLearnings([]);
        setReports([]);
        setUsers([]);
        setErrorReports([]);
        return;
      }

      setFirebaseUser(user);
      setFirebaseError(null);
      setFirebaseAuthError(null);
      setFirebaseSyncing(true);

      try {
        await ensureWorkspaceSeeded(user);
        if (isCancelled) return;

        unsubWorkspace = subscribeWorkspaceCollections(user, {
          onProjects: setProjects,
          onBeneficiaries: setBeneficiaries,
          onAttendances: setAttendances,
          onAccompaniedGroups: setAccompaniedGroups,
          onKnowledgeProducts: setKnowledgeProducts,
          onStoriesOfChange: setStoriesOfChange,
          onMediaCoverages: setMediaCoverages,
          onLearnings: setLearnings,
          onReports: setReports,
          onUsers: setUsers,
          onErrorReports: setErrorReports,
          onInitialReady: () => {
            if (!isCancelled) {
              setWorkspaceSyncedOnce(true);
              if (pendingWritesRef.current === 0) {
                setFirebaseSyncing(false);
              }
            }
          },
        });
      } catch (err) {
        if (!isCancelled) {
          setFirebaseSyncing(false);
          setFirebaseError(err instanceof Error ? err.message : 'Gagal menghubungkan ke Firebase.');
        }
      }
    });

    return () => {
      isCancelled = true;
      if (unsubWorkspace) {
        unsubWorkspace();
      }
      unsubscribeAuth();
    };
  }, []);

  const isCloudConnected = Boolean(firebaseUser && firebaseUser.emailVerified);

  const { session: resolvedSession, disabledStatus } = useMemo(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) {
      return { session: null, disabledStatus: undefined };
    }
    return resolveUserSessionFromFirebase(firebaseUser, users);
  }, [firebaseUser, users]);

  const userSession = resolvedSession;

  // Record lastLogin once per sign-in session after real-time workspace loads
  useEffect(() => {
    if (!isCloudConnected || !workspaceSyncedOnce || !firebaseUser || !userSession || !userSession.isLoggedIn || disabledStatus) {
      return;
    }
    if (lastLoginUpdatedUidRef.current === firebaseUser.uid) {
      return;
    }

    const emailLower = (firebaseUser.email || '').trim().toLowerCase();
    const matchedUser = users.find(
      (u) => u.id === userSession.id || (emailLower && u.email.trim().toLowerCase() === emailLower)
    );
    lastLoginUpdatedUidRef.current = firebaseUser.uid;

    if (matchedUser) {
      const now = new Date();
      const formattedDate = `${now.toISOString().split('T')[0]} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      upsertRecordToCloud('appUsers', { ...matchedUser, lastLogin: formattedDate });
    }
  }, [isCloudConnected, workspaceSyncedOnce, firebaseUser, userSession, disabledStatus, users, upsertRecordToCloud]);

  const handleSignInWithGoogle = async () => {
    setFirebaseAuthError(null);
    setFirebaseError(null);
    setIsSigningIn(true);
    try {
      await signInWithGoogleFirebase();
      setShowLoginToast(true);
      if (loginToastTimerRef.current !== null) {
        window.clearTimeout(loginToastTimerRef.current);
      }
      loginToastTimerRef.current = window.setTimeout(() => {
        setShowLoginToast(false);
      }, 4000);
    } catch (err: unknown) {
      const firebaseErr = err as { code?: string; message?: string };
      const rawMsg = firebaseErr?.message || (err instanceof Error ? err.message : '');
      const rawCode = firebaseErr?.code || null;
      const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';

      if (rawCode === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
        setFirebaseAuthError({
          code: 'auth/unauthorized-domain',
          message: `Domain "${currentHost || 'saat ini'}" belum terdaftar di Authorized Domains Firebase Authentication (proyek promising-bolt-zbcxw). Tambahkan domain tersebut di Firebase Console atau buka aplikasi melalui URL resmi.`,
        });
      } else if (rawCode === 'auth/popup-blocked' || rawMsg.includes('popup-blocked')) {
        setFirebaseAuthError({
          code: 'auth/popup-blocked',
          message: 'Browser memblokir jendela login Google pada mode preview. Izinkan popup untuk situs ini atau buka aplikasi di tab browser penuh.',
        });
      } else if (
        rawCode === 'auth/popup-closed-by-user' ||
        rawCode === 'auth/cancelled-popup-request' ||
        rawMsg.includes('popup-closed-by-user') ||
        rawMsg.includes('cancelled-popup-request')
      ) {
        setFirebaseAuthError({
          code: 'auth/popup-closed-by-user',
          message: 'Login Google dibatalkan sebelum selesai. Silakan coba lagi untuk masuk ke dashboard.',
        });
      } else {
        setFirebaseAuthError({
          code: rawCode,
          message: rawMsg || 'Gagal masuk dengan Google. Silakan coba beberapa saat lagi.',
        });
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLogout = async () => {
    setShowLoginToast(false);
    setCurrentTab('dashboard');
    setSelectedProjectId('all');
    try {
      await signOutFirebase();
    } catch (err) {
      setFirebaseError(err instanceof Error ? err.message : 'Gagal keluar dari sesi Firebase.');
    }
  };

  // Beneficiary Handlers
  const handleSaveBeneficiary = (beneficiaryData: Omit<Beneficiary, 'id'> | Beneficiary) => {
    let savedRecord: Beneficiary;
    let nextBeneficiaries: Beneficiary[];
    if ('id' in beneficiaryData && beneficiaryData.id) {
      savedRecord = beneficiaryData as Beneficiary;
      nextBeneficiaries = beneficiaries.map((b) => (b.id === savedRecord.id ? savedRecord : b));
    } else {
      savedRecord = {
        ...beneficiaryData,
        id: `ben-${Date.now().toString().slice(-6)}`,
      };
      nextBeneficiaries = [savedRecord, ...beneficiaries];
    }
    setBeneficiaries(nextBeneficiaries);
    if (isCloudConnected) {
      upsertRecordToCloud('beneficiaries', savedRecord);
    }
    setEditingBeneficiary(null);
  };

  const handleEditBeneficiary = (b: Beneficiary) => {
    setEditingBeneficiary(b);
    setShowBeneficiaryModal(true);
  };

  const handleDeleteBeneficiary = (id: string) => {
    const removedAttendanceIds = attendances.filter((a) => a.beneficiaryId === id).map((a) => a.id);
    setBeneficiaries((prev) => prev.filter((b) => b.id !== id));
    setAttendances((prev) => prev.filter((a) => a.beneficiaryId !== id));
    if (isCloudConnected) {
      deleteRecordFromCloud('beneficiaries', id);
      if (removedAttendanceIds.length > 0) batchDeleteRecordsFromCloud('attendances', removedAttendanceIds);
    }
  };

  const handleDeleteMultipleBeneficiaries = (ids: string[]) => {
    const idSet = new Set(ids);
    const removedAttendanceIds = attendances.filter((a) => idSet.has(a.beneficiaryId)).map((a) => a.id);
    setBeneficiaries((prev) => prev.filter((b) => !idSet.has(b.id)));
    setAttendances((prev) => prev.filter((a) => !idSet.has(a.beneficiaryId)));
    if (isCloudConnected) {
      batchDeleteRecordsFromCloud('beneficiaries', ids);
      if (removedAttendanceIds.length > 0) batchDeleteRecordsFromCloud('attendances', removedAttendanceIds);
    }
  };

  const handleBatchImportBeneficiaries = (
    newBeneficiariesData: Omit<Beneficiary, 'id'>[],
    updatedBeneficiariesData: Beneficiary[] = []
  ) => {
    const timestamp = Date.now().toString().slice(-6);
    const newItems: Beneficiary[] = newBeneficiariesData.map((data, index) => ({
      ...data,
      id: `ben-imp-${timestamp}-${index + 1}`,
    }));

    let updatedList = [...beneficiaries];
    if (updatedBeneficiariesData.length > 0) {
      const updateMap = new Map(updatedBeneficiariesData.map((u) => [u.id, u]));
      updatedList = updatedList.map((item) => (updateMap.has(item.id) ? updateMap.get(item.id)! : item));
    }
    setBeneficiaries([...newItems, ...updatedList]);

    if (isCloudConnected) {
      batchUpsertRecordsToCloud('beneficiaries', [...newItems, ...updatedBeneficiariesData]);
    }
  };

  const handleCommitUnifiedImport = useCallback(
    async ({
      project,
      newBeneficiaries,
      updatedBeneficiaries,
      newAttendances,
      onProgress,
    }: ImportCenterCommitParams) => {
      // 1. Update local React state immediately
      setProjects((prev) => {
        const exists = prev.some((p) => p.id === project.id);
        return exists ? prev.map((p) => (p.id === project.id ? project : p)) : [...prev, project];
      });

      if (newBeneficiaries.length > 0 || updatedBeneficiaries.length > 0) {
        setBeneficiaries((prev) => {
          const updateMap = new Map(updatedBeneficiaries.map((u) => [u.id, u]));
          const existingIds = new Set(prev.map((b) => b.id));
          const updatedPrev = prev.map((b) => (updateMap.has(b.id) ? updateMap.get(b.id)! : b));
          const uniqueNew = newBeneficiaries.filter((b) => !existingIds.has(b.id));
          return [...uniqueNew, ...updatedPrev];
        });
      }

      if (newAttendances.length > 0) {
        setAttendances((prev) => {
          const existingPairSet = new Set(prev.map((a) => `${a.activityId}::${a.beneficiaryId}`));
          const uniqueNew = newAttendances.filter(
            (a) => !existingPairSet.has(`${a.activityId}::${a.beneficiaryId}`)
          );
          return [...uniqueNew, ...prev];
        });
      }

      // 2. Persist cleanly to Cloud Firestore with progress callbacks
      if (isCloudConnected) {
        pendingWritesRef.current += 1;
        setFirebaseSyncing(true);
        try {
          onProgress?.('Menyimpan proyek & daftar kegiatan ke Cloud...', 1, 1);
          await upsertDocToFirestore('projects', project);

          if (newBeneficiaries.length > 0) {
            await batchUpsertToFirestore('beneficiaries', newBeneficiaries, {
              skipReadForNewIds: true,
              onProgress: (done, total) => onProgress?.('Menyimpan penerima manfaat unik baru...', done, total),
            });
          }

          if (updatedBeneficiaries.length > 0) {
            await batchUpsertToFirestore('beneficiaries', updatedBeneficiaries, {
              onProgress: (done, total) => onProgress?.('Memperbarui profil penerima manfaat...', done, total),
            });
          }

          if (newAttendances.length > 0) {
            await batchUpsertToFirestore('attendances', newAttendances, {
              skipReadForNewIds: true,
              onProgress: (done, total) => onProgress?.('Menyimpan catatan presensi kegiatan...', done, total),
            });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Gagal menyimpan data import ke Cloud.';
          setFirebaseError(message);
          throw err;
        } finally {
          pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          if (pendingWritesRef.current === 0) {
            setFirebaseSyncing(false);
          }
        }
      }
    },
    [isCloudConnected]
  );

  const updateProjectAndSync = (projectId: string, updater: (project: Project) => Project) => {
    const nextProjects = projects.map((p) => (p.id === projectId ? updater(p) : p));
    setProjects(nextProjects);
    if (isCloudConnected) {
      const updated = nextProjects.find((p) => p.id === projectId);
      if (updated) {
        upsertRecordToCloud('projects', updated);
      }
    }
  };

  // Project Handlers
  const handleSaveProject = (projectData: Project) => {
    const exists = projects.some((p) => p.id === projectData.id);
    const nextProjects = exists
      ? projects.map((p) => (p.id === projectData.id ? projectData : p))
      : [...projects, projectData];
    setProjects(nextProjects);
    if (!exists) {
      setSelectedProjectId(projectData.id);
    }
    if (isCloudConnected) {
      upsertRecordToCloud('projects', projectData);
    }
    setEditingProject(null);
  };

  const handleEditProject = (p: Project) => {
    setEditingProject(p);
    setShowProjectModal(true);
  };

  const handlePromptDeleteProject = (projectId: string) => {
    const proj = projects.find((p) => p.id === projectId);
    if (proj) {
      setProjectToDelete(proj);
    }
  };

  const handleConfirmDeleteProject = (projectId: string) => {
    const removedAttendanceIds = attendances.filter((a) => a.projectId === projectId).map((a) => a.id);
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    setAttendances((prev) => prev.filter((a) => a.projectId !== projectId));
    if (isCloudConnected) {
      deleteRecordFromCloud('projects', projectId);
      if (removedAttendanceIds.length > 0) batchDeleteRecordsFromCloud('attendances', removedAttendanceIds);
    }
    if (selectedProjectId === projectId) {
      setSelectedProjectId('all');
    }
    setProjectToDelete(null);
  };

  // Team Member Handlers
  const handleAddTeamMember = (projectId: string, memberData: Omit<TeamMember, 'id'>) => {
    const newMember: TeamMember = {
      ...memberData,
      id: `tm-${Date.now().toString().slice(-5)}`,
    };
    updateProjectAndSync(projectId, (p) => ({
      ...p,
      teamMembers: [...p.teamMembers, newMember],
    }));
  };

  const handleUpdateTeamMember = (projectId: string, memberId: string, updatedData: Partial<TeamMember>) => {
    updateProjectAndSync(projectId, (p) => ({
      ...p,
      teamMembers: p.teamMembers.map((m) => (m.id === memberId ? { ...m, ...updatedData } : m)),
    }));
  };

  const handleRemoveTeamMember = (projectId: string, memberId: string) => {
    updateProjectAndSync(projectId, (p) => ({
      ...p,
      teamMembers: p.teamMembers.filter((m) => m.id !== memberId),
    }));
  };

  // Logframe Indicator Handlers
  const handleUpdateIndicator = (
    projectId: string,
    indicatorId: string,
    newActual: number,
    newStatus: StatusProgress,
    notes?: string,
    periodicLog?: any,
    movDocuments?: any[]
  ) => {
    const updateHelper = (ind: Indicator): Indicator => {
      if (ind.id !== indicatorId) return ind;

      const updatedHistory = periodicLog
        ? [...(ind.progressHistory || []), periodicLog]
        : ind.progressHistory || [];

      const updatedMov = movDocuments
        ? [...(ind.movDocuments || []), ...movDocuments]
        : ind.movDocuments || [];

      return {
        ...ind,
        actual: newActual,
        status: newStatus,
        notes: notes || ind.notes,
        progressHistory: updatedHistory,
        movDocuments: updatedMov,
        lastUpdated: new Date().toISOString().split('T')[0],
      };
    };

    updateProjectAndSync(projectId, (p) => {
      const updatedGoalInds = p.goalIndicators?.map((ind) => updateHelper(ind));

      const updatedOutcomes = p.outcomes.map((oc) => {
        const ocInds = oc.indicators.map((ind) => updateHelper(ind));

        const updatedOutputs = oc.outputs.map((op) => {
          const opInds = op.indicators.map((ind) => updateHelper(ind));

          const updatedActivities = op.activities.map((act) => {
            const actInds = act.indicators?.map((ind) => updateHelper(ind));
            return { ...act, indicators: actInds || [] };
          });

          return { ...op, indicators: opInds, activities: updatedActivities };
        });

        return { ...oc, indicators: ocInds, outputs: updatedOutputs };
      });

      return {
        ...p,
        goalIndicators: updatedGoalInds,
        outcomes: updatedOutcomes,
      };
    });
  };

  const handleAddOutcome = (projectId: string, outcome: Partial<Outcome>) => {
    const newOc: Outcome = {
      id: `oc-${Date.now().toString().slice(-6)}`,
      projectId,
      code: outcome.code || `OC-${Date.now().toString().slice(-2)}`,
      title: outcome.title || 'Outcome Baru',
      description: outcome.description || '',
      indicators: outcome.indicators || [],
      outputs: outcome.outputs || [],
    };

    updateProjectAndSync(projectId, (p) => ({ ...p, outcomes: [...p.outcomes, newOc] }));
  };

  const handleUpdateOutcome = (projectId: string, outcomeId: string, updatedData: Partial<Outcome>) => {
    updateProjectAndSync(projectId, (p) => ({
      ...p,
      outcomes: p.outcomes.map((oc) => (oc.id !== outcomeId ? oc : { ...oc, ...updatedData })),
    }));
  };

  const handleDeleteOutcome = (projectId: string, outcomeId: string) => {
    updateProjectAndSync(projectId, (p) => ({
      ...p,
      outcomes: p.outcomes.filter((oc) => oc.id !== outcomeId),
    }));
  };

  const handleAddOutput = (projectId: string, outcomeId: string, output: Partial<Output>) => {
    const newOp: Output = {
      id: `op-${Date.now().toString().slice(-6)}`,
      outcomeId,
      code: output.code || `OP-${Date.now().toString().slice(-2)}`,
      title: output.title || 'Output Baru',
      description: output.description || '',
      targetDate: output.targetDate || '2026-12-31',
      indicators: output.indicators || [],
      activities: output.activities || [],
    };

    updateProjectAndSync(projectId, (p) => ({
      ...p,
      outcomes: p.outcomes.map((oc) =>
        oc.id !== outcomeId ? oc : { ...oc, outputs: [...oc.outputs, newOp] }
      ),
    }));
  };

  const handleUpdateOutput = (projectId: string, outcomeId: string, outputId: string, updatedData: Partial<Output>) => {
    updateProjectAndSync(projectId, (p) => ({
      ...p,
      outcomes: p.outcomes.map((oc) =>
        oc.id !== outcomeId
          ? oc
          : {
              ...oc,
              outputs: oc.outputs.map((op) => (op.id !== outputId ? op : { ...op, ...updatedData })),
            }
      ),
    }));
  };

  const handleDeleteOutput = (projectId: string, outcomeId: string, outputId: string) => {
    updateProjectAndSync(projectId, (p) => ({
      ...p,
      outcomes: p.outcomes.map((oc) =>
        oc.id !== outcomeId
          ? oc
          : {
              ...oc,
              outputs: oc.outputs.filter((op) => op.id !== outputId),
            }
      ),
    }));
  };

  const handleUpdateIndicatorDetails = (projectId: string, indicatorId: string, updatedData: Partial<Indicator>) => {
    const updateDetails = (ind: Indicator): Indicator => {
      if (ind.id !== indicatorId) return ind;
      return {
        ...ind,
        ...updatedData,
        lastUpdated: new Date().toISOString().split('T')[0],
      };
    };

    updateProjectAndSync(projectId, (p) => {
      const updatedGoalInds = p.goalIndicators?.map((ind) => updateDetails(ind));

      const updatedOutcomes = p.outcomes.map((oc) => {
        const ocInds = oc.indicators.map((ind) => updateDetails(ind));

        const updatedOutputs = oc.outputs.map((op) => {
          const opInds = op.indicators.map((ind) => updateDetails(ind));

          const updatedActivities = op.activities.map((act) => {
            const actInds = act.indicators?.map((ind) => updateDetails(ind));
            return { ...act, indicators: actInds || [] };
          });

          return { ...op, indicators: opInds, activities: updatedActivities };
        });

        return { ...oc, indicators: ocInds, outputs: updatedOutputs };
      });

      return {
        ...p,
        goalIndicators: updatedGoalInds,
        outcomes: updatedOutcomes,
      };
    });
  };

  const handleDeleteIndicator = (projectId: string, indicatorId: string) => {
    updateProjectAndSync(projectId, (p) => {
      const updatedGoalInds = p.goalIndicators?.filter((ind) => ind.id !== indicatorId);

      const updatedOutcomes = p.outcomes.map((oc) => {
        const ocInds = oc.indicators.filter((ind) => ind.id !== indicatorId);

        const updatedOutputs = oc.outputs.map((op) => {
          const opInds = op.indicators.filter((ind) => ind.id !== indicatorId);

          const updatedActivities = op.activities.map((act) => {
            const actInds = act.indicators?.filter((ind) => ind.id !== indicatorId);
            return { ...act, indicators: actInds || [] };
          });

          return { ...op, indicators: opInds, activities: updatedActivities };
        });

        return { ...oc, indicators: ocInds, outputs: updatedOutputs };
      });

      return {
        ...p,
        goalIndicators: updatedGoalInds,
        outcomes: updatedOutcomes,
      };
    });
  };

  const handleOpenNewActivity = (projectId?: string, outputId?: string) => {
    setEditingActivity(null);
    setActivityModalProjectId(projectId || (selectedProjectId !== 'all' ? selectedProjectId : projects[0]?.id || ''));
    setActivityModalOutputId(outputId || '');
    setShowActivityModal(true);
  };

  const handleOpenEditActivity = (activity: Activity, projectId: string, outputId: string) => {
    setEditingActivity(activity);
    setActivityModalProjectId(projectId);
    setActivityModalOutputId(outputId);
    setShowActivityModal(true);
  };

  const handleSaveActivity = (projectId: string, outputId: string, activityData: Partial<Activity>) => {
    const actId = activityData.id || `act-${Date.now().toString().slice(-6)}`;

    const newAct: Activity = {
      id: actId,
      outputId,
      code: activityData.code || `ACT-${Date.now().toString().slice(-2)}`,
      title: activityData.title || 'Kegiatan Baru',
      description: activityData.description || '',
      location: activityData.location || 'Lokasi Kegiatan',
      province: activityData.province || 'Jawa Barat',
      regency: activityData.regency || 'Kabupaten Terkait',
      startDate: activityData.startDate !== undefined ? activityData.startDate : new Date().toISOString().split('T')[0],
      endDate: activityData.endDate !== undefined ? activityData.endDate : activityData.startDate || '',
      budgetAllocated: Number(activityData.budgetAllocated) || 0,
      budgetSpent: Number(activityData.budgetSpent) || 0,
      status: activityData.status || 'Direncanakan',
      leadPerson: activityData.leadPerson || 'Project Officer',
      indicators: activityData.indicators || [],
      createdAt: activityData.createdAt || new Date().toISOString(),
    };

    const targetProject = projects.find((p) => p.id === projectId);
    const hasTargetOutput = Boolean(
      targetProject?.outcomes.some((oc) => oc.outputs.some((op) => op.id === outputId))
    );

    const changedProjects: Project[] = [];
    const nextProjects = projects.map((p) => {
      const containsActivity = p.outcomes.some((oc) =>
        oc.outputs.some((op) => op.activities.some((a) => a.id === actId))
      );

      if (p.id !== projectId && !containsActivity) {
        return p;
      }

      if (p.id !== projectId && containsActivity) {
        const cleanedProject: Project = {
          ...p,
          outcomes: p.outcomes.map((oc) => ({
            ...oc,
            outputs: oc.outputs.map((op) => ({
              ...op,
              activities: op.activities.filter((a) => a.id !== actId),
            })),
          })),
        };
        changedProjects.push(cleanedProject);
        return cleanedProject;
      }

      const stayingInSameOutput = p.outcomes.some((oc) =>
        oc.outputs.some((op) => op.id === outputId && op.activities.some((a) => a.id === actId))
      );

      let placed = false;
      const updatedOutcomes = p.outcomes.map((oc) => ({
        ...oc,
        outputs: oc.outputs.map((op) => {
          if (stayingInSameOutput) {
            if (op.id !== outputId) return op;
            placed = true;
            return {
              ...op,
              activities: op.activities.map((a) => (a.id === actId ? newAct : a)),
            };
          }

          const withoutAct = op.activities.filter((a) => a.id !== actId);
          if (op.id === outputId) {
            placed = true;
            return {
              ...op,
              activities: [...withoutAct, newAct],
            };
          }

          return withoutAct.length === op.activities.length ? op : { ...op, activities: withoutAct };
        }),
      }));

      if (!placed && !hasTargetOutput && updatedOutcomes[0]?.outputs[0]) {
        const fallbackOp = updatedOutcomes[0].outputs[0];
        const fallbackAct: Activity = { ...newAct, outputId: fallbackOp.id };
        updatedOutcomes[0] = {
          ...updatedOutcomes[0],
          outputs: updatedOutcomes[0].outputs.map((op, idx) =>
            idx === 0 ? { ...op, activities: [...op.activities, fallbackAct] } : op
          ),
        };
      }

      const updatedTargetProject: Project = {
        ...p,
        outcomes: updatedOutcomes,
      };
      changedProjects.push(updatedTargetProject);
      return updatedTargetProject;
    });

    setProjects(nextProjects);

    const updatedAttendances = attendances
      .filter((att) => att.activityId === actId && att.projectId !== projectId)
      .map((att) => ({ ...att, projectId }));
    if (updatedAttendances.length > 0) {
      const attMap = new Map(updatedAttendances.map((a) => [a.id, a]));
      setAttendances((prev) => prev.map((a) => attMap.get(a.id) || a));
    }

    if (isCloudConnected) {
      for (const changedProj of changedProjects) {
        upsertRecordToCloud('projects', changedProj);
      }
      if (updatedAttendances.length > 0) {
        batchUpsertRecordsToCloud('attendances', updatedAttendances);
      }
    }

    setShowActivityModal(false);
    setEditingActivity(null);
  };

  const handleAddActivity = (projectId: string, outputId: string, activity: Partial<Activity>) => {
    handleSaveActivity(projectId, outputId, activity);
  };

  const handleDeleteActivity = (projectId: string, activityId: string) => {
    const removedAttendanceIds = attendances.filter((att) => att.activityId === activityId).map((att) => att.id);
    updateProjectAndSync(projectId, (p) => ({
      ...p,
      outcomes: p.outcomes.map((oc) => ({
        ...oc,
        outputs: oc.outputs.map((op) => ({
          ...op,
          activities: op.activities.filter((a) => a.id !== activityId),
        })),
      })),
    }));
    setAttendances((prev) => prev.filter((att) => att.activityId !== activityId));
    if (isCloudConnected && removedAttendanceIds.length > 0) {
      batchDeleteRecordsFromCloud('attendances', removedAttendanceIds);
    }
  };

  const handleBulkMoveActivitiesToOutput = (
    activityIds: string[],
    targetProjectId: string,
    targetOutputId: string
  ) => {
    if (activityIds.length === 0 || !targetProjectId || !targetOutputId) return;
    const idSet = new Set(activityIds);
    const movedActivities: Activity[] = [];

    // 1. Collect all selected activities in their existing order
    for (const p of projects) {
      for (const oc of p.outcomes || []) {
        for (const op of oc.outputs || []) {
          for (const act of op.activities || []) {
            if (idSet.has(act.id)) {
              movedActivities.push({ ...act, outputId: targetOutputId });
            }
          }
        }
      }
    }
    if (movedActivities.length === 0) return;

    const targetProject = projects.find((p) => p.id === targetProjectId);
    const hasTargetOutput = Boolean(
      targetProject?.outcomes.some((oc) => oc.outputs.some((op) => op.id === targetOutputId))
    );
    if (!hasTargetOutput) return;

    const changedProjects: Project[] = [];
    const nextProjects = projects.map((p) => {
      const hasAnySelected = p.outcomes.some((oc) =>
        oc.outputs.some((op) => op.activities.some((a) => idSet.has(a.id)))
      );

      if (p.id !== targetProjectId && !hasAnySelected) {
        return p;
      }

      const updatedOutcomes = p.outcomes.map((oc) => ({
        ...oc,
        outputs: oc.outputs.map((op) => {
          const remaining = op.activities.filter((a) => !idSet.has(a.id));
          if (p.id === targetProjectId && op.id === targetOutputId) {
            // Preserve activities that were already in targetOutputId in-place, then append newly moved ones
            const existingInTargetIds = new Set(
              op.activities.filter((a) => idSet.has(a.id)).map((a) => a.id)
            );
            const updatedExistingInOrder = op.activities.map((a) =>
              existingInTargetIds.has(a.id) ? { ...a, outputId: targetOutputId } : a
            );
            const newlyMovedHere = movedActivities.filter((a) => !existingInTargetIds.has(a.id));
            return {
              ...op,
              activities: [...updatedExistingInOrder, ...newlyMovedHere],
            };
          }
          return remaining.length === op.activities.length ? op : { ...op, activities: remaining };
        }),
      }));

      const updatedProj: Project = { ...p, outcomes: updatedOutcomes };
      changedProjects.push(updatedProj);
      return updatedProj;
    });

    setProjects(nextProjects);

    const updatedAttendances = attendances
      .filter((att) => idSet.has(att.activityId) && att.projectId !== targetProjectId)
      .map((att) => ({ ...att, projectId: targetProjectId }));
    if (updatedAttendances.length > 0) {
      const attMap = new Map(updatedAttendances.map((a) => [a.id, a]));
      setAttendances((prev) => prev.map((a) => attMap.get(a.id) || a));
    }

    if (isCloudConnected) {
      for (const changedProj of changedProjects) {
        upsertRecordToCloud('projects', changedProj);
      }
      if (updatedAttendances.length > 0) {
        batchUpsertRecordsToCloud('attendances', updatedAttendances);
      }
    }
  };

  const handleBulkUpdateActivityStatus = (
    activityIds: string[],
    newStatus: Activity['status']
  ) => {
    if (activityIds.length === 0) return;
    const idSet = new Set(activityIds);
    const changedProjects: Project[] = [];

    const nextProjects = projects.map((p) => {
      let projChanged = false;
      const updatedOutcomes = p.outcomes.map((oc) => ({
        ...oc,
        outputs: oc.outputs.map((op) => {
          const hasMatch = op.activities.some((a) => idSet.has(a.id) && a.status !== newStatus);
          if (!hasMatch) return op;
          projChanged = true;
          return {
            ...op,
            activities: op.activities.map((a) =>
              idSet.has(a.id) ? { ...a, status: newStatus } : a
            ),
          };
        }),
      }));

      if (!projChanged) return p;
      const updatedProj: Project = { ...p, outcomes: updatedOutcomes };
      changedProjects.push(updatedProj);
      return updatedProj;
    });

    if (changedProjects.length === 0) return;
    setProjects(nextProjects);
    if (isCloudConnected) {
      for (const changedProj of changedProjects) {
        upsertRecordToCloud('projects', changedProj);
      }
    }
  };

  const handleBulkDeleteActivities = (activityIds: string[]) => {
    if (activityIds.length === 0) return;
    const idSet = new Set(activityIds);
    const removedAttendanceIds = attendances
      .filter((att) => idSet.has(att.activityId))
      .map((att) => att.id);

    const changedProjects: Project[] = [];
    const nextProjects = projects.map((p) => {
      let projChanged = false;
      const updatedOutcomes = p.outcomes.map((oc) => ({
        ...oc,
        outputs: oc.outputs.map((op) => {
          const remaining = op.activities.filter((a) => !idSet.has(a.id));
          if (remaining.length === op.activities.length) return op;
          projChanged = true;
          return { ...op, activities: remaining };
        }),
      }));

      if (!projChanged) return p;
      const updatedProj: Project = { ...p, outcomes: updatedOutcomes };
      changedProjects.push(updatedProj);
      return updatedProj;
    });

    setProjects(nextProjects);
    if (removedAttendanceIds.length > 0) {
      setAttendances((prev) => prev.filter((att) => !idSet.has(att.activityId)));
    }

    if (isCloudConnected) {
      for (const changedProj of changedProjects) {
        upsertRecordToCloud('projects', changedProj);
      }
      if (removedAttendanceIds.length > 0) {
        batchDeleteRecordsFromCloud('attendances', removedAttendanceIds);
      }
    }
  };

  const handleAddIndicator = (
    projectId: string,
    parentLevel: 'Goal' | 'Outcome' | 'Output' | 'Activity',
    parentId: string,
    indicator: Partial<Indicator>
  ) => {
    const newInd: Indicator = {
      id: `ind-${Date.now().toString().slice(-6)}`,
      code: indicator.code || `IND-${Date.now().toString().slice(-4)}`,
      level: parentLevel,
      parentId,
      name: indicator.name || 'Indikator Baru',
      definition: indicator.definition || '',
      baseline: indicator.baseline || 0,
      target: indicator.target || 100,
      actual: indicator.actual || 0,
      unit: indicator.unit || 'Orang / Individu',
      meansOfVerification: indicator.meansOfVerification || 'Daftar Presensi / Laporan',
      frequency: indicator.frequency || 'Kuartal',
      disaggregationRequired: indicator.disaggregationRequired ?? true,
      status: indicator.status || 'Belum Dimulai',
      lastUpdated: new Date().toISOString().split('T')[0],
    };

    updateProjectAndSync(projectId, (p) => {
      if (parentLevel === 'Goal') {
        return { ...p, goalIndicators: [...(p.goalIndicators || []), newInd] };
      }

      if (parentLevel === 'Outcome') {
        return {
          ...p,
          outcomes: p.outcomes.map((oc) =>
            oc.id !== parentId ? oc : { ...oc, indicators: [...oc.indicators, newInd] }
          ),
        };
      }

      if (parentLevel === 'Output') {
        return {
          ...p,
          outcomes: p.outcomes.map((oc) => ({
            ...oc,
            outputs: oc.outputs.map((op) =>
              op.id !== parentId ? op : { ...op, indicators: [...op.indicators, newInd] }
            ),
          })),
        };
      }

      if (parentLevel === 'Activity') {
        return {
          ...p,
          outcomes: p.outcomes.map((oc) => ({
            ...oc,
            outputs: oc.outputs.map((op) => ({
              ...op,
              activities: op.activities.map((act) =>
                act.id !== parentId ? act : { ...act, indicators: [...(act.indicators || []), newInd] }
              ),
            })),
          })),
        };
      }

      return p;
    });
  };

  // Attendance Handlers
  const handleAddAttendance = (attendanceData: Omit<ActivityAttendance, 'id'>) => {
    const exists = attendances.some(
      (a) => a.activityId === attendanceData.activityId && a.beneficiaryId === attendanceData.beneficiaryId
    );
    if (exists) {
      return { success: false, message: 'Penerima manfaat ini sudah terdaftar dalam kegiatan ini (anti duplikasi).' };
    }

    const newAtt: ActivityAttendance = {
      ...attendanceData,
      id: `att-${Date.now().toString().slice(-6)}`,
    };
    setAttendances((prev) => [newAtt, ...prev]);
    if (isCloudConnected) {
      upsertRecordToCloud('attendances', newAtt);
    }
    return { success: true, message: 'Peserta berhasil ditambahkan ke daftar hadir.' };
  };

  const handleRemoveAttendance = (attendanceId: string) => {
    setAttendances((prev) => prev.filter((a) => a.id !== attendanceId));
    if (isCloudConnected) {
      deleteRecordFromCloud('attendances', attendanceId);
    }
  };

  const handleRestoreBackup = (backupData: any) => {
    const normalized: Partial<WorkspaceData> = {
      ...(backupData.projects ? { projects: backupData.projects } : {}),
      ...(backupData.beneficiaries ? { beneficiaries: backupData.beneficiaries } : {}),
      ...(backupData.attendances ? { attendances: backupData.attendances } : {}),
      ...(backupData.accompaniedGroups ? { accompaniedGroups: backupData.accompaniedGroups } : {}),
      ...(backupData.knowledgeProducts ? { knowledgeProducts: backupData.knowledgeProducts } : {}),
      ...(backupData.storiesOfChange ? { storiesOfChange: backupData.storiesOfChange } : {}),
      ...(backupData.mediaCoverages ? { mediaCoverages: backupData.mediaCoverages } : {}),
      ...(backupData.learnings ? { learnings: backupData.learnings } : {}),
      ...(backupData.reports
        ? { reports: backupData.reports }
        : backupData.deliverables
        ? { reports: backupData.deliverables }
        : {}),
    };

    if (normalized.projects) setProjects(normalized.projects);
    if (normalized.beneficiaries) setBeneficiaries(normalized.beneficiaries);
    if (normalized.attendances) setAttendances(normalized.attendances);
    if (normalized.accompaniedGroups) setAccompaniedGroups(normalized.accompaniedGroups);
    if (normalized.knowledgeProducts) setKnowledgeProducts(normalized.knowledgeProducts);
    if (normalized.storiesOfChange) setStoriesOfChange(normalized.storiesOfChange);
    if (normalized.mediaCoverages) setMediaCoverages(normalized.mediaCoverages);
    if (normalized.learnings) setLearnings(normalized.learnings);
    if (normalized.reports) setReports(normalized.reports);

    if (isCloudConnected) {
      const writeOps: Promise<void>[] = [];
      if (normalized.projects?.length) writeOps.push(batchUpsertToFirestore('projects', normalized.projects));
      if (normalized.beneficiaries?.length) writeOps.push(batchUpsertToFirestore('beneficiaries', normalized.beneficiaries));
      if (normalized.attendances?.length) writeOps.push(batchUpsertToFirestore('attendances', normalized.attendances));
      if (normalized.accompaniedGroups?.length) writeOps.push(batchUpsertToFirestore('accompaniedGroups', normalized.accompaniedGroups));
      if (normalized.knowledgeProducts?.length) writeOps.push(batchUpsertToFirestore('knowledgeProducts', normalized.knowledgeProducts));
      if (normalized.storiesOfChange?.length) writeOps.push(batchUpsertToFirestore('storiesOfChange', normalized.storiesOfChange));
      if (normalized.mediaCoverages?.length) writeOps.push(batchUpsertToFirestore('mediaCoverages', normalized.mediaCoverages));
      if (normalized.learnings?.length) writeOps.push(batchUpsertToFirestore('learnings', normalized.learnings));
      if (normalized.reports?.length) writeOps.push(batchUpsertToFirestore('reports', normalized.reports));

      if (writeOps.length > 0) {
        trackCloudWrite(Promise.all(writeOps));
      }
    }
  };

  // Reports Handlers
  const handleSaveReport = (item: ReportItem) => {
    const exists = reports.some((d) => d.id === item.id);
    const savedItem: ReportItem = exists
      ? { ...item, updatedAt: new Date().toISOString() }
      : { ...item, createdAt: item.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
    setReports((prev) => (exists ? prev.map((d) => (d.id === item.id ? savedItem : d)) : [savedItem, ...prev]));
    if (isCloudConnected) upsertRecordToCloud('reports', savedItem);
  };

  const handleDeleteReport = (id: string) => {
    setReports((prev) => prev.filter((d) => d.id !== id));
    if (isCloudConnected) deleteRecordFromCloud('reports', id);
  };

  const handleUpdateReportStatus = (id: string, status: ReportStatus, reviewNotes?: string) => {
    const target = reports.find((d) => d.id === id);
    if (!target) return;
    const updatedItem: ReportItem = {
      ...target,
      status,
      reviewNotes: reviewNotes !== undefined ? reviewNotes : target.reviewNotes,
      updatedAt: new Date().toISOString(),
    };
    setReports((prev) => prev.map((d) => (d.id === id ? updatedItem : d)));
    if (isCloudConnected) upsertRecordToCloud('reports', updatedItem);
  };

  // Learning Matrix Handlers
  const handleSaveLearning = (item: ProjectLearning) => {
    const exists = learnings.some((l) => l.id === item.id);
    const savedItem: ProjectLearning = exists ? { ...item, updatedAt: new Date().toISOString() } : item;
    setLearnings((prev) => (exists ? prev.map((l) => (l.id === item.id ? savedItem : l)) : [savedItem, ...prev]));
    if (isCloudConnected) {
      upsertRecordToCloud('learnings', savedItem);
    }
  };

  const handleDeleteLearning = (id: string) => {
    setLearnings((prev) => prev.filter((l) => l.id !== id));
    if (isCloudConnected) {
      deleteRecordFromCloud('learnings', id);
    }
  };

  // Publication Handlers: Knowledge Products
  const handleSaveKnowledgeProduct = (item: KnowledgeProduct) => {
    const exists = knowledgeProducts.some((k) => k.id === item.id);
    const savedItem: KnowledgeProduct = exists ? { ...item, updatedAt: new Date().toISOString() } : item;
    setKnowledgeProducts((prev) =>
      exists ? prev.map((k) => (k.id === item.id ? savedItem : k)) : [savedItem, ...prev]
    );
    if (isCloudConnected) {
      upsertRecordToCloud('knowledgeProducts', savedItem);
    }
  };

  const handleDeleteKnowledgeProduct = (id: string) => {
    setKnowledgeProducts((prev) => prev.filter((k) => k.id !== id));
    if (isCloudConnected) {
      deleteRecordFromCloud('knowledgeProducts', id);
    }
  };

  // Publication Handlers: Stories of Change
  const handleSaveStoryOfChange = (item: StoryOfChange) => {
    const exists = storiesOfChange.some((s) => s.id === item.id);
    const savedItem: StoryOfChange = exists ? { ...item, updatedAt: new Date().toISOString() } : item;
    setStoriesOfChange((prev) =>
      exists ? prev.map((s) => (s.id === item.id ? savedItem : s)) : [savedItem, ...prev]
    );
    if (isCloudConnected) {
      upsertRecordToCloud('storiesOfChange', savedItem);
    }
  };

  const handleDeleteStoryOfChange = (id: string) => {
    setStoriesOfChange((prev) => prev.filter((s) => s.id !== id));
    if (isCloudConnected) {
      deleteRecordFromCloud('storiesOfChange', id);
    }
  };

  // Publication Handlers: Media Coverage
  const handleSaveMediaCoverage = (item: MediaCoverage) => {
    const exists = mediaCoverages.some((m) => m.id === item.id);
    const savedItem: MediaCoverage = exists ? { ...item, updatedAt: new Date().toISOString() } : item;
    setMediaCoverages((prev) =>
      exists ? prev.map((m) => (m.id === item.id ? savedItem : m)) : [savedItem, ...prev]
    );
    if (isCloudConnected) {
      upsertRecordToCloud('mediaCoverages', savedItem);
    }
  };

  const handleDeleteMediaCoverage = (id: string) => {
    setMediaCoverages((prev) => prev.filter((m) => m.id !== id));
    if (isCloudConnected) {
      deleteRecordFromCloud('mediaCoverages', id);
    }
  };

  // User Management Handlers
  const handleAddUser = (newUser: UserAccount) => {
    setUsers((prev) => [newUser, ...prev]);
    if (isCloudConnected) upsertRecordToCloud('appUsers', newUser);
  };

  const handleUpdateUser = (updatedUser: UserAccount) => {
    setUsers((prev) =>
      prev.some((u) => u.id === updatedUser.id)
        ? prev.map((u) => (u.id === updatedUser.id ? updatedUser : u))
        : [updatedUser, ...prev]
    );
    if (isCloudConnected) upsertRecordToCloud('appUsers', updatedUser);
  };

  const handleDeleteUser = (userId: string) => {
    setUsers((prev) => prev.filter((u) => u.id !== userId));
    if (isCloudConnected) deleteRecordFromCloud('appUsers', userId);
  };

  // Error Report Handlers
  const handleAddErrorReport = (newReport: ErrorReport) => {
    setErrorReports((prev) => [newReport, ...prev]);
    if (isCloudConnected) upsertRecordToCloud('errorReports', newReport);
  };

  const handleUpdateErrorReport = (updatedReport: ErrorReport) => {
    setErrorReports((prev) => prev.map((r) => (r.id === updatedReport.id ? updatedReport : r)));
    if (isCloudConnected) upsertRecordToCloud('errorReports', updatedReport);
  };

  const handleDeleteErrorReport = (reportId: string) => {
    setErrorReports((prev) => prev.filter((r) => r.id !== reportId));
    if (isCloudConnected) deleteRecordFromCloud('errorReports', reportId);
  };

  // Accompanied Community Groups Handlers
  const handleAddAccompaniedGroup = (newGroup: AccompaniedGroup) => {
    setAccompaniedGroups((prev) => [newGroup, ...prev]);
    if (isCloudConnected) upsertRecordToCloud('accompaniedGroups', newGroup);
  };

  const handleUpdateAccompaniedGroup = (updatedGroup: AccompaniedGroup) => {
    setAccompaniedGroups((prev) => prev.map((g) => (g.id === updatedGroup.id ? updatedGroup : g)));
    if (isCloudConnected) upsertRecordToCloud('accompaniedGroups', updatedGroup);
  };

  const handleDeleteAccompaniedGroup = (groupId: string) => {
    setAccompaniedGroups((prev) => prev.filter((g) => g.id !== groupId));
    if (isCloudConnected) deleteRecordFromCloud('accompaniedGroups', groupId);
  };

  const handleAddMembersToGroup = (groupId: string, newMembers: AccompaniedGroupMember[]) => {
    const target = accompaniedGroups.find((g) => g.id === groupId);
    if (!target) return;
    const existingIds = new Set(target.members.map((m) => m.beneficiaryId));
    const filteredNew = newMembers.filter((m) => !existingIds.has(m.beneficiaryId));
    const updatedGroup: AccompaniedGroup = {
      ...target,
      members: [...target.members, ...filteredNew],
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    setAccompaniedGroups((prev) => prev.map((g) => (g.id === groupId ? updatedGroup : g)));
    if (isCloudConnected) upsertRecordToCloud('accompaniedGroups', updatedGroup);
  };

  const handleRemoveMemberFromGroup = (groupId: string, beneficiaryId: string) => {
    const target = accompaniedGroups.find((g) => g.id === groupId);
    if (!target) return;
    const updatedGroup: AccompaniedGroup = {
      ...target,
      members: target.members.filter((m) => m.beneficiaryId !== beneficiaryId),
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    setAccompaniedGroups((prev) => prev.map((g) => (g.id === groupId ? updatedGroup : g)));
    if (isCloudConnected) upsertRecordToCloud('accompaniedGroups', updatedGroup);
  };

  const handleUpdateMemberRole = (groupId: string, beneficiaryId: string, newRole: string) => {
    const target = accompaniedGroups.find((g) => g.id === groupId);
    if (!target) return;
    const updatedGroup: AccompaniedGroup = {
      ...target,
      members: target.members.map((m) => (m.beneficiaryId === beneficiaryId ? { ...m, roleInGroup: newRole } : m)),
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    setAccompaniedGroups((prev) => prev.map((g) => (g.id === groupId ? updatedGroup : g)));
    if (isCloudConnected) upsertRecordToCloud('accompaniedGroups', updatedGroup);
  };

  // Projects sorted by Start Date & Year
  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => {
      const timeA = new Date(a.startDate || '').getTime() || 0;
      const timeB = new Date(b.startDate || '').getTime() || 0;
      return timeA - timeB;
    });
  }, [projects]);

  // Role and access control calculations
  const canAccessAllProjects = useMemo(() => {
    if (!userSession) return false;
    return userSession.role === 'Super Admin' || (userSession.assignedProjectIds && userSession.assignedProjectIds.includes('all'));
  }, [userSession]);

  const currentUserAccount = useMemo<UserAccount | null>(() => {
    if (!userSession) return null;
    const matched = users.find(
      (u) =>
        (userSession.id && u.id === userSession.id) ||
        (userSession.email && u.email.toLowerCase() === userSession.email.toLowerCase()) ||
        (userSession.username && u.username.toLowerCase() === userSession.username.toLowerCase())
    );
    if (matched) return matched;
    return {
      id: userSession.id,
      username: userSession.username,
      fullName: userSession.name,
      email: userSession.email,
      role: userSession.role,
      assignedProjectIds: userSession.assignedProjectIds || ['all'],
      status: 'Aktif',
      avatarUrl: userSession.avatarUrl,
      createdAt: new Date().toISOString().slice(0, 10),
    };
  }, [users, userSession]);

  const isAdmin = userSession?.role === 'Super Admin' || userSession?.role === 'Admin';
  const canEdit = isAdmin || userSession?.role === 'Staff M&E' || userSession?.role === 'Field Coordinator';

  // Automatic idempotent one-time import of the attached BTT dataset into Cloud Firestore
  useEffect(() => {
    if (
      !isCloudConnected ||
      !workspaceSyncedOnce ||
      !firebaseUser ||
      !userSession ||
      !userSession.isLoggedIn ||
      disabledStatus
    ) {
      return;
    }

    if (bttAutoImportAttemptedRef.current === firebaseUser.uid) {
      return;
    }
    bttAutoImportAttemptedRef.current = firebaseUser.uid;

    let cancelled = false;
    (async () => {
      try {
        const alreadyImported = await getBttWorkspaceImportedFlag(firebaseUser);
        if (cancelled) return;
        if (alreadyImported) {
          setBttAlreadySynced(true);
          return;
        }

        if (!canEdit) return;

        setBttAutoSyncing(true);
        const mod = await import('./data/bttDataset.json');
        if (cancelled) return;

        const compactRows = (mod.default || mod) as BttCompactRow[];
        const rawRows = bttRowsToRawRecords(compactRows);

        const plasmaMatch = projects.find((p) =>
          /plasma|btt|sampah|maluku/i.test(`${p.code} ${p.title} ${p.province}`)
        );
        const targetProjectId = plasmaMatch ? plasmaMatch.id : 'proj-plasma-b';

        const plan = analyzeActivityBeneficiaryImport(
          rawRows,
          projects,
          beneficiaries,
          attendances,
          {
            targetProjectId,
            targetProjectProvince: plasmaMatch?.province || 'Maluku',
            targetProjectRegency: plasmaMatch?.targetLocations?.[0] || 'Maluku Tengah',
            defaultActivityDate: '',
            duplicateBeneficiaryStrategy: 'skip',
          }
        );

        const builtProject = buildProjectWithImportedActivities(
          plasmaMatch,
          targetProjectId,
          undefined,
          plan.plannedActivities,
          plan.plannedBeneficiaries
        );

        const newBeneficiaries = plan.plannedBeneficiaries
          .filter((b) => b.status === 'new')
          .map((b) => b.beneficiary);

        await handleCommitUnifiedImport({
          project: builtProject,
          newBeneficiaries,
          updatedBeneficiaries: [],
          newAttendances: plan.plannedAttendances,
        });

        await markBttWorkspaceImportedFlag(firebaseUser);
        if (!cancelled) {
          setBttAlreadySynced(true);
          setBttSyncNotice(
            `Dataset BTT terlampir berhasil diimpor ke database Cloud tanpa double-counting: ${plan.summary.uniqueActivitiesInFile} kegiatan, ${plan.summary.uniqueBeneficiariesInFile.toLocaleString('id-ID')} individu unik, dan ${plan.summary.plannedAttendancesCount.toLocaleString('id-ID')} presensi.`
          );
        }
      } catch (err) {
        if (!cancelled) {
          setFirebaseError(
            err instanceof Error
              ? err.message
              : 'Gagal melakukan sinkronisasi otomatis dataset BTT.'
          );
        }
      } finally {
        if (!cancelled) {
          setBttAutoSyncing(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isCloudConnected,
    workspaceSyncedOnce,
    firebaseUser,
    userSession,
    disabledStatus,
    canEdit,
    projects,
    beneficiaries,
    attendances,
    handleCommitUnifiedImport,
  ]);

  // One-time automatic reconciliation if prior 120-activity import split RT 01/02 Tanah Rata by location wording -> exact 118
  useEffect(() => {
    if (
      !isCloudConnected ||
      !workspaceSyncedOnce ||
      !firebaseUser ||
      !userSession ||
      !userSession.isLoggedIn ||
      disabledStatus ||
      !canEdit ||
      bttAutoSyncing
    ) {
      return;
    }

    if (bttMergeCheckedRef.current === firebaseUser.uid) {
      return;
    }
    bttMergeCheckedRef.current = firebaseUser.uid;

    const merged = reconcileDuplicateImportedActivities(projects, attendances);
    if (!merged.changed) return;

    setProjects(merged.updatedProjects);
    setAttendances(merged.nextAttendances);

    if (merged.changedProjects.length > 0) {
      batchUpsertRecordsToCloud('projects', merged.changedProjects);
    }
    if (merged.attIdsToDelete.length > 0) {
      batchDeleteRecordsFromCloud('attendances', merged.attIdsToDelete);
    }
    if (merged.attRecordsToUpsert.length > 0) {
      batchUpsertRecordsToCloud('attendances', merged.attRecordsToUpsert);
    }
  }, [
    isCloudConnected,
    workspaceSyncedOnce,
    firebaseUser,
    userSession,
    disabledStatus,
    canEdit,
    bttAutoSyncing,
    projects,
    attendances,
    batchUpsertRecordsToCloud,
    batchDeleteRecordsFromCloud,
  ]);

  // Reconcile Cloud Firestore BTT activities (titles, exact dates / multi-day ranges, locations) against latest BTT PDF dataset
  useEffect(() => {
    if (
      !isCloudConnected ||
      !workspaceSyncedOnce ||
      !firebaseUser ||
      !userSession ||
      !userSession.isLoggedIn ||
      disabledStatus ||
      !canEdit ||
      bttAutoSyncing ||
      projects.length === 0
    ) {
      return;
    }

    if (reconcileDuplicateImportedActivities(projects, attendances).changed) {
      return;
    }

    const datasetReconcileKey = `${firebaseUser.uid}:btt-074be73b-v2`;
    if (bttDateReconciledRef.current === datasetReconcileKey || bttReconcileInFlightRef.current) {
      return;
    }
    bttReconcileInFlightRef.current = true;

    let cancelled = false;
    (async () => {
      try {
        const mod = await import('./data/bttDataset.json');
        if (cancelled) return;
        const compactRows = (mod.default || mod) as BttCompactRow[];
        const reconciled = reconcileBttActivityDates(projects, compactRows);
        if (cancelled) return;
        if (!reconciled.changed) {
          bttDateReconciledRef.current = datasetReconcileKey;
          return;
        }

        setProjects(reconciled.updatedProjects);
        if (reconciled.changedProjects.length > 0) {
          pendingWritesRef.current += 1;
          setFirebaseSyncing(true);
          try {
            await batchUpsertToFirestore('projects', reconciled.changedProjects);
          } finally {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
            if (pendingWritesRef.current === 0) {
              setFirebaseSyncing(false);
            }
          }
        }
        if (!cancelled) {
          bttDateReconciledRef.current = datasetReconcileKey;
        }
      } catch (err) {
        if (!cancelled) {
          setFirebaseError(
            err instanceof Error
              ? err.message
              : 'Gagal menyinkronkan tanggal kegiatan BTT ke Cloud.'
          );
        }
      } finally {
        bttReconcileInFlightRef.current = false;
      }
    })();

    return () => {
      cancelled = true;
      bttReconcileInFlightRef.current = false;
    };
  }, [
    isCloudConnected,
    workspaceSyncedOnce,
    firebaseUser,
    userSession,
    disabledStatus,
    canEdit,
    bttAutoSyncing,
    projects,
    attendances,
  ]);

  // Projects strictly accessible to the logged in user
  const accessibleProjects = useMemo(() => {
    if (!userSession) return sortedProjects;
    if (canAccessAllProjects) return sortedProjects;
    return sortedProjects.filter((p) => userSession.assignedProjectIds?.includes(p.id));
  }, [sortedProjects, userSession, canAccessAllProjects]);

  const accessibleProjectIds = useMemo(() => {
    return accessibleProjects.map((p) => p.id);
  }, [accessibleProjects]);

  // Ensure selectedProjectId is always valid for the active user session
  useEffect(() => {
    if (userSession && !canAccessAllProjects && accessibleProjects.length > 0) {
      if (selectedProjectId === 'all' || !accessibleProjectIds.includes(selectedProjectId)) {
        setSelectedProjectId(accessibleProjects[0].id);
      }
    }
  }, [userSession, canAccessAllProjects, accessibleProjects, accessibleProjectIds, selectedProjectId]);

  // Prevent non-admin users from accessing the user management tab
  useEffect(() => {
    if (userSession && !isAdmin && currentTab === 'users') {
      setCurrentTab('dashboard');
    }
  }, [userSession, isAdmin, currentTab]);

  // Filter project-specific data when assigned to specific projects
  const userAccessibleAttendances = useMemo(() => {
    if (canAccessAllProjects) return attendances;
    return attendances.filter((att) => accessibleProjectIds.includes(att.projectId));
  }, [attendances, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleBeneficiaries = useMemo(() => {
    if (canAccessAllProjects) return beneficiaries;
    const attendedBeneficiaryIds = new Set(userAccessibleAttendances.map((a) => a.beneficiaryId));
    return beneficiaries.filter(
      (b) =>
        (b.registeredProjectId && accessibleProjectIds.includes(b.registeredProjectId)) ||
        attendedBeneficiaryIds.has(b.id)
    );
  }, [beneficiaries, canAccessAllProjects, accessibleProjectIds, userAccessibleAttendances]);

  const userAccessibleReports = useMemo(() => {
    if (canAccessAllProjects) return reports;
    return reports.filter((r) => !r.projectId || r.projectId === 'all' || accessibleProjectIds.includes(r.projectId));
  }, [reports, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleLearnings = useMemo(() => {
    if (canAccessAllProjects) return learnings;
    return learnings.filter((l) => !l.projectId || l.projectId === 'all' || accessibleProjectIds.includes(l.projectId));
  }, [learnings, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleKnowledgeProducts = useMemo(() => {
    if (canAccessAllProjects) return knowledgeProducts;
    return knowledgeProducts.filter((k) => !k.projectId || k.projectId === 'all' || accessibleProjectIds.includes(k.projectId));
  }, [knowledgeProducts, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleStories = useMemo(() => {
    if (canAccessAllProjects) return storiesOfChange;
    return storiesOfChange.filter((s) => !s.projectId || s.projectId === 'all' || accessibleProjectIds.includes(s.projectId));
  }, [storiesOfChange, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleMedia = useMemo(() => {
    if (canAccessAllProjects) return mediaCoverages;
    return mediaCoverages.filter((m) => !m.projectId || m.projectId === 'all' || accessibleProjectIds.includes(m.projectId));
  }, [mediaCoverages, canAccessAllProjects, accessibleProjectIds]);

  // MoV Handlers
  const handleAddMoVDocument = (
    projectId: string,
    targetLevel: 'goal' | 'outcome' | 'output' | 'activity',
    targetId: string,
    doc: MoVDocument,
    indicatorId?: string
  ) => {
    updateProjectAndSync(projectId, (p) => {
      const appendToInd = (ind: Indicator): Indicator => {
        const existingDocs = ind.movDocuments || [];
        return {
          ...ind,
          movDocuments: [doc, ...existingDocs],
          lastUpdated: new Date().toISOString().split('T')[0],
        };
      };

      if (targetLevel === 'goal') {
        const targetInd = p.goalIndicators?.find((ind) => (indicatorId ? ind.id === indicatorId : true));
        if (targetInd) {
          return {
            ...p,
            goalIndicators: p.goalIndicators?.map((ind) => (ind.id === targetInd.id ? appendToInd(ind) : ind)),
          };
        } else {
          const newGoalInd: Indicator = {
            id: `ind-goal-${Date.now().toString().slice(-4)}`,
            code: `IND-GOAL.${(p.goalIndicators?.length || 0) + 1}`,
            level: 'Goal',
            parentId: p.id,
            name: 'Indikator Capaian Dampak Proyek',
            definition: 'Verifikasi bukti fisik/digital sasaran dampak',
            baseline: 0,
            target: 100,
            actual: 100,
            unit: 'Dokumen / Kebijakan',
            meansOfVerification: doc.title,
            movDocuments: [doc],
            frequency: 'Annual',
            status: 'Tercapai',
            lastUpdated: new Date().toISOString().split('T')[0],
          };
          return {
            ...p,
            goalIndicators: [...(p.goalIndicators || []), newGoalInd],
          };
        }
      }

      if (targetLevel === 'outcome') {
        return {
          ...p,
          outcomes: p.outcomes.map((oc) => {
            if (oc.id !== targetId && p.outcomes.length > 1) return oc;
            if (oc.indicators && oc.indicators.length > 0) {
              const targetInd = oc.indicators.find((ind) => (indicatorId ? ind.id === indicatorId : true)) || oc.indicators[0];
              return {
                ...oc,
                indicators: oc.indicators.map((ind) => (ind.id === targetInd.id ? appendToInd(ind) : ind)),
              };
            } else {
              const newOcInd: Indicator = {
                id: `ind-oc-${Date.now().toString().slice(-4)}`,
                code: `IND-${oc.code}.1`,
                level: 'Outcome',
                parentId: oc.id,
                name: `Indikator Capaian ${oc.code}`,
                definition: 'Verifikasi bukti pencapaian outcome',
                baseline: 0,
                target: 100,
                actual: 100,
                unit: 'Dokumen / Kebijakan',
                meansOfVerification: doc.title,
                movDocuments: [doc],
                frequency: 'Mid Year',
                status: 'Tercapai',
                lastUpdated: new Date().toISOString().split('T')[0],
              };
              return {
                ...oc,
                indicators: [newOcInd],
              };
            }
          }),
        };
      }

      if (targetLevel === 'output') {
        return {
          ...p,
          outcomes: p.outcomes.map((oc) => ({
            ...oc,
            outputs: oc.outputs.map((op) => {
              if (op.id !== targetId) return op;
              if (op.indicators && op.indicators.length > 0) {
                const targetInd = op.indicators.find((ind) => (indicatorId ? ind.id === indicatorId : true)) || op.indicators[0];
                return {
                  ...op,
                  indicators: op.indicators.map((ind) => (ind.id === targetInd.id ? appendToInd(ind) : ind)),
                };
              } else {
                const newOpInd: Indicator = {
                  id: `ind-op-${Date.now().toString().slice(-4)}`,
                  code: `IND-${op.code}.1`,
                  level: 'Output',
                  parentId: op.id,
                  name: `Indikator Output ${op.code}`,
                  definition: 'Verifikasi bukti keluaran kegiatan',
                  baseline: 0,
                  target: 100,
                  actual: 100,
                  unit: 'Dokumen / Kebijakan',
                  meansOfVerification: doc.title,
                  movDocuments: [doc],
                  frequency: 'Kuartal',
                  status: 'Tercapai',
                  lastUpdated: new Date().toISOString().split('T')[0],
                };
                return {
                  ...op,
                  indicators: [newOpInd],
                };
              }
            }),
          })),
        };
      }

      if (targetLevel === 'activity') {
        return {
          ...p,
          outcomes: p.outcomes.map((oc) => ({
            ...oc,
            outputs: oc.outputs.map((op) => ({
              ...op,
              activities: op.activities.map((act) => {
                if (act.id !== targetId) return act;
                if (act.indicators && act.indicators.length > 0) {
                  const targetInd = act.indicators.find((ind) => (indicatorId ? ind.id === indicatorId : true)) || act.indicators[0];
                  return {
                    ...act,
                    indicators: act.indicators.map((ind) => (ind.id === targetInd.id ? appendToInd(ind) : ind)),
                  };
                } else {
                  const newActInd: Indicator = {
                    id: `ind-act-${Date.now().toString().slice(-4)}`,
                    code: `IND-${act.code}`,
                    level: 'Activity',
                    parentId: act.id,
                    name: `Bukti Pelaksanaan Kegiatan ${act.code}`,
                    definition: 'Presensi, dokumentasi foto, dan berita acara',
                    baseline: 0,
                    target: 1,
                    actual: 1,
                    unit: 'Dokumen / Kebijakan',
                    meansOfVerification: doc.title,
                    movDocuments: [doc],
                    frequency: 'Akhir Proyek',
                    status: 'Tercapai',
                    lastUpdated: new Date().toISOString().split('T')[0],
                  };
                  return {
                    ...act,
                    indicators: [newActInd],
                  };
                }
              }),
            })),
          })),
        };
      }

      return p;
    });
  };

  const handleDeleteMoVDocument = (projectId: string, docId: string) => {
    const changedProjects: Project[] = [];
    const nextProjects = projects.map((p) => {
      if (projectId && projectId !== 'all' && p.id !== projectId) {
        return p;
      }

      let modified = false;
      const filterDocs = (ind: Indicator): Indicator => {
        const hasDoc = ind.movDocuments?.some((d) => d.id === docId);
        const hasHistoryDoc = ind.progressHistory?.some((h) => h.movDocuments?.some((d) => d.id === docId));
        if (!hasDoc && !hasHistoryDoc) return ind;
        modified = true;

        return {
          ...ind,
          movDocuments: ind.movDocuments ? ind.movDocuments.filter((d) => d.id !== docId) : [],
          progressHistory: ind.progressHistory?.map((log) => ({
            ...log,
            movDocuments: log.movDocuments ? log.movDocuments.filter((d) => d.id !== docId) : [],
          })),
          lastUpdated: new Date().toISOString().split('T')[0],
        };
      };

      const updatedGoalInds = p.goalIndicators?.map((ind) => filterDocs(ind));

      const updatedOutcomes = p.outcomes.map((oc) => {
        const ocInds = oc.indicators?.map((ind) => filterDocs(ind));
        const updatedOutputs = oc.outputs?.map((op) => {
          const opInds = op.indicators?.map((ind) => filterDocs(ind));
          const updatedActivities = op.activities?.map((act) => {
            const actInds = act.indicators?.map((ind) => filterDocs(ind));
            return { ...act, indicators: actInds || [] };
          });
          return { ...op, indicators: opInds, activities: updatedActivities };
        });
        return { ...oc, indicators: ocInds, outputs: updatedOutputs };
      });

      const updatedProj = {
        ...p,
        goalIndicators: updatedGoalInds,
        outcomes: updatedOutcomes,
      };
      if (modified) changedProjects.push(updatedProj);
      return updatedProj;
    });

    setProjects(nextProjects);
    if (isCloudConnected && changedProjects.length > 0) {
      batchUpsertRecordsToCloud('projects', changedProjects);
    }
  };

  // Wait briefly for Auth & real-time workspace synchronization
  if (!authChecked || (isCloudConnected && !workspaceSyncedOnce)) {
    return (
      <div className="min-h-screen bg-[#FFFBF7] flex items-center justify-center p-4">
        <div className="bg-white border border-orange-100 rounded-2xl shadow-lg px-6 py-5 flex items-center gap-3">
          <div className="w-5 h-5 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm font-semibold text-slate-700">Menyiapkan data cloud real-time...</span>
        </div>
      </div>
    );
  }

  // Handle accounts marked disabled/locked in UserManagement
  if (isCloudConnected && disabledStatus) {
    return (
      <div className="min-h-screen bg-[#FFFBF7] flex items-center justify-center p-4">
        <div className="bg-white border border-rose-200 rounded-2xl shadow-xl max-w-md w-full p-6 space-y-4 text-center">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900">Akses Akun {disabledStatus}</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Akun Anda ({firebaseUser?.email}) berstatus <strong>{disabledStatus}</strong>. Hubungi Super Admin atau masuk menggunakan akun Google lainnya.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full py-2.5 px-4 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition"
          >
            <LogOut className="w-4 h-4" />
            <span>Keluar & Ganti Akun</span>
          </button>
        </div>
      </div>
    );
  }

  // Require active verified Firebase Google Auth session before entering the Dashboard & Nav Bar
  if (!isCloudConnected || !userSession || !userSession.isLoggedIn) {
    return (
      <LoginPage
        onSignInWithGoogle={handleSignInWithGoogle}
        isConnecting={isSigningIn}
        errorMessage={firebaseAuthError?.message ?? firebaseError}
        errorCode={firebaseAuthError?.code ?? null}
      />
    );
  }

  return (
    <AdminLayout
      currentTab={currentTab}
      setCurrentTab={setCurrentTab}
      userSession={userSession}
      onLogout={() => void handleLogout()}
      projects={accessibleProjects}
      selectedProjectId={selectedProjectId}
      setSelectedProjectId={setSelectedProjectId}
      onOpenNewProjectModal={() => {
        if (!isAdmin) return;
        setEditingProject(null);
        setShowProjectModal(true);
      }}
      onEditProject={handleEditProject}
      onOpenNewActivityModal={() => handleOpenNewActivity()}
      onOpenNewBeneficiaryModal={() => {
        setEditingBeneficiary(null);
        setShowBeneficiaryModal(true);
      }}
      onOpenReportModal={() => setShowReportModal(true)}
      onOpenAccountSettings={() => setShowAccountSettingsModal(true)}
      showLoginToast={showLoginToast}
      onDismissToast={() => setShowLoginToast(false)}
      firebaseUser={firebaseUser ? { email: firebaseUser.email, uid: firebaseUser.uid } : null}
      firebaseSyncing={firebaseSyncing}
    >
      {firebaseError && (
        <div className="mb-4 p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-rose-900 text-xs">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <p className="flex-1 font-medium leading-relaxed">{firebaseError}</p>
          <button
            type="button"
            onClick={() => setFirebaseError(null)}
            className="text-rose-500 hover:text-rose-700 p-0.5 rounded"
            aria-label="Tutup pesan kesalahan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {bttSyncNotice && (
        <div className="mb-4 p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2.5 text-emerald-950 text-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <p className="flex-1 font-medium leading-relaxed">{bttSyncNotice}</p>
          <button
            type="button"
            onClick={() => setBttSyncNotice(null)}
            className="text-emerald-600 hover:text-emerald-800 p-0.5 rounded"
            aria-label="Tutup notifikasi import"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Dynamic View by Selected Tab */}
      {currentTab === 'dashboard' && (
        <DashboardOverview
          projects={accessibleProjects}
          beneficiaries={userAccessibleBeneficiaries}
          attendances={userAccessibleAttendances}
          selectedProjectId={selectedProjectId}
          onNavigate={setCurrentTab}
          onOpenNewActivityModal={() => handleOpenNewActivity()}
          isAdmin={isAdmin}
          onEditProject={handleEditProject}
        />
      )}

      {currentTab === 'indicators' && (
        <IndicatorChartsView
          projects={accessibleProjects}
          selectedProjectId={selectedProjectId}
          setSelectedProjectId={setSelectedProjectId}
        />
      )}

      {currentTab === 'activities' && (
        <ActivityManager
          projects={accessibleProjects}
          beneficiaries={userAccessibleBeneficiaries}
          attendances={userAccessibleAttendances}
          selectedProjectId={selectedProjectId}
          setSelectedProjectId={setSelectedProjectId}
          isAdmin={canEdit}
          onAddAttendance={handleAddAttendance}
          onRemoveAttendance={handleRemoveAttendance}
          onOpenNewActivityModal={() => handleOpenNewActivity()}
          onOpenEditActivityModal={(act, pId, opId) => handleOpenEditActivity(act, pId, opId)}
          onDeleteActivity={handleDeleteActivity}
          onBulkMoveActivitiesToOutput={handleBulkMoveActivitiesToOutput}
          onBulkUpdateActivityStatus={handleBulkUpdateActivityStatus}
          onBulkDeleteActivities={handleBulkDeleteActivities}
          onOpenNewBeneficiaryModal={() => {
            setEditingBeneficiary(null);
            setShowBeneficiaryModal(true);
          }}
          onOpenImportCenter={() => setShowUnifiedImportModal(true)}
        />
      )}

      {currentTab === 'beneficiaries' && (
        <BeneficiaryDatabase
          beneficiaries={userAccessibleBeneficiaries}
          attendances={userAccessibleAttendances}
          projects={accessibleProjects}
          isAdmin={canEdit}
          onOpenNewBeneficiaryModal={() => {
            setEditingBeneficiary(null);
            setShowBeneficiaryModal(true);
          }}
          onEditBeneficiary={handleEditBeneficiary}
          onDeleteBeneficiary={handleDeleteBeneficiary}
          onDeleteMultipleBeneficiaries={handleDeleteMultipleBeneficiaries}
          onBatchImportBeneficiaries={handleBatchImportBeneficiaries}
          onOpenImportCenter={() => setShowUnifiedImportModal(true)}
        />
      )}

      {currentTab === 'groups' && (
        <AccompaniedGroupManager
          groups={accompaniedGroups}
          beneficiaries={userAccessibleBeneficiaries}
          projects={accessibleProjects}
          attendances={userAccessibleAttendances}
          selectedProjectId={selectedProjectId}
          isAdmin={canEdit}
          onAddGroup={handleAddAccompaniedGroup}
          onUpdateGroup={handleUpdateAccompaniedGroup}
          onDeleteGroup={handleDeleteAccompaniedGroup}
          onAddMembersToGroup={handleAddMembersToGroup}
          onRemoveMemberFromGroup={handleRemoveMemberFromGroup}
          onUpdateMemberRole={handleUpdateMemberRole}
          onNavigateToBeneficiary={() => {
            setCurrentTab('beneficiaries');
          }}
        />
      )}

      {currentTab === 'logframe' && (
        <LogframeManager
          projects={accessibleProjects}
          selectedProjectId={selectedProjectId}
          setSelectedProjectId={setSelectedProjectId}
          isAdmin={isAdmin}
          onEditProject={handleEditProject}
          onUpdateIndicator={handleUpdateIndicator}
          onAddOutcome={handleAddOutcome}
          onUpdateOutcome={handleUpdateOutcome}
          onDeleteOutcome={handleDeleteOutcome}
          onAddOutput={handleAddOutput}
          onUpdateOutput={handleUpdateOutput}
          onDeleteOutput={handleDeleteOutput}
          onAddActivity={handleAddActivity}
          onAddIndicator={handleAddIndicator}
          onUpdateIndicatorDetails={handleUpdateIndicatorDetails}
          onDeleteIndicator={handleDeleteIndicator}
          onDeleteProject={handlePromptDeleteProject}
          onOpenNewActivityModal={(pId, opId) => handleOpenNewActivity(pId, opId)}
        />
      )}

      {currentTab === 'mov' && (
        <MoVRepository
          projects={accessibleProjects}
          selectedProjectId={selectedProjectId}
          setSelectedProjectId={setSelectedProjectId}
          isAdmin={canEdit}
          onAddMoVDocument={handleAddMoVDocument}
          onDeleteMoVDocument={handleDeleteMoVDocument}
        />
      )}

      {currentTab === 'team' && (
        <ProjectTeamManager
          projects={accessibleProjects}
          selectedProjectId={selectedProjectId}
          setSelectedProjectId={setSelectedProjectId}
          isAdmin={isAdmin}
          onOpenNewProjectModal={() => {
            if (!isAdmin) return;
            setEditingProject(null);
            setShowProjectModal(true);
          }}
          onEditProject={handleEditProject}
          onDeleteProject={handleConfirmDeleteProject}
          onAddTeamMember={handleAddTeamMember}
          onUpdateTeamMember={handleUpdateTeamMember}
          onRemoveTeamMember={handleRemoveTeamMember}
        />
      )}

      {currentTab === 'publications' && (
        <PublicationManager
          projects={accessibleProjects}
          selectedProjectId={selectedProjectId}
          knowledgeProducts={userAccessibleKnowledgeProducts}
          storiesOfChange={userAccessibleStories}
          mediaCoverages={userAccessibleMedia}
          isAdmin={canEdit}
          onSaveKnowledgeProduct={handleSaveKnowledgeProduct}
          onDeleteKnowledgeProduct={handleDeleteKnowledgeProduct}
          onSaveStoryOfChange={handleSaveStoryOfChange}
          onDeleteStoryOfChange={handleDeleteStoryOfChange}
          onSaveMediaCoverage={handleSaveMediaCoverage}
          onDeleteMediaCoverage={handleDeleteMediaCoverage}
        />
      )}

      {currentTab === 'learning' && (
        <LearningManager
          projects={accessibleProjects}
          selectedProjectId={selectedProjectId}
          setSelectedProjectId={setSelectedProjectId}
          learnings={userAccessibleLearnings}
          isAdmin={canEdit}
          onSaveLearning={handleSaveLearning}
          onDeleteLearning={handleDeleteLearning}
        />
      )}

      {(currentTab === 'reports' || (currentTab as string) === 'deliverables') && (
        <ReportManager
          projects={accessibleProjects}
          selectedProjectId={selectedProjectId}
          setSelectedProjectId={setSelectedProjectId}
          reports={userAccessibleReports}
          isAdmin={canEdit}
          onSaveReport={handleSaveReport}
          onDeleteReport={handleDeleteReport}
          onUpdateStatus={handleUpdateReportStatus}
        />
      )}

      {currentTab === 'users' && (
        <UserManagement
          users={users}
          projects={sortedProjects}
          isAdmin={isAdmin}
          currentUserId={userSession.id}
          onAddUser={handleAddUser}
          onUpdateUser={handleUpdateUser}
          onDeleteUser={handleDeleteUser}
        />
      )}

      {currentTab === 'errors' && (
        <ErrorReporting
          errorReports={errorReports}
          isAdmin={isAdmin}
          onAddErrorReport={handleAddErrorReport}
          onUpdateErrorReport={handleUpdateErrorReport}
          onDeleteErrorReport={handleDeleteErrorReport}
        />
      )}

      {/* Global Modals */}
      <ActivityFormModal
        isOpen={showActivityModal}
        onClose={() => {
          setShowActivityModal(false);
          setEditingActivity(null);
        }}
        onSave={handleSaveActivity}
        projects={accessibleProjects}
        defaultProjectId={activityModalProjectId}
        defaultOutputId={activityModalOutputId}
        editingActivity={editingActivity}
      />

      <BeneficiaryFormModal
        isOpen={showBeneficiaryModal}
        onClose={() => {
          setShowBeneficiaryModal(false);
          setEditingBeneficiary(null);
        }}
        onSave={handleSaveBeneficiary}
        editingBeneficiary={editingBeneficiary}
        existingBeneficiaries={userAccessibleBeneficiaries}
        projects={accessibleProjects}
      />

      <ProjectFormModal
        isOpen={showProjectModal}
        onClose={() => {
          setShowProjectModal(false);
          setEditingProject(null);
        }}
        onSave={handleSaveProject}
        editingProject={editingProject}
      />

      <ReportGeneratorModal
        isOpen={showReportModal}
        onClose={() => setShowReportModal(false)}
        projects={accessibleProjects}
        beneficiaries={userAccessibleBeneficiaries}
        attendances={userAccessibleAttendances}
        selectedProjectId={selectedProjectId}
        onRestoreBackup={handleRestoreBackup}
      />

      <DeleteProjectModal
        project={projectToDelete}
        isOpen={!!projectToDelete}
        onClose={() => setProjectToDelete(null)}
        onConfirmDelete={handleConfirmDeleteProject}
      />

      {currentUserAccount && (
        <AccountSettingsModal
          isOpen={showAccountSettingsModal}
          onClose={() => setShowAccountSettingsModal(false)}
          currentUser={currentUserAccount}
          allUsers={users}
          onSaveAccount={handleUpdateUser}
        />
      )}

      {showUnifiedImportModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs overflow-y-auto p-3 sm:p-6 flex items-start justify-center"
          onClick={() => setShowUnifiedImportModal(false)}
        >
          <div
            className="w-full max-w-6xl bg-[#FFFBF7] rounded-2xl border border-orange-200 shadow-2xl p-4 sm:p-6 my-4"
            onClick={(e) => e.stopPropagation()}
          >
            <ImportCenter
              projects={accessibleProjects}
              beneficiaries={userAccessibleBeneficiaries}
              attendances={userAccessibleAttendances}
              selectedProjectId={selectedProjectId}
              isAdmin={canEdit}
              bttAlreadySynced={bttAlreadySynced}
              bttAutoSyncing={bttAutoSyncing}
              onCommitUnifiedImport={handleCommitUnifiedImport}
              onNavigateTab={(tab) => {
                setShowUnifiedImportModal(false);
                setCurrentTab(tab);
              }}
              onMarkBttSynced={async () => {
                if (firebaseUser) {
                  await markBttWorkspaceImportedFlag(firebaseUser);
                  setBttAlreadySynced(true);
                }
              }}
              onClose={() => setShowUnifiedImportModal(false)}
            />
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
