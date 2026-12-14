import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth } from './firebase';
import {
  batchDeleteFromFirestore,
  batchUpsertToFirestore,
  clearKnownDocMeta,
  CollectionName,
  connectFirebaseAndFetchUsers,
  deleteDocFromFirestore,
  ensureWorkspaceSeeded,
  PublicPortalData,
  publishPublicSnapshot,
  subscribePublicPortalSnapshot,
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
  UserSession,
  KnowledgeProduct,
  StoryOfChange,
  MediaCoverage,
  ProjectLearning,
  MoVDocument,
  ReportItem,
  ReportStatus,
  ReportType,
  UserAccount,
  ErrorReport,
  AccompaniedGroup,
  AccompaniedGroupMember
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
import PublicHomePage from './components/PublicHomePage';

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
  // View mode: 'public' (Home page statistik pengunjung) vs 'admin' (Entri data & manajemen)
  const [viewMode, setViewMode] = useState<'public' | 'admin'>('public');

  // Authentication & User Session state (Memory + Firebase Auth only, never persisted in localStorage)
  const [userSession, setUserSession] = useState<UserSession | null>(null);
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

  // Purge any legacy browser localStorage data keys so all browsers read exclusively from database
  useEffect(() => {
    try {
      LEGACY_LOCAL_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
    } catch {
      // ignore storage errors
    }
  }, []);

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
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);

  // Firebase Auth & Cloud Synchronization State
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [firebaseSyncing, setFirebaseSyncing] = useState(false);
  const [firebaseError, setFirebaseError] = useState<string | null>(null);
  const [workspaceSyncedOnce, setWorkspaceSyncedOnce] = useState(false);
  const [publicSnapshot, setPublicSnapshot] = useState<PublicPortalData | null>(null);
  const [publicSnapshotLoaded, setPublicSnapshotLoaded] = useState(false);

  const pendingWritesRef = useRef<number>(0);
  const latestPublicDataRef = useRef<PublicPortalData>({
    projects: [],
    beneficiaries: [],
    attendances: [],
    knowledgeProducts: [],
    storiesOfChange: [],
    mediaCoverages: [],
    learnings: [],
  });

  useEffect(() => {
    latestPublicDataRef.current = {
      projects,
      beneficiaries,
      attendances,
      knowledgeProducts,
      storiesOfChange,
      mediaCoverages,
      learnings,
    };
  }, [projects, beneficiaries, attendances, knowledgeProducts, storiesOfChange, mediaCoverages, learnings]);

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

  const syncPublicPortalAfterMutation = useCallback(
    (overrides: Partial<PublicPortalData>) => {
      const nextPublic: PublicPortalData = {
        ...latestPublicDataRef.current,
        ...overrides,
      };
      latestPublicDataRef.current = nextPublic;
      trackCloudWrite(publishPublicSnapshot(nextPublic));
    },
    [trackCloudWrite]
  );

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
        setFirebaseUser(null);
        setFirebaseSyncing(false);
        setWorkspaceSyncedOnce(false);
        setUserSession(null);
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

  // Real-time Public Portal Firestore listener so Preview & every browser/device display identical live data
  useEffect(() => {
    if (isCloudConnected) return;

    const unsubscribePublic = subscribePublicPortalSnapshot((data) => {
      setPublicSnapshot(data);
      setPublicSnapshotLoaded(true);
    });

    return () => {
      unsubscribePublic();
    };
  }, [isCloudConnected]);

  const handleConnectAndFetchUsers = async (): Promise<UserAccount[] | null> => {
    setFirebaseError(null);
    setFirebaseSyncing(true);
    try {
      const result = await connectFirebaseAndFetchUsers();
      setFirebaseUser(result.user);
      setUsers(result.users);
      setFirebaseSyncing(false);
      return result.users;
    } catch (err) {
      setFirebaseSyncing(false);
      const msg = err instanceof Error ? err.message : '';
      const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
      if (msg.includes('unauthorized-domain')) {
        setFirebaseError(
          `Domain "${currentHost || 'saat ini'}" belum terdaftar di Authorized Domains Firebase Authentication (proyek promising-bolt-zbcxw). Tambahkan "${currentHost}" di Firebase Console → Authentication → Settings → Authorized domains, atau buka aplikasi melalui URL Preview / Shared App AI Studio.`
        );
      } else if (msg.includes('popup-blocked')) {
        setFirebaseError(
          'Browser memblokir jendela verifikasi Google pada mode preview. Izinkan popup untuk situs ini atau buka lewat tab browser baru.'
        );
      } else if (msg.includes('popup-closed-by-user') || msg.includes('cancelled-popup-request')) {
        setFirebaseError(
          'Verifikasi Google dibatalkan. Silakan selesaikan verifikasi untuk masuk ke dashboard.'
        );
      } else if (msg) {
        setFirebaseError(msg);
      }
      return null;
    }
  };

  // Login / Logout Handlers
  const handleLogin = (session: UserSession) => {
    setUserSession(session);
    setShowLoginToast(true);

    // Update lastLogin in users state & cloud database
    const now = new Date();
    const formattedDate = `${now.toISOString().split('T')[0]} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setUsers(prev => {
      const next = prev.map(u =>
        u.email.toLowerCase() === session.email.toLowerCase() || (session.username && u.username.toLowerCase() === session.username.toLowerCase())
          ? { ...u, lastLogin: formattedDate }
          : u
      );
      if (isCloudConnected) {
        const targetUser = next.find(
          u => u.email.toLowerCase() === session.email.toLowerCase() || (session.username && u.username.toLowerCase() === session.username.toLowerCase())
        );
        if (targetUser) void upsertRecordToCloud('appUsers', targetUser);
      }
      return next;
    });

    // Determine initial project scope
    const hasAllAccess = session.role === 'Super Admin' || session.assignedProjectIds?.includes('all');
    if (!hasAllAccess && session.assignedProjectIds && session.assignedProjectIds.length > 0) {
      setSelectedProjectId(session.assignedProjectIds[0]);
    } else {
      setSelectedProjectId('all');
    }

    // Auto-dismiss toast after 4 seconds
    setTimeout(() => {
      setShowLoginToast(false);
    }, 4000);
  };

  const handleLogout = () => {
    setUserSession(null);
    setViewMode('public');
  };

  // Beneficiary Handlers
  const handleSaveBeneficiary = (beneficiaryData: Omit<Beneficiary, 'id'> | Beneficiary) => {
    let savedRecord: Beneficiary;
    let nextBeneficiaries: Beneficiary[];
    if ('id' in beneficiaryData && beneficiaryData.id) {
      savedRecord = beneficiaryData as Beneficiary;
      nextBeneficiaries = beneficiaries.map(b => b.id === savedRecord.id ? savedRecord : b);
    } else {
      savedRecord = {
        ...beneficiaryData,
        id: `ben-${Date.now().toString().slice(-6)}`
      };
      nextBeneficiaries = [savedRecord, ...beneficiaries];
    }
    setBeneficiaries(nextBeneficiaries);
    if (isCloudConnected) {
      upsertRecordToCloud('beneficiaries', savedRecord);
      syncPublicPortalAfterMutation({ beneficiaries: nextBeneficiaries });
    }
    setEditingBeneficiary(null);
  };

  const handleEditBeneficiary = (b: Beneficiary) => {
    setEditingBeneficiary(b);
    setShowBeneficiaryModal(true);
  };

  const handleDeleteBeneficiary = (id: string) => {
    const removedAttendanceIds = attendances.filter(a => a.beneficiaryId === id).map(a => a.id);
    const nextBeneficiaries = beneficiaries.filter(b => b.id !== id);
    const nextAttendances = attendances.filter(a => a.beneficiaryId !== id);
    setBeneficiaries(nextBeneficiaries);
    setAttendances(nextAttendances);
    if (isCloudConnected) {
      deleteRecordFromCloud('beneficiaries', id);
      if (removedAttendanceIds.length > 0) batchDeleteRecordsFromCloud('attendances', removedAttendanceIds);
      syncPublicPortalAfterMutation({ beneficiaries: nextBeneficiaries, attendances: nextAttendances });
    }
  };

  const handleDeleteMultipleBeneficiaries = (ids: string[]) => {
    const idSet = new Set(ids);
    const removedAttendanceIds = attendances.filter(a => idSet.has(a.beneficiaryId)).map(a => a.id);
    const nextBeneficiaries = beneficiaries.filter(b => !idSet.has(b.id));
    const nextAttendances = attendances.filter(a => !idSet.has(a.beneficiaryId));
    setBeneficiaries(nextBeneficiaries);
    setAttendances(nextAttendances);
    if (isCloudConnected) {
      batchDeleteRecordsFromCloud('beneficiaries', ids);
      if (removedAttendanceIds.length > 0) batchDeleteRecordsFromCloud('attendances', removedAttendanceIds);
      syncPublicPortalAfterMutation({ beneficiaries: nextBeneficiaries, attendances: nextAttendances });
    }
  };

  const handleBatchImportBeneficiaries = (
    newBeneficiariesData: Omit<Beneficiary, 'id'>[],
    updatedBeneficiariesData: Beneficiary[] = []
  ) => {
    const timestamp = Date.now().toString().slice(-6);
    const newItems: Beneficiary[] = newBeneficiariesData.map((data, index) => ({
      ...data,
      id: `ben-imp-${timestamp}-${index + 1}`
    }));

    let updatedList = [...beneficiaries];
    if (updatedBeneficiariesData.length > 0) {
      const updateMap = new Map(updatedBeneficiariesData.map(u => [u.id, u]));
      updatedList = updatedList.map(item => updateMap.has(item.id) ? updateMap.get(item.id)! : item);
    }
    const nextBeneficiaries = [...newItems, ...updatedList];
    setBeneficiaries(nextBeneficiaries);

    if (isCloudConnected) {
      batchUpsertRecordsToCloud('beneficiaries', [...newItems, ...updatedBeneficiariesData]);
      syncPublicPortalAfterMutation({ beneficiaries: nextBeneficiaries });
    }
  };

  const updateProjectAndSync = (projectId: string, updater: (project: Project) => Project) => {
    const nextProjects = projects.map(p => (p.id === projectId ? updater(p) : p));
    setProjects(nextProjects);
    if (isCloudConnected) {
      const updated = nextProjects.find(p => p.id === projectId);
      if (updated) {
        upsertRecordToCloud('projects', updated);
        syncPublicPortalAfterMutation({ projects: nextProjects });
      }
    }
  };

  // Project Handlers
  const handleSaveProject = (projectData: Project) => {
    const exists = projects.some(p => p.id === projectData.id);
    const nextProjects = exists
      ? projects.map(p => p.id === projectData.id ? projectData : p)
      : [...projects, projectData];
    setProjects(nextProjects);
    if (!exists) {
      setSelectedProjectId(projectData.id);
    }
    if (isCloudConnected) {
      upsertRecordToCloud('projects', projectData);
      syncPublicPortalAfterMutation({ projects: nextProjects });
    }
    setEditingProject(null);
  };

  const handleEditProject = (p: Project) => {
    setEditingProject(p);
    setShowProjectModal(true);
  };

  const handlePromptDeleteProject = (projectId: string) => {
    const proj = projects.find(p => p.id === projectId);
    if (proj) {
      setProjectToDelete(proj);
    }
  };

  const handleConfirmDeleteProject = (projectId: string) => {
    const removedAttendanceIds = attendances.filter(a => a.projectId === projectId).map(a => a.id);
    const nextProjects = projects.filter(p => p.id !== projectId);
    const nextAttendances = attendances.filter(a => a.projectId !== projectId);
    setProjects(nextProjects);
    setAttendances(nextAttendances);
    if (isCloudConnected) {
      deleteRecordFromCloud('projects', projectId);
      if (removedAttendanceIds.length > 0) batchDeleteRecordsFromCloud('attendances', removedAttendanceIds);
      syncPublicPortalAfterMutation({ projects: nextProjects, attendances: nextAttendances });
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
      id: `tm-${Date.now().toString().slice(-5)}`
    };
    updateProjectAndSync(projectId, p => ({
      ...p,
      teamMembers: [...p.teamMembers, newMember]
    }));
  };

  const handleUpdateTeamMember = (projectId: string, memberId: string, updatedData: Partial<TeamMember>) => {
    updateProjectAndSync(projectId, p => ({
      ...p,
      teamMembers: p.teamMembers.map(m => m.id === memberId ? { ...m, ...updatedData } : m)
    }));
  };

  const handleRemoveTeamMember = (projectId: string, memberId: string) => {
    updateProjectAndSync(projectId, p => ({
      ...p,
      teamMembers: p.teamMembers.filter(m => m.id !== memberId)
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
        : (ind.progressHistory || []);

      const updatedMov = movDocuments 
        ? [...(ind.movDocuments || []), ...movDocuments]
        : (ind.movDocuments || []);

      return {
        ...ind,
        actual: newActual,
        status: newStatus,
        notes: notes || ind.notes,
        progressHistory: updatedHistory,
        movDocuments: updatedMov,
        lastUpdated: new Date().toISOString().split('T')[0]
      };
    };

    updateProjectAndSync(projectId, p => {
      const updatedGoalInds = p.goalIndicators?.map(ind => updateHelper(ind));

      const updatedOutcomes = p.outcomes.map(oc => {
        const ocInds = oc.indicators.map(ind => updateHelper(ind));

        const updatedOutputs = oc.outputs.map(op => {
          const opInds = op.indicators.map(ind => updateHelper(ind));

          const updatedActivities = op.activities.map(act => {
            const actInds = act.indicators?.map(ind => updateHelper(ind));
            return { ...act, indicators: actInds || [] };
          });

          return { ...op, indicators: opInds, activities: updatedActivities };
        });

        return { ...oc, indicators: ocInds, outputs: updatedOutputs };
      });

      return {
        ...p,
        goalIndicators: updatedGoalInds,
        outcomes: updatedOutcomes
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
      outputs: outcome.outputs || []
    };

    updateProjectAndSync(projectId, p => ({ ...p, outcomes: [...p.outcomes, newOc] }));
  };

  const handleUpdateOutcome = (projectId: string, outcomeId: string, updatedData: Partial<Outcome>) => {
    updateProjectAndSync(projectId, p => ({
      ...p,
      outcomes: p.outcomes.map(oc => {
        if (oc.id !== outcomeId) return oc;
        return { ...oc, ...updatedData };
      })
    }));
  };

  const handleDeleteOutcome = (projectId: string, outcomeId: string) => {
    updateProjectAndSync(projectId, p => ({
      ...p,
      outcomes: p.outcomes.filter(oc => oc.id !== outcomeId)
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
      activities: output.activities || []
    };

    updateProjectAndSync(projectId, p => ({
      ...p,
      outcomes: p.outcomes.map(oc => {
        if (oc.id !== outcomeId) return oc;
        return { ...oc, outputs: [...oc.outputs, newOp] };
      })
    }));
  };

  const handleUpdateOutput = (projectId: string, outcomeId: string, outputId: string, updatedData: Partial<Output>) => {
    updateProjectAndSync(projectId, p => ({
      ...p,
      outcomes: p.outcomes.map(oc => {
        if (oc.id !== outcomeId) return oc;
        return {
          ...oc,
          outputs: oc.outputs.map(op => {
            if (op.id !== outputId) return op;
            return { ...op, ...updatedData };
          })
        };
      })
    }));
  };

  const handleDeleteOutput = (projectId: string, outcomeId: string, outputId: string) => {
    updateProjectAndSync(projectId, p => ({
      ...p,
      outcomes: p.outcomes.map(oc => {
        if (oc.id !== outcomeId) return oc;
        return {
          ...oc,
          outputs: oc.outputs.filter(op => op.id !== outputId)
        };
      })
    }));
  };

  const handleUpdateIndicatorDetails = (projectId: string, indicatorId: string, updatedData: Partial<Indicator>) => {
    const updateDetails = (ind: Indicator): Indicator => {
      if (ind.id !== indicatorId) return ind;
      return {
        ...ind,
        ...updatedData,
        lastUpdated: new Date().toISOString().split('T')[0]
      };
    };

    updateProjectAndSync(projectId, p => {
      const updatedGoalInds = p.goalIndicators?.map(ind => updateDetails(ind));

      const updatedOutcomes = p.outcomes.map(oc => {
        const ocInds = oc.indicators.map(ind => updateDetails(ind));

        const updatedOutputs = oc.outputs.map(op => {
          const opInds = op.indicators.map(ind => updateDetails(ind));

          const updatedActivities = op.activities.map(act => {
            const actInds = act.indicators?.map(ind => updateDetails(ind));
            return { ...act, indicators: actInds || [] };
          });

          return { ...op, indicators: opInds, activities: updatedActivities };
        });

        return { ...oc, indicators: ocInds, outputs: updatedOutputs };
      });

      return {
        ...p,
        goalIndicators: updatedGoalInds,
        outcomes: updatedOutcomes
      };
    });
  };

  const handleDeleteIndicator = (projectId: string, indicatorId: string) => {
    updateProjectAndSync(projectId, p => {
      const updatedGoalInds = p.goalIndicators?.filter(ind => ind.id !== indicatorId);

      const updatedOutcomes = p.outcomes.map(oc => {
        const ocInds = oc.indicators.filter(ind => ind.id !== indicatorId);

        const updatedOutputs = oc.outputs.map(op => {
          const opInds = op.indicators.filter(ind => ind.id !== indicatorId);

          const updatedActivities = op.activities.map(act => {
            const actInds = act.indicators?.filter(ind => ind.id !== indicatorId);
            return { ...act, indicators: actInds || [] };
          });

          return { ...op, indicators: opInds, activities: updatedActivities };
        });

        return { ...oc, indicators: ocInds, outputs: updatedOutputs };
      });

      return {
        ...p,
        goalIndicators: updatedGoalInds,
        outcomes: updatedOutcomes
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
      outputId: outputId,
      code: activityData.code || `ACT-${Date.now().toString().slice(-2)}`,
      title: activityData.title || 'Kegiatan Baru',
      description: activityData.description || '',
      location: activityData.location || 'Lokasi Kegiatan',
      province: activityData.province || 'Jawa Barat',
      regency: activityData.regency || 'Kabupaten Terkait',
      startDate: activityData.startDate || new Date().toISOString().split('T')[0],
      endDate: activityData.endDate || new Date().toISOString().split('T')[0],
      budgetAllocated: Number(activityData.budgetAllocated) || 0,
      budgetSpent: Number(activityData.budgetSpent) || 0,
      status: activityData.status || 'Direncanakan',
      leadPerson: activityData.leadPerson || 'Project Officer',
      indicators: activityData.indicators || [],
      createdAt: activityData.createdAt || new Date().toISOString()
    };

    updateProjectAndSync(projectId, p => {
      // Check if this activity already exists in any output to update it
      let activityUpdated = false;

      const updatedOutcomes = p.outcomes.map(oc => ({
        ...oc,
        outputs: oc.outputs.map(op => {
          const hasExisting = op.activities.some(a => a.id === actId);
          if (hasExisting) {
            activityUpdated = true;
            return {
              ...op,
              activities: op.activities.map(a => a.id === actId ? newAct : a)
            };
          }

          // If this is the target output and it wasn't existing, append it
          if (op.id === outputId && !activityUpdated) {
            activityUpdated = true;
            return {
              ...op,
              activities: [...op.activities, newAct]
            };
          }

          return op;
        })
      }));

      // If output wasn't matched directly (e.g. first outcome/output fallback)
      if (!activityUpdated && updatedOutcomes[0]?.outputs[0]) {
        updatedOutcomes[0] = {
          ...updatedOutcomes[0],
          outputs: updatedOutcomes[0].outputs.map((op, idx) =>
            idx === 0 ? { ...op, activities: [...op.activities, newAct] } : op
          ),
        };
      }

      return {
        ...p,
        outcomes: updatedOutcomes
      };
    });

    setShowActivityModal(false);
    setEditingActivity(null);
  };

  const handleAddActivity = (projectId: string, outputId: string, activity: Partial<Activity>) => {
    handleSaveActivity(projectId, outputId, activity);
  };

  const handleDeleteActivity = (projectId: string, activityId: string) => {
    const removedAttendanceIds = attendances.filter(att => att.activityId === activityId).map(att => att.id);
    const nextAttendances = attendances.filter(att => att.activityId !== activityId);
    updateProjectAndSync(projectId, p => ({
      ...p,
      outcomes: p.outcomes.map(oc => ({
        ...oc,
        outputs: oc.outputs.map(op => ({
          ...op,
          activities: op.activities.filter(a => a.id !== activityId)
        }))
      }))
    }));
    setAttendances(nextAttendances);
    if (isCloudConnected && removedAttendanceIds.length > 0) {
      batchDeleteRecordsFromCloud('attendances', removedAttendanceIds);
      syncPublicPortalAfterMutation({ attendances: nextAttendances });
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
      lastUpdated: new Date().toISOString().split('T')[0]
    };

    updateProjectAndSync(projectId, p => {
      if (parentLevel === 'Goal') {
        return { ...p, goalIndicators: [...(p.goalIndicators || []), newInd] };
      }

      if (parentLevel === 'Outcome') {
        return {
          ...p,
          outcomes: p.outcomes.map(oc => {
            if (oc.id !== parentId) return oc;
            return { ...oc, indicators: [...oc.indicators, newInd] };
          })
        };
      }

      if (parentLevel === 'Output') {
        return {
          ...p,
          outcomes: p.outcomes.map(oc => ({
            ...oc,
            outputs: oc.outputs.map(op => {
              if (op.id !== parentId) return op;
              return { ...op, indicators: [...op.indicators, newInd] };
            })
          }))
        };
      }

      if (parentLevel === 'Activity') {
        return {
          ...p,
          outcomes: p.outcomes.map(oc => ({
            ...oc,
            outputs: oc.outputs.map(op => ({
              ...op,
              activities: op.activities.map(act => {
                if (act.id !== parentId) return act;
                return { ...act, indicators: [...(act.indicators || []), newInd] };
              })
            }))
          }))
        };
      }

      return p;
    });
  };

  // Attendance Handlers
  const handleAddAttendance = (attendanceData: Omit<ActivityAttendance, 'id'>) => {
    const exists = attendances.some(
      a => a.activityId === attendanceData.activityId && a.beneficiaryId === attendanceData.beneficiaryId
    );
    if (exists) {
      return { success: false, message: 'Penerima manfaat ini sudah terdaftar dalam kegiatan ini (anti duplikasi).' };
    }

    const newAtt: ActivityAttendance = {
      ...attendanceData,
      id: `att-${Date.now().toString().slice(-6)}`
    };
    const nextAttendances = [newAtt, ...attendances];
    setAttendances(nextAttendances);
    if (isCloudConnected) {
      upsertRecordToCloud('attendances', newAtt);
      syncPublicPortalAfterMutation({ attendances: nextAttendances });
    }
    return { success: true, message: 'Peserta berhasil ditambahkan ke daftar hadir.' };
  };

  const handleRemoveAttendance = (attendanceId: string) => {
    const nextAttendances = attendances.filter(a => a.id !== attendanceId);
    setAttendances(nextAttendances);
    if (isCloudConnected) {
      deleteRecordFromCloud('attendances', attendanceId);
      syncPublicPortalAfterMutation({ attendances: nextAttendances });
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

      const publicOverrides: Partial<PublicPortalData> = {
        ...(normalized.projects ? { projects: normalized.projects } : {}),
        ...(normalized.beneficiaries ? { beneficiaries: normalized.beneficiaries } : {}),
        ...(normalized.attendances ? { attendances: normalized.attendances } : {}),
        ...(normalized.knowledgeProducts ? { knowledgeProducts: normalized.knowledgeProducts } : {}),
        ...(normalized.storiesOfChange ? { storiesOfChange: normalized.storiesOfChange } : {}),
        ...(normalized.mediaCoverages ? { mediaCoverages: normalized.mediaCoverages } : {}),
        ...(normalized.learnings ? { learnings: normalized.learnings } : {}),
      };
      if (writeOps.length > 0) {
        trackCloudWrite(Promise.all(writeOps));
      }
      syncPublicPortalAfterMutation(publicOverrides);
    }
  };

  // Reports Handlers
  const handleSaveReport = (item: ReportItem) => {
    const exists = reports.some(d => d.id === item.id);
    const savedItem: ReportItem = exists
      ? { ...item, updatedAt: new Date().toISOString() }
      : { ...item, createdAt: item.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
    setReports(prev => (exists ? prev.map(d => d.id === item.id ? savedItem : d) : [savedItem, ...prev]));
    if (isCloudConnected) upsertRecordToCloud('reports', savedItem);
  };

  const handleDeleteReport = (id: string) => {
    setReports(prev => prev.filter(d => d.id !== id));
    if (isCloudConnected) deleteRecordFromCloud('reports', id);
  };

  const handleUpdateReportStatus = (id: string, status: ReportStatus, reviewNotes?: string) => {
    const target = reports.find(d => d.id === id);
    if (!target) return;
    const updatedItem: ReportItem = {
      ...target,
      status,
      reviewNotes: reviewNotes !== undefined ? reviewNotes : target.reviewNotes,
      updatedAt: new Date().toISOString()
    };
    setReports(prev => prev.map(d => (d.id === id ? updatedItem : d)));
    if (isCloudConnected) upsertRecordToCloud('reports', updatedItem);
  };

  // Learning Matrix Handlers
  const handleSaveLearning = (item: ProjectLearning) => {
    const exists = learnings.some(l => l.id === item.id);
    const savedItem: ProjectLearning = exists ? { ...item, updatedAt: new Date().toISOString() } : item;
    const nextLearnings = exists ? learnings.map(l => l.id === item.id ? savedItem : l) : [savedItem, ...learnings];
    setLearnings(nextLearnings);
    if (isCloudConnected) {
      upsertRecordToCloud('learnings', savedItem);
      syncPublicPortalAfterMutation({ learnings: nextLearnings });
    }
  };

  const handleDeleteLearning = (id: string) => {
    const nextLearnings = learnings.filter(l => l.id !== id);
    setLearnings(nextLearnings);
    if (isCloudConnected) {
      deleteRecordFromCloud('learnings', id);
      syncPublicPortalAfterMutation({ learnings: nextLearnings });
    }
  };

  // Publication Handlers: Knowledge Products
  const handleSaveKnowledgeProduct = (item: KnowledgeProduct) => {
    const exists = knowledgeProducts.some(k => k.id === item.id);
    const savedItem: KnowledgeProduct = exists ? { ...item, updatedAt: new Date().toISOString() } : item;
    const nextProducts = exists ? knowledgeProducts.map(k => k.id === item.id ? savedItem : k) : [savedItem, ...knowledgeProducts];
    setKnowledgeProducts(nextProducts);
    if (isCloudConnected) {
      upsertRecordToCloud('knowledgeProducts', savedItem);
      syncPublicPortalAfterMutation({ knowledgeProducts: nextProducts });
    }
  };

  const handleDeleteKnowledgeProduct = (id: string) => {
    const nextProducts = knowledgeProducts.filter(k => k.id !== id);
    setKnowledgeProducts(nextProducts);
    if (isCloudConnected) {
      deleteRecordFromCloud('knowledgeProducts', id);
      syncPublicPortalAfterMutation({ knowledgeProducts: nextProducts });
    }
  };

  // Publication Handlers: Stories of Change
  const handleSaveStoryOfChange = (item: StoryOfChange) => {
    const exists = storiesOfChange.some(s => s.id === item.id);
    const savedItem: StoryOfChange = exists ? { ...item, updatedAt: new Date().toISOString() } : item;
    const nextStories = exists ? storiesOfChange.map(s => s.id === item.id ? savedItem : s) : [savedItem, ...storiesOfChange];
    setStoriesOfChange(nextStories);
    if (isCloudConnected) {
      upsertRecordToCloud('storiesOfChange', savedItem);
      syncPublicPortalAfterMutation({ storiesOfChange: nextStories });
    }
  };

  const handleDeleteStoryOfChange = (id: string) => {
    const nextStories = storiesOfChange.filter(s => s.id !== id);
    setStoriesOfChange(nextStories);
    if (isCloudConnected) {
      deleteRecordFromCloud('storiesOfChange', id);
      syncPublicPortalAfterMutation({ storiesOfChange: nextStories });
    }
  };

  // Publication Handlers: Media Coverage
  const handleSaveMediaCoverage = (item: MediaCoverage) => {
    const exists = mediaCoverages.some(m => m.id === item.id);
    const savedItem: MediaCoverage = exists ? { ...item, updatedAt: new Date().toISOString() } : item;
    const nextMedia = exists ? mediaCoverages.map(m => m.id === item.id ? savedItem : m) : [savedItem, ...mediaCoverages];
    setMediaCoverages(nextMedia);
    if (isCloudConnected) {
      upsertRecordToCloud('mediaCoverages', savedItem);
      syncPublicPortalAfterMutation({ mediaCoverages: nextMedia });
    }
  };

  const handleDeleteMediaCoverage = (id: string) => {
    const nextMedia = mediaCoverages.filter(m => m.id !== id);
    setMediaCoverages(nextMedia);
    if (isCloudConnected) {
      deleteRecordFromCloud('mediaCoverages', id);
      syncPublicPortalAfterMutation({ mediaCoverages: nextMedia });
    }
  };

  // User Management Handlers
  const handleAddUser = (newUser: UserAccount) => {
    setUsers(prev => [newUser, ...prev]);
    if (isCloudConnected) void upsertRecordToCloud('appUsers', newUser);
  };

  const handleUpdateUser = (updatedUser: UserAccount) => {
    setUsers(prev => prev.map(u => u.id === updatedUser.id ? updatedUser : u));
    if (isCloudConnected) void upsertRecordToCloud('appUsers', updatedUser);
    if (userSession && (userSession.id === updatedUser.id || (userSession.username && userSession.username.toLowerCase() === updatedUser.username.toLowerCase()))) {
      setUserSession(prev => prev ? {
        ...prev,
        id: updatedUser.id,
        username: updatedUser.username,
        name: updatedUser.fullName,
        email: updatedUser.email,
        role: updatedUser.role,
        assignedProjectIds: updatedUser.assignedProjectIds && updatedUser.assignedProjectIds.length > 0 ? updatedUser.assignedProjectIds : ['all'],
        avatarUrl: updatedUser.avatarUrl
      } : prev);
    }
  };

  const handleDeleteUser = (userId: string) => {
    setUsers(prev => prev.filter(u => u.id !== userId));
    if (isCloudConnected) void deleteRecordFromCloud('appUsers', userId);
  };

  // Error Report Handlers
  const handleAddErrorReport = (newReport: ErrorReport) => {
    setErrorReports(prev => [newReport, ...prev]);
    if (isCloudConnected) void upsertRecordToCloud('errorReports', newReport);
  };

  const handleUpdateErrorReport = (updatedReport: ErrorReport) => {
    setErrorReports(prev => prev.map(r => r.id === updatedReport.id ? updatedReport : r));
    if (isCloudConnected) void upsertRecordToCloud('errorReports', updatedReport);
  };

  const handleDeleteErrorReport = (reportId: string) => {
    setErrorReports(prev => prev.filter(r => r.id !== reportId));
    if (isCloudConnected) void deleteRecordFromCloud('errorReports', reportId);
  };

  // Accompanied Community Groups Handlers
  const handleAddAccompaniedGroup = (newGroup: AccompaniedGroup) => {
    setAccompaniedGroups(prev => [newGroup, ...prev]);
    if (isCloudConnected) void upsertRecordToCloud('accompaniedGroups', newGroup);
  };

  const handleUpdateAccompaniedGroup = (updatedGroup: AccompaniedGroup) => {
    setAccompaniedGroups(prev => prev.map(g => g.id === updatedGroup.id ? updatedGroup : g));
    if (isCloudConnected) void upsertRecordToCloud('accompaniedGroups', updatedGroup);
  };

  const handleDeleteAccompaniedGroup = (groupId: string) => {
    setAccompaniedGroups(prev => prev.filter(g => g.id !== groupId));
    if (isCloudConnected) void deleteRecordFromCloud('accompaniedGroups', groupId);
  };

  const handleAddMembersToGroup = (groupId: string, newMembers: AccompaniedGroupMember[]) => {
    const target = accompaniedGroups.find(g => g.id === groupId);
    if (!target) return;
    const existingIds = new Set(target.members.map(m => m.beneficiaryId));
    const filteredNew = newMembers.filter(m => !existingIds.has(m.beneficiaryId));
    const updatedGroup: AccompaniedGroup = {
      ...target,
      members: [...target.members, ...filteredNew],
      updatedAt: new Date().toISOString().slice(0, 10)
    };
    setAccompaniedGroups(prev => prev.map(g => (g.id === groupId ? updatedGroup : g)));
    if (isCloudConnected) void upsertRecordToCloud('accompaniedGroups', updatedGroup);
  };

  const handleRemoveMemberFromGroup = (groupId: string, beneficiaryId: string) => {
    const target = accompaniedGroups.find(g => g.id === groupId);
    if (!target) return;
    const updatedGroup: AccompaniedGroup = {
      ...target,
      members: target.members.filter(m => m.beneficiaryId !== beneficiaryId),
      updatedAt: new Date().toISOString().slice(0, 10)
    };
    setAccompaniedGroups(prev => prev.map(g => (g.id === groupId ? updatedGroup : g)));
    if (isCloudConnected) void upsertRecordToCloud('accompaniedGroups', updatedGroup);
  };

  const handleUpdateMemberRole = (groupId: string, beneficiaryId: string, newRole: string) => {
    const target = accompaniedGroups.find(g => g.id === groupId);
    if (!target) return;
    const updatedGroup: AccompaniedGroup = {
      ...target,
      members: target.members.map(m => m.beneficiaryId === beneficiaryId ? { ...m, roleInGroup: newRole } : m),
      updatedAt: new Date().toISOString().slice(0, 10)
    };
    setAccompaniedGroups(prev => prev.map(g => (g.id === groupId ? updatedGroup : g)));
    if (isCloudConnected) void upsertRecordToCloud('accompaniedGroups', updatedGroup);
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

  const currentUserAccount = useMemo(() => {
    if (!userSession) return null;
    return users.find(
      u => (userSession.id && u.id === userSession.id) ||
           (userSession.username && u.username.toLowerCase() === userSession.username.toLowerCase())
    ) || null;
  }, [users, userSession]);

  // Keep active userSession in sync if account details change from another device via cloud database
  useEffect(() => {
    if (!userSession || !currentUserAccount) return;
    const nextProjects =
      currentUserAccount.assignedProjectIds && currentUserAccount.assignedProjectIds.length > 0
        ? currentUserAccount.assignedProjectIds
        : ['all'];
    const projectsChanged =
      JSON.stringify(userSession.assignedProjectIds || []) !== JSON.stringify(nextProjects);
    if (
      userSession.name !== currentUserAccount.fullName ||
      userSession.email !== currentUserAccount.email ||
      userSession.username !== currentUserAccount.username ||
      userSession.role !== currentUserAccount.role ||
      userSession.avatarUrl !== currentUserAccount.avatarUrl ||
      projectsChanged
    ) {
      setUserSession(prev =>
        prev
          ? {
              ...prev,
              id: currentUserAccount.id,
              username: currentUserAccount.username,
              name: currentUserAccount.fullName,
              email: currentUserAccount.email,
              role: currentUserAccount.role,
              assignedProjectIds: nextProjects,
              avatarUrl: currentUserAccount.avatarUrl,
            }
          : prev
      );
    }
  }, [currentUserAccount, userSession]);

  const isAdmin = userSession?.role === 'Super Admin' || userSession?.role === 'Admin';
  const canEdit = isAdmin || userSession?.role === 'Staff M&E' || userSession?.role === 'Field Coordinator';

  // Projects strictly accessible to the logged in user
  const accessibleProjects = useMemo(() => {
    if (!userSession) return sortedProjects;
    if (canAccessAllProjects) return sortedProjects;
    return sortedProjects.filter(p => userSession.assignedProjectIds?.includes(p.id));
  }, [sortedProjects, userSession, canAccessAllProjects]);

  const accessibleProjectIds = useMemo(() => {
    return accessibleProjects.map(p => p.id);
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
    return attendances.filter(att => accessibleProjectIds.includes(att.projectId));
  }, [attendances, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleBeneficiaries = useMemo(() => {
    if (canAccessAllProjects) return beneficiaries;
    const attendedBeneficiaryIds = new Set(userAccessibleAttendances.map(a => a.beneficiaryId));
    return beneficiaries.filter(b => 
      (b.registeredProjectId && accessibleProjectIds.includes(b.registeredProjectId)) ||
      attendedBeneficiaryIds.has(b.id)
    );
  }, [beneficiaries, canAccessAllProjects, accessibleProjectIds, userAccessibleAttendances]);

  const userAccessibleReports = useMemo(() => {
    if (canAccessAllProjects) return reports;
    return reports.filter(r => !r.projectId || r.projectId === 'all' || accessibleProjectIds.includes(r.projectId));
  }, [reports, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleLearnings = useMemo(() => {
    if (canAccessAllProjects) return learnings;
    return learnings.filter(l => !l.projectId || l.projectId === 'all' || accessibleProjectIds.includes(l.projectId));
  }, [learnings, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleKnowledgeProducts = useMemo(() => {
    if (canAccessAllProjects) return knowledgeProducts;
    return knowledgeProducts.filter(k => !k.projectId || k.projectId === 'all' || accessibleProjectIds.includes(k.projectId));
  }, [knowledgeProducts, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleStories = useMemo(() => {
    if (canAccessAllProjects) return storiesOfChange;
    return storiesOfChange.filter(s => !s.projectId || s.projectId === 'all' || accessibleProjectIds.includes(s.projectId));
  }, [storiesOfChange, canAccessAllProjects, accessibleProjectIds]);

  const userAccessibleMedia = useMemo(() => {
    if (canAccessAllProjects) return mediaCoverages;
    return mediaCoverages.filter(m => !m.projectId || m.projectId === 'all' || accessibleProjectIds.includes(m.projectId));
  }, [mediaCoverages, canAccessAllProjects, accessibleProjectIds]);

  // MoV Handlers
  const handleAddMoVDocument = (
    projectId: string,
    targetLevel: 'goal' | 'outcome' | 'output' | 'activity',
    targetId: string,
    doc: MoVDocument,
    indicatorId?: string
  ) => {
    updateProjectAndSync(projectId, p => {
      const appendToInd = (ind: Indicator): Indicator => {
        const existingDocs = ind.movDocuments || [];
        return {
          ...ind,
          movDocuments: [doc, ...existingDocs],
          lastUpdated: new Date().toISOString().split('T')[0]
        };
      };

      if (targetLevel === 'goal') {
        const targetInd = p.goalIndicators?.find(ind => indicatorId ? ind.id === indicatorId : true);
        if (targetInd) {
          return {
            ...p,
            goalIndicators: p.goalIndicators?.map(ind => ind.id === targetInd.id ? appendToInd(ind) : ind)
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
            lastUpdated: new Date().toISOString().split('T')[0]
          };
          return {
            ...p,
            goalIndicators: [...(p.goalIndicators || []), newGoalInd]
          };
        }
      }

      if (targetLevel === 'outcome') {
        return {
          ...p,
          outcomes: p.outcomes.map(oc => {
            if (oc.id !== targetId && p.outcomes.length > 1) return oc;
            if (oc.indicators && oc.indicators.length > 0) {
              const targetInd = oc.indicators.find(ind => indicatorId ? ind.id === indicatorId : true) || oc.indicators[0];
              return {
                ...oc,
                indicators: oc.indicators.map(ind => ind.id === targetInd.id ? appendToInd(ind) : ind)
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
                lastUpdated: new Date().toISOString().split('T')[0]
              };
              return {
                ...oc,
                indicators: [newOcInd]
              };
            }
          })
        };
      }

      if (targetLevel === 'output') {
        return {
          ...p,
          outcomes: p.outcomes.map(oc => ({
            ...oc,
            outputs: oc.outputs.map(op => {
              if (op.id !== targetId) return op;
              if (op.indicators && op.indicators.length > 0) {
                const targetInd = op.indicators.find(ind => indicatorId ? ind.id === indicatorId : true) || op.indicators[0];
                return {
                  ...op,
                  indicators: op.indicators.map(ind => ind.id === targetInd.id ? appendToInd(ind) : ind)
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
                  lastUpdated: new Date().toISOString().split('T')[0]
                };
                return {
                  ...op,
                  indicators: [newOpInd]
                };
              }
            })
          }))
        };
      }

      if (targetLevel === 'activity') {
        return {
          ...p,
          outcomes: p.outcomes.map(oc => ({
            ...oc,
            outputs: oc.outputs.map(op => ({
              ...op,
              activities: op.activities.map(act => {
                if (act.id !== targetId) return act;
                if (act.indicators && act.indicators.length > 0) {
                  const targetInd = act.indicators.find(ind => indicatorId ? ind.id === indicatorId : true) || act.indicators[0];
                  return {
                    ...act,
                    indicators: act.indicators.map(ind => ind.id === targetInd.id ? appendToInd(ind) : ind)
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
                    lastUpdated: new Date().toISOString().split('T')[0]
                  };
                  return {
                    ...act,
                    indicators: [newActInd]
                  };
                }
              })
            }))
          }))
        };
      }

      return p;
    });
  };

  const handleDeleteMoVDocument = (projectId: string, docId: string) => {
    const changedProjects: Project[] = [];
    const nextProjects = projects.map(p => {
      if (projectId && projectId !== 'all' && p.id !== projectId) {
        return p;
      }

      let modified = false;
      const filterDocs = (ind: Indicator): Indicator => {
        const hasDoc = ind.movDocuments?.some(d => d.id === docId);
        const hasHistoryDoc = ind.progressHistory?.some(h => h.movDocuments?.some(d => d.id === docId));
        if (!hasDoc && !hasHistoryDoc) return ind;
        modified = true;

        return {
          ...ind,
          movDocuments: ind.movDocuments ? ind.movDocuments.filter(d => d.id !== docId) : [],
          progressHistory: ind.progressHistory?.map(log => ({
            ...log,
            movDocuments: log.movDocuments ? log.movDocuments.filter(d => d.id !== docId) : []
          })),
          lastUpdated: new Date().toISOString().split('T')[0]
        };
      };

      const updatedGoalInds = p.goalIndicators?.map(ind => filterDocs(ind));

      const updatedOutcomes = p.outcomes.map(oc => {
        const ocInds = oc.indicators?.map(ind => filterDocs(ind));
        const updatedOutputs = oc.outputs?.map(op => {
          const opInds = op.indicators?.map(ind => filterDocs(ind));
          const updatedActivities = op.activities?.map(act => {
            const actInds = act.indicators?.map(ind => filterDocs(ind));
            return { ...act, indicators: actInds || [] };
          });
          return { ...op, indicators: opInds, activities: updatedActivities };
        });
        return { ...oc, indicators: ocInds, outputs: updatedOutputs };
      });

      const updatedProj = {
        ...p,
        goalIndicators: updatedGoalInds,
        outcomes: updatedOutcomes
      };
      if (modified) changedProjects.push(updatedProj);
      return updatedProj;
    });

    setProjects(nextProjects);
    if (isCloudConnected && changedProjects.length > 0) {
      batchUpsertRecordsToCloud('projects', changedProjects);
      syncPublicPortalAfterMutation({ projects: nextProjects });
    }
  };

  // If in Public Visitor Mode, render strictly from Firebase Firestore real-time snapshot (or authenticated live state)
  if (viewMode === 'public') {
    const waitingForPublicDb = isCloudConnected ? !workspaceSyncedOnce : !publicSnapshotLoaded;
    if (waitingForPublicDb) {
      return (
        <div className="min-h-screen bg-[#FFFBF7] flex items-center justify-center p-4">
          <div className="bg-white border border-orange-100 rounded-2xl shadow-lg px-6 py-5 flex items-center gap-3">
            <div className="w-5 h-5 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
            <span className="text-sm font-semibold text-slate-700">Memuat data platform...</span>
          </div>
        </div>
      );
    }

    const publicProjects = isCloudConnected
      ? sortedProjects
      : [...(publicSnapshot?.projects || [])].sort(
          (a, b) => (new Date(a.startDate || '').getTime() || 0) - (new Date(b.startDate || '').getTime() || 0)
        );
    return (
      <PublicHomePage
        projects={publicProjects}
        beneficiaries={isCloudConnected ? beneficiaries : (publicSnapshot?.beneficiaries || [])}
        attendances={isCloudConnected ? attendances : (publicSnapshot?.attendances || [])}
        knowledgeProducts={isCloudConnected ? knowledgeProducts : (publicSnapshot?.knowledgeProducts || [])}
        storiesOfChange={isCloudConnected ? storiesOfChange : (publicSnapshot?.storiesOfChange || [])}
        mediaCoverages={isCloudConnected ? mediaCoverages : (publicSnapshot?.mediaCoverages || [])}
        learnings={isCloudConnected ? learnings : (publicSnapshot?.learnings || [])}
        onGoToAdmin={() => setViewMode('admin')}
      />
    );
  }

  // Wait briefly for Auth & workspace loading before rendering Admin screens
  if (!authChecked || (isCloudConnected && !workspaceSyncedOnce)) {
    return (
      <div className="min-h-screen bg-[#FFFBF7] flex items-center justify-center p-4">
        <div className="bg-white border border-orange-100 rounded-2xl shadow-lg px-6 py-5 flex items-center gap-3">
          <div className="w-5 h-5 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm font-semibold text-slate-700">Menyiapkan sesi sistem...</span>
        </div>
      </div>
    );
  }

  // Strictly require active cloud auth connection AND valid logged-in session to enter Admin Dashboard
  if (!isCloudConnected || !userSession || !userSession.isLoggedIn) {
    return (
      <LoginPage 
        users={users}
        projects={sortedProjects}
        onLogin={handleLogin} 
        onResetPassword={(userId, newPassword) => {
          const updatedUsers = users.map(u => u.id === userId ? { ...u, password: newPassword } : u);
          setUsers(updatedUsers);
          if (isCloudConnected) {
            const target = updatedUsers.find(u => u.id === userId);
            if (target) void upsertRecordToCloud('appUsers', target);
          }
        }}
        onBackToPublic={() => setViewMode('public')}
        firebaseUser={firebaseUser ? { email: firebaseUser.email, uid: firebaseUser.uid } : null}
        firebaseError={firebaseError}
        onConnectAndFetchUsers={handleConnectAndFetchUsers}
      />
    );
  }

  // If user is logged in to Admin workspace, display the Admin Dashboard Layout
  return (
    <AdminLayout
      currentTab={currentTab}
      setCurrentTab={setCurrentTab}
      userSession={userSession}
      onLogout={handleLogout}
      onGoToPublic={() => setViewMode('public')}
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
          onOpenNewBeneficiaryModal={() => {
            setEditingBeneficiary(null);
            setShowBeneficiaryModal(true);
          }}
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
    </AdminLayout>
  );
}
