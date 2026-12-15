import * as XLSX from 'xlsx';
import type {
  Activity,
  ActivityAttendance,
  AgeGroup,
  Beneficiary,
  BeneficiaryLevel,
  DisabilityDifficultyLevel,
  DisabilityType,
  Gender,
  IPLCStatus,
  Output,
  Project,
  TargetGroup,
} from '../types';
import {
  getBeneficiaryIdentityKey,
  normalizeGender,
  normalizeText,
} from './beneficiaryDeduplication';
import { calculateAgeGroup } from '../services/meEngine';

export interface BttCompactRow {
  i: number;
  ar: string; // Age Range
  n: string; // Name
  s: 'Laki-laki' | 'Perempuan';
  d: string; // District (Kabupaten)
  v: string; // Village
  ip: string; // IPLC Status
  dis: boolean; // Disability
  tg: string; // Target Group
  lv: string; // Level of Beneficiaries
  act: string; // Activity
  loc: string; // Location
  ph?: string; // Contact
  sd?: string; // Sub-District
  org?: string; // Organization
  pos?: string; // Position
  dif?: string; // Levels of Difficulty
  dt?: string; // ISO date YYYY-MM-DD
  dtRaw?: string; // e.g. #############
  ag?: string; // Canonical BTT activity group ID (btt-001..btt-118)
  lg?: string; // Legacy date key for preserving existing Firestore activity IDs
}

export function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36).padStart(7, '0');
}

const INDONESIAN_MONTHS: Record<string, string> = {
  januari: '01',
  january: '01',
  jan: '01',
  februari: '02',
  february: '02',
  feb: '02',
  maret: '03',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  mei: '05',
  may: '05',
  juni: '06',
  june: '06',
  jun: '06',
  juli: '07',
  july: '07',
  jul: '07',
  agustus: '08',
  august: '08',
  agu: '08',
  aug: '08',
  september: '09',
  sep: '09',
  oktober: '10',
  october: '10',
  okt: '10',
  oct: '10',
  november: '11',
  nov: '11',
  desember: '12',
  december: '12',
  des: '12',
  dec: '12',
};

export function parseFlexibleDate(
  rawDate: unknown
): { isoDate: string; hasMissingOrMaskedDate: boolean } {
  if (rawDate === undefined || rawDate === null) {
    return { isoDate: '', hasMissingOrMaskedDate: true };
  }
  const str = String(rawDate).trim();
  if (!str || str === '-' || str.includes('#')) {
    return { isoDate: '', hasMissingOrMaskedDate: true };
  }

  // Already YYYY-MM-DD
  const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return { isoDate: `${y}-${m}-${d}`, hasMissingOrMaskedDate: false };
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyNum = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyNum) {
    const d = dmyNum[1].padStart(2, '0');
    const m = dmyNum[2].padStart(2, '0');
    const y = dmyNum[3];
    return { isoDate: `${y}-${m}-${d}`, hasMissingOrMaskedDate: false };
  }

  // DD Month YYYY (Indonesian or English)
  const dmyWord = str.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (dmyWord) {
    const d = dmyWord[1].padStart(2, '0');
    const mon = INDONESIAN_MONTHS[dmyWord[2].toLowerCase()];
    const y = dmyWord[3];
    if (mon) {
      return { isoDate: `${y}-${mon}-${d}`, hasMissingOrMaskedDate: false };
    }
  }

  // Excel serial number (e.g. 45834)
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const serial = Math.floor(Number(str));
    if (serial > 30000 && serial < 70000) {
      const utcDays = serial - 25569;
      const dt = new Date(utcDays * 86400 * 1000);
      if (!isNaN(dt.getTime())) {
        return {
          isoDate: dt.toISOString().slice(0, 10),
          hasMissingOrMaskedDate: false,
        };
      }
    }
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return {
      isoDate: parsed.toISOString().slice(0, 10),
      hasMissingOrMaskedDate: false,
    };
  }

  return { isoDate: '', hasMissingOrMaskedDate: true };
}

export function inferProvinceFromRegency(regency: string, fallbackProvince: string): string {
  const r = normalizeText(regency);
  if (
    r.includes('maluku tengah') ||
    r.includes('ambon') ||
    r.includes('seram') ||
    r.includes('buru') ||
    r.includes('saparua') ||
    r.includes('banda') ||
    r.includes('masohi') ||
    r.includes('tual')
  ) {
    return 'Maluku';
  }
  if (r.includes('belanda') || r.includes('netherlands')) {
    return 'Luar Negeri (Belanda)';
  }
  if (r.includes('landak') || r.includes('bengkayang') || r.includes('kapuas hulu') || r.includes('pontianak')) {
    return 'Kalimantan Barat';
  }
  return fallbackProvince || 'Maluku';
}

export function mapAgeRangeToGroupAndAge(rawAgeRange: unknown, rawAge?: unknown): {
  ageGroup: AgeGroup;
  age: number;
  birthYear: number;
} {
  const currentYear = new Date().getFullYear();
  let ageGroup: AgeGroup = '25-40';
  let age = 34;

  if (rawAgeRange !== undefined && rawAgeRange !== null && String(rawAgeRange).trim() !== '') {
    const s = String(rawAgeRange).toLowerCase().trim();
    if (s.includes('0-5') || s.includes('0 - 5') || s.includes('balita')) {
      ageGroup = '0-5';
      age = 3;
    } else if (s.includes('6-12') || s.includes('6 - 12') || s.includes('0-14') || s.includes('0 - 14') || s.includes('anak')) {
      ageGroup = '6-12';
      age = 10;
    } else if (s.includes('13-17') || s.includes('13 - 17') || s.includes('remaja')) {
      ageGroup = '13-17';
      age = 15;
    } else if (s.includes('18-24') || s.includes('18 - 24') || s.includes('15-24') || s.includes('15 - 24') || s.includes('pemuda') || s.includes('youth')) {
      ageGroup = '18-24';
      age = 20;
    } else if (s.includes('25-40') || s.includes('25 - 40') || s.includes('25-64') || s.includes('25 - 64')) {
      ageGroup = '25-40';
      age = 35;
    } else if (s.includes('41-64') || s.includes('41 - 64')) {
      ageGroup = '41-64';
      age = 50;
    } else if (s.includes('65') || s.includes('lansia') || s.includes('elderly')) {
      ageGroup = '65+';
      age = 68;
    }
  } else if (rawAge !== undefined && rawAge !== null && !isNaN(Number(rawAge)) && String(rawAge).trim() !== '') {
    age = Math.max(0, Math.min(120, Math.round(Number(rawAge))));
    ageGroup = calculateAgeGroup(age);
  }

  return {
    ageGroup,
    age,
    birthYear: currentYear - age,
  };
}

export function bttRowsToRawRecords(rows: BttCompactRow[]): Record<string, any>[] {
  return rows.map((r) => ({
    Index: r.i,
    'Age Range': r.ar,
    Name: r.n,
    Contact: r.ph || '',
    District: r.d,
    'Sub-District': r.sd || '',
    Village: r.v,
    Sex: r.s,
    Organization: r.org || '',
    Position: r.pos || '',
    'IPLC Status': r.ip,
    'Disability Status (Y/N)': r.dis ? 'Y' : 'N',
    'Levels of Difficulty': r.dif || '',
    'Target Group': r.tg,
    'Level of Beneficiaries': r.lv,
    Activity: r.act,
    'Activity Date': r.dt || r.dtRaw || '#############',
    Location: r.loc,
    ...(r.ag ? { __activityGroup: r.ag } : {}),
    ...(r.lg ? { __legacyDateKey: r.lg } : {}),
  }));
}

export interface ParsedUnifiedRow {
  rowNumber: number;
  // Beneficiary fields
  fullName: string;
  gender: Gender;
  village: string;
  district?: string;
  regency: string;
  province: string;
  age: number;
  birthYear: number;
  ageGroup: AgeGroup;
  nikOrIdentifier: string;
  hasDisability: boolean;
  disabilityType?: DisabilityType;
  disabilityDifficultyLevel?: DisabilityDifficultyLevel | string;
  disabilityBarrierNotes?: string;
  iplcStatus: IPLCStatus;
  customIplcCommunityName?: string;
  phone?: string;
  occupation?: string;
  targetGroup: TargetGroup;
  beneficiaryLevel: BeneficiaryLevel;
  levelName: string;
  institutionOrAgency?: string;

