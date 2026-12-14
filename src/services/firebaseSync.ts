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

export interface PublicPortalData {
  projects: Project[];
  beneficiaries: Beneficiary[];
  attendances: ActivityAttendance[];
  knowledgeProducts: KnowledgeProduct[];
  storiesOfChange: StoryOfChange[];
  mediaCoverages: MediaCoverage[];
  learnings: ProjectLearning[];
}

const ADMIN_EMAIL = 'elvandri324@gmail.com';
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

function sanitizePublicSnapshotPayload(data: PublicPortalData) {
  const safeProjects = (data.projects || []).slice(0, 50).map((p) =>
    stripUndefinedDeep({
      ...p,
      goalIndicators: sanitizeIndicatorsForCloud(p.goalIndicators, true),
      outcomes: (p.outcomes || []).map((oc) => ({
        ...oc,
        indicators: sanitizeIndicatorsForCloud(oc.indicators, true),
        outputs: (oc.outputs || []).map((op) => ({
          ...op,
          indicators: sanitizeIndicatorsForCloud(op.indicators, true),
          activities: (op.activities || []).map((act) => ({
            ...act,
            indicators: sanitizeIndicatorsForCloud(act.indicators, true),
          })),
        })),
      })),
      teamMembers: (p.teamMembers || []).map((tm) => ({
        id: tm.id,
        name: tm.name,
        role: tm.role,
        email: '',
        phone: '',
        ...(tm.assignedOutcomes ? { assignedOutcomes: tm.assignedOutcomes } : {}),
      })),
    })
  );

  const safeBeneficiaries = (data.beneficiaries || []).slice(0, 2000).map((b) =>
    stripUndefinedDeep({
      id: b.id,
      nikOrIdentifier: '-',
      fullName: 'Anonim',
      gender: b.gender,
      birthYear: b.birthYear,
      age: b.age,
      ageGroup: b.ageGroup,
      hasDisability: b.hasDisability,
      ...(b.disabilityType ? { disabilityType: b.disabilityType } : {}),
      ...(b.disabilityDifficultyLevel ? { disabilityDifficultyLevel: b.disabilityDifficultyLevel } : {}),
      iplcStatus: b.iplcStatus,
      ...(b.customIplcCommunityName ? { customIplcCommunityName: b.customIplcCommunityName } : {}),
      ...(b.targetGroup ? { targetGroup: b.targetGroup } : {}),
      ...(b.beneficiaryLevel ? { beneficiaryLevel: b.beneficiaryLevel } : {}),
      ...(b.levelName ? { levelName: b.levelName } : {}),
      ...(b.institutionOrAgency ? { institutionOrAgency: b.institutionOrAgency } : {}),
      province: b.province,
      regency: b.regency,
      ...(b.district ? { district: b.district } : {}),
      village: b.village,
      ...(b.registeredProjectId ? { registeredProjectId: b.registeredProjectId } : {}),
      createdAt: b.createdAt || '',
    })
  );

  const safeAttendances = (data.attendances || []).slice(0, 5000).map((a) => ({
    id: a.id,
    activityId: a.activityId,
    projectId: a.projectId,
    beneficiaryId: a.beneficiaryId,
    attendanceDate: a.attendanceDate,
    attendanceStatus: a.attendanceStatus,
  }));

  const safeProducts = (data.knowledgeProducts || []).slice(0, 300).map((k) => {
    const clone = stripUndefinedDeep({ ...k });
    if (clone.coverImageUrl && clone.coverImageUrl.startsWith('data:') && clone.coverImageUrl.length > 32000) {
      delete clone.coverImageUrl;
    }
    return clone;
  });

  const safeStories = (data.storiesOfChange || []).slice(0, 300).map((s) => {
    const clone = stripUndefinedDeep({ ...s });
    if (clone.photoUrl && clone.photoUrl.startsWith('data:') && clone.photoUrl.length > 32000) {
      delete clone.photoUrl;
    }
    return clone;
  });

  const safeMedia = (data.mediaCoverages || []).slice(0, 300).map((m) => stripUndefinedDeep({ ...m }));
  const safeLearnings = (data.learnings || []).slice(0, 300).map((l) => stripUndefinedDeep({ ...l }));

  return {
    projects: safeProjects,
    beneficiaries: safeBeneficiaries,
    attendances: safeAttendances,
    knowledgeProducts: safeProducts,
    storiesOfChange: safeStories,
    mediaCoverages: safeMedia,
    learnings: safeLearnings,
  };
}

