import { useState, useMemo, useRef, useEffect, DragEvent, ChangeEvent } from 'react';
import {
  Upload,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Calendar,
  Users,
  Layers,
  Search,
  Database,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  FolderPlus,
  Sparkles,
  X,
} from 'lucide-react';
import type { ActivityAttendance, Beneficiary, Project } from '../types';
import type { AdminTabType } from './AdminLayout';
import { useLanguage } from '../context/LanguageContext';
import {
  analyzeActivityBeneficiaryImport,
  bttRowsToRawRecords,
  BttCompactRow,
  buildProjectWithImportedActivities,
  downloadUnifiedImportTemplateCSV,
  downloadUnifiedImportTemplateXLSX,
  parseUnifiedImportFile,
} from '../utils/activityBeneficiaryImport';

export interface ImportCenterCommitParams {
  project: Project;
  newBeneficiaries: Beneficiary[];
  updatedBeneficiaries: Beneficiary[];
  newAttendances: ActivityAttendance[];
  onProgress?: (stage: string, completed: number, total: number) => void;
}

interface ImportCenterProps {
  projects: Project[];
  beneficiaries: Beneficiary[];
  attendances: ActivityAttendance[];
  selectedProjectId: string;
  isAdmin: boolean;
  bttAlreadySynced: boolean;
  bttAutoSyncing: boolean;
  onCommitUnifiedImport: (params: ImportCenterCommitParams) => Promise<void>;
  onNavigateTab: (tab: AdminTabType) => void;
  onMarkBttSynced?: () => Promise<void>;
  onClose?: () => void;
}

const ITEMS_PER_PAGE_ACTIVITIES = 25;
const ITEMS_PER_PAGE_BENEFICIARIES = 50;

