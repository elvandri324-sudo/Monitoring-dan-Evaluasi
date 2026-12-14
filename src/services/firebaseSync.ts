import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { signInWithPopup, signOut, User } from 'firebase/auth';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import type {
  AccompaniedGroup,
  ActivityAttendance,
  Beneficiary,
  ErrorReport,
  KnowledgeProduct,
  MediaCoverage,
  Project,
  ProjectLearning,
  ReportItem,
  StoryOfChange,
  UserAccount,
  UserSession,
} from '../types';
import { INITIAL_ATTENDANCES, INITIAL_BENEFICIARIES, INITIAL_PROJECTS } from '../data/initialData';
import { INITIAL_ACCOMPANIED_GROUPS } from '../data/groupData';
import {
  INITIAL_KNOWLEDGE_PRODUCTS,
  INITIAL_MEDIA_COVERAGES,
  INITIAL_STORIES_OF_CHANGE,
} from '../data/publicationData';
import { INITIAL_PROJECT_LEARNINGS } from '../data/learningData';
import { INITIAL_REPORTS } from '../data/reportData';
import { INITIAL_USERS } from '../data/userData';
import { INITIAL_ERROR_REPORTS } from '../data/errorData';

export type CollectionName =
  | 'projects'
  | 'beneficiaries'
  | 'attendances'
  | 'accompaniedGroups'
  | 'knowledgeProducts'
  | 'storiesOfChange'
  | 'mediaCoverages'
  | 'learnings'
  | 'reports'
  | 'appUsers'
  | 'errorReports';

export interface WorkspaceData {
  projects: Project[];
  beneficiaries: Beneficiary[];
  attendances: ActivityAttendance[];
  accompaniedGroups: AccompaniedGroup[];
  knowledgeProducts: KnowledgeProduct[];
  storiesOfChange: StoryOfChange[];
  mediaCoverages: MediaCoverage[];
  learnings: ProjectLearning[];
  reports: ReportItem[];
  users: UserAccount[];
  errorReports: ErrorReport[];
}

export const ADMIN_EMAIL = 'elvandri324@gmail.com';
const VALID_PROJECT_STATUSES = new Set(['Aktif', 'Selesai', 'Perencanaan', 'Masa Perpanjangan']);

interface KnownDocMeta {
  ownerUid: string;
  createdAt: Timestamp;
}

const knownDocMetaMap = new Map<string, KnownDocMeta>();

export function clearKnownDocMeta() {
  knownDocMetaMap.clear();
}

export function sanitizeFirestoreId(id: string): string {
  const cleaned = String(id || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '-');
  return (cleaned || `doc-${Date.now()}`).slice(0, 128);
}