export async function publishPublicSnapshot(data: PublicPortalData): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const docPath = 'publicPortal/snapshot';
  const ref = doc(db, 'publicPortal', 'snapshot');
  const sanitized = sanitizePublicSnapshotPayload(data);

  try {
    let existingMeta = knownDocMetaMap.get(docPath);
    if (!existingMeta) {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const d = snap.data() as Record<string, unknown>;
        if (typeof d.ownerUid === 'string' && d.createdAt instanceof Timestamp) {
          existingMeta = { ownerUid: d.ownerUid, createdAt: d.createdAt };
          knownDocMetaMap.set(docPath, existingMeta);
        }
      }
    }

    const payload = {
      id: 'snapshot',
      ownerUid: existingMeta ? existingMeta.ownerUid : user.uid,
      createdAt: existingMeta ? existingMeta.createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...sanitized,
    };

    if (JSON.stringify(payload).length > 900000) {
      payload.knowledgeProducts = payload.knowledgeProducts.map((k) => {
        const { coverImageUrl: _c, ...rest } = k;
        return rest;
      });
      payload.storiesOfChange = payload.storiesOfChange.map((s) => {
        const { photoUrl: _p, ...rest } = s;
        return rest;
      });
    }

    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export function subscribePublicPortalSnapshot(
  onData: (data: PublicPortalData | null, exists: boolean) => void
): () => void {
  const ref = doc(db, 'publicPortal', 'snapshot');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null, false);
        return;
      }
      const d = snap.data() as Record<string, unknown>;
      if (typeof d.ownerUid === 'string' && d.createdAt instanceof Timestamp) {
        knownDocMetaMap.set('publicPortal/snapshot', {
          ownerUid: d.ownerUid,
          createdAt: d.createdAt,
        });
      }
      onData(
        {
          projects: (d.projects as Project[]) || [],
          beneficiaries: (d.beneficiaries as Beneficiary[]) || [],
          attendances: (d.attendances as ActivityAttendance[]) || [],
          knowledgeProducts: (d.knowledgeProducts as KnowledgeProduct[]) || [],
          storiesOfChange: (d.storiesOfChange as StoryOfChange[]) || [],
          mediaCoverages: (d.mediaCoverages as MediaCoverage[]) || [],
          learnings: (d.learnings as ProjectLearning[]) || [],
        },
        true
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'publicPortal/snapshot');
    }
  );
}