export default function ImportCenter({
  projects,
  beneficiaries,
  attendances,
  selectedProjectId,
  isAdmin,
  bttAlreadySynced,
  bttAutoSyncing,
  onCommitUnifiedImport,
  onNavigateTab,
  onMarkBttSynced,
  onClose,
}: ImportCenterProps) {
  const { language } = useLanguage();
  const isId = language === 'id';

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Source data state
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [sourceType, setSourceType] = useState<'none' | 'file' | 'btt'>('none');
  const [rawRows, setRawRows] = useState<Record<string, any>[]>([]);
  const [isParsingSource, setIsParsingSource] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // Target project & options
  const defaultTargetProjectChoice = useMemo(() => {
    const plasmaMatch = projects.find((p) =>
      /plasma|btt|sampah|maluku/i.test(`${p.code} ${p.title} ${p.province}`)
    );
    if (plasmaMatch) return plasmaMatch.id;
    if (selectedProjectId && selectedProjectId !== 'all' && projects.some((p) => p.id === selectedProjectId)) {
      return selectedProjectId;
    }
    return projects[0]?.id || '__new_plasma_b__';
  }, [projects, selectedProjectId]);

  const [targetProjectChoice, setTargetProjectChoice] = useState<string>(defaultTargetProjectChoice);
  const [newProjectTitle, setNewProjectTitle] = useState<string>(
    'Proyek Plasma-B — Pengelolaan Sampah & Pemberdayaan Maluku Tengah'
  );
  const [targetOutputId, setTargetOutputId] = useState<string>('');
  const [defaultActivityDate, setDefaultActivityDate] = useState<string>('');
  const [activityDateOverrides, setActivityDateOverrides] = useState<Record<string, string>>({});
  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'update'>('skip');

  // Preview filters & pagination
  const [previewSubTab, setPreviewSubTab] = useState<'activities' | 'beneficiaries' | 'errors'>('activities');
  const [actSearch, setActSearch] = useState('');
  const [benSearch, setBenSearch] = useState('');
  const [actPage, setActPage] = useState(1);
  const [benPage, setBenPage] = useState(1);

  // Commit & inline feedback state
  const [isCommitting, setIsCommitting] = useState(false);
  const [commitProgress, setCommitProgress] = useState<{ stage: string; completed: number; total: number } | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [commitSuccessSummary, setCommitSuccessSummary] = useState<{
    projectTitle: string;
    newActivities: number;
    newBeneficiaries: number;
    updatedBeneficiaries: number;
    newAttendances: number;
    duplicatesAvoided: number;
  } | null>(null);

  useEffect(() => {
    if (
      targetProjectChoice !== '__new_plasma_b__' &&
      targetProjectChoice !== '__new_custom__' &&
      !projects.some((p) => p.id === targetProjectChoice)
    ) {
      setTargetProjectChoice(defaultTargetProjectChoice);
    }
  }, [projects, targetProjectChoice, defaultTargetProjectChoice]);

  const selectedExistingProject = useMemo(() => {
    if (targetProjectChoice === '__new_plasma_b__' || targetProjectChoice === '__new_custom__') return undefined;
    return projects.find((p) => p.id === targetProjectChoice);
  }, [projects, targetProjectChoice]);

  const availableOutputs = useMemo(() => {
    if (!selectedExistingProject) return [];
    const list: { id: string; label: string }[] = [];
    for (const oc of selectedExistingProject.outcomes || []) {
      for (const op of oc.outputs || []) {
        list.push({
          id: op.id,
          label: `${oc.code} › ${op.code}: ${op.title}`,
        });
      }
    }
    return list;
  }, [selectedExistingProject]);

  useEffect(() => {
    if (availableOutputs.length > 0) {
      if (!availableOutputs.some((o) => o.id === targetOutputId)) {
        setTargetOutputId(availableOutputs[0].id);
      }
    } else {
      setTargetOutputId('');
    }
  }, [availableOutputs, targetOutputId]);

  const resolvedTargetProjectId = useMemo(() => {
    if (targetProjectChoice === '__new_plasma_b__') return 'proj-plasma-b';
    if (targetProjectChoice === '__new_custom__') return `proj-imp-${Date.now().toString(36)}`;
    return targetProjectChoice;
  }, [targetProjectChoice]);

  // Run reconciliation engine
  const plan = useMemo(() => {
    if (rawRows.length === 0) return null;
    return analyzeActivityBeneficiaryImport(rawRows, projects, beneficiaries, attendances, {
      targetProjectId: resolvedTargetProjectId,
      targetProjectProvince: selectedExistingProject?.province || 'Maluku',
      targetProjectRegency: selectedExistingProject?.targetLocations?.[0] || 'Maluku Tengah',
      defaultActivityDate,
      activityDateOverrides,
      duplicateBeneficiaryStrategy: duplicateStrategy,
    });
  }, [
    rawRows,
    projects,
    beneficiaries,
    attendances,
    resolvedTargetProjectId,
    selectedExistingProject,
    defaultActivityDate,
    activityDateOverrides,
    duplicateStrategy,
  ]);

  const resetPreviewFilters = () => {
    setActSearch('');
    setBenSearch('');
    setActPage(1);
    setBenPage(1);
    setActivityDateOverrides({});
    setCommitSuccessSummary(null);
    setInlineError(null);
  };

  const handleLoadFile = async (file: File) => {
    setInlineError(null);
    setIsParsingSource(true);
    try {
      const rows = await parseUnifiedImportFile(file);
      if (rows.length === 0) {
        setInlineError(
          isId
            ? 'File yang diunggah kosong atau tidak memiliki baris data yang dapat dibaca.'
            : 'Uploaded file is empty or contains no readable data rows.'
        );
        setRawRows([]);
        setSourceType('none');
      } else {
        resetPreviewFilters();
        setRawRows(rows);
        setSourceLabel(file.name);
        setSourceType('file');
        setPreviewSubTab('activities');
      }
    } catch (err) {
      setInlineError(
        err instanceof Error
          ? err.message
          : isId
          ? 'Gagal membaca file Excel/CSV. Pastikan format kolom benar.'
          : 'Failed to read Excel/CSV file.'
      );
    } finally {
      setIsParsingSource(false);
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleLoadFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleLoadFile(file);
  };

  const handleLoadAttachedBtt = async () => {
    setInlineError(null);
    setIsParsingSource(true);
    try {
      const mod = await import('../data/bttDataset.json');
      const compactRows = (mod.default || mod) as BttCompactRow[];
      const converted = bttRowsToRawRecords(compactRows);
      resetPreviewFilters();
      setRawRows(converted);
      setSourceLabel('BTT.pdf (Dataset Terlampir — 4.440 baris, 118 kegiatan)');
      setSourceType('btt');
      setPreviewSubTab('activities');

      // Prefer matching Plasma-B/Maluku project or creating new Plasma-B project
      const plasmaMatch = projects.find((p) => /plasma|btt|sampah|maluku/i.test(`${p.code} ${p.title}`));
      setTargetProjectChoice(plasmaMatch ? plasmaMatch.id : '__new_plasma_b__');
    } catch (err) {
      setInlineError(
        err instanceof Error ? err.message : isId ? 'Gagal memuat dataset terlampir.' : 'Failed to load attached dataset.'
      );
    } finally {
      setIsParsingSource(false);
    }
  };

  // Filtered & paginated tables
  const filteredActivities = useMemo(() => {
    if (!plan) return [];
    const q = actSearch.trim().toLowerCase();
    if (!q) return plan.plannedActivities;
    return plan.plannedActivities.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.location.toLowerCase().includes(q) ||
        a.regency.toLowerCase().includes(q)
    );
  }, [plan, actSearch]);

  const actTotalPages = Math.max(1, Math.ceil(filteredActivities.length / ITEMS_PER_PAGE_ACTIVITIES));
  const safeActPage = Math.min(actPage, actTotalPages);
  const paginatedActivities = useMemo(() => {
    const start = (safeActPage - 1) * ITEMS_PER_PAGE_ACTIVITIES;
    return filteredActivities.slice(start, start + ITEMS_PER_PAGE_ACTIVITIES);
  }, [filteredActivities, safeActPage]);

  const filteredBeneficiaries = useMemo(() => {
    if (!plan) return [];
    const q = benSearch.trim().toLowerCase();
    if (!q) return plan.plannedBeneficiaries;
    return plan.plannedBeneficiaries.filter(
      (pb) =>
        pb.beneficiary.fullName.toLowerCase().includes(q) ||
        pb.beneficiary.village.toLowerCase().includes(q) ||
        pb.beneficiary.regency.toLowerCase().includes(q) ||
        (pb.beneficiary.institutionOrAgency || '').toLowerCase().includes(q)
    );
  }, [plan, benSearch]);

  const benTotalPages = Math.max(1, Math.ceil(filteredBeneficiaries.length / ITEMS_PER_PAGE_BENEFICIARIES));
  const safeBenPage = Math.min(benPage, benTotalPages);
  const paginatedBeneficiaries = useMemo(() => {
    const start = (safeBenPage - 1) * ITEMS_PER_PAGE_BENEFICIARIES;
    return filteredBeneficiaries.slice(start, start + ITEMS_PER_PAGE_BENEFICIARIES);
  }, [filteredBeneficiaries, safeBenPage]);

  const invalidRowsList = useMemo(() => {
    if (!plan) return [];
    return plan.parsedRows.filter((r) => r.validationErrors.length > 0);
  }, [plan]);

  const newBeneficiariesToSave = useMemo(() => {
    if (!plan) return [];
    return plan.plannedBeneficiaries.filter((b) => b.status === 'new').map((b) => b.beneficiary);
  }, [plan]);

  const updatedBeneficiariesToSave = useMemo(() => {
    if (!plan || duplicateStrategy !== 'update') return [];
    return plan.plannedBeneficiaries
      .filter((b) => b.status === 'matched_db')
      .map((b) => b.beneficiary);
  }, [plan, duplicateStrategy]);

  const hasChangesToCommit = useMemo(() => {
    if (!plan) return false;
    return (
      plan.summary.newActivitiesCount > 0 ||
      newBeneficiariesToSave.length > 0 ||
      updatedBeneficiariesToSave.length > 0 ||
      plan.plannedAttendances.length > 0
    );
  }, [plan, newBeneficiariesToSave.length, updatedBeneficiariesToSave.length]);

  const handleCommit = async () => {
    if (!plan || !isAdmin || !hasChangesToCommit || isCommitting) return;
    setInlineError(null);
    setIsCommitting(true);
    setCommitProgress({ stage: isId ? 'Menyiapkan proyek...' : 'Preparing project...', completed: 0, total: 1 });

    try {
      const builtProject = buildProjectWithImportedActivities(
        selectedExistingProject,
        resolvedTargetProjectId,
        targetOutputId || undefined,
        plan.plannedActivities,
        plan.plannedBeneficiaries,
        targetProjectChoice === '__new_plasma_b__' || targetProjectChoice === '__new_custom__'
          ? newProjectTitle.trim() || undefined
          : undefined
      );

      await onCommitUnifiedImport({
        project: builtProject,
        newBeneficiaries: newBeneficiariesToSave,
        updatedBeneficiaries: updatedBeneficiariesToSave,
        newAttendances: plan.plannedAttendances,
        onProgress: (stage, completed, total) => {
          setCommitProgress({ stage, completed, total });
        },
      });

      if (sourceType === 'btt' && onMarkBttSynced) {
        await onMarkBttSynced();
      }

      setCommitSuccessSummary({
        projectTitle: builtProject.title,
        newActivities: plan.summary.newActivitiesCount,
        newBeneficiaries: newBeneficiariesToSave.length,
        updatedBeneficiaries: updatedBeneficiariesToSave.length,
        newAttendances: plan.plannedAttendances.length,
        duplicatesAvoided:
          plan.summary.inFileRepeatOccurrencesMerged + plan.summary.duplicateAttendanceLinksAvoided,
      });
    } catch (err) {
      setInlineError(
        err instanceof Error
          ? err.message
          : isId
          ? 'Gagal menyimpan data import ke Cloud Firestore.'
          : 'Failed to save imported data to Cloud Firestore.'
      );
    } finally {
      setIsCommitting(false);
      setCommitProgress(null);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Page Header */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-orange-100 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-0.5 rounded-md bg-orange-100 text-orange-900 font-bold text-xs border border-orange-200 whitespace-nowrap">
              Anti Double-Counting Import
            </span>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              {isId ? 'Import Kegiatan & Penerima Manfaat' : 'Import Activities & Beneficiaries'}
            </h1>
          </div>
          <p className="text-xs text-slate-500 max-w-3xl">
            {isId
              ? 'Unggah file Excel/CSV presensi kegiatan atau daftar penerima manfaat kapan saja. Sistem otomatis menggabungkan individu yang sama lintas kegiatan dan menolak duplikasi presensi pada kegiatan yang sama.'
              : 'Upload activity attendance or beneficiary Excel/CSV spreadsheets anytime. Same individuals across activities are automatically deduplicated without double counting.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={downloadUnifiedImportTemplateXLSX}
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{isId ? 'Unduh Template Excel (.xlsx)' : 'Download Excel Template (.xlsx)'}</span>
          </button>

          <button
            type="button"
            onClick={downloadUnifiedImportTemplateCSV}
            className="px-3.5 py-2 bg-orange-50 hover:bg-orange-100 text-orange-900 border border-orange-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4 text-orange-600" />
            <span>{isId ? 'Template CSV' : 'CSV Template'}</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl border border-orange-200 bg-white hover:bg-orange-50 text-slate-500 hover:text-slate-800 transition shrink-0"
              aria-label={isId ? 'Tutup jendela import' : 'Close import window'}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Permission Guard Notice */}
      {!isAdmin && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-center gap-3 text-xs text-amber-900">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
          <p className="font-medium">
            {isId
              ? 'Akun Anda memiliki akses lihat saja (Viewer). Hubungi Admin / Staff M&E untuk menyimpan hasil import ke database Cloud.'
              : 'Your account has view-only permissions. Contact an Admin / M&E Officer to commit imports to the cloud database.'}
          </p>
        </div>
      )}

      {/* Source Selection Grid: Upload File + Attached BTT Dataset */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Upload Dropzone (7 cols) */}
        <div className="lg:col-span-7 bg-white rounded-2xl p-5 border border-orange-100 shadow-2xs flex flex-col justify-between space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition flex flex-col items-center justify-center gap-2.5 min-h-[170px] ${
              isDragging
                ? 'border-orange-500 bg-orange-50/70'
                : 'border-orange-200 bg-orange-50/20 hover:bg-orange-50/50 hover:border-orange-300'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileInputChange}
              className="hidden"
            />
            <div className="w-12 h-12 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center">
              {isParsingSource ? (
                <RefreshCw className="w-6 h-6 animate-spin" />
              ) : (
                <Upload className="w-6 h-6" />
              )}
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-900">
                {isParsingSource
                  ? isId
                    ? 'Memproses & menganalisis file...'
                    : 'Parsing & reconciling file...'
                  : isId
                  ? 'Klik atau seret file Excel / CSV ke sini'
                  : 'Click or drag Excel / CSV file here'}
              </p>
              <p className="text-xs text-slate-500">
                {isId
                  ? 'Mendukung .xlsx, .xls, .csv dengan kolom Name, Sex, Village, Activity, Activity Date, Location, IPLC, Disability, dll.'
                  : 'Supports .xlsx, .xls, .csv with Name, Sex, Village, Activity, Activity Date, Location, IPLC, Disability columns.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1">
            <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              {isId
                ? 'Kunci Unik Anti Double-Counting: Nama + Gender + Desa'
                : 'Unique Dedup Key: Full Name + Gender + Village'}
            </span>
            {sourceLabel && (
              <span className="text-[11px] font-semibold text-orange-800 bg-orange-50 border border-orange-200 px-2.5 py-1 rounded-lg truncate max-w-full">
                {isId ? 'Sumber aktif:' : 'Active source:'} {sourceLabel}
              </span>
            )}
          </div>
        </div>

        {/* Attached BTT Dataset Quick Card (5 cols) */}
        <div className="lg:col-span-5 bg-white rounded-2xl p-5 border border-orange-100 shadow-2xs flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-orange-800 bg-orange-100 px-2.5 py-0.5 rounded-md border border-orange-200 whitespace-nowrap">
                {isId ? 'Data Terlampir (BTT)' : 'Attached Dataset (BTT)'}
              </span>
              {bttAutoSyncing ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-700 bg-orange-50 px-2 py-0.5 rounded-md border border-orange-200 whitespace-nowrap">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  {isId ? 'Sinkronisasi...' : 'Syncing...'}
                </span>
              ) : bttAlreadySynced ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 whitespace-nowrap">
                  <CheckCircle2 className="w-3 h-3" />
                  {isId ? 'Tersimpan di Cloud' : 'Synced in Cloud'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200 whitespace-nowrap">
                  {isId ? 'Siap Diimport' : 'Ready to Import'}
                </span>
              )}
            </div>

            <h3 className="text-sm font-bold text-slate-900">
              BTT.pdf — Maluku Tengah & Sekitarnya
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isId
                ? 'Dataset berisi 4.440 baris daftar hadir lapangan. Hasil rekonsiliasi otomatis: 3.211 individu unik, 118 kegiatan unik, dan 4.415 presensi valid (menggabungkan 1.229 kemunculan berulang & menolak 25 entri ganda).'
                : 'Contains 4,440 field attendance rows. Reconciled into 3,211 unique individuals, 118 unique activities, and 4,415 valid attendances.'}
            </p>
          </div>

          <div className="pt-2 space-y-2">
            <button
              type="button"
              disabled={isParsingSource}
              onClick={() => void handleLoadAttachedBtt()}
              className="w-full py-2.5 px-4 bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-700 hover:to-amber-600 disabled:opacity-50 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-2 shadow-xs transition whitespace-nowrap"
            >
              <Database className="w-4 h-4 shrink-0" />
              <span>
                {bttAlreadySynced
                  ? isId
                    ? 'Pratinjau / Verifikasi Ulang Dataset BTT'
                    : 'Preview / Re-verify BTT Dataset'
                  : isId
                  ? 'Muat & Pratinjau Dataset BTT (4.440 Baris)'
                  : 'Load & Preview BTT Dataset (4,440 Rows)'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline Error Alert */}
      {inlineError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-rose-900">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-bold">{isId ? 'Terjadi Kendala Import' : 'Import Error'}</p>
            <p className="mt-0.5">{inlineError}</p>
          </div>
        </div>
      )}

      {/* Commit Success Banner */}
      {commitSuccessSummary && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-emerald-950">
              <h3 className="text-sm font-bold">
                {isId ? 'Import Berhasil Disimpan ke Database Cloud' : 'Import Successfully Saved to Cloud Database'}
              </h3>
              <p>
                {isId
                  ? `Proyek "${commitSuccessSummary.projectTitle}" diperbarui: +${commitSuccessSummary.newActivities} kegiatan baru, +${commitSuccessSummary.newBeneficiaries} penerima manfaat unik baru${
                      commitSuccessSummary.updatedBeneficiaries > 0
                        ? `, ${commitSuccessSummary.updatedBeneficiaries} profil diperbarui`
                        : ''
                    }, +${commitSuccessSummary.newAttendances} presensi tercatat, dan ${commitSuccessSummary.duplicatesAvoided} potensi double-counting dihindari.`
                  : `Project "${commitSuccessSummary.projectTitle}" updated with ${commitSuccessSummary.newActivities} activities, ${commitSuccessSummary.newBeneficiaries} new unique beneficiaries, and ${commitSuccessSummary.newAttendances} attendances.`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('activities')}
              className="px-3.5 py-2 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>{isId ? 'Lihat Kegiatan' : 'View Activities'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('beneficiaries')}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5" />
              <span>{isId ? 'Lihat Penerima Manfaat' : 'View Beneficiaries'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Configuration & Reconciliation Section (Visible when rows are loaded) */}
      {plan && (
        <>
          {/* Configuration Bar */}
          <div className="bg-white rounded-2xl p-5 border border-orange-100 shadow-2xs space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-orange-100 pb-3">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-orange-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  {isId ? 'Pengaturan Tujuan Proyek & Rekonsiliasi' : 'Target Project & Reconciliation Settings'}
                </h2>
              </div>
              <span className="text-xs text-slate-500 font-medium tabular-nums">
                {plan.summary.totalRawRows.toLocaleString('id-ID')} {isId ? 'baris terbaca' : 'rows parsed'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Target Project */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isId ? 'Proyek Tujuan' : 'Target Project'}
                </label>
                <select
                  value={targetProjectChoice}
                  onChange={(e) => setTargetProjectChoice(e.target.value)}
                  className="w-full text-xs px-3 py-2 bg-orange-50/40 border border-orange-200 rounded-xl font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      [{p.code}] {p.title}
                    </option>
                  ))}
                  {!projects.some((p) => p.id === 'proj-plasma-b') && (
                    <option value="__new_plasma_b__">
                      + {isId ? 'Buat Proyek Baru: Proyek Plasma-B' : 'Create New: Plasma-B Project'}
                    </option>
                  )}
                  <option value="__new_custom__">
                    + {isId ? 'Buat Proyek Baru Lainnya' : 'Create Another New Project'}
                  </option>
                </select>
              </div>

              {/* Target Output OR New Project Title */}
              {selectedExistingProject ? (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isId ? 'Output Tujuan untuk Kegiatan Baru' : 'Target Output for New Activities'}
                  </label>
                  <select
                    value={targetOutputId}
                    onChange={(e) => setTargetOutputId(e.target.value)}
                    className="w-full text-xs px-3 py-2 bg-orange-50/40 border border-orange-200 rounded-xl font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                  >
                    {availableOutputs.length > 0 ? (
                      availableOutputs.map((op) => (
                        <option key={op.id} value={op.id}>
                          {op.label}
                        </option>
                      ))
                    ) : (
                      <option value="">
                        {isId ? 'Buat Output OP-1.1 otomatis' : 'Auto-create Output OP-1.1'}
                      </option>
                    )}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1">
                    <FolderPlus className="w-3.5 h-3.5 text-orange-600" />
                    <span>{isId ? 'Nama Proyek Baru' : 'New Project Name'}</span>
                  </label>
                  <input
                    type="text"
                    value={newProjectTitle}
                    onChange={(e) => setNewProjectTitle(e.target.value)}
                    className="w-full text-xs px-3 py-2 bg-white border border-orange-200 rounded-xl font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                    placeholder={isId ? 'Masukkan judul proyek baru...' : 'Enter new project title...'}
                  />
                </div>
              )}

              {/* Default Date for Missing/Masked Dates */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isId ? 'Tanggal Default Opsional (Jika Kosong / ###)' : 'Optional Fallback Date (If Missing / ###)'}
                </label>
                <input
                  type="date"
                  value={defaultActivityDate}
                  onChange={(e) => setDefaultActivityDate(e.target.value)}
                  className="w-full text-xs px-3 py-2 bg-orange-50/40 border border-orange-200 rounded-xl font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                />
              </div>

              {/* Duplicate Beneficiary Handling */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isId ? 'Jika Nama Sudah Ada di Database' : 'If Beneficiary Exists in DB'}
                </label>
                <select
                  value={duplicateStrategy}
                  onChange={(e) => setDuplicateStrategy(e.target.value as 'skip' | 'update')}
                  className="w-full text-xs px-3 py-2 bg-orange-50/40 border border-orange-200 rounded-xl font-medium text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                >
                  <option value="skip">
                    {isId ? 'Gunakan Data Existing (Hindari Duplikat)' : 'Keep Existing Profile (Skip)'}
                  </option>
                  <option value="update">
                    {isId ? 'Lengkapi Atribut Kosong (Update)' : 'Enrich Missing Profile Fields (Update)'}
                  </option>
                </select>
              </div>
            </div>
          </div>

          {/* 4 Reconciliation Summary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-4 border border-orange-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {isId ? 'Total Baris File' : 'Raw Rows'}
              </span>
              <p className="text-2xl font-bold text-slate-900 tabular-nums">
                {plan.summary.totalRawRows.toLocaleString('id-ID')}
              </p>
              <p className="text-xs text-slate-500 tabular-nums">
                {plan.summary.validRows.toLocaleString('id-ID')} {isId ? 'valid' : 'valid'}
                {plan.summary.invalidRows > 0 && (
                  <span className="text-rose-600 font-semibold ml-1.5">
                    • {plan.summary.invalidRows} {isId ? 'bermasalah' : 'invalid'}
                  </span>
                )}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-orange-100 shadow-2xs space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-orange-600">
                {isId ? 'Kegiatan Unik' : 'Unique Activities'}
              </span>
              <p className="text-2xl font-bold text-slate-900 tabular-nums">
                {plan.summary.uniqueActivitiesInFile.toLocaleString('id-ID')}
              </p>
              <p className="text-xs text-slate-500 tabular-nums">
                <strong className="text-emerald-700">+{plan.summary.newActivitiesCount}</strong> {isId ? 'baru' : 'new'} ·{' '}
                {plan.summary.matchedExistingActivitiesCount} {isId ? 'sudah ada' : 'matched'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-emerald-200 shadow-2xs space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                {isId ? 'Penerima Manfaat Unik' : 'Unique Beneficiaries'}
              </span>
              <p className="text-2xl font-bold text-slate-900 tabular-nums">
                {plan.summary.uniqueBeneficiariesInFile.toLocaleString('id-ID')}
              </p>
              <p className="text-xs text-slate-500 tabular-nums">
                <strong className="text-emerald-700">+{plan.summary.newBeneficiariesCount.toLocaleString('id-ID')}</strong>{' '}
                {isId ? 'baru' : 'new'} · {plan.summary.matchedExistingBeneficiariesCount.toLocaleString('id-ID')}{' '}
                {isId ? 'cocok DB' : 'in DB'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-amber-200 shadow-2xs space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                {isId ? 'Presensi Baru Siap Simpan' : 'New Attendances to Save'}
              </span>
              <p className="text-2xl font-bold text-slate-900 tabular-nums">
                {plan.summary.plannedAttendancesCount.toLocaleString('id-ID')}
              </p>
              <p className="text-xs text-amber-800 font-medium tabular-nums">
                {(plan.summary.inFileRepeatOccurrencesMerged + plan.summary.duplicateAttendanceLinksAvoided).toLocaleString(
                  'id-ID'
                )}{' '}
                {isId ? 'double-counting dihindari' : 'duplicates avoided'}
              </p>
            </div>
          </div>

          {/* Anti Double-Counting Breakdown Strip + Commit Button */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-orange-200 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="space-y-0.5 text-xs">
                <p className="font-bold text-slate-900">
                  {isId ? 'Verifikasi Anti Double-Counting Siap Dieksekusi' : 'Anti Double-Counting Verification Ready'}
                </p>
                <p className="text-slate-600 tabular-nums">
                  {isId
                    ? `${plan.summary.inFileRepeatOccurrencesMerged.toLocaleString('id-ID')} kemunculan individu berulang di beberapa kegiatan digabung menjadi 1 profil unik, dan ${plan.summary.duplicateAttendanceLinksAvoided.toLocaleString('id-ID')} presensi ganda pada kegiatan yang sama dilewati.`
                    : `${plan.summary.inFileRepeatOccurrencesMerged.toLocaleString('id-ID')} cross-activity repeat appearances merged into single profiles, and ${plan.summary.duplicateAttendanceLinksAvoided.toLocaleString('id-ID')} duplicate attendance entries skipped.`}
                </p>
                {plan.summary.activitiesWithMissingDateCount > 0 && (
                  <p className="text-[11px] text-amber-700 font-medium">
                    {isId
                      ? `Catatan: ${plan.summary.activitiesWithMissingDateCount} kegiatan memiliki tanggal terpotong (###) di PDF${defaultActivityDate ? ` — memakai tanggal default ${defaultActivityDate}` : ' — ditandai "Belum tertera" (dapat diisi per baris di bawah)'}.`
                      : `Note: ${plan.summary.activitiesWithMissingDateCount} activities had masked dates (###)${defaultActivityDate ? ` — using fallback ${defaultActivityDate}` : ' — marked "Not specified" unless filled below'}.`}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
              <button
                type="button"
                disabled={!isAdmin || !hasChangesToCommit || isCommitting}
                onClick={() => void handleCommit()}
                className="px-5 py-2.5 bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-700 hover:to-amber-600 disabled:opacity-45 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition whitespace-nowrap"
              >
                {isCommitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>{isId ? 'Menyimpan ke Cloud...' : 'Saving to Cloud...'}</span>
                  </>
                ) : (
                  <>
                    <span>{isId ? 'Simpan ke Database Cloud' : 'Commit to Cloud Database'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              {!hasChangesToCommit && !isCommitting && (
                <span className="text-[11px] text-emerald-700 font-semibold">
                  {isId
                    ? 'Seluruh kegiatan, penerima manfaat & presensi pada file ini sudah ada di Cloud.'
                    : 'All activities, beneficiaries & attendances from this file are already in Cloud.'}
                </span>
              )}
            </div>
          </div>

          {/* Live Commit Progress Bar */}
          {isCommitting && commitProgress && (
            <div className="bg-white rounded-2xl p-4 border border-orange-200 shadow-2xs space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>{commitProgress.stage}</span>
                <span className="tabular-nums text-orange-700">
                  {commitProgress.completed.toLocaleString('id-ID')} / {commitProgress.total.toLocaleString('id-ID')}
                </span>
              </div>
              <div className="w-full h-2.5 bg-orange-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-orange-600 to-amber-500 transition-all duration-200"
                  style={{
                    width: `${
                      commitProgress.total > 0
                        ? Math.min(100, Math.round((commitProgress.completed / commitProgress.total) * 100))
                        : 100
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Preview Sub-tabs */}
          <div className="bg-white rounded-2xl border border-orange-100 shadow-2xs overflow-hidden">
            <div className="p-4 border-b border-orange-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewSubTab('activities')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                    previewSubTab === 'activities'
                      ? 'bg-orange-600 text-white shadow-xs'
                      : 'bg-orange-50/70 text-slate-700 hover:bg-orange-100'
                  }`}
                >
                  {isId ? 'Daftar Kegiatan' : 'Activities'} ({plan.plannedActivities.length})
                </button>

                <button
                  type="button"
                  onClick={() => setPreviewSubTab('beneficiaries')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                    previewSubTab === 'beneficiaries'
                      ? 'bg-orange-600 text-white shadow-xs'
                      : 'bg-orange-50/70 text-slate-700 hover:bg-orange-100'
                  }`}
                >
                  {isId ? 'Penerima Manfaat Unik' : 'Unique Beneficiaries'} (
                  {plan.plannedBeneficiaries.length.toLocaleString('id-ID')})
                </button>

                {invalidRowsList.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPreviewSubTab('errors')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                      previewSubTab === 'errors'
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                    }`}
                  >
                    {isId ? 'Baris Bermasalah' : 'Invalid Rows'} ({invalidRowsList.length})
                  </button>
                )}
              </div>

              {previewSubTab !== 'errors' && (
                <div className="relative w-full md:w-72">
                  <Search className="w-4 h-4 text-orange-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={previewSubTab === 'activities' ? actSearch : benSearch}
                    onChange={(e) => {
                      if (previewSubTab === 'activities') {
                        setActSearch(e.target.value);
                        setActPage(1);
                      } else {
                        setBenSearch(e.target.value);
                        setBenPage(1);
                      }
                    }}
                    placeholder={
                      previewSubTab === 'activities'
                        ? isId
                          ? 'Cari nama kegiatan / lokasi...'
                          : 'Search activity / location...'
                        : isId
                        ? 'Cari nama peserta / desa...'
                        : 'Search participant / village...'
                    }
                    className="w-full text-xs pl-9 pr-3 py-2 bg-orange-50/40 border border-orange-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                  />
                </div>
              )}
            </div>

            {/* SUBTAB 1: ACTIVITIES */}
            {previewSubTab === 'activities' && (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-orange-50/80 text-slate-700 font-bold border-b border-orange-100">
                        <th className="py-3 px-4">{isId ? 'Nama Kegiatan' : 'Activity Title'}</th>
                        <th className="py-3 px-3">{isId ? 'Tanggal (Dapat Diedit)' : 'Date (Editable)'}</th>
                        <th className="py-3 px-3">{isId ? 'Lokasi' : 'Location'}</th>
                        <th className="py-3 px-3 text-center">{isId ? 'Status' : 'Status'}</th>
                        <th className="py-3 px-3 text-right">{isId ? 'Peserta Unik' : 'Unique Participants'}</th>
                        <th className="py-3 px-4 text-right">{isId ? 'Presensi Baru' : 'New Attendances'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-orange-100/70">
                      {paginatedActivities.map((act) => (
                        <tr key={act.activityKey} className="hover:bg-orange-50/30 transition">
                          <td className="py-3 px-4 font-semibold text-slate-900 max-w-md">
                            <p className="line-clamp-2">{act.title}</p>
                            {act.duplicateAttendancesAvoided > 0 && (
                              <span className="inline-block mt-0.5 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                {act.duplicateAttendancesAvoided} {isId ? 'entri ganda diabaikan' : 'duplicates avoided'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="flex flex-col gap-1">
                              <input
                                type="date"
                                value={activityDateOverrides[act.activityKey] || act.startDate}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setActivityDateOverrides((prev) => ({
                                    ...prev,
                                    [act.activityKey]: val,
                                  }));
                                }}
                                className={`text-xs px-2 py-1 rounded-lg border tabular-nums focus:outline-hidden focus:ring-2 focus:ring-orange-500 ${
                                  act.hasMissingOriginalDate && !activityDateOverrides[act.activityKey]
                                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                                    : 'border-orange-200 bg-white text-slate-800'
                                }`}
                              />
                              {act.endDate && act.endDate !== act.startDate && !activityDateOverrides[act.activityKey] && (
                                <span className="text-[10px] text-slate-500 font-medium tabular-nums">
                                  s/d {act.endDate}
                                </span>
                              )}
                              {act.hasMissingOriginalDate && (
                                <span className="text-[10px] text-amber-700 font-medium">
                                  {isId
                                    ? defaultActivityDate
                                      ? 'Asli: ### (pakai default)'
                                      : 'Asli: ### (belum tertera)'
                                    : defaultActivityDate
                                    ? 'Orig: ### (fallback)'
                                    : 'Orig: ### (not specified)'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-slate-600 max-w-[200px]">
                            <div className="truncate font-medium text-slate-800" title={act.location}>
                              {act.location}
                            </div>
                            <div className="text-[10px] text-slate-400">{act.regency}</div>
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {act.status === 'new' ? (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px]">
                                {isId ? 'Baru' : 'New'}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 font-bold text-[11px]">
                                {isId ? 'Cocok Existing' : 'Matched'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-slate-800 tabular-nums">
                            {act.uniqueParticipantsCount.toLocaleString('id-ID')}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-orange-700 tabular-nums">
                            +{act.newAttendancesCount.toLocaleString('id-ID')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                {filteredActivities.length > ITEMS_PER_PAGE_ACTIVITIES && (
                  <div className="px-4 py-3 border-t border-orange-100 flex items-center justify-between text-xs text-slate-600 bg-orange-50/20">
                    <span className="tabular-nums">
                      {isId ? 'Halaman' : 'Page'} <strong>{safeActPage}</strong> / {actTotalPages} (
                      {filteredActivities.length} {isId ? 'kegiatan' : 'activities'})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeActPage <= 1}
                        onClick={() => setActPage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1.5 rounded-lg border border-orange-200 bg-white hover:bg-orange-50 disabled:opacity-40 flex items-center gap-1 font-semibold"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>{isId ? 'Sebelumnya' : 'Prev'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={safeActPage >= actTotalPages}
                        onClick={() => setActPage((p) => Math.min(actTotalPages, p + 1))}
                        className="px-2.5 py-1.5 rounded-lg border border-orange-200 bg-white hover:bg-orange-50 disabled:opacity-40 flex items-center gap-1 font-semibold"
                      >
                        <span>{isId ? 'Berikutnya' : 'Next'}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* SUBTAB 2: UNIQUE BENEFICIARIES */}
            {previewSubTab === 'beneficiaries' && (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-orange-50/80 text-slate-700 font-bold border-b border-orange-100">
                        <th className="py-3 px-4">{isId ? 'Nama Lengkap' : 'Full Name'}</th>
                        <th className="py-3 px-3">{isId ? 'Gender & Usia' : 'Gender & Age'}</th>
                        <th className="py-3 px-3">{isId ? 'Desa / Kecamatan / Kab' : 'Village / Sub-District'}</th>
                        <th className="py-3 px-3">{isId ? 'IPLC & Disabilitas' : 'IPLC & Disability'}</th>
                        <th className="py-3 px-3 text-center">{isId ? 'Status' : 'Status'}</th>
                        <th className="py-3 px-4 text-right">{isId ? 'Kegiatan Diikuti' : 'Activities'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-orange-100/70">
                      {paginatedBeneficiaries.map((pb) => {
                        const b = pb.beneficiary;
                        return (
                          <tr key={pb.beneficiaryKey} className="hover:bg-orange-50/30 transition">
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-900">{b.fullName}</div>
                              {b.institutionOrAgency && (
                                <div className="text-[10px] text-slate-500">{b.institutionOrAgency}</div>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                                  b.gender === 'Perempuan'
                                    ? 'bg-pink-100 text-pink-800'
                                    : 'bg-blue-100 text-blue-800'
                                }`}
                              >
                                {b.gender}
                              </span>
                              <span className="ml-1.5 text-[11px] text-slate-600 tabular-nums">{b.ageGroup}</span>
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-semibold text-slate-800">{b.village}</div>
                              <div className="text-[10px] text-slate-400">
                                {b.district ? `${b.district}, ` : ''}
                                {b.regency}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  {b.iplcStatus === 'Masyarakat Adat (Indigenous Peoples)'
                                    ? 'Indigenous Peoples'
                                    : 'Local Communities'}
                                </span>
                                {b.hasDisability && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">
                                    Disabilitas
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              {pb.status === 'new' ? (
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px]">
                                  {isId ? 'Baru' : 'New'}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[11px]">
                                  {isId ? 'Cocok Database' : 'Existing DB'}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold tabular-nums ${
                                  pb.activitiesAttendedKeys.length > 1
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {pb.activitiesAttendedKeys.length}x {isId ? 'kegiatan' : 'activities'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                {filteredBeneficiaries.length > ITEMS_PER_PAGE_BENEFICIARIES && (
                  <div className="px-4 py-3 border-t border-orange-100 flex items-center justify-between text-xs text-slate-600 bg-orange-50/20">
                    <span className="tabular-nums">
                      {isId ? 'Halaman' : 'Page'} <strong>{safeBenPage}</strong> / {benTotalPages} (
                      {filteredBeneficiaries.length.toLocaleString('id-ID')}{' '}
                      {isId ? 'individu unik' : 'unique individuals'})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeBenPage <= 1}
                        onClick={() => setBenPage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1.5 rounded-lg border border-orange-200 bg-white hover:bg-orange-50 disabled:opacity-40 flex items-center gap-1 font-semibold"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>{isId ? 'Sebelumnya' : 'Prev'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={safeBenPage >= benTotalPages}
                        onClick={() => setBenPage((p) => Math.min(benTotalPages, p + 1))}
                        className="px-2.5 py-1.5 rounded-lg border border-orange-200 bg-white hover:bg-orange-50 disabled:opacity-40 flex items-center gap-1 font-semibold"
                      >
                        <span>{isId ? 'Berikutnya' : 'Next'}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* SUBTAB 3: INVALID ROWS */}
            {previewSubTab === 'errors' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-rose-50 text-rose-900 font-bold border-b border-rose-200">
                      <th className="py-3 px-4">{isId ? 'Baris' : 'Row'}</th>
                      <th className="py-3 px-3">{isId ? 'Nama' : 'Name'}</th>
                      <th className="py-3 px-3">{isId ? 'Kegiatan' : 'Activity'}</th>
                      <th className="py-3 px-4">{isId ? 'Catatan Validasi' : 'Validation Errors'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100">
                    {invalidRowsList.slice(0, 100).map((row) => (
                      <tr key={row.rowNumber}>
                        <td className="py-2.5 px-4 font-mono text-slate-600">#{row.rowNumber}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-800">{row.fullName || '-'}</td>
                        <td className="py-2.5 px-3 text-slate-700">{row.activityTitle || '-'}</td>
                        <td className="py-2.5 px-4 text-rose-700 font-medium">
                          {row.validationErrors.join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