  // Activity & Attendance fields
  activityTitle: string;
  activityDate: string; // YYYY-MM-DD (resolved with fallback if masked)
  hasMissingOriginalDate: boolean;
  activityLocation: string;
  roleInActivity: NonNullable<ActivityAttendance['roleInActivity']>;
  attendanceNotes?: string;

  // Reconciliation keys & status
  beneficiaryKey: string;
  activityKey: string;
  beneficiaryStatus: 'new' | 'matched_db' | 'repeat_in_file' | 'invalid';
  attendanceStatus: 'new' | 'duplicate_db' | 'duplicate_in_file' | 'invalid';
  matchedExistingBeneficiaryId?: string;
  firstFileRowNumber?: number;
  validationErrors: string[];
}

export interface PlannedActivityImport {
  activityKey: string;
  title: string;
  startDate: string;
  endDate: string;
  hasMissingOriginalDate: boolean;
  location: string;
  regency: string;
  province: string;
  status: 'existing_matched' | 'new';
  targetActivityId: string;
  existingActivity?: Activity;
  rawRowCount: number;
  uniqueParticipantsCount: number;
  newAttendancesCount: number;
  duplicateAttendancesAvoided: number;
}

export interface PlannedBeneficiaryImport {
  beneficiaryKey: string;
  beneficiary: Beneficiary;
  status: 'new' | 'matched_db';
  existingBeneficiary?: Beneficiary;
  appearancesInFile: number;
  activitiesAttendedKeys: string[];
}

export interface UnifiedImportPlan {
  parsedRows: ParsedUnifiedRow[];
  plannedActivities: PlannedActivityImport[];
  plannedBeneficiaries: PlannedBeneficiaryImport[];
  plannedAttendances: ActivityAttendance[];
  summary: {
    totalRawRows: number;
    validRows: number;
    invalidRows: number;
    uniqueActivitiesInFile: number;
    newActivitiesCount: number;
    matchedExistingActivitiesCount: number;
    activitiesWithMissingDateCount: number;
    uniqueBeneficiariesInFile: number;
    newBeneficiariesCount: number;
    matchedExistingBeneficiariesCount: number;
    inFileRepeatOccurrencesMerged: number;
    plannedAttendancesCount: number;
    duplicateAttendanceLinksAvoided: number;
  };
}

function findField(rawRow: Record<string, any>, synonyms: string[]): any {
  const keys = Object.keys(rawRow);
  // First pass: exact normalized match
  for (const syn of synonyms) {
    const cleanSyn = syn.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const key of keys) {
      const cleanKey = key.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cleanKey === cleanSyn) {
        const val = rawRow[key];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          return val;
        }
      }
    }
  }
  // Second pass: substring match
  for (const syn of synonyms) {
    const cleanSyn = syn.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const key of keys) {
      const cleanKey = key.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cleanKey.includes(cleanSyn)) {
        const val = rawRow[key];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          return val;
        }
      }
    }
  }
  return undefined;
}

export interface UnifiedImportOptions {
  targetProjectId: string;
  targetProjectProvince?: string;
  targetProjectRegency?: string;
  defaultActivityDate?: string;
  activityDateOverrides?: Record<string, string>;
  duplicateBeneficiaryStrategy?: 'skip' | 'update';
}