function clampString(val: unknown, maxLen: number): string {
  const str = val === undefined || val === null ? '' : String(val);
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function optionalString(val: unknown, maxLen: number): string | undefined {
  if (val === undefined || val === null) return undefined;
  const str = String(val);
  if (str.length === 0) return undefined;
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && !(value instanceof Timestamp)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function sanitizeMovDocsForCloud(docs: unknown) {
  if (!Array.isArray(docs)) return [];
  return docs.map((d) => {
    if (!d || typeof d !== 'object') return {};
    const clone = stripUndefinedDeep({ ...(d as Record<string, unknown>) });
    if (typeof clone.fileData === 'string' && clone.fileData.length > 200000) {
      delete clone.fileData;
    }
    return clone;
  });
}

function sanitizeIndicatorsForCloud(inds: unknown, stripAllFileData: boolean) {
  if (!Array.isArray(inds)) return [];
  return inds.slice(0, 100).map((ind) => {
    if (!ind || typeof ind !== 'object') return {};
    const clone = stripUndefinedDeep({ ...(ind as Record<string, unknown>) });
    if (Array.isArray(clone.movDocuments)) {
      clone.movDocuments = stripAllFileData
        ? clone.movDocuments.map((d) => {
            if (!d || typeof d !== 'object') return {};
            const dc = { ...(d as Record<string, unknown>) };
            delete dc.fileData;
            return dc;
          })
        : sanitizeMovDocsForCloud(clone.movDocuments);
    }
    if (Array.isArray(clone.progressHistory)) {
      clone.progressHistory = clone.progressHistory.map((h) => {
        if (!h || typeof h !== 'object') return {};
        const hc = { ...(h as Record<string, unknown>) };
        if (Array.isArray(hc.movDocuments)) {
          hc.movDocuments = stripAllFileData
            ? hc.movDocuments.map((d) => {
                if (!d || typeof d !== 'object') return {};
                const dc = { ...(d as Record<string, unknown>) };
                delete dc.fileData;
                return dc;
              })
            : sanitizeMovDocsForCloud(hc.movDocuments);
        }
        return hc;
      });
    }
    return clone;
  });
}

function preparePayload(
  colName: CollectionName,
  rawItem: Record<string, unknown>,
  meta: { ownerUid: string; createdAt: unknown; updatedAt: unknown }
): Record<string, unknown> {
  const safeId = sanitizeFirestoreId(String(rawItem.id || `doc-${Date.now()}`));
  const today = new Date().toISOString().slice(0, 10);
  const baseMeta = {
    id: safeId,
    ownerUid: sanitizeFirestoreId(meta.ownerUid),
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
  };

  switch (colName) {
    case 'projects': {
      const p = rawItem as unknown as Project;
      const targetLocs = Array.isArray(p.targetLocations)
        ? p.targetLocations.map((x) => clampString(x, 200)).slice(0, 100)
        : [];
      const targetVills = Array.isArray(p.targetVillages)
        ? p.targetVillages.map((x) => clampString(x, 200)).slice(0, 200)
        : undefined;
      const safeStatus = VALID_PROJECT_STATUSES.has(p.status) ? p.status : 'Aktif';

      const buildProject = (stripAllMovData: boolean) => ({
        ...baseMeta,
        code: clampString(p.code || 'PROJ', 64),
        title: clampString(p.title || 'Proyek', 300),
        donor: clampString(p.donor, 200),
        partnerOrg: clampString(p.partnerOrg, 200),
        budgetTotal: Number(p.budgetTotal) || 0,
        budgetCurrency: clampString(p.budgetCurrency || 'IDR', 16),
        startDate: clampString(p.startDate, 32),
        endDate: clampString(p.endDate, 32),
        status: safeStatus,
        province: clampString(p.province, 120),
        targetLocations: targetLocs,
        ...(targetVills ? { targetVillages: targetVills } : {}),
        goalStatement: clampString(p.goalStatement, 2000),
        goalIndicators: sanitizeIndicatorsForCloud(p.goalIndicators, stripAllMovData),
        outcomes: (Array.isArray(p.outcomes) ? p.outcomes.slice(0, 100) : []).map((oc) =>
          stripUndefinedDeep({
            ...oc,
            indicators: sanitizeIndicatorsForCloud(oc.indicators, stripAllMovData),
            outputs: (Array.isArray(oc.outputs) ? oc.outputs : []).map((op) => ({
              ...op,
              indicators: sanitizeIndicatorsForCloud(op.indicators, stripAllMovData),
              activities: (Array.isArray(op.activities) ? op.activities : []).map((act) => ({
                ...act,
                indicators: sanitizeIndicatorsForCloud(act.indicators, stripAllMovData),
              })),
            })),
          })
        ),
        teamMembers: (Array.isArray(p.teamMembers) ? p.teamMembers.slice(0, 100) : []).map((tm) =>
          stripUndefinedDeep({ ...tm })
        ),
        recordCreatedAt: clampString(p.createdAt || today, 40),
      });

      const payload = buildProject(false);
      if (JSON.stringify(payload).length > 850000) {
        return buildProject(true);
      }
      return payload;
    }

    case 'beneficiaries': {
      const b = rawItem as unknown as Beneficiary;
      const out: Record<string, unknown> = {
        ...baseMeta,
        nikOrIdentifier: clampString(b.nikOrIdentifier, 80),
        fullName: clampString(b.fullName || 'Penerima Manfaat', 200),
        gender: b.gender === 'Perempuan' ? 'Perempuan' : 'Laki-laki',
        birthYear: Number(b.birthYear) || 1990,
        age: Number(b.age) || 30,
        ageGroup: clampString(b.ageGroup || '25-40', 16),
        hasDisability: Boolean(b.hasDisability),
        iplcStatus: clampString(b.iplcStatus || 'Bukan IPLC (Non-IPLC)', 80),
        province: clampString(b.province, 120),
        regency: clampString(b.regency, 120),
        village: clampString(b.village, 120),
        recordCreatedAt: clampString(b.createdAt || today, 40),
      };
      const optMap: [string, string | undefined, number][] = [
        ['disabilityType', b.disabilityType, 80],
        ['disabilityDifficultyLevel', b.disabilityDifficultyLevel, 80],
        ['disabilityBarrierNotes', b.disabilityBarrierNotes, 500],
        ['customIplcCommunityName', b.customIplcCommunityName, 150],
        ['targetGroup', b.targetGroup, 150],
        ['beneficiaryLevel', b.beneficiaryLevel, 40],
        ['levelName', b.levelName, 150],
        ['institutionOrAgency', b.institutionOrAgency, 200],
        ['district', b.district, 120],
        ['phone', b.phone, 40],
        ['occupation', b.occupation, 120],
        ['registeredProjectId', b.registeredProjectId, 128],
      ];
      for (const [key, val, max] of optMap) {
        const s = optionalString(val, max);
        if (s !== undefined) out[key] = s;
      }
      return out;
    }

    case 'attendances': {
      const a = rawItem as unknown as ActivityAttendance;
      const out: Record<string, unknown> = {
        ...baseMeta,
        activityId: clampString(a.activityId, 128),
        projectId: clampString(a.projectId, 128),
        beneficiaryId: clampString(a.beneficiaryId, 128),
        attendanceDate: clampString(a.attendanceDate || today, 40),
        attendanceStatus: clampString(a.attendanceStatus || 'Hadir Penuh', 40),
      };
      const role = optionalString(a.roleInActivity, 80);
      const notes = optionalString(a.notes, 1000);
      const verifiedBy = optionalString(a.verifiedBy, 120);
      if (role !== undefined) out.roleInActivity = role;
      if (notes !== undefined) out.notes = notes;
      if (verifiedBy !== undefined) out.verifiedBy = verifiedBy;
      return out;
    }

    case 'accompaniedGroups': {
      const g = rawItem as unknown as AccompaniedGroup;
      const out: Record<string, unknown> = {
        ...baseMeta,
        projectId: clampString(g.projectId, 128),
        code: clampString(g.code, 64),
        name: clampString(g.name || 'Kelompok', 200),
        type: clampString(g.type, 120),
        village: clampString(g.village, 120),
        regency: clampString(g.regency, 120),
        province: clampString(g.province, 120),
        status: clampString(g.status || 'Aktif', 40),
        members: (Array.isArray(g.members) ? g.members.slice(0, 200) : []).map((m) =>
          stripUndefinedDeep({ ...m })
        ),
        recordCreatedAt: clampString(g.createdAt || today, 40),
      };
      const optMap: [string, string | undefined, number][] = [
        ['customType', g.customType, 120],
        ['district', g.district, 120],
        ['establishmentDate', g.establishmentDate, 40],
        ['legalStatus', g.legalStatus, 120],
        ['legalDocumentNumber', g.legalDocumentNumber, 120],
        ['leaderName', g.leaderName, 150],
        ['leaderPhone', g.leaderPhone, 40],
        ['focusArea', g.focusArea, 300],
        ['notes', g.notes, 2000],
        ['recordUpdatedAt', g.updatedAt, 40],
      ];
      for (const [key, val, max] of optMap) {
        const s = optionalString(val, max);
        if (s !== undefined) out[key] = s;
      }
      return out;
    }

    case 'knowledgeProducts': {
      const k = rawItem as unknown as KnowledgeProduct;
      const out: Record<string, unknown> = {
        ...baseMeta,
        type: clampString(k.type, 120),
        title: clampString(k.title || 'Publikasi', 300),
        description: clampString(k.description, 3000),
        language: clampString(k.language || 'Indonesia', 80),
        publisherAuthor: clampString(k.publisherAuthor, 200),
        contributeToOutputOutcome: clampString(k.contributeToOutputOutcome, 300),
        linkDocument: clampString(k.linkDocument, 2000),
        recordCreatedAt: clampString(k.createdAt || today, 40),
      };
      const optMap: [string, string | undefined, number][] = [
        ['projectId', k.projectId, 128],
        ['fileFormat', k.fileFormat, 40],
        ['fileSize', k.fileSize, 40],
        ['releaseDate', k.releaseDate, 40],
        ['coverImageUrl', k.coverImageUrl, 400000],
        ['recordUpdatedAt', k.updatedAt, 40],
      ];
      for (const [key, val, max] of optMap) {
        const s = optionalString(val, max);
        if (s !== undefined) out[key] = s;
      }
      return out;
    }

    case 'storiesOfChange': {
      const s = rawItem as unknown as StoryOfChange;
      const out: Record<string, unknown> = {
        ...baseMeta,
        storyTitle: clampString(s.storyTitle || 'Cerita Perubahan', 300),
        storiesLocation: clampString(s.storiesLocation, 200),
        whoHasChanged: clampString(s.whoHasChanged, 300),
        highlightBefore: clampString(s.highlightBefore, 4000),
        highlightAfter: clampString(s.highlightAfter, 4000),
        importantQuotes: clampString(s.importantQuotes, 2000),
        noteFullStory: clampString(s.noteFullStory, 4000),
        dateRecorded: clampString(s.dateRecorded || today, 40),
        recordCreatedAt: clampString(s.createdAt || today, 40),
      };
      const optMap: [string, string | undefined, number][] = [
        ['projectId', s.projectId, 128],
        ['beneficiaryId', s.beneficiaryId, 128],
        ['categoryTheme', s.categoryTheme, 120],
        ['photoUrl', s.photoUrl, 400000],
        ['authorOrWriter', s.authorOrWriter, 200],
        ['recordUpdatedAt', s.updatedAt, 40],
      ];
      for (const [key, val, max] of optMap) {
        const str = optionalString(val, max);
        if (str !== undefined) out[key] = str;
      }
      return out;
    }

    case 'mediaCoverages': {
      const m = rawItem as unknown as MediaCoverage;
      const out: Record<string, unknown> = {
        ...baseMeta,
        title: clampString(m.title || 'Liputan Media', 300),
        type: clampString(m.type, 120),
        platform: clampString(m.platform, 80),
        linkToPublication: clampString(m.linkToPublication, 2000),
        releaseDate: clampString(m.releaseDate || today, 40),
        recordCreatedAt: clampString(m.createdAt || today, 40),
      };
      const optMap: [string, string | undefined, number][] = [
        ['projectId', m.projectId, 128],
        ['publisherMedia', m.publisherMedia, 200],
        ['summaryNotes', m.summaryNotes, 2000],
        ['recordUpdatedAt', m.updatedAt, 40],
      ];
      for (const [key, val, max] of optMap) {
        const str = optionalString(val, max);
        if (str !== undefined) out[key] = str;
      }
      return out;
    }

    case 'learnings': {
      const l = rawItem as unknown as ProjectLearning;
      const out: Record<string, unknown> = {
        ...baseMeta,
        title: clampString(l.title || 'Pembelajaran', 300),
        learningFocus: clampString(l.learningFocus, 120),
        keyLearning: clampString(l.keyLearning, 4000),
        whatWeDidDifferently: clampString(l.whatWeDidDifferently, 4000),
        nextPhaseConduct: clampString(l.nextPhaseConduct, 4000),
        internalCapacityAdvocacyComm: clampString(l.internalCapacityAdvocacyComm, 4000),
        whenToLearnImplement: clampString(l.whenToLearnImplement, 200),
        dateRecorded: clampString(l.dateRecorded || today, 40),
        recordCreatedAt: clampString(l.createdAt || today, 40),
      };
      const optMap: [string, string | undefined, number][] = [
        ['projectId', l.projectId, 128],
        ['customFocus', l.customFocus, 200],
        ['status', l.status, 60],
        ['recordedBy', l.recordedBy, 150],
        ['recordUpdatedAt', l.updatedAt, 40],
      ];
      for (const [key, val, max] of optMap) {
        const str = optionalString(val, max);
        if (str !== undefined) out[key] = str;
      }
      return out;
    }

    case 'reports': {
      const r = rawItem as unknown as ReportItem;
      const out: Record<string, unknown> = {
        ...baseMeta,
        projectId: clampString(r.projectId, 128),
        title: clampString(r.title || 'Laporan', 300),
        type: clampString(r.type, 60),
        period: clampString(r.period, 150),
        year: Number(r.year) || new Date().getFullYear(),
        submissionDeadline: clampString(r.submissionDeadline || today, 40),
        authorOrLead: clampString(r.authorOrLead, 200),
        status: clampString(r.status || 'Draft', 40),
        summaryHighlights: clampString(r.summaryHighlights, 5000),
        recordCreatedAt: clampString(r.createdAt || today, 40),
      };
      if (Array.isArray(r.keyAchievements)) {
        out.keyAchievements = r.keyAchievements.map((a) => clampString(a, 500)).slice(0, 50);
      }
      const optStrMap: [string, string | undefined, number][] = [
        ['submittedDate', r.submittedDate, 40],
        ['reviewerOrDonor', r.reviewerOrDonor, 200],
        ['challengesAndMitigation', r.challengesAndMitigation, 4000],
        ['fileUrl', r.fileUrl, 2000],
        ['fileName', r.fileName, 260],
        ['fileSize', r.fileSize, 40],
        ['fileData', r.fileData, 500000],
        ['fileType', r.fileType, 120],
        ['reviewNotes', r.reviewNotes, 2000],
        ['recordUpdatedAt', r.updatedAt, 40],
      ];
      for (const [key, val, max] of optStrMap) {
        const str = optionalString(val, max);
        if (str !== undefined) out[key] = str;
      }
      if (typeof r.targetBeneficiariesPeriod === 'number' && !isNaN(r.targetBeneficiariesPeriod)) {
        out.targetBeneficiariesPeriod = r.targetBeneficiariesPeriod;
      }
      if (typeof r.actualBeneficiariesPeriod === 'number' && !isNaN(r.actualBeneficiariesPeriod)) {
        out.actualBeneficiariesPeriod = r.actualBeneficiariesPeriod;
      }
      if (typeof r.budgetSpentPeriod === 'number' && !isNaN(r.budgetSpentPeriod)) {
        out.budgetSpentPeriod = r.budgetSpentPeriod;
      }
      if (typeof r.ratingOrScore === 'number' && !isNaN(r.ratingOrScore)) {
        out.ratingOrScore = r.ratingOrScore;
      }
      return out;
    }

    case 'appUsers': {
      const u = rawItem as unknown as UserAccount;
      const out: Record<string, unknown> = {
        ...baseMeta,
        username: clampString(u.username || 'user', 80),
        fullName: clampString(u.fullName || 'Pengguna', 200),
        email: clampString(u.email, 200),
        role: clampString(u.role || 'Viewer / Guest', 60),
        assignedProjectIds: Array.isArray(u.assignedProjectIds)
          ? u.assignedProjectIds.map((id) => clampString(id, 128)).slice(0, 100)
          : ['all'],
        status: clampString(u.status || 'Aktif', 30),
        recordCreatedAt: clampString(u.createdAt || today, 40),
      };
      const optMap: [string, string | undefined, number][] = [
        ['password', u.password, 200],
        ['phone', u.phone, 40],
        ['avatarUrl', u.avatarUrl, 500000],
        ['lastLogin', u.lastLogin, 60],
      ];
      for (const [key, val, max] of optMap) {
        const str = optionalString(val, max);
        if (str !== undefined) out[key] = str;
      }
      return out;
    }

    case 'errorReports': {
      const e = rawItem as unknown as ErrorReport;
      const out: Record<string, unknown> = {
        ...baseMeta,
        title: clampString(e.title || 'Laporan Kendala', 300),
        module: clampString(e.module || 'Sistem Umum', 100),
        severity: clampString(e.severity || 'Sedang (Medium)', 50),
        status: clampString(e.status || 'Baru (Open)', 50),
        description: clampString(e.description, 4000),
        reportedBy: clampString(e.reportedBy || 'Pengguna', 150),
        recordCreatedAt: clampString(e.createdAt || today, 40),
      };
      const optMap: [string, string | undefined, number][] = [
        ['stepsToReproduce', e.stepsToReproduce, 3000],
        ['expectedBehavior', e.expectedBehavior, 2000],
        ['actualBehavior', e.actualBehavior, 2000],
        ['screenshotUrl', e.screenshotUrl, 400000],
        ['systemInfo', e.systemInfo, 500],
        ['reporterEmail', e.reporterEmail, 200],
        ['assignedTo', e.assignedTo, 150],
        ['resolutionNotes', e.resolutionNotes, 3000],
        ['resolvedAt', e.resolvedAt, 40],
      ];
      for (const [key, val, max] of optMap) {
        const str = optionalString(val, max);
        if (str !== undefined) out[key] = str;
      }
      return out;
    }
  }
}

function mapFromFirestoreDoc<T>(colName: CollectionName, docId: string, data: Record<string, unknown>): T {
  const { ownerUid, createdAt, updatedAt, recordCreatedAt, recordUpdatedAt, ...rest } = data;

  if (typeof ownerUid === 'string' && createdAt instanceof Timestamp) {
    knownDocMetaMap.set(`${colName}/${docId}`, { ownerUid, createdAt });
  }

  const mapped: Record<string, unknown> = {
    ...rest,
    id: (rest.id as string) || docId,
  };

  if (colName !== 'attendances') {
    if (typeof recordCreatedAt === 'string') {
      mapped.createdAt = recordCreatedAt;
    } else if (createdAt instanceof Timestamp) {
      mapped.createdAt = createdAt.toDate().toISOString().slice(0, 10);
    }

    if (typeof recordUpdatedAt === 'string') {
      mapped.updatedAt = recordUpdatedAt;
    } else if (updatedAt instanceof Timestamp) {
      mapped.updatedAt = updatedAt.toDate().toISOString().slice(0, 10);
    }
  }

  return mapped as T;
}

export async function signInWithGoogleFirebase(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutFirebase(): Promise<void> {
  clearKnownDocMeta();
  await signOut(auth);
}

export function resolveUserSessionFromFirebase(
  user: User,
  appUsers: UserAccount[]
): { session: UserSession; disabledStatus?: string } {
  const emailLower = (user.email || '').trim().toLowerCase();
  const isPrimaryAdmin = emailLower === ADMIN_EMAIL;

  const matchedUser =
    appUsers.find((u) => u.email.trim().toLowerCase() === emailLower) ||
    (isPrimaryAdmin
      ? appUsers.find((u) => u.role === 'Super Admin')
      : undefined);

  if (matchedUser && !isPrimaryAdmin && (matchedUser.status === 'Nonaktif' || matchedUser.status === 'Terkunci')) {
    return {
      session: {
        id: matchedUser.id,
        username: matchedUser.username,
        name: matchedUser.fullName,
        email: matchedUser.email,
        role: matchedUser.role,
        assignedProjectIds: matchedUser.assignedProjectIds?.length ? matchedUser.assignedProjectIds : ['all'],
        avatarUrl: matchedUser.avatarUrl || user.photoURL || undefined,
        isLoggedIn: false,
      },
      disabledStatus: matchedUser.status,
    };
  }

  if (matchedUser) {
    return {
      session: {
        id: matchedUser.id,
        username: matchedUser.username,
        name: matchedUser.fullName,
        email: user.email || matchedUser.email,
        role: isPrimaryAdmin ? 'Super Admin' : matchedUser.role,
        assignedProjectIds:
          isPrimaryAdmin || !matchedUser.assignedProjectIds?.length
            ? ['all']
            : matchedUser.assignedProjectIds,
        avatarUrl: matchedUser.avatarUrl || user.photoURL || undefined,
        isLoggedIn: true,
      },
    };
  }

  const fallbackUsername = emailLower ? emailLower.split('@')[0].replace(/[^a-z0-9._-]/g, '') || 'user' : 'user';
  return {
    session: {
      id: user.uid,
      username: fallbackUsername,
      name: user.displayName || user.email || 'Administrator M&E',
      email: user.email || '',
      role: isPrimaryAdmin ? 'Super Admin' : 'Admin',
      assignedProjectIds: ['all'],
      avatarUrl: user.photoURL || undefined,
      isLoggedIn: true,
    },
  };
}

function buildCollectionQuery(colName: CollectionName, user: User) {
  const isTokenAdmin = user.email?.toLowerCase() === ADMIN_EMAIL;
  const maxItems =
    colName === 'attendances' || colName === 'beneficiaries'
      ? 10000
      : 1500;
  if (isTokenAdmin) {
    return query(collection(db, colName), limit(maxItems));
  }
  return query(collection(db, colName), where('ownerUid', '==', user.uid), limit(maxItems));
}

let seedInFlight: { uid: string; promise: Promise<void> } | null = null;

export async function ensureWorkspaceSeeded(user: User): Promise<void> {
  if (!user.emailVerified) return;

  if (seedInFlight && seedInFlight.uid === user.uid) {
    return seedInFlight.promise;
  }

  const run = (async () => {
    const isTokenAdmin = user.email?.toLowerCase() === ADMIN_EMAIL;
    const metaId = isTokenAdmin ? 'default' : sanitizeFirestoreId(user.uid);
    const metaRef = doc(db, 'workspaceMeta', metaId);
    try {
      const metaSnap = await getDoc(metaRef);
      if (metaSnap.exists() && metaSnap.data()?.seeded === true) {
        return;
      }

      const existingProjects = await getDocs(
        isTokenAdmin
          ? query(collection(db, 'projects'), limit(1))
          : query(collection(db, 'projects'), where('ownerUid', '==', user.uid), limit(1))
      );

      if (!existingProjects.empty) {
        await setDoc(metaRef, {
          id: metaId,
          ownerUid: user.uid,
          seeded: true,
          lastSyncedByEmail: clampString(user.email || '', 200),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      }

      const seedSets: { col: CollectionName; items: unknown[] }[] = [
        { col: 'projects', items: INITIAL_PROJECTS },
        { col: 'beneficiaries', items: INITIAL_BENEFICIARIES },
        { col: 'attendances', items: INITIAL_ATTENDANCES },
        { col: 'accompaniedGroups', items: INITIAL_ACCOMPANIED_GROUPS },
        { col: 'knowledgeProducts', items: INITIAL_KNOWLEDGE_PRODUCTS },
        { col: 'storiesOfChange', items: INITIAL_STORIES_OF_CHANGE },
        { col: 'mediaCoverages', items: INITIAL_MEDIA_COVERAGES },
        { col: 'learnings', items: INITIAL_PROJECT_LEARNINGS },
        { col: 'reports', items: INITIAL_REPORTS },
        { col: 'appUsers', items: INITIAL_USERS },
        { col: 'errorReports', items: INITIAL_ERROR_REPORTS },
      ];

      const allOps: { col: CollectionName; id: string; payload: Record<string, unknown> }[] = [];
      for (const set of seedSets) {
        for (const raw of set.items) {
          const obj = raw as Record<string, unknown>;
          const rawId = String(obj.id || `doc-${Date.now()}`);
          const safeId = sanitizeFirestoreId(isTokenAdmin ? rawId : `${user.uid.slice(0, 8)}-${rawId}`);
          allOps.push({
            col: set.col,
            id: safeId,
            payload: preparePayload(set.col, { ...obj, id: safeId }, {
              ownerUid: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          });
        }
      }

      for (let i = 0; i < allOps.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = allOps.slice(i, i + 400);
        for (const op of chunk) {
          batch.set(doc(db, op.col, op.id), op.payload);
        }
        await batch.commit();
      }

      await setDoc(metaRef, {
        id: metaId,
        ownerUid: user.uid,
        seeded: true,
        lastSyncedByEmail: clampString(user.email || '', 200),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `workspaceMeta/${metaId}`);
    }
  })().finally(() => {
    if (seedInFlight?.uid === user.uid) {
      seedInFlight = null;
    }
  });

  seedInFlight = { uid: user.uid, promise: run };
  return run;
}

export function subscribeWorkspaceCollections(
  user: User,
  handlers: {
    onProjects: (items: Project[]) => void;
    onBeneficiaries: (items: Beneficiary[]) => void;
    onAttendances: (items: ActivityAttendance[]) => void;
    onAccompaniedGroups: (items: AccompaniedGroup[]) => void;
    onKnowledgeProducts: (items: KnowledgeProduct[]) => void;
    onStoriesOfChange: (items: StoryOfChange[]) => void;
    onMediaCoverages: (items: MediaCoverage[]) => void;
    onLearnings: (items: ProjectLearning[]) => void;
    onReports: (items: ReportItem[]) => void;
    onUsers: (items: UserAccount[]) => void;
    onErrorReports: (items: ErrorReport[]) => void;
    onInitialReady: () => void;
  }
): () => void {
  const readySet = new Set<CollectionName>();
  let signaledReady = false;

  const markReady = (col: CollectionName) => {
    readySet.add(col);
    if (!signaledReady && readySet.size === 11) {
      signaledReady = true;
      handlers.onInitialReady();
    }
  };

  const subscribeCol = <T,>(col: CollectionName, setter: (items: T[]) => void) => {
    const q = buildCollectionQuery(col, user);
    return onSnapshot(
      q,
      (snapshot) => {
        const items = snapshot.docs.map((d) =>
          mapFromFirestoreDoc<T>(col, d.id, d.data() as Record<string, unknown>)
        );
        setter(items);
        markReady(col);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, col);
      }
    );
  };

  const unsubs = [
    subscribeCol<Project>('projects', handlers.onProjects),
    subscribeCol<Beneficiary>('beneficiaries', handlers.onBeneficiaries),
    subscribeCol<ActivityAttendance>('attendances', handlers.onAttendances),
    subscribeCol<AccompaniedGroup>('accompaniedGroups', handlers.onAccompaniedGroups),
    subscribeCol<KnowledgeProduct>('knowledgeProducts', handlers.onKnowledgeProducts),
    subscribeCol<StoryOfChange>('storiesOfChange', handlers.onStoriesOfChange),
    subscribeCol<MediaCoverage>('mediaCoverages', handlers.onMediaCoverages),
    subscribeCol<ProjectLearning>('learnings', handlers.onLearnings),
    subscribeCol<ReportItem>('reports', handlers.onReports),
    subscribeCol<UserAccount>('appUsers', handlers.onUsers),
    subscribeCol<ErrorReport>('errorReports', handlers.onErrorReports),
  ];

  return () => {
    unsubs.forEach((u) => u());
  };
}

async function resolveDocMeta(colName: CollectionName, safeId: string, uid: string) {
  const key = `${colName}/${safeId}`;
  let existingMeta = knownDocMetaMap.get(key);
  if (!existingMeta) {
    const snap = await getDoc(doc(db, colName, safeId));
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      if (typeof data.ownerUid === 'string' && data.createdAt instanceof Timestamp) {
        existingMeta = { ownerUid: data.ownerUid, createdAt: data.createdAt };
        knownDocMetaMap.set(key, existingMeta);
      }
    }
  }
  return existingMeta
    ? {
        ownerUid: existingMeta.ownerUid,
        createdAt: existingMeta.createdAt,
        updatedAt: serverTimestamp(),
      }
    : {
        ownerUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
}

export async function upsertDocToFirestore<T extends { id: string }>(
  colName: CollectionName,
  item: T
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const safeId = sanitizeFirestoreId(item.id);
  const docPath = `${colName}/${safeId}`;

  try {
    const meta = await resolveDocMeta(colName, safeId, user.uid);
    const payload = preparePayload(colName, item as unknown as Record<string, unknown>, meta);
    await setDoc(doc(db, colName, safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export interface BatchUpsertOptions {
  skipReadForNewIds?: boolean;
  onProgress?: (completed: number, total: number) => void;
}

export async function batchUpsertToFirestore<T extends { id: string }>(
  colName: CollectionName,
  items: T[],
  options?: BatchUpsertOptions
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || items.length === 0) return;

  try {
    const prepared: { safeId: string; payload: Record<string, unknown> }[] = [];
    const total = items.length;

    // Resolve document metadata in parallel chunks (or fast-path new records not in knownDocMetaMap)
    const META_CHUNK = 50;
    for (let i = 0; i < items.length; i += META_CHUNK) {
      const slice = items.slice(i, i + META_CHUNK);
      const metas = await Promise.all(
        slice.map(async (item) => {
          const safeId = sanitizeFirestoreId(item.id);
          const key = `${colName}/${safeId}`;
          const cachedMeta = knownDocMetaMap.get(key);
          if (cachedMeta) {
            return {
              safeId,
              meta: {
                ownerUid: cachedMeta.ownerUid,
                createdAt: cachedMeta.createdAt,
                updatedAt: serverTimestamp(),
              },
            };
          }
          if (options?.skipReadForNewIds) {
            return {
              safeId,
              meta: {
                ownerUid: user.uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              },
            };
          }
          const meta = await resolveDocMeta(colName, safeId, user.uid);
          return { safeId, meta };
        })
      );

      for (let j = 0; j < slice.length; j++) {
        const { safeId, meta } = metas[j];
        prepared.push({
          safeId,
          payload: preparePayload(colName, slice[j] as unknown as Record<string, unknown>, meta),
        });
      }
    }

    let committed = 0;
    for (let i = 0; i < prepared.length; i += 400) {
      const batch = writeBatch(db);
      const chunk = prepared.slice(i, i + 400);
      for (const entry of chunk) {
        batch.set(doc(db, colName, entry.safeId), entry.payload);
      }
      await batch.commit();
      committed += chunk.length;
      options?.onProgress?.(committed, total);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colName);
  }
}

export async function getBttWorkspaceImportedFlag(user: User): Promise<boolean> {
  if (!user.emailVerified) return true;
  const isTokenAdmin = user.email?.toLowerCase() === ADMIN_EMAIL;
  const metaId = sanitizeFirestoreId(isTokenAdmin ? 'default-btt' : `${user.uid}-btt`);
  try {
    const snap = await getDoc(doc(db, 'workspaceMeta', metaId));
    return snap.exists() && snap.data()?.seeded === true;
  } catch {
    return true;
  }
}

export async function markBttWorkspaceImportedFlag(user: User): Promise<void> {
  if (!user.emailVerified) return;
  const isTokenAdmin = user.email?.toLowerCase() === ADMIN_EMAIL;
  const metaId = sanitizeFirestoreId(isTokenAdmin ? 'default-btt' : `${user.uid}-btt`);
  const metaRef = doc(db, 'workspaceMeta', metaId);
  try {
    const existing = await getDoc(metaRef);
    if (existing.exists() && existing.data()?.seeded === true) return;
    await setDoc(metaRef, {
      id: metaId,
      ownerUid: user.uid,
      seeded: true,
      lastSyncedByEmail: clampString(user.email || '', 200),
      createdAt: existing.exists() ? existing.data()?.createdAt || serverTimestamp() : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaceMeta/${metaId}`);
  }
}

export async function deleteDocFromFirestore(colName: CollectionName, id: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const safeId = sanitizeFirestoreId(id);
  const docPath = `${colName}/${safeId}`;
  try {
    await deleteDoc(doc(db, colName, safeId));
    knownDocMetaMap.delete(docPath);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function batchDeleteFromFirestore(colName: CollectionName, ids: string[]): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || ids.length === 0) return;

  try {
    for (let i = 0; i < ids.length; i += 400) {
      const batch = writeBatch(db);
      const chunk = ids.slice(i, i + 400);
      for (const id of chunk) {
        const safeId = sanitizeFirestoreId(id);
        batch.delete(doc(db, colName, safeId));
        knownDocMetaMap.delete(`${colName}/${safeId}`);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, colName);
  }
}