function buildCollectionQuery(colName: CollectionName, user: User) {
  const isTokenAdmin = user.email?.toLowerCase() === ADMIN_EMAIL;
  const maxItems = colName === 'attendances' || colName === 'beneficiaries' ? 2000 : 500;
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
    const metaId = 'default';
    const metaRef = doc(db, 'workspaceMeta', metaId);
    try {
      const metaSnap = await getDoc(metaRef);
      if (metaSnap.exists() && metaSnap.data()?.seeded === true) {
        // If public snapshot is missing while workspace already exists, publish it from Firestore
        const publicSnap = await getDoc(doc(db, 'publicPortal', 'snapshot'));
        if (!publicSnap.exists()) {
          const [pSnap, bSnap, aSnap, kSnap, sSnap, mSnap, lSnap] = await Promise.all([
            getDocs(buildCollectionQuery('projects', user)),
            getDocs(buildCollectionQuery('beneficiaries', user)),
            getDocs(buildCollectionQuery('attendances', user)),
            getDocs(buildCollectionQuery('knowledgeProducts', user)),
            getDocs(buildCollectionQuery('storiesOfChange', user)),
            getDocs(buildCollectionQuery('mediaCoverages', user)),
            getDocs(buildCollectionQuery('learnings', user)),
          ]);
          await publishPublicSnapshot({
            projects: pSnap.docs.map((d) => mapFromFirestoreDoc<Project>('projects', d.id, d.data())),
            beneficiaries: bSnap.docs.map((d) => mapFromFirestoreDoc<Beneficiary>('beneficiaries', d.id, d.data())),
            attendances: aSnap.docs.map((d) => mapFromFirestoreDoc<ActivityAttendance>('attendances', d.id, d.data())),
            knowledgeProducts: kSnap.docs.map((d) => mapFromFirestoreDoc<KnowledgeProduct>('knowledgeProducts', d.id, d.data())),
            storiesOfChange: sSnap.docs.map((d) => mapFromFirestoreDoc<StoryOfChange>('storiesOfChange', d.id, d.data())),
            mediaCoverages: mSnap.docs.map((d) => mapFromFirestoreDoc<MediaCoverage>('mediaCoverages', d.id, d.data())),
            learnings: lSnap.docs.map((d) => mapFromFirestoreDoc<ProjectLearning>('learnings', d.id, d.data())),
          });
        }
        return;
      }

      const existingProjects = await getDocs(
        user.email?.toLowerCase() === ADMIN_EMAIL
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
        const publicSnap = await getDoc(doc(db, 'publicPortal', 'snapshot'));
        if (!publicSnap.exists()) {
          const [pSnap, bSnap, aSnap, kSnap, sSnap, mSnap, lSnap] = await Promise.all([
            getDocs(buildCollectionQuery('projects', user)),
            getDocs(buildCollectionQuery('beneficiaries', user)),
            getDocs(buildCollectionQuery('attendances', user)),
            getDocs(buildCollectionQuery('knowledgeProducts', user)),
            getDocs(buildCollectionQuery('storiesOfChange', user)),
            getDocs(buildCollectionQuery('mediaCoverages', user)),
            getDocs(buildCollectionQuery('learnings', user)),
          ]);
          await publishPublicSnapshot({
            projects: pSnap.docs.map((d) => mapFromFirestoreDoc<Project>('projects', d.id, d.data())),
            beneficiaries: bSnap.docs.map((d) => mapFromFirestoreDoc<Beneficiary>('beneficiaries', d.id, d.data())),
            attendances: aSnap.docs.map((d) => mapFromFirestoreDoc<ActivityAttendance>('attendances', d.id, d.data())),
            knowledgeProducts: kSnap.docs.map((d) => mapFromFirestoreDoc<KnowledgeProduct>('knowledgeProducts', d.id, d.data())),
            storiesOfChange: sSnap.docs.map((d) => mapFromFirestoreDoc<StoryOfChange>('storiesOfChange', d.id, d.data())),
            mediaCoverages: mSnap.docs.map((d) => mapFromFirestoreDoc<MediaCoverage>('mediaCoverages', d.id, d.data())),
            learnings: lSnap.docs.map((d) => mapFromFirestoreDoc<ProjectLearning>('learnings', d.id, d.data())),
          });
        }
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
          const safeId = sanitizeFirestoreId(String(obj.id || `doc-${Date.now()}`));
          allOps.push({
            col: set.col,
            id: safeId,
            payload: preparePayload(set.col, obj, {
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

      await publishPublicSnapshot({
        projects: INITIAL_PROJECTS,
        beneficiaries: INITIAL_BENEFICIARIES,
        attendances: INITIAL_ATTENDANCES,
        knowledgeProducts: INITIAL_KNOWLEDGE_PRODUCTS,
        storiesOfChange: INITIAL_STORIES_OF_CHANGE,
        mediaCoverages: INITIAL_MEDIA_COVERAGES,
        learnings: INITIAL_PROJECT_LEARNINGS,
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

export async function connectFirebaseAndFetchUsers(): Promise<{ user: User; users: UserAccount[] }> {
  const user = await signInWithGoogleFirebase();
  await ensureWorkspaceSeeded(user);
  try {
    const snap = await getDocs(buildCollectionQuery('appUsers', user));
    const users = snap.docs.map((d) => mapFromFirestoreDoc<UserAccount>('appUsers', d.id, d.data()));
    return { user, users };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'appUsers');
  }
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

export async function batchUpsertToFirestore<T extends { id: string }>(
  colName: CollectionName,
  items: T[]
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || items.length === 0) return;

  try {
    const prepared: { safeId: string; payload: Record<string, unknown> }[] = [];
    for (const item of items) {
      const safeId = sanitizeFirestoreId(item.id);
      const meta = await resolveDocMeta(colName, safeId, user.uid);
      prepared.push({
        safeId,
        payload: preparePayload(colName, item as unknown as Record<string, unknown>, meta),
      });
    }

    for (let i = 0; i < prepared.length; i += 400) {
      const batch = writeBatch(db);
      const chunk = prepared.slice(i, i + 400);
      for (const entry of chunk) {
        batch.set(doc(db, colName, entry.safeId), entry.payload);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colName);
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