export function analyzeActivityBeneficiaryImport(
  rawRows: Record<string, any>[],
  existingProjects: Project[],
  existingBeneficiaries: Beneficiary[],
  existingAttendances: ActivityAttendance[],
  options: UnifiedImportOptions
): UnifiedImportPlan {
  const defaultDate = options.defaultActivityDate ?? '';
  const defaultProv = options.targetProjectProvince || 'Maluku';
  const defaultReg = options.targetProjectRegency || 'Maluku Tengah';
  const duplicateStrategy = options.duplicateBeneficiaryStrategy || 'skip';

  // Index existing beneficiaries by strict composite key: FullName + Gender + Village
  const dbBenByKey = new Map<string, Beneficiary>();
  for (const b of existingBeneficiaries) {
    const key = getBeneficiaryIdentityKey(b.fullName, b.gender, b.village);
    if (!dbBenByKey.has(key)) {
      dbBenByKey.set(key, b);
    }
  }

  // Index existing activities in target project (if project exists)
  const targetProject = existingProjects.find((p) => p.id === options.targetProjectId);
  const existingActsById = new Map<string, Activity>();
  const existingActsByTitleDate = new Map<string, Activity>();
  const existingActsByTitleOnly = new Map<string, Activity>();
  const existingActsByTitleCount = new Map<string, number>();
  if (targetProject) {
    for (const oc of targetProject.outcomes || []) {
      for (const op of oc.outputs || []) {
        for (const act of op.activities || []) {
          existingActsById.set(act.id, act);
          const kTitleDate = `${normalizeText(act.title)}::${act.startDate}`;
          const kTitleOnly = normalizeText(act.title);
          if (!existingActsByTitleDate.has(kTitleDate)) existingActsByTitleDate.set(kTitleDate, act);
          if (!existingActsByTitleOnly.has(kTitleOnly)) existingActsByTitleOnly.set(kTitleOnly, act);
          existingActsByTitleCount.set(kTitleOnly, (existingActsByTitleCount.get(kTitleOnly) || 0) + 1);
        }
      }
    }
  }

  // Index existing attendance pairs (`activityId::beneficiaryId`)
  const existingAttPairSet = new Set<string>();
  for (const att of existingAttendances) {
    existingAttPairSet.add(`${att.activityId}::${att.beneficiaryId}`);
  }

  const parsedRows: ParsedUnifiedRow[] = [];
  const fileBenMap = new Map<
    string,
    {
      beneficiary: Beneficiary;
      firstRowNumber: number;
      status: 'new' | 'matched_db';
      existingBeneficiary?: Beneficiary;
      appearances: number;
      activityKeys: Set<string>;
    }
  >();

  const fileActMap = new Map<
    string,
    {
      activityKey: string;
      title: string;
      startDate: string;
      endDate: string;
      hasMissingOriginalDate: boolean;
      location: string;
      regency: string;
      province: string;
      status: 'existing_matched' | 'new';
      targetActivityId: string;
      existingActivity?: Activity;
      rawRowCount: number;
      participantBenKeys: Set<string>;
      newAttendancesCount: number;
      duplicateAttendancesAvoided: number;
    }
  >();

  const plannedAttendances: ActivityAttendance[] = [];
  const fileAttPairSet = new Set<string>();

  let invalidRows = 0;
  let inFileRepeatOccurrencesMerged = 0;
  let duplicateAttendanceLinksAvoided = 0;

  rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 2;
    const errors: string[] = [];

    const rawName = findField(raw, ['namalengkap', 'fullname', 'name', 'nama', 'peserta', 'beneficiaryname']);
    const fullName = rawName ? String(rawName).trim() : '';
    if (!fullName) errors.push('Nama lengkap wajib diisi');

    const rawSex = findField(raw, ['jeniskelamin', 'gender', 'sex', 'jk', 'kelamin']);
    const gender: Gender = normalizeGender(rawSex);

    const rawDistrict = findField(raw, ['kecamatan', 'subdistrict', 'kec']);
    const district =
      rawDistrict && String(rawDistrict).trim() !== '' && String(rawDistrict).trim() !== '-'
        ? String(rawDistrict).trim()
        : undefined;

    const rawRegency = findField(raw, ['kabupaten', 'kota', 'district', 'regency', 'kab']);
    const regency =
      rawRegency && String(rawRegency).trim() !== '' && String(rawRegency).trim() !== '-'
        ? String(rawRegency).trim()
        : defaultReg;

    const rawVillage = findField(raw, ['desa', 'kelurahan', 'village', 'alamat', 'address', 'kampung', 'negeri']);
    let village =
      rawVillage && String(rawVillage).trim() !== '' && String(rawVillage).trim() !== '-'
        ? String(rawVillage).trim()
        : '';
    if (!village) {
      village = district || regency || 'Desa Dampingan';
    }

    const rawProvince = findField(raw, ['provinsi', 'province', 'propinsi', 'prov']);
    const province = rawProvince
      ? String(rawProvince).trim()
      : inferProvinceFromRegency(regency, defaultProv);

    const rawAgeRange = findField(raw, ['agerange', 'rentangusia', 'rentangumur', 'agegroup', 'kelompokusia', 'kategoriusia']);
    const rawAge = findField(raw, ['usia', 'umur', 'age']);
    const { ageGroup, age, birthYear } = mapAgeRangeToGroupAndAge(rawAgeRange, rawAge);

    const rawDisability = findField(raw, [
      'disabilitystatusyn',
      'disabilitystatus',
      'statusdisabilitas',
      'penyandangdisabilitas',
      'hasdisability',
      'disabilitas',
      'difabel',
    ]);
    let hasDisability = false;
    if (rawDisability !== undefined) {
      const ds = String(rawDisability).toLowerCase().trim();
      hasDisability =
        ds === 'y' || ds === 'ya' || ds === 'yes' || ds === 'true' || ds === '1' || ds.includes('disabilitas');
    }

    const rawDifficulty = findField(raw, [
      'levelsofdifficulty',
      'levelofdifficulty',
      'tingkatkesulitan',
      'difficultylevel',
      'kesulitan',
    ]);
    let disabilityDifficultyLevel: DisabilityDifficultyLevel | undefined = undefined;
    if (hasDisability && rawDifficulty) {
      const df = String(rawDifficulty).toLowerCase().trim();
      if (df.includes('1') || df.includes('extremely')) disabilityDifficultyLevel = '1. Extremely difficult';
      else if (df.includes('2') || df.includes('very')) disabilityDifficultyLevel = '2. Very difficult';
      else if (df.includes('3') || df.includes('fairly')) disabilityDifficultyLevel = '3. Fairly difficult';
      else if (df.includes('4') || df.includes('slightly')) disabilityDifficultyLevel = '4. Slightly difficult';
      else if (df.includes('5') || df.includes('almost')) disabilityDifficultyLevel = '5. Almost no difficulty';
      else if (df.includes('6') || df.includes('no difficulty')) disabilityDifficultyLevel = '6. No difficulty';
      else disabilityDifficultyLevel = '3. Fairly difficult';
    } else if (hasDisability) {
      disabilityDifficultyLevel = '3. Fairly difficult';
    }

    const rawDisType = findField(raw, ['ragamdisabilitas', 'jenisdisabilitas', 'disabilitytype']);
    let disabilityType: DisabilityType | undefined = undefined;
    if (hasDisability) {
      if (rawDisType) {
        const dt = String(rawDisType).toLowerCase();
        if (dt.includes('netra') || dt.includes('lihat')) disabilityType = 'Netra / Penglihatan';
        else if (dt.includes('rungu') || dt.includes('dengar')) disabilityType = 'Rungu / Pendengaran';
        else if (dt.includes('wicara') || dt.includes('bicara')) disabilityType = 'Wicara / Komunikasi';
        else if (dt.includes('intelektual') || dt.includes('mental')) disabilityType = 'Intelektual / Mental / Psikososial';
        else if (dt.includes('ganda')) disabilityType = 'Ganda / Majemuk';
        else disabilityType = 'Fisik / Motorik / Mobilitas';
      } else {
        disabilityType = 'Lainnya';
      }
    }

    const rawBarrier = findField(raw, ['catatanhambatan', 'hambatan', 'barriernotes']);
    const disabilityBarrierNotes = rawBarrier ? String(rawBarrier).trim() : undefined;

    const rawIplc = findField(raw, ['iplcstatus', 'statusiplc', 'iplc', 'masyarakatadat']);
    let iplcStatus: IPLCStatus = 'Komunitas Lokal (Local Communities)';
    if (rawIplc !== undefined) {
      const ip = String(rawIplc).toLowerCase().trim();
      if (ip.includes('indigenous') || ip.includes('adat') || ip === 'ip') {
        iplcStatus = 'Masyarakat Adat (Indigenous Peoples)';
      } else if (ip.includes('non') || ip.includes('bukan')) {
        iplcStatus = 'Bukan IPLC (Non-IPLC)';
      } else {
        iplcStatus = 'Komunitas Lokal (Local Communities)';
      }
    }

    const rawCommunity = findField(raw, ['namasuku', 'komunitas', 'suku', 'communityname']);
    const customIplcCommunityName = rawCommunity ? String(rawCommunity).trim() : undefined;

    const rawPhone = findField(raw, ['contact', 'nohp', 'nomorhp', 'telepon', 'phone', 'whatsapp', 'wa']);
    const phone = rawPhone ? String(rawPhone).trim() : undefined;

    const rawOrg = findField(raw, ['organization', 'organisasi', 'instansi', 'lembaga', 'opd', 'institutionoragency']);
    const institutionOrAgency =
      rawOrg && String(rawOrg).trim() !== '-' ? String(rawOrg).trim() : undefined;

    const rawPos = findField(raw, ['position', 'jabatan', 'pekerjaan', 'occupation', 'profesi']);
    const occupation =
      rawPos && String(rawPos).trim() !== '-' ? String(rawPos).trim() : institutionOrAgency;

    const rawTg = findField(raw, ['targetgroup', 'kelompoktarget', 'targetkelompok']);
    let targetGroup: TargetGroup = 'Population of the project communities';
    if (rawTg) {
      const tg = String(rawTg).toLowerCase().trim();
      if (tg.includes('actor') || tg.includes('administration') || tg.includes('pemerintah') || tg.includes('dinas')) {
        targetGroup = 'Actors in the municipal, district and provincial administrations';
      } else if (tg.includes('intermediar') || tg.includes('ngo') || tg.includes('cso') || tg.includes('lsm')) {
        targetGroup = 'Intermediaries: NGOs / CSOs';
      } else if (tg.includes('other') || tg.includes('lain')) {
        targetGroup = 'Other';
      }
    }

    const rawBenLevel = findField(raw, ['levelofbeneficiaries', 'beneficiarylevel', 'levelbeneficiaries', 'tingkatwilayah']);
    const rawLevelName = findField(raw, ['levelname', 'namawilayah', 'namalevel']);
    const levelName = rawLevelName
      ? String(rawLevelName).trim()
      : rawBenLevel
      ? String(rawBenLevel).trim()
      : village;

    let beneficiaryLevel: BeneficiaryLevel = 'Desa';
    if (rawBenLevel) {
      const bl = String(rawBenLevel).toLowerCase().trim();
      if (bl.includes('national') || bl.includes('nasional')) beneficiaryLevel = 'Nasional';
      else if (bl.includes('prov')) beneficiaryLevel = 'Provinsi';
      else if (bl.includes('kab')) beneficiaryLevel = 'Kabupaten';
      else if (bl.includes('kec')) beneficiaryLevel = 'Kecamatan';
      else beneficiaryLevel = 'Desa';
    }

    // Activity fields
    const rawActTitle = findField(raw, ['activity', 'namakegiatan', 'kegiatan', 'activitytitle', 'judul']);
    const activityTitle = rawActTitle ? String(rawActTitle).trim() : '';
    if (!activityTitle) errors.push('Nama kegiatan wajib diisi');

    const rawActLoc = findField(raw, ['location', 'lokasikegiatan', 'tempat', 'lokasi']);
    const activityLocation = rawActLoc ? String(rawActLoc).trim() : village;

    const rawActDate = findField(raw, ['activitydate', 'tanggalkegiatan', 'tanggal', 'date', 'waktu']);
    const parsedDate = parseFlexibleDate(rawActDate);

    const rawActivityGroup = raw.__activityGroup ? String(raw.__activityGroup).trim() : '';
    const legacyDateKey = raw.__legacyDateKey ? String(raw.__legacyDateKey).trim() : '';
    const titleDateKey = `${normalizeText(activityTitle)}::${parsedDate.isoDate || 'nodate'}`;
    const baseActivityKey = rawActivityGroup ? `btt::${rawActivityGroup}` : titleDateKey;
    const overrideDate = options.activityDateOverrides?.[baseActivityKey];
    const resolvedDate = overrideDate || parsedDate.isoDate || defaultDate;

    const rawRole = findField(raw, ['roleinactivity', 'peran', 'role']);
    let roleInActivity: NonNullable<ActivityAttendance['roleInActivity']> = 'Peserta';
    if (rawRole) {
      const rr = String(rawRole).toLowerCase();
      if (rr.includes('narasumber')) roleInActivity = 'Narasumber';
      else if (rr.includes('fasilitator')) roleInActivity = 'Fasilitator';
      else if (rr.includes('bantuan')) roleInActivity = 'Penerima Bantuan Langsung';
      else if (rr.includes('relawan')) roleInActivity = 'Relawan';
    }

    const rawNotes = findField(raw, ['remark', 'catatan', 'notes', 'keterangan']);
    const attendanceNotes = rawNotes ? String(rawNotes).trim() : undefined;

    const beneficiaryKey = getBeneficiaryIdentityKey(fullName, gender, village);
    const rawNik = findField(raw, ['nik', 'nikoridentifier', 'noktp', 'idpeserta', 'identifier']);
    const nikOrIdentifier = rawNik
      ? String(rawNik).trim()
      : `IMP-${fnv1aHash(beneficiaryKey).toUpperCase()}`;

    if (errors.length > 0) {
      invalidRows++;
      parsedRows.push({
        rowNumber,
        fullName,
        gender,
        village,
        district,
        regency,
        province,
        age,
        birthYear,
        ageGroup,
        nikOrIdentifier,
        hasDisability,
        disabilityType,
        disabilityDifficultyLevel,
        disabilityBarrierNotes,
        iplcStatus,
        customIplcCommunityName,
        phone,
        occupation,
        targetGroup,
        beneficiaryLevel,
        levelName,
        institutionOrAgency,
        activityTitle,
        activityDate: resolvedDate,
        hasMissingOriginalDate: parsedDate.hasMissingOrMaskedDate,
        activityLocation,
        roleInActivity,
        attendanceNotes,
        beneficiaryKey,
        activityKey: baseActivityKey,
        beneficiaryStatus: 'invalid',
        attendanceStatus: 'invalid',
        validationErrors: errors,
      });
      return;
    }

    // 1. Resolve Activity uniquely by Group/Title + Date (preserving multi-day date ranges & existing IDs)
    let actEntry = fileActMap.get(baseActivityKey);
    if (!actEntry) {
      const normActTitle = normalizeText(activityTitle);
      const legacyIdCandidate = legacyDateKey
        ? `imp-act-${fnv1aHash(`${options.targetProjectId}::${normActTitle}::${legacyDateKey}`)}`
        : '';
      const legacyFallback20250701Id = `imp-act-${fnv1aHash(`${options.targetProjectId}::${normActTitle}::2025-07-01`)}`;
      const legacyNodateId = `imp-act-${fnv1aHash(`${options.targetProjectId}::${normActTitle}::nodate`)}`;
      const resolvedIdCandidate = `imp-act-${fnv1aHash(`${options.targetProjectId}::${normActTitle}::${resolvedDate || 'nodate'}`)}`;
      const groupIdCandidate = rawActivityGroup
        ? `imp-act-${fnv1aHash(`${options.targetProjectId}::btt::${rawActivityGroup}`)}`
        : '';

      const matchedById =
        (legacyIdCandidate ? existingActsById.get(legacyIdCandidate) : undefined) ||
        existingActsById.get(legacyFallback20250701Id) ||
        existingActsById.get(legacyNodateId) ||
        existingActsById.get(resolvedIdCandidate) ||
        (groupIdCandidate ? existingActsById.get(groupIdCandidate) : undefined);

      const matchedTitleDate = existingActsByTitleDate.get(`${normActTitle}::${resolvedDate}`);
      const matchedUniqueTitle =
        (existingActsByTitleCount.get(normActTitle) || 0) === 1
          ? existingActsByTitleOnly.get(normActTitle)
          : undefined;
      const matchedFallbackTitleDate =
        legacyDateKey === 'nodate'
          ? existingActsByTitleDate.get(`${normActTitle}::2025-07-01`) ||
            existingActsByTitleDate.get(`${normActTitle}::`)
          : undefined;

      const matchedActivity =
        matchedById ||
        matchedTitleDate ||
        matchedFallbackTitleDate ||
        matchedUniqueTitle ||
        (parsedDate.hasMissingOrMaskedDate ? existingActsByTitleOnly.get(normActTitle) : undefined);

      const deterministicActId = matchedActivity
        ? matchedActivity.id
        : legacyIdCandidate || `imp-act-${fnv1aHash(`${options.targetProjectId}::${baseActivityKey}`)}`;

      actEntry = {
        activityKey: baseActivityKey,
        title: activityTitle,
        startDate: resolvedDate,
        endDate: resolvedDate,
        hasMissingOriginalDate: parsedDate.hasMissingOrMaskedDate,
        location: activityLocation,
        regency,
        province,
        status: matchedActivity ? 'existing_matched' : 'new',
        targetActivityId: deterministicActId,
        existingActivity: matchedActivity,
        rawRowCount: 0,
        participantBenKeys: new Set<string>(),
        newAttendancesCount: 0,
        duplicateAttendancesAvoided: 0,
      };
      fileActMap.set(baseActivityKey, actEntry);
    } else {
      if (resolvedDate) {
        if (!actEntry.startDate || resolvedDate < actEntry.startDate) {
          actEntry.startDate = resolvedDate;
        }
        if (!actEntry.endDate || resolvedDate > actEntry.endDate) {
          actEntry.endDate = resolvedDate;
        }
      }
      if (!parsedDate.hasMissingOrMaskedDate) {
        actEntry.hasMissingOriginalDate = false;
      }
      if (
        activityLocation &&
        !actEntry.location.toLowerCase().includes(activityLocation.toLowerCase())
      ) {
        const combinedLoc = `${actEntry.location} / ${activityLocation}`;
        if (combinedLoc.length <= 180) {
          actEntry.location = combinedLoc;
        }
      }
    }
    actEntry.rawRowCount++;

    // 2. Resolve Beneficiary (strict zero double counting)
    let benEntry = fileBenMap.get(beneficiaryKey);
    let beneficiaryStatus: ParsedUnifiedRow['beneficiaryStatus'] = 'new';
    let firstFileRowNumber: number | undefined = undefined;
    let matchedExistingBenId: string | undefined = undefined;

    if (benEntry) {
      beneficiaryStatus = 'repeat_in_file';
      firstFileRowNumber = benEntry.firstRowNumber;
      matchedExistingBenId = benEntry.existingBeneficiary?.id;
      inFileRepeatOccurrencesMerged++;
      benEntry.appearances++;
      benEntry.activityKeys.add(baseActivityKey);

      // Enrich missing fields from later row if needed
      if (!benEntry.beneficiary.phone && phone) benEntry.beneficiary.phone = phone;
      if (!benEntry.beneficiary.institutionOrAgency && institutionOrAgency) {
        benEntry.beneficiary.institutionOrAgency = institutionOrAgency;
      }
      if (!benEntry.beneficiary.occupation && occupation) benEntry.beneficiary.occupation = occupation;
      if (!benEntry.beneficiary.hasDisability && hasDisability) {
        benEntry.beneficiary.hasDisability = true;
        benEntry.beneficiary.disabilityType = disabilityType;
        benEntry.beneficiary.disabilityDifficultyLevel = disabilityDifficultyLevel;
      }
      if (iplcStatus === 'Masyarakat Adat (Indigenous Peoples)') {
        benEntry.beneficiary.iplcStatus = iplcStatus;
      }
    } else {
      const existingBen = dbBenByKey.get(beneficiaryKey);
      if (existingBen) {
        beneficiaryStatus = 'matched_db';
        matchedExistingBenId = existingBen.id;
        const mergedBen: Beneficiary =
          duplicateStrategy === 'update'
            ? {
                ...existingBen,
                district: district || existingBen.district,
                phone: phone || existingBen.phone,
                occupation: occupation || existingBen.occupation,
                institutionOrAgency: institutionOrAgency || existingBen.institutionOrAgency,
                targetGroup: targetGroup || existingBen.targetGroup,
                beneficiaryLevel: beneficiaryLevel || existingBen.beneficiaryLevel,
                levelName: levelName || existingBen.levelName,
                hasDisability: existingBen.hasDisability || hasDisability,
                disabilityType: existingBen.disabilityType || disabilityType,
                disabilityDifficultyLevel: existingBen.disabilityDifficultyLevel || disabilityDifficultyLevel,
              }
            : existingBen;

        benEntry = {
          beneficiary: mergedBen,
          firstRowNumber: rowNumber,
          status: 'matched_db',
          existingBeneficiary: existingBen,
          appearances: 1,
          activityKeys: new Set([baseActivityKey]),
        };
      } else {
        const deterministicBenId = `imp-ben-${fnv1aHash(beneficiaryKey)}`;
        const newBen: Beneficiary = {
          id: deterministicBenId,
          nikOrIdentifier,
          fullName,
          gender,
          birthYear,
          age,
          ageGroup,
          hasDisability,
          ...(disabilityType ? { disabilityType } : {}),
          ...(disabilityDifficultyLevel ? { disabilityDifficultyLevel } : {}),
          ...(disabilityBarrierNotes ? { disabilityBarrierNotes } : {}),
          iplcStatus,
          ...(customIplcCommunityName ? { customIplcCommunityName } : {}),
          targetGroup,
          beneficiaryLevel,
          levelName,
          ...(institutionOrAgency ? { institutionOrAgency } : {}),
          province,
          regency,
          ...(district ? { district } : {}),
          village,
          ...(phone ? { phone } : {}),
          ...(occupation ? { occupation } : {}),
          registeredProjectId: options.targetProjectId,
          createdAt: resolvedDate || new Date().toISOString().slice(0, 10),
        };
        benEntry = {
          beneficiary: newBen,
          firstRowNumber: rowNumber,
          status: 'new',
          appearances: 1,
          activityKeys: new Set([baseActivityKey]),
        };
      }
      fileBenMap.set(beneficiaryKey, benEntry);
    }

    // 3. Resolve Attendance (`activityId::beneficiaryId` zero double counting inside same activity)
    const targetBenId = benEntry.beneficiary.id;
    const attPairKey = `${actEntry.targetActivityId}::${targetBenId}`;
    let attendanceStatus: ParsedUnifiedRow['attendanceStatus'] = 'new';

    if (existingAttPairSet.has(attPairKey)) {
      attendanceStatus = 'duplicate_db';
      duplicateAttendanceLinksAvoided++;
      actEntry.duplicateAttendancesAvoided++;
    } else if (fileAttPairSet.has(attPairKey)) {
      attendanceStatus = 'duplicate_in_file';
      duplicateAttendanceLinksAvoided++;
      actEntry.duplicateAttendancesAvoided++;
    } else {
      fileAttPairSet.add(attPairKey);
      actEntry.participantBenKeys.add(beneficiaryKey);
      actEntry.newAttendancesCount++;

      plannedAttendances.push({
        id: `imp-att-${fnv1aHash(attPairKey)}`,
        activityId: actEntry.targetActivityId,
        projectId: options.targetProjectId,
        beneficiaryId: targetBenId,
        attendanceDate: actEntry.startDate,
        roleInActivity,
        attendanceStatus: 'Hadir Penuh',
        ...(attendanceNotes ? { notes: attendanceNotes } : {}),
        verifiedBy: 'Import Engine (Zero Double Counting)',
      });
    }

    parsedRows.push({
      rowNumber,
      fullName,
      gender,
      village,
      district,
      regency,
      province,
      age,
      birthYear,
      ageGroup,
      nikOrIdentifier,
      hasDisability,
      disabilityType,
      disabilityDifficultyLevel,
      disabilityBarrierNotes,
      iplcStatus,
      customIplcCommunityName,
      phone,
      occupation,
      targetGroup,
      beneficiaryLevel,
      levelName,
      institutionOrAgency,
      activityTitle,
      activityDate: actEntry.startDate,
      hasMissingOriginalDate: parsedDate.hasMissingOrMaskedDate,
      activityLocation,
      roleInActivity,
      attendanceNotes,
      beneficiaryKey,
      activityKey: baseActivityKey,
      beneficiaryStatus,
      attendanceStatus,
      matchedExistingBeneficiaryId: matchedExistingBenId,
      firstFileRowNumber: firstFileRowNumber,
      validationErrors: errors,
    });
  });

  const plannedActivities: PlannedActivityImport[] = Array.from(fileActMap.values()).map((a) => ({
    activityKey: a.activityKey,
    title: a.title,
    startDate: a.startDate,
    endDate: a.endDate || a.startDate,
    hasMissingOriginalDate: a.hasMissingOriginalDate,
    location: a.location,
    regency: a.regency,
    province: a.province,
    status: a.status,
    targetActivityId: a.targetActivityId,
    existingActivity: a.existingActivity,
    rawRowCount: a.rawRowCount,
    uniqueParticipantsCount: a.participantBenKeys.size,
    newAttendancesCount: a.newAttendancesCount,
    duplicateAttendancesAvoided: a.duplicateAttendancesAvoided,
  }));

  const plannedBeneficiaries: PlannedBeneficiaryImport[] = Array.from(fileBenMap.entries()).map(
    ([beneficiaryKey, entry]) => ({
      beneficiaryKey,
      beneficiary: entry.beneficiary,
      status: entry.status,
      existingBeneficiary: entry.existingBeneficiary,
      appearancesInFile: entry.appearances,
      activitiesAttendedKeys: Array.from(entry.activityKeys),
    })
  );

  const newActivitiesCount = plannedActivities.filter((a) => a.status === 'new').length;
  const matchedExistingActivitiesCount = plannedActivities.filter((a) => a.status === 'existing_matched').length;
  const activitiesWithMissingDateCount = plannedActivities.filter((a) => a.hasMissingOriginalDate).length;

  const newBeneficiariesCount = plannedBeneficiaries.filter((b) => b.status === 'new').length;
  const matchedExistingBeneficiariesCount = plannedBeneficiaries.filter((b) => b.status === 'matched_db').length;

  return {
    parsedRows,
    plannedActivities,
    plannedBeneficiaries,
    plannedAttendances,
    summary: {
      totalRawRows: rawRows.length,
      validRows: rawRows.length - invalidRows,
      invalidRows,
      uniqueActivitiesInFile: plannedActivities.length,
      newActivitiesCount,
      matchedExistingActivitiesCount,
      activitiesWithMissingDateCount,
      uniqueBeneficiariesInFile: plannedBeneficiaries.length,
      newBeneficiariesCount,
      matchedExistingBeneficiariesCount,
      inFileRepeatOccurrencesMerged,
      plannedAttendancesCount: plannedAttendances.length,
      duplicateAttendanceLinksAvoided,
    },
  };
}

/**
 * Merges newly imported activities into an existing Project (under a chosen Output ID, or creates/uses default Output),
 * OR constructs a new Project if targetProject is undefined.
 */
export function buildProjectWithImportedActivities(
  targetProject: Project | undefined,
  targetProjectId: string,
  targetOutputId: string | undefined,
  plannedActivities: PlannedActivityImport[],
  plannedBeneficiaries: PlannedBeneficiaryImport[],
  customNewProjectTitle?: string
): Project {
  const newActsPlanned = plannedActivities.filter((a) => a.status === 'new');
  const today = new Date().toISOString().slice(0, 10);

  // Collect all unique villages & regencies from imported beneficiaries
  const villageSet = new Set<string>(targetProject?.targetVillages || []);
  const locationSet = new Set<string>(targetProject?.targetLocations || []);
  plannedBeneficiaries.forEach((pb) => {
    if (pb.beneficiary.village && pb.beneficiary.village !== '-') villageSet.add(pb.beneficiary.village);
    if (pb.beneficiary.regency && pb.beneficiary.regency !== '-') locationSet.add(pb.beneficiary.regency);
  });

  if (!targetProject) {
    const newOutputId = `op-${targetProjectId}-imp`;
    const activities: Activity[] = newActsPlanned.map((pa, idx) => ({
      id: pa.targetActivityId,
      outputId: newOutputId,
      code: `ACT-IMP.${idx + 1}`,
      title: pa.title,
      description: `Kegiatan hasil import dataset terpadu (${pa.uniqueParticipantsCount} peserta unik terverifikasi).`,
      location: pa.location,
      province: pa.province,
      regency: pa.regency,
      startDate: pa.startDate,
      endDate: pa.endDate || pa.startDate,
      budgetAllocated: 0,
      budgetSpent: 0,
      status: 'Selesai',
      leadPerson: 'Tim Program & M&E',
      indicators: [],
      createdAt: pa.startDate || today,
    }));

    const output: Output = {
      id: newOutputId,
      outcomeId: `oc-${targetProjectId}-1`,
      code: 'OP-1.1',
      title: 'Pelaksanaan Kegiatan Lapangan & Pendampingan Masyarakat',
      description: 'Daftar kegiatan program dan partisipasi penerima manfaat terdeduplikasi (Zero Double Counting).',
      targetDate: '2026-12-31',
      indicators: [],
      activities,
    };

    return {
      id: targetProjectId,
      code: 'PLASMA-B',
      title: customNewProjectTitle || 'Proyek Plasma-B — Pengelolaan Sampah & Pemberdayaan Maluku Tengah',
      donor: 'Program Kemitraan Pengelolaan Sampah Berkelanjutan',
      partnerOrg: 'Yayasan BINTARI & Pemerintah Kabupaten Maluku Tengah',
      budgetTotal: 0,
      budgetCurrency: 'IDR',
      startDate: '2025-06-01',
      endDate: '2026-12-31',
      status: 'Aktif',
      province: 'Maluku',
      targetLocations: Array.from(locationSet).slice(0, 100),
      targetVillages: Array.from(villageSet).slice(0, 200),
      goalStatement:
        'Penguatan tata kelola pengelolaan sampah berkelanjutan, edukasi perubahan perilaku (SBCC), dan pemberdayaan masyarakat di Maluku Tengah dengan pelacakan penerima manfaat bebas double-counting.',
      goalIndicators: [],
      outcomes: [
        {
          id: `oc-${targetProjectId}-1`,
          projectId: targetProjectId,
          code: 'OC-1',
          title: 'Peningkatan Kapasitas Kelembagaan, Layanan Sampah & Partisipasi Masyarakat',
          description: 'Outcome utama pelaksanaan kegiatan lapangan, sosialisasi sekolah, Pokja, OPS, dan survei SBCC.',
          indicators: [],
          outputs: [output],
        },
      ],
      teamMembers: [],
      createdAt: today,
    };
  }

  // Merge into existing Project
  if (newActsPlanned.length === 0) {
    return {
      ...targetProject,
      targetLocations: Array.from(locationSet).slice(0, 100),
      targetVillages: Array.from(villageSet).slice(0, 200),
    };
  }

  let outcomes = [...(targetProject.outcomes || [])];
  if (outcomes.length === 0) {
    const ocId = `oc-${targetProject.id}-imp`;
    const opId = `op-${targetProject.id}-imp`;
    outcomes = [
      {
        id: ocId,
        projectId: targetProject.id,
        code: 'OC-1',
        title: 'Outcome Pelaksanaan Kegiatan Lapangan',
        description: 'Outcome yang dibuat otomatis saat import data kegiatan.',
        indicators: [],
        outputs: [
          {
            id: opId,
            outcomeId: ocId,
            code: 'OP-1.1',
            title: 'Kegiatan & Partisipan Hasil Import',
            description: 'Output hasil import kegiatan dan penerima manfaat.',
            targetDate: targetProject.endDate || '2026-12-31',
            indicators: [],
            activities: [],
          },
        ],
      },
    ];
  }

  // Locate target Output ID (or fallback to first available Output in first Outcome)
  let resolvedOutputId = targetOutputId;
  if (!resolvedOutputId || !outcomes.some((oc) => oc.outputs.some((op) => op.id === resolvedOutputId))) {
    const firstWithOutput = outcomes.find((oc) => oc.outputs.length > 0);
    if (firstWithOutput) {
      resolvedOutputId = firstWithOutput.outputs[0].id;
    } else {
      const firstOc = outcomes[0];
      const createdOpId = `op-${targetProject.id}-imp`;
      outcomes[0] = {
        ...firstOc,
        outputs: [
          {
            id: createdOpId,
            outcomeId: firstOc.id,
            code: `OP-${outcomes.length}.1`,
            title: 'Kegiatan & Partisipan Hasil Import',
            description: 'Output hasil import kegiatan dan penerima manfaat.',
            targetDate: targetProject.endDate || '2026-12-31',
            indicators: [],
            activities: [],
          },
        ],
      };
      resolvedOutputId = createdOpId;
    }
  }

  // Count existing activities across project for sequential code numbering
  const existingActCount = outcomes.reduce(
    (sum, oc) => sum + oc.outputs.reduce((s2, op) => s2 + op.activities.length, 0),
    0
  );

  const builtNewActivities: Activity[] = newActsPlanned.map((pa, idx) => ({
    id: pa.targetActivityId,
    outputId: resolvedOutputId!,
    code: `ACT-IMP.${existingActCount + idx + 1}`,
    title: pa.title,
    description: `Kegiatan hasil import terpadu (${pa.uniqueParticipantsCount} peserta unik terverifikasi).`,
    location: pa.location,
    province: pa.province,
    regency: pa.regency,
    startDate: pa.startDate,
    endDate: pa.endDate || pa.startDate,
    budgetAllocated: 0,
    budgetSpent: 0,
    status: 'Selesai',
    leadPerson: 'Tim Program & M&E',
    indicators: [],
    createdAt: pa.startDate || today,
  }));

  const updatedOutcomes = outcomes.map((oc) => ({
    ...oc,
    outputs: oc.outputs.map((op) => {
      if (op.id !== resolvedOutputId) return op;
      const existingIds = new Set(op.activities.map((a) => a.id));
      const dedupedNew = builtNewActivities.filter((a) => !existingIds.has(a.id));
      return {
        ...op,
        activities: [...op.activities, ...dedupedNew],
      };
    }),
  }));

  return {
    ...targetProject,
    targetLocations: Array.from(locationSet).slice(0, 100),
    targetVillages: Array.from(villageSet).slice(0, 200),
    outcomes: updatedOutcomes,
  };
}

/**
 * Parses uploaded .xlsx / .xls / .csv file into raw record rows
 */
export async function parseUnifiedImportFile(file: File): Promise<Record<string, any>[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const jsonData = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, {
          defval: '',
          raw: false,
        });
        resolve(jsonData);
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = (err) => reject(err);
    reader.readAsArrayBuffer(file);
  });
}

export const SAMPLE_UNIFIED_IMPORT_ROWS = [
  {
    Name: 'Siti Rahmawati',
    Sex: 'Perempuan',
    'Age Range': '25-40 Tahun',
    District: 'Maluku Tengah',
    'Sub-District': 'Saparua Timur',
    Village: 'Mahu',
    Province: 'Maluku',
    Contact: '081234567890',
    Organization: 'OPS Tirta Lestari',
    Position: 'Ketua OPS',
    'IPLC Status': 'Local Communities',
    'Disability Status (Y/N)': 'N',
    'Levels of Difficulty': '',
    'Target Group': 'Population of the project communities',
    'Level of Beneficiaries': 'Mahu',
    Activity: 'Peluncuran Layanan Sampah Negeri Mahu',
    'Activity Date': '2026-04-16',
    Location: 'TPS Mahu',
    'Role in Activity': 'Peserta',
    Remark: 'Contoh peserta menghadiri kegiatan 1',
  },
  {
    Name: 'Siti Rahmawati',
    Sex: 'Perempuan',
    'Age Range': '25-40 Tahun',
    District: 'Maluku Tengah',
    'Sub-District': 'Saparua Timur',
    Village: 'Mahu',
    Province: 'Maluku',
    Contact: '081234567890',
    Organization: 'OPS Tirta Lestari',
    Position: 'Ketua OPS',
    'IPLC Status': 'Local Communities',
    'Disability Status (Y/N)': 'N',
    'Levels of Difficulty': '',
    'Target Group': 'Population of the project communities',
    'Level of Beneficiaries': 'Mahu',
    Activity: 'Bakti Bersih Lingkungan Negeri Mahu',
    'Activity Date': '2026-04-15',
    Location: 'Negeri Mahu',
    'Role in Activity': 'Fasilitator',
    Remark: 'Orang yang sama di 2 kegiatan (digabung otomatis menjadi 1 individu unik, 2 presensi)',
  },
  {
    Name: 'Hamja Ali',
    Sex: 'Laki-laki',
    'Age Range': '65+ Tahun',
    District: 'Maluku Tengah',
    'Sub-District': 'Banda',
    Village: 'Nusantara',
    Province: 'Maluku',
    Contact: '',
    Organization: 'Lembaga Adat Nusantara',
    Position: 'Ketua Adat',
    'IPLC Status': 'Indigenous Peoples',
    'Disability Status (Y/N)': 'Y',
    'Levels of Difficulty': '4. Slightly difficult',
    'Target Group': 'Population of the project communities',
    'Level of Beneficiaries': 'Nusantara',
    Activity: 'Kick-off Proyek di Kec. Banda',
    'Activity Date': '2025-07-03',
    Location: 'Aula Kecamatan Banda',
    'Role in Activity': 'Narasumber',
    Remark: 'Contoh penyandang disabilitas & masyarakat adat',
  },
];

export function downloadUnifiedImportTemplateXLSX() {
  const ws = XLSX.utils.json_to_sheet(SAMPLE_UNIFIED_IMPORT_ROWS);
  ws['!cols'] = [
    { wch: 24 }, // Name
    { wch: 14 }, // Sex
    { wch: 16 }, // Age Range
    { wch: 18 }, // District
    { wch: 18 }, // Sub-District
    { wch: 18 }, // Village
    { wch: 16 }, // Province
    { wch: 16 }, // Contact
    { wch: 24 }, // Organization
    { wch: 18 }, // Position
    { wch: 22 }, // IPLC Status
    { wch: 20 }, // Disability Status
    { wch: 22 }, // Levels of Difficulty
    { wch: 38 }, // Target Group
    { wch: 22 }, // Level of Beneficiaries
    { wch: 38 }, // Activity
    { wch: 14 }, // Activity Date
    { wch: 24 }, // Location
    { wch: 16 }, // Role
    { wch: 42 }, // Remark
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data Kegiatan & Penerima');

  const guide = [
    {
      'Panduan Import Kegiatan & Penerima Manfaat (Zero Double Counting)':
        '1. Satu baris merepresentasikan 1 kehadiran peserta pada 1 kegiatan (format datar seperti Excel presensi / BTT).',
    },
    {
      'Panduan Import Kegiatan & Penerima Manfaat (Zero Double Counting)':
        '2. Nama kolom mendukung format Bahasa Inggris (Name, Sex, Village, Activity, Activity Date, Location, dst.) maupun Bahasa Indonesia (Nama Lengkap, Jenis Kelamin, Desa, Nama Kegiatan, Tanggal Kegiatan, Lokasi).',
    },
    {
      'Panduan Import Kegiatan & Penerima Manfaat (Zero Double Counting)':
        '3. ANTI DOUBLE COUNTING PENERIMA MANFAAT: Sistem menggabungkan otomatis orang yang sama (Nama Lengkap + Jenis Kelamin + Desa identik) baik di dalam file maupun terhadap database Cloud yang sudah ada.',
    },
    {
      'Panduan Import Kegiatan & Penerima Manfaat (Zero Double Counting)':
        '4. ANTI DOUBLE COUNTING KEGIATAN & PRESENSI: Kegiatan dikelompokkan unik berdasarkan (Nama Kegiatan + Tanggal). Jika nama yang sama muncul 2x di kegiatan yang sama, presensi gandanya otomatis dibuang.',
    },
    {
      'Panduan Import Kegiatan & Penerima Manfaat (Zero Double Counting)':
        '5. Format Tanggal mendukung YYYY-MM-DD (2026-04-16), DD/MM/YYYY, atau tanggal Indonesia (16 April 2026).',
    },
    {
      'Panduan Import Kegiatan & Penerima Manfaat (Zero Double Counting)':
        '6. Sex / Jenis Kelamin: Laki-laki / M / Male atau Perempuan / F / Female.',
    },
    {
      'Panduan Import Kegiatan & Penerima Manfaat (Zero Double Counting)':
        '7. Disability Status: Y / Ya / N / Tidak. IPLC Status: Indigenous Peoples (Masyarakat Adat) / Local Communities (Komunitas Lokal) / Non-IPLC.',
    },
  ];
  const wsGuide = XLSX.utils.json_to_sheet(guide);
  wsGuide['!cols'] = [{ wch: 110 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Panduan Import');

  XLSX.writeFile(wb, `Template_Import_Kegiatan_dan_Penerima_Manfaat_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function downloadUnifiedImportTemplateCSV() {
  const headers = Object.keys(SAMPLE_UNIFIED_IMPORT_ROWS[0]);
  const rows = SAMPLE_UNIFIED_IMPORT_ROWS.map((r) =>
    headers.map((h) => `"${String((r as Record<string, string>)[h] || '').replace(/"/g, '""')}"`).join(',')
  );
  const csvContent = '\uFEFF' + [headers.map((h) => `"${h}"`).join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute(
    'download',
    `Template_Import_Kegiatan_dan_Penerima_Manfaat_${new Date().toISOString().slice(0, 10)}.csv`
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Merges any previously imported `imp-act-*` activities that share the exact same
 * normalized Title + startDate (e.g., when two slightly different location labels
 * existed for the same activity) and safely remaps their attendance records.
 */
export function reconcileDuplicateImportedActivities(
  projects: Project[],
  attendances: ActivityAttendance[]
): {
  changed: boolean;
  updatedProjects: Project[];
  changedProjects: Project[];
  nextAttendances: ActivityAttendance[];
  attIdsToDelete: string[];
  attRecordsToUpsert: ActivityAttendance[];
} {
  const remap = new Map<string, string>();
  const changedProjects: Project[] = [];

  const updatedProjects = projects.map((proj) => {
    const canonicalByKey = new Map<string, Activity>();
    const locPartsByCanonicalId = new Map<string, string[]>();
    const projectRemap = new Map<string, string>();

    for (const oc of proj.outcomes || []) {
      for (const op of oc.outputs || []) {
        for (const act of op.activities || []) {
          if (!act.id.startsWith('imp-act-')) continue;
          const key = `${normalizeText(act.title)}::${act.startDate}`;
          const existing = canonicalByKey.get(key);
          if (!existing) {
            canonicalByKey.set(key, act);
            locPartsByCanonicalId.set(act.id, act.location ? [act.location] : []);
          } else {
            projectRemap.set(act.id, existing.id);
            remap.set(act.id, existing.id);
            const parts = locPartsByCanonicalId.get(existing.id) || [];
            if (act.location && !parts.some((p) => p.toLowerCase() === act.location.toLowerCase())) {
              parts.push(act.location);
              locPartsByCanonicalId.set(existing.id, parts);
            }
          }
        }
      }
    }

    if (projectRemap.size === 0) return proj;

    let impCounter = 0;
    const nextOutcomes = (proj.outcomes || []).map((oc) => ({
      ...oc,
      outputs: (oc.outputs || []).map((op) => ({
        ...op,
        activities: (op.activities || [])
          .filter((act) => !projectRemap.has(act.id))
          .map((act) => {
            if (!act.id.startsWith('imp-act-')) return act;
            impCounter++;
            const locs = locPartsByCanonicalId.get(act.id) || [];
            const combinedLoc = locs.join(' / ');
            return {
              ...act,
              code: `ACT-IMP.${impCounter}`,
              location: combinedLoc.length > 0 && combinedLoc.length <= 180 ? combinedLoc : act.location,
            };
          }),
      })),
    }));

    const updatedProj: Project = { ...proj, outcomes: nextOutcomes };
    changedProjects.push(updatedProj);
    return updatedProj;
  });

  if (remap.size === 0) {
    return {
      changed: false,
      updatedProjects: projects,
      changedProjects: [],
      nextAttendances: attendances,
      attIdsToDelete: [],
      attRecordsToUpsert: [],
    };
  }

  const existingValidPairs = new Set<string>();
  for (const att of attendances) {
    if (!remap.has(att.activityId)) {
      existingValidPairs.add(`${att.activityId}::${att.beneficiaryId}`);
    }
  }

  const attIdsToDelete: string[] = [];
  const attRecordsToUpsert: ActivityAttendance[] = [];
  const nextAttendances: ActivityAttendance[] = [];

  for (const att of attendances) {
    const newActId = remap.get(att.activityId);
    if (!newActId) {
      nextAttendances.push(att);
      continue;
    }

    attIdsToDelete.push(att.id);
    const pairKey = `${newActId}::${att.beneficiaryId}`;
    if (!existingValidPairs.has(pairKey)) {
      existingValidPairs.add(pairKey);
      const remappedAtt: ActivityAttendance = {
        ...att,
        id: `imp-att-${fnv1aHash(pairKey)}`,
        activityId: newActId,
      };
      nextAttendances.push(remappedAtt);
      attRecordsToUpsert.push(remappedAtt);
    }
  }

  return {
    changed: true,
    updatedProjects,
    changedProjects,
    nextAttendances,
    attIdsToDelete,
    attRecordsToUpsert,
  };
}

/**
 * Reconciles imported BTT activities against the canonical 118 activities from `bttDataset.json`:
 * - Restores/updates exact `title`, `startDate`, `endDate` (including multi-day ranges), and `location`.
 * - Preserves existing `imp-act-*` activity IDs in Cloud Firestore so all 4,400+ attendance links stay intact.
 * - Clears legacy fabricated `'2025-07-01'` fallback on activities whose date is still `#############` in the PDF.
 */
export function reconcileBttActivityDates(
  projects: Project[],
  bttRows: BttCompactRow[]
): {
  changed: boolean;
  updatedProjects: Project[];
  changedProjects: Project[];
  clearedCount: number;
  restoredCount: number;
} {
  interface CanonicalBttGroup {
    ag: string;
    expectedCode: string;
    title: string;
    normTitle: string;
    startDate: string;
    endDate: string;
    allDates: string[];
    location: string;
    legacyKey: string;
  }

  const groupMap = new Map<string, CanonicalBttGroup>();
  const groupsByNormTitle = new Map<string, CanonicalBttGroup[]>();
  const titleCounts = new Map<string, number>();

  for (const r of bttRows) {
    const rawTitle = (r.act || '').trim();
    const normTitle = normalizeText(rawTitle);
    if (!normTitle) continue;
    const rawDt = r.dt || '';
    const groupKey = r.ag ? `ag::${r.ag}` : `${normTitle}::${rawDt || 'nodate'}`;
    let grp = groupMap.get(groupKey);
    if (!grp) {
      grp = {
        ag: r.ag || '',
        expectedCode: `ACT-IMP.${groupMap.size + 1}`,
        title: rawTitle,
        normTitle,
        startDate: rawDt,
        endDate: rawDt,
        allDates: rawDt ? [rawDt] : [],
        location: (r.loc || '').trim(),
        legacyKey: r.lg || rawDt || 'nodate',
      };
      groupMap.set(groupKey, grp);
      titleCounts.set(normTitle, (titleCounts.get(normTitle) || 0) + 1);
      const list = groupsByNormTitle.get(normTitle) || [];
      list.push(grp);
      groupsByNormTitle.set(normTitle, list);
    } else {
      if (rawDt) {
        if (!grp.allDates.includes(rawDt)) grp.allDates.push(rawDt);
        if (!grp.startDate || rawDt < grp.startDate) grp.startDate = rawDt;
        if (!grp.endDate || rawDt > grp.endDate) grp.endDate = rawDt;
      }
      const loc = (r.loc || '').trim();
      if (loc && !grp.location.toLowerCase().includes(loc.toLowerCase())) {
        const combined = grp.location ? `${grp.location} / ${loc}` : loc;
        if (combined.length <= 180) {
          grp.location = combined;
        }
      }
    }
  }

  const canonicalGroups = Array.from(groupMap.values());
  const changedProjects: Project[] = [];
  let clearedCount = 0;
  let restoredCount = 0;

  const updatedProjects = projects.map((proj) => {
    const expectedById = new Map<string, CanonicalBttGroup>();
    for (const g of canonicalGroups) {
      const candidateIds: string[] = [
        `imp-act-${fnv1aHash(`${proj.id}::${g.normTitle}::${g.legacyKey}`)}`,
        `imp-act-${fnv1aHash(`${proj.id}::${g.normTitle}::${g.startDate || 'nodate'}`)}`,
      ];

      if (g.legacyKey === 'nodate' || !g.legacyKey) {
        candidateIds.push(`imp-act-${fnv1aHash(`${proj.id}::${g.normTitle}::2025-07-01`)}`);
        candidateIds.push(`imp-act-${fnv1aHash(`${proj.id}::${g.normTitle}::nodate`)}`);
      }

      if (g.ag) {
        candidateIds.push(`imp-act-${fnv1aHash(`${proj.id}::btt::${g.ag}`)}`);
      }

      for (const dt of g.allDates) {
        candidateIds.push(`imp-act-${fnv1aHash(`${proj.id}::${g.normTitle}::${dt}`)}`);
      }

      if ((titleCounts.get(g.normTitle) || 0) === 1) {
        candidateIds.push(`imp-act-${fnv1aHash(`${proj.id}::${g.normTitle}::nodate`)}`);
        candidateIds.push(`imp-act-${fnv1aHash(`${proj.id}::${g.normTitle}::2025-07-01`)}`);
      }

      for (const cid of candidateIds) {
        if (!expectedById.has(cid)) {
          expectedById.set(cid, g);
        }
      }
    }

    const resolveFallbackExpected = (act: Activity): CanonicalBttGroup | undefined => {
      const isImportedBtt =
        act.id.startsWith('imp-act-') || /^ACT-IMP\.\d+$/i.test((act.code || '').trim());
      if (!isImportedBtt) return undefined;

      const normActTitle = normalizeText(act.title);
      const candidates = groupsByNormTitle.get(normActTitle);
      if (!candidates || candidates.length === 0) return undefined;
      if (candidates.length === 1) return candidates[0];

      const codeUpper = (act.code || '').trim().toUpperCase();
      const byCode = candidates.find((c) => c.expectedCode === codeUpper);
      if (byCode) return byCode;

      if (act.startDate) {
        const byDate = candidates.find((c) => c.allDates.includes(act.startDate));
        if (byDate) return byDate;
      }

      const normLoc = normalizeText(act.location);
      if (normLoc) {
        const byLoc = candidates.find((c) => normalizeText(c.location) === normLoc);
        if (byLoc) return byLoc;
      }

      if (!act.startDate || act.startDate === '2025-07-01') {
        const nodateCandidates = candidates.filter((c) => c.legacyKey === 'nodate');
        if (nodateCandidates.length === 1) return nodateCandidates[0];
      }

      return undefined;
    };

    let projectChanged = false;
    const nextOutcomes = (proj.outcomes || []).map((oc) => ({
      ...oc,
      outputs: (oc.outputs || []).map((op) => ({
        ...op,
        activities: (op.activities || []).map((act) => {
          const expected = expectedById.get(act.id) || resolveFallbackExpected(act);
          if (!expected) return act;

          let nextAct = act;
          let actUpdated = false;

          if (expected.title && act.title !== expected.title) {
            nextAct = { ...nextAct, title: expected.title };
            actUpdated = true;
          }

          if (expected.location && act.location !== expected.location) {
            nextAct = { ...nextAct, location: expected.location };
            actUpdated = true;
          }

          // Masked in BTT PDF (#############) and still holding legacy fabricated 2025-07-01 fallback
          if (!expected.startDate && act.startDate === '2025-07-01') {
            nextAct = { ...nextAct, startDate: '', endDate: '' };
            actUpdated = true;
            clearedCount++;
          } else if (
            expected.startDate &&
            (act.startDate !== expected.startDate || (act.endDate || '') !== expected.endDate)
          ) {
            nextAct = {
              ...nextAct,
              startDate: expected.startDate,
              endDate: expected.endDate,
            };
            actUpdated = true;
            restoredCount++;
          }

          if (actUpdated) {
            projectChanged = true;
          }
          return nextAct;
        }),
      })),
    }));

    if (!projectChanged) return proj;
    const updatedProj: Project = { ...proj, outcomes: nextOutcomes };
    changedProjects.push(updatedProj);
    return updatedProj;
  });

  return {
    changed: changedProjects.length > 0,
    updatedProjects,
    changedProjects,
    clearedCount,
    restoredCount,
  };
}

