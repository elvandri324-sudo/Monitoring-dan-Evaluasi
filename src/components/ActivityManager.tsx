import { useState, useMemo, useEffect } from 'react';
import { 
  CalendarCheck2, 
  Plus, 
  Users, 
  Search, 
  AlertCircle, 
  CheckCircle2, 
  MapPin, 
  Calendar, 
  DollarSign, 
  UserCheck, 
  ShieldAlert, 
  Filter, 
  Layers, 
  ArrowRight, 
  Sparkles, 
  Edit2,
  Trash2,
  Upload,
  FileDown,
  Table2,
  LayoutList,
  ChevronDown,
  ChevronRight,
  Eye,
  X
} from 'lucide-react';
import { Project, Activity, Beneficiary, ActivityAttendance } from '../types';
import { getAllActivitiesFromProjects, calculateDisaggregations, EnrichedActivityItem } from '../services/meEngine';
import { useLanguage } from '../context/LanguageContext';
import { formatGender, formatIplcStatus, formatAgeGroup } from '../utils/bilingual';
import {
  exportSingleActivityToPDF,
  exportActivitiesByOutputToPDF,
  OutputActivityGroupForPdf
} from '../utils/exportActivityPdf';
import PaginationControls from './PaginationControls';

interface ActivityManagerProps {
  projects: Project[];
  beneficiaries: Beneficiary[];
  attendances: ActivityAttendance[];
  selectedProjectId: string;
  setSelectedProjectId: (id: string) => void;
  isAdmin: boolean;
  onAddAttendance: (attendance: Omit<ActivityAttendance, 'id'>) => void;
  onRemoveAttendance: (attendanceId: string) => void;
  onOpenNewActivityModal: () => void;
  onOpenEditActivityModal?: (activity: Activity, projectId: string, outputId: string) => void;
  onDeleteActivity?: (projectId: string, activityId: string) => void;
  onOpenNewBeneficiaryModal: () => void;
  onOpenImportCenter?: () => void;
}

export default function ActivityManager({
  projects,
  beneficiaries,
  attendances,
  selectedProjectId,
  setSelectedProjectId,
  isAdmin,
  onAddAttendance,
  onRemoveAttendance,
  onOpenNewActivityModal,
  onOpenEditActivityModal,
  onDeleteActivity,
  onOpenNewBeneficiaryModal,
  onOpenImportCenter
}: ActivityManagerProps) {
  const { language } = useLanguage();
  const isId = language === 'id';

  const [viewMode, setViewMode] = useState<'table' | 'detail'>('table');
  const [selectedActivityId, setSelectedActivityId] = useState<string>('');
  const [tableSearchQuery, setTableSearchQuery] = useState('');
  const [sidebarSearchQuery, setSidebarSearchQuery] = useState('');
  const [selectedOutputFilter, setSelectedOutputFilter] = useState<string>('all');
  const [selectedMonthFilter, setSelectedMonthFilter] = useState<string>('all');
  const [selectedDateFilter, setSelectedDateFilter] = useState<string>('');
  const [collapsedOutputIds, setCollapsedOutputIds] = useState<Record<string, boolean>>({});
  const [outputPages, setOutputPages] = useState<Record<string, number>>({});
  const [tablePageSize, setTablePageSize] = useState<number>(20);
  const [sidebarPage, setSidebarPage] = useState<number>(1);
  const [sidebarPageSize, setSidebarPageSize] = useState<number>(10);
  const [participantPage, setParticipantPage] = useState<number>(1);
  const [participantPageSize, setParticipantPageSize] = useState<number>(15);
  const [searchBeneficiaryQuery, setSearchBeneficiaryQuery] = useState('');
  const [selectedBeneficiaryIdToAdd, setSelectedBeneficiaryIdToAdd] = useState('');
  const [participantRoleInput, setParticipantRoleInput] = useState<any>('Peserta');
  const [participantNotesInput, setParticipantNotesInput] = useState('');

  // Get all activities across selected project or all projects
  const allActivitiesList = useMemo(() => {
    const list = getAllActivitiesFromProjects(projects);
    if (selectedProjectId !== 'all') {
      const activeProj = projects.find(p => p.id === selectedProjectId);
      if (activeProj) {
        return list.filter(item => item.projectName === activeProj.title);
      }
    }
    return list;
  }, [projects, selectedProjectId]);

  const formatMonthLabel = (ym: string): string => {
    const [yrStr, moStr] = ym.split('-');
    const monthIdx = Number(moStr) - 1;
    const monthsId = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
    ];
    const monthsEn = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];
    const monthName = (isId ? monthsId : monthsEn)[monthIdx] || moStr;
    return `${monthName} ${yrStr}`;
  };

  const availableActivityMonths = useMemo(() => {
    const counts = new Map<string, number>();
    let undatedCount = 0;

    for (const item of allActivitiesList) {
      const start = item.activity.startDate?.trim();
      if (!start) {
        undatedCount++;
        continue;
      }
      const ym = start.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) {
        counts.set(ym, (counts.get(ym) || 0) + 1);
      }
    }

    const months = Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ym, count]) => ({
        value: ym,
        label: formatMonthLabel(ym),
        count,
      }));

    return { months, undatedCount };
  }, [allActivitiesList, isId]);

  const matchesDateAndMonth = (activity: Activity): boolean => {
    const start = activity.startDate ? activity.startDate.slice(0, 10) : '';
    const end = (activity.endDate || activity.startDate || '').slice(0, 10);

    if (selectedMonthFilter === 'undated') {
      if (start) return false;
    } else if (selectedMonthFilter !== 'all') {
      if (!start) return false;
      const startYm = start.slice(0, 7);
      const endYm = (end || start).slice(0, 7);
      if (selectedMonthFilter < startYm || selectedMonthFilter > endYm) {
        return false;
      }
    }

    if (selectedDateFilter) {
      if (!start) return false;
      if (selectedDateFilter < start || selectedDateFilter > (end || start)) {
        return false;
      }
    }

    return true;
  };

  const handleMonthFilterChange = (val: string) => {
    setSelectedMonthFilter(val);
    if (selectedDateFilter && val !== 'all') {
      if (val === 'undated' || !selectedDateFilter.startsWith(val)) {
        setSelectedDateFilter('');
      }
    }
  };

  const handleDateFilterChange = (val: string) => {
    setSelectedDateFilter(val);
    if (val && selectedMonthFilter !== 'all' && (selectedMonthFilter === 'undated' || !val.startsWith(selectedMonthFilter))) {
      setSelectedMonthFilter('all');
    }
  };

  const filteredSidebarActivities = useMemo(() => {
    const q = sidebarSearchQuery.trim().toLowerCase();
    return allActivitiesList.filter((item) => {
      if (!matchesDateAndMonth(item.activity)) return false;
      if (!q) return true;
      return (
        item.activity.title.toLowerCase().includes(q) ||
        item.activity.code.toLowerCase().includes(q) ||
        item.activity.location.toLowerCase().includes(q) ||
        item.activity.regency.toLowerCase().includes(q) ||
        item.outputCode.toLowerCase().includes(q) ||
        item.outputTitle.toLowerCase().includes(q)
      );
    });
  }, [allActivitiesList, sidebarSearchQuery, selectedMonthFilter, selectedDateFilter]);

  // Set default selected activity if not set
  const activeActivityItem = useMemo(() => {
    if (selectedActivityId) {
      return allActivitiesList.find(a => a.activity.id === selectedActivityId) || filteredSidebarActivities[0] || allActivitiesList[0];
    }
    return filteredSidebarActivities[0] || allActivitiesList[0];
  }, [allActivitiesList, filteredSidebarActivities, selectedActivityId]);

  const activeActivity = activeActivityItem?.activity;

  // Find project of active activity
  const activeProject = useMemo(() => {
    if (!activeActivity) return projects[0];
    return projects.find(p => 
      p.outcomes.some(oc => 
        oc.outputs.some(op => 
          op.activities.some(act => act.id === activeActivity.id)
        )
      )
    ) || projects[0];
  }, [projects, activeActivity]);

  // Precomputed Maps for O(1) lookups across 120+ activities and 3,000+ beneficiaries
  const attendanceCountByActivityMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const att of attendances) {
      map.set(att.activityId, (map.get(att.activityId) || 0) + 1);
    }
    return map;
  }, [attendances]);

  const attendanceCountByBeneficiaryMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const att of attendances) {
      map.set(att.beneficiaryId, (map.get(att.beneficiaryId) || 0) + 1);
    }
    return map;
  }, [attendances]);

  const beneficiaryByIdMap = useMemo(() => {
    const map = new Map<string, Beneficiary>();
    for (const ben of beneficiaries) {
      map.set(ben.id, ben);
    }
    return map;
  }, [beneficiaries]);

  const attendanceListByActivityMap = useMemo(() => {
    const map = new Map<string, ActivityAttendance[]>();
    for (const att of attendances) {
      const arr = map.get(att.activityId);
      if (arr) arr.push(att);
      else map.set(att.activityId, [att]);
    }
    return map;
  }, [attendances]);

  const availableOutputs = useMemo(() => {
    const seen = new Map<string, { outputId: string; outputCode: string; outputTitle: string }>();
    for (const item of allActivitiesList) {
      if (!seen.has(item.outputId)) {
        seen.set(item.outputId, {
          outputId: item.outputId,
          outputCode: item.outputCode,
          outputTitle: item.outputTitle,
        });
      }
    }
    return Array.from(seen.values());
  }, [allActivitiesList]);

  const filteredTableActivities = useMemo(() => {
    const q = tableSearchQuery.trim().toLowerCase();
    return allActivitiesList.filter((item) => {
      if (selectedOutputFilter !== 'all' && item.outputId !== selectedOutputFilter) {
        return false;
      }
      if (!matchesDateAndMonth(item.activity)) {
        return false;
      }
      if (!q) return true;
      return (
        item.activity.title.toLowerCase().includes(q) ||
        item.activity.code.toLowerCase().includes(q) ||
        item.activity.location.toLowerCase().includes(q) ||
        item.activity.regency.toLowerCase().includes(q) ||
        item.outputCode.toLowerCase().includes(q) ||
        item.outputTitle.toLowerCase().includes(q)
      );
    });
  }, [allActivitiesList, selectedOutputFilter, selectedMonthFilter, selectedDateFilter, tableSearchQuery]);

  const groupedByOutput = useMemo<OutputActivityGroupForPdf[]>(() => {
    const map = new Map<string, {
      outputId: string;
      outputCode: string;
      outputTitle: string;
      outcomeCode: string;
      outcomeTitle: string;
      projectName: string;
      uniqueBenIds: Set<string>;
      totalParticipants: number;
      items: {
        item: EnrichedActivityItem;
        participantCount: number;
        femaleCount: number;
        maleCount: number;
      }[];
    }>();

    for (const item of filteredTableActivities) {
      let group = map.get(item.outputId);
      if (!group) {
        group = {
          outputId: item.outputId,
          outputCode: item.outputCode,
          outputTitle: item.outputTitle,
          outcomeCode: item.outcomeCode,
          outcomeTitle: item.outcomeTitle,
          projectName: item.projectName,
          uniqueBenIds: new Set<string>(),
          totalParticipants: 0,
          items: [],
        };
        map.set(item.outputId, group);
      }

      const actAttendances = attendanceListByActivityMap.get(item.activity.id) || [];
      let femaleCount = 0;
      let maleCount = 0;
      for (const att of actAttendances) {
        group.uniqueBenIds.add(att.beneficiaryId);
        const ben = beneficiaryByIdMap.get(att.beneficiaryId);
        if (ben?.gender === 'Perempuan') femaleCount++;
        else if (ben?.gender === 'Laki-laki') maleCount++;
      }

      group.totalParticipants += actAttendances.length;
      group.items.push({
        item,
        participantCount: actAttendances.length,
        femaleCount,
        maleCount,
      });
    }

    return Array.from(map.values()).map((g) => ({
      outputId: g.outputId,
      outputCode: g.outputCode,
      outputTitle: g.outputTitle,
      outcomeCode: g.outcomeCode,
      outcomeTitle: g.outcomeTitle,
      projectName: g.projectName,
      totalParticipants: g.totalParticipants,
      uniqueParticipants: g.uniqueBenIds.size,
      items: g.items,
    }));
  }, [filteredTableActivities, attendanceListByActivityMap, beneficiaryByIdMap]);

  const tableTotals = useMemo(() => {
    const uniqueSet = new Set<string>();
    let totalGross = 0;
    for (const item of filteredTableActivities) {
      const actAtts = attendanceListByActivityMap.get(item.activity.id) || [];
      totalGross += actAtts.length;
      for (const att of actAtts) uniqueSet.add(att.beneficiaryId);
    }
    return {
      outputCount: groupedByOutput.length,
      activityCount: filteredTableActivities.length,
      totalParticipants: totalGross,
      uniqueParticipants: uniqueSet.size,
    };
  }, [filteredTableActivities, groupedByOutput.length, attendanceListByActivityMap]);

  const toggleOutputCollapse = (outputId: string) => {
    setCollapsedOutputIds((prev) => ({
      ...prev,
      [outputId]: !prev[outputId],
    }));
  };

  const handleOpenActivityDetail = (activityId: string) => {
    setSelectedActivityId(activityId);
    const sidebarIdx = filteredSidebarActivities.findIndex(item => item.activity.id === activityId);
    if (sidebarIdx >= 0) {
      setSidebarPage(Math.floor(sidebarIdx / sidebarPageSize) + 1);
    }
    setViewMode('detail');
  };

  const handleExportActivityPdf = (item: EnrichedActivityItem) => {
    exportSingleActivityToPDF({
      item,
      beneficiaries,
      attendances,
      language,
    });
  };

  const filteredDropdownBeneficiaries = useMemo(() => {
    const q = searchBeneficiaryQuery.trim().toLowerCase();
    const matched = q
      ? beneficiaries.filter(
          b =>
            b.fullName.toLowerCase().includes(q) ||
            b.village.toLowerCase().includes(q) ||
            b.nikOrIdentifier.toLowerCase().includes(q)
        )
      : beneficiaries;
    return matched.slice(0, 120);
  }, [beneficiaries, searchBeneficiaryQuery]);

  // Attendances for current active activity
  const currentActivityAttendances = useMemo(() => {
    if (!activeActivity) return [];
    return attendances.filter(a => a.activityId === activeActivity.id);
  }, [attendances, activeActivity]);

  // Beneficiaries in current activity
  const currentParticipants = useMemo(() => {
    return currentActivityAttendances.map(att => {
      const ben = beneficiaryByIdMap.get(att.beneficiaryId);
      const totalActivitiesAttended = attendanceCountByBeneficiaryMap.get(att.beneficiaryId) || 0;
      return {
        attendance: att,
        beneficiary: ben,
        totalActivitiesAttended
      };
    });
  }, [currentActivityAttendances, beneficiaryByIdMap, attendanceCountByBeneficiaryMap]);

  // Reset pagination states when filters or active items change
  useEffect(() => {
    setOutputPages({});
  }, [tableSearchQuery, selectedProjectId, selectedOutputFilter, selectedMonthFilter, selectedDateFilter, tablePageSize]);

  useEffect(() => {
    setSidebarPage(1);
  }, [sidebarSearchQuery, selectedProjectId, selectedMonthFilter, selectedDateFilter, sidebarPageSize]);

  useEffect(() => {
    setParticipantPage(1);
  }, [activeActivity?.id, participantPageSize]);

  const totalSidebarPages = Math.max(1, Math.ceil(filteredSidebarActivities.length / sidebarPageSize));
  const safeSidebarPage = Math.min(sidebarPage, totalSidebarPages);
  const paginatedSidebarActivities = useMemo(() => {
    const start = (safeSidebarPage - 1) * sidebarPageSize;
    return filteredSidebarActivities.slice(start, start + sidebarPageSize);
  }, [filteredSidebarActivities, safeSidebarPage, sidebarPageSize]);

  const totalParticipantPages = Math.max(1, Math.ceil(currentParticipants.length / participantPageSize));
  const safeParticipantPage = Math.min(participantPage, totalParticipantPages);
  const participantStartIndex = (safeParticipantPage - 1) * participantPageSize;
  const paginatedParticipants = useMemo(() => {
    return currentParticipants.slice(participantStartIndex, participantStartIndex + participantPageSize);
  }, [currentParticipants, participantStartIndex, participantPageSize]);

  // Check selected beneficiary for double-counting warning
  const previewBeneficiary = selectedBeneficiaryIdToAdd ? beneficiaryByIdMap.get(selectedBeneficiaryIdToAdd) : undefined;
  const previewPastAttendances = useMemo(() => {
    if (!previewBeneficiary) return [];
    return attendances.filter(a => a.beneficiaryId === previewBeneficiary.id);
  }, [previewBeneficiary, attendances]);

  const isAlreadyInThisActivity = useMemo(() => {
    if (!previewBeneficiary || !activeActivity) return false;
    return currentActivityAttendances.some(a => a.beneficiaryId === previewBeneficiary.id);
  }, [previewBeneficiary, activeActivity, currentActivityAttendances]);

  const handleAddParticipant = () => {
    if (!previewBeneficiary || !activeActivity || !activeProject) return;
    if (isAlreadyInThisActivity) {
      alert(isId ? 'Partisipan ini sudah terdaftar di kegiatan ini!' : 'This participant is already registered for this activity!');
      return;
    }

    onAddAttendance({
      activityId: activeActivity.id,
      projectId: activeProject.id,
      beneficiaryId: previewBeneficiary.id,
      attendanceDate: activeActivity.startDate || new Date().toISOString().split('T')[0],
      roleInActivity: participantRoleInput,
      attendanceStatus: 'Hadir Penuh',
      notes: participantNotesInput || (isId ? 'Partisipasi kegiatan terverifikasi' : 'Verified activity participation'),
      verifiedBy: activeActivity.leadPerson || 'M&E Officer'
    });

    setSelectedBeneficiaryIdToAdd('');
    setParticipantNotesInput('');
    setSearchBeneficiaryQuery('');
  };

  // Activity Disaggregation Stats
  const activityDisagg = useMemo(() => {
    if (!activeActivity) return null;
    return calculateDisaggregations(beneficiaries, attendances, undefined, activeActivity.id);
  }, [beneficiaries, attendances, activeActivity]);

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <div className="bg-white rounded-xl p-5 border border-orange-100 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-md bg-orange-100 text-orange-900 font-bold text-xs border border-orange-200">
              M&E Field Operations
            </span>
            <h1 className="text-xl font-bold text-slate-900">
              {isId ? 'Kegiatan & Presensi Partisipan' : 'Activities & Participant Attendance'}
            </h1>
          </div>
          <p className="text-xs text-slate-500">
            {isId 
              ? 'Pencatatan kehadiran kegiatan dengan verifikasi anti double-counting otomatis terhadap database penerima manfaat.'
              : 'Record activity attendance with automated anti double-counting verification against the beneficiary database.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented View Toggle */}
          <div className="inline-flex items-center p-1 bg-orange-50 border border-orange-200 rounded-lg">
            <button
              onClick={() => setViewMode('table')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap shrink-0 ${
                viewMode === 'table'
                  ? 'bg-white text-orange-700 shadow-2xs border border-orange-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>{isId ? 'Tabel Kegiatan per Output' : 'Activities by Output'}</span>
            </button>
            <button
              onClick={() => setViewMode('detail')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap shrink-0 ${
                viewMode === 'detail'
                  ? 'bg-white text-orange-700 shadow-2xs border border-orange-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutList className="w-3.5 h-3.5" />
              <span>{isId ? 'Detail & Presensi' : 'Detail & Attendance'}</span>
            </button>
          </div>

          {isAdmin && (
            <>
              {onOpenImportCenter && (
                <button
                  onClick={onOpenImportCenter}
                  className="px-3.5 py-2 bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition whitespace-nowrap shrink-0"
                >
                  <Upload className="w-4 h-4 text-orange-600" />
                  <span>{isId ? 'Import Excel / CSV' : 'Import Excel / CSV'}</span>
                </button>
              )}

              <button
                id="btn-add-new-activity-header"
                onClick={onOpenNewActivityModal}
                className="px-3.5 py-2 bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-700 hover:to-amber-600 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-xs transition whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{isId ? '+ Tambah Kegiatan Baru' : '+ Add New Activity'}</span>
              </button>

              <button
                onClick={onOpenNewBeneficiaryModal}
                className="px-3 py-2 bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">{isId ? '+ Penerima Manfaat' : '+ Beneficiary'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* VIEW MODE 1: TABLE GROUPED BY OUTPUT & PARTICIPANT COUNT */}
      {viewMode === 'table' && (
        <div className="space-y-4">
          {/* Toolbar: Search, Filters, Summary & Export All PDF */}
          <div className="bg-white rounded-xl p-4 border border-orange-100 shadow-2xs space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
              <form
                onSubmit={(e) => e.preventDefault()}
                className="flex items-center gap-2 flex-1"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-orange-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={tableSearchQuery}
                    onChange={(e) => setTableSearchQuery(e.target.value)}
                    placeholder={isId ? 'Cari kode kegiatan, nama kegiatan, output, atau lokasi...' : 'Search activity code, title, output, or location...'}
                    className="w-full text-xs pl-9 pr-8 py-2 bg-orange-50/40 border border-orange-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-orange-500 focus:bg-white font-medium"
                  />
                  {tableSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setTableSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      title={isId ? 'Hapus pencarian' : 'Clear search'}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition whitespace-nowrap shrink-0"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>{isId ? 'Cari' : 'Search'}</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => exportActivitiesByOutputToPDF(groupedByOutput, language)}
                  disabled={groupedByOutput.length === 0}
                  className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition whitespace-nowrap shrink-0"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>{isId ? 'Export Rekap (PDF)' : 'Export Summary (PDF)'}</span>
                </button>
              </div>
            </div>

            {/* Secondary Filter Row: Project, Output, Month, Exact Date */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedProjectId}
                onChange={(e) => {
                  setSelectedProjectId(e.target.value);
                  setSelectedOutputFilter('all');
                }}
                aria-label={isId ? 'Filter Proyek' : 'Filter Project'}
                className="text-xs bg-orange-50/40 border border-orange-200 rounded-lg px-3 py-2 font-medium text-slate-700 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              >
                <option value="all">{isId ? 'Semua Proyek' : 'All Projects'}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code}
                  </option>
                ))}
              </select>

              <select
                value={selectedOutputFilter}
                onChange={(e) => setSelectedOutputFilter(e.target.value)}
                aria-label={isId ? 'Filter Output' : 'Filter Output'}
                className="text-xs bg-orange-50/40 border border-orange-200 rounded-lg px-3 py-2 font-medium text-slate-700 max-w-[260px] focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              >
                <option value="all">{isId ? 'Semua Output' : 'All Outputs'} ({availableOutputs.length})</option>
                {availableOutputs.map((op) => (
                  <option key={op.outputId} value={op.outputId}>
                    {op.outputCode} — {op.outputTitle}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5 bg-orange-50/40 border border-orange-200 rounded-lg px-2.5 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                <select
                  value={selectedMonthFilter}
                  onChange={(e) => handleMonthFilterChange(e.target.value)}
                  aria-label={isId ? 'Filter Bulan Kegiatan' : 'Filter Activity Month'}
                  className="text-xs bg-transparent font-medium text-slate-700 focus:outline-hidden"
                >
                  <option value="all">{isId ? 'Semua Bulan Kegiatan' : 'All Activity Months'}</option>
                  {availableActivityMonths.months.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label} ({m.count})
                    </option>
                  ))}
                  {availableActivityMonths.undatedCount > 0 && (
                    <option value="undated">
                      {isId
                        ? `Tanggal Belum Tertera (${availableActivityMonths.undatedCount})`
                        : `Date Not Specified (${availableActivityMonths.undatedCount})`}
                    </option>
                  )}
                </select>
              </div>

              <div className="flex items-center gap-1.5 bg-orange-50/40 border border-orange-200 rounded-lg px-2.5 py-1.5">
                <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                  {isId ? 'Tanggal:' : 'Date:'}
                </span>
                <input
                  type="date"
                  value={selectedDateFilter}
                  onChange={(e) => handleDateFilterChange(e.target.value)}
                  aria-label={isId ? 'Filter Tanggal Kegiatan' : 'Filter Activity Date'}
                  className="text-xs bg-transparent font-medium text-slate-700 focus:outline-hidden tabular-nums"
                />
                {selectedDateFilter && (
                  <button
                    type="button"
                    onClick={() => setSelectedDateFilter('')}
                    className="text-slate-400 hover:text-slate-700 p-0.5"
                    title={isId ? 'Hapus filter tanggal' : 'Clear date filter'}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {(tableSearchQuery ||
                selectedOutputFilter !== 'all' ||
                selectedMonthFilter !== 'all' ||
                selectedDateFilter ||
                selectedProjectId !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setTableSearchQuery('');
                    setSelectedOutputFilter('all');
                    setSelectedMonthFilter('all');
                    setSelectedDateFilter('');
                    setSelectedProjectId('all');
                  }}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1 transition whitespace-nowrap shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{isId ? 'Reset Filter' : 'Reset'}</span>
                </button>
              )}
            </div>

            {/* Clean Summary Strip */}
            <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-orange-100 text-xs text-slate-600">
              <span>
                {isId ? 'Total Output:' : 'Total Outputs:'}{' '}
                <strong className="text-slate-900 tabular-nums">{tableTotals.outputCount}</strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                {isId ? 'Total Kegiatan:' : 'Total Activities:'}{' '}
                <strong className="text-slate-900 tabular-nums">{tableTotals.activityCount}</strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                {isId ? 'Total Kehadiran Peserta:' : 'Total Participations:'}{' '}
                <strong className="text-orange-700 tabular-nums">{tableTotals.totalParticipants.toLocaleString('id-ID')}</strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                {isId ? 'Peserta Unik:' : 'Unique Participants:'}{' '}
                <strong className="text-emerald-700 tabular-nums">{tableTotals.uniqueParticipants.toLocaleString('id-ID')}</strong>
              </span>
            </div>
          </div>

          {/* Output-Grouped Tables */}
          {groupedByOutput.length > 0 ? (
            <div className="space-y-4">
              {groupedByOutput.map((group) => {
                const isCollapsed = !!collapsedOutputIds[group.outputId];
                const totalGroupPages = Math.max(1, Math.ceil(group.items.length / tablePageSize));
                const currentGroupPage = Math.min(outputPages[group.outputId] || 1, totalGroupPages);
                const startIdx = (currentGroupPage - 1) * tablePageSize;
                const paginatedGroupItems = group.items.slice(startIdx, startIdx + tablePageSize);

                return (
                  <div
                    key={group.outputId}
                    className="bg-white rounded-xl border border-orange-100 shadow-2xs overflow-hidden"
                  >
                    {/* Output Group Header */}
                    <button
                      type="button"
                      onClick={() => toggleOutputCollapse(group.outputId)}
                      className="w-full px-4 py-3 bg-orange-50/70 hover:bg-orange-50 border-b border-orange-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left transition"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-orange-800">
                            <span>{group.outcomeCode}</span>
                            <span aria-hidden="true" className="text-orange-300">/</span>
                            <span>{group.outputCode}</span>
                            <span aria-hidden="true" className="text-orange-300">·</span>
                            <span className="font-medium text-slate-500 truncate">{group.projectName}</span>
                          </div>
                          <h3 className="text-sm font-bold text-slate-900 mt-0.5">
                            {group.outputTitle}
                          </h3>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-xs shrink-0 pl-6 sm:pl-0 tabular-nums">
                        <span className="text-slate-600 font-medium">
                          <strong className="text-slate-900">{group.items.length}</strong> {isId ? 'Kegiatan' : 'Activities'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-orange-800 font-semibold">
                          <strong>{group.totalParticipants.toLocaleString('id-ID')}</strong> {isId ? 'Peserta' : 'Participants'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-emerald-700 font-medium">
                          <strong>{group.uniqueParticipants.toLocaleString('id-ID')}</strong> {isId ? 'Unik' : 'Unique'}
                        </span>
                      </div>
                    </button>

                    {/* Activities Table for this Output */}
                    {!isCollapsed && (
                      <>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="bg-gradient-to-r from-orange-600 to-amber-500 text-white font-semibold">
                                <th className="py-2.5 px-3 w-10 text-center">No</th>
                                <th className="py-2.5 px-3 w-28">{isId ? 'Kode' : 'Code'}</th>
                                <th className="py-2.5 px-3">{isId ? 'Nama Kegiatan' : 'Activity Name'}</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">{isId ? 'Tanggal' : 'Date'}</th>
                                <th className="py-2.5 px-3">{isId ? 'Lokasi' : 'Location'}</th>
                                <th className="py-2.5 px-3">{isId ? 'Status' : 'Status'}</th>
                                <th className="py-2.5 px-3 text-center whitespace-nowrap">{isId ? 'Disagregasi Gender' : 'Gender Split'}</th>
                                <th className="py-2.5 px-3 text-right whitespace-nowrap">{isId ? 'Jumlah Peserta' : 'Participants'}</th>
                                <th className="py-2.5 px-3 text-right whitespace-nowrap">{isId ? 'Aksi & PDF' : 'Action & PDF'}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-orange-100/70">
                              {paginatedGroupItems.map(({ item, participantCount, femaleCount, maleCount }, idx) => {
                                const act = item.activity;
                                return (
                                  <tr key={act.id} className="hover:bg-orange-50/40 transition">
                                    <td className="py-2.5 px-3 text-center text-slate-400 font-mono tabular-nums">
                                      {startIdx + idx + 1}
                                    </td>
                                    <td className="py-2.5 px-3 font-bold text-orange-800 whitespace-nowrap tabular-nums">
                                      {act.code}
                                    </td>
                                    <td className="py-2.5 px-3 min-w-[220px]">
                                      <button
                                        type="button"
                                        onClick={() => handleOpenActivityDetail(act.id)}
                                        className="font-semibold text-slate-900 hover:text-orange-700 text-left transition"
                                      >
                                        {act.title}
                                      </button>
                                    </td>
                                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap tabular-nums">
                                      {act.startDate ? (
                                        <span className="text-slate-700 font-medium">
                                          {act.endDate && act.endDate !== act.startDate
                                            ? `${act.startDate} s/d ${act.endDate}`
                                            : act.startDate}
                                        </span>
                                      ) : (
                                        <span
                                          className="text-amber-700/90 italic text-[11px]"
                                          title={isId ? 'Tanggal pada file PDF BTT tercetak #############' : 'Date masked (#############) in BTT PDF'}
                                        >
                                          {isId ? 'Belum tertera (###)' : 'Not specified (###)'}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-slate-600 max-w-[200px]">
                                      <div className="truncate" title={[act.location, act.regency].filter(Boolean).join(', ')}>
                                        {act.location || '-'}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-3 whitespace-nowrap">
                                      <span
                                        className={`text-[11px] font-semibold ${
                                          act.status === 'Selesai'
                                            ? 'text-emerald-700'
                                            : act.status === 'Sedang Berjalan'
                                            ? 'text-amber-700'
                                            : 'text-slate-600'
                                        }`}
                                      >
                                        {act.status}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-3 text-center text-slate-600 whitespace-nowrap tabular-nums">
                                      {femaleCount} P / {maleCount} L
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-bold text-slate-900 whitespace-nowrap tabular-nums">
                                      {participantCount.toLocaleString('id-ID')}
                                    </td>
                                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center justify-end gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => handleOpenActivityDetail(act.id)}
                                          className="px-2.5 py-1 bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition whitespace-nowrap shrink-0"
                                          title={isId ? 'Lihat detail & daftar hadir' : 'View details & attendance'}
                                        >
                                          <Eye className="w-3 h-3" />
                                          <span>{isId ? 'Detail' : 'View'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleExportActivityPdf(item)}
                                          className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition whitespace-nowrap shrink-0"
                                          title={isId ? 'Export kegiatan ini ke PDF' : 'Export this activity to PDF'}
                                        >
                                          <FileDown className="w-3 h-3" />
                                          <span>PDF</span>
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <PaginationControls
                          currentPage={currentGroupPage}
                          totalItems={group.items.length}
                          itemsPerPage={tablePageSize}
                          onPageChange={(page) =>
                            setOutputPages((prev) => ({
                              ...prev,
                              [group.outputId]: page,
                            }))
                          }
                          onItemsPerPageChange={setTablePageSize}
                          pageSizeOptions={[10, 20, 50, 100]}
                          itemLabel={isId ? 'kegiatan' : 'activities'}
                          language={language}
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-orange-100 p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-700">
                {isId ? 'Tidak ada kegiatan yang sesuai filter.' : 'No activities match the current filter.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setTableSearchQuery('');
                  setSelectedOutputFilter('all');
                  setSelectedMonthFilter('all');
                  setSelectedDateFilter('');
                  setSelectedProjectId('all');
                }}
                className="px-3.5 py-1.5 bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 rounded-lg text-xs font-semibold transition"
              >
                {isId ? 'Reset Filter' : 'Reset Filters'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* VIEW MODE 2: Main Grid: Activity List on Left, Active Activity Details & Roster on Right */}
      {viewMode === 'detail' && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Searchable Activity Table Sidebar (5 Cols) */}
        <div className="lg:col-span-5 space-y-3">
          <div className="bg-white rounded-xl p-4 border border-orange-100 shadow-2xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                {isId ? 'Daftar Kegiatan' : 'Activity List'} ({filteredSidebarActivities.length})
              </span>
              <div className="flex items-center gap-1.5">
                {isAdmin && (
                  <button
                    onClick={onOpenNewActivityModal}
                    className="px-2.5 py-1 bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 rounded-lg text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
                    title={isId ? 'Tambah Kegiatan Baru' : 'Add New Activity'}
                  >
                    <Plus className="w-3 h-3" /> {isId ? 'Tambah' : 'Add'}
                  </button>
                )}
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="text-[11px] bg-orange-50/40 border border-orange-200 rounded-lg px-2.5 py-1 font-medium focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                >
                  <option value="all">{isId ? 'Semua Proyek' : 'All Projects'}</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>{p.code}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Search Input + Button Cari */}
            <form
              onSubmit={(e) => e.preventDefault()}
              className="flex items-center gap-1.5"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-orange-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={sidebarSearchQuery}
                  onChange={(e) => setSidebarSearchQuery(e.target.value)}
                  placeholder={isId ? 'Cari kode, nama kegiatan, atau lokasi...' : 'Search code, activity name, or location...'}
                  className="w-full text-xs pl-8 pr-7 py-2 bg-orange-50/40 border border-orange-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-orange-500 focus:bg-white font-medium"
                />
                {sidebarSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setSidebarSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    title={isId ? 'Hapus pencarian' : 'Clear search'}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="px-3.5 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1 shadow-2xs transition whitespace-nowrap shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{isId ? 'Cari' : 'Search'}</span>
              </button>
            </form>

            {/* Sidebar Date & Month Filter */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <div className="flex items-center gap-1.5 bg-orange-50/40 border border-orange-200 rounded-lg px-2.5 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                <select
                  value={selectedMonthFilter}
                  onChange={(e) => handleMonthFilterChange(e.target.value)}
                  aria-label={isId ? 'Filter Bulan Kegiatan' : 'Filter Activity Month'}
                  className="w-full text-[11px] bg-transparent font-medium text-slate-700 focus:outline-hidden"
                >
                  <option value="all">{isId ? 'Semua Bulan' : 'All Months'}</option>
                  {availableActivityMonths.months.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label} ({m.count})
                    </option>
                  ))}
                  {availableActivityMonths.undatedCount > 0 && (
                    <option value="undated">
                      {isId
                        ? `Belum Tertera (${availableActivityMonths.undatedCount})`
                        : `No Date (${availableActivityMonths.undatedCount})`}
                    </option>
                  )}
                </select>
              </div>

              <div className="flex items-center gap-1.5 bg-orange-50/40 border border-orange-200 rounded-lg px-2.5 py-1.5">
                <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                  {isId ? 'Tgl:' : 'Date:'}
                </span>
                <input
                  type="date"
                  value={selectedDateFilter}
                  onChange={(e) => handleDateFilterChange(e.target.value)}
                  aria-label={isId ? 'Filter Tanggal Kegiatan' : 'Filter Activity Date'}
                  className="w-full text-[11px] bg-transparent font-medium text-slate-700 focus:outline-hidden tabular-nums"
                />
                {selectedDateFilter && (
                  <button
                    type="button"
                    onClick={() => setSelectedDateFilter('')}
                    className="text-slate-400 hover:text-slate-700 shrink-0"
                    title={isId ? 'Hapus tanggal' : 'Clear date'}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Activities Table */}
            <div className="rounded-lg border border-orange-100 overflow-hidden">
              <div className="max-h-[540px] overflow-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-gradient-to-r from-orange-600 to-amber-500 text-white font-semibold text-[11px]">
                      <th className="py-2 px-2.5 whitespace-nowrap">{isId ? 'Kode' : 'Code'}</th>
                      <th className="py-2 px-2.5">{isId ? 'Kegiatan & Lokasi' : 'Activity & Location'}</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">{isId ? 'Peserta' : 'Count'}</th>
                      <th className="py-2 px-2 text-center whitespace-nowrap">PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-orange-100/70 bg-white">
                    {paginatedSidebarActivities.length > 0 ? (
                      paginatedSidebarActivities.map((item) => {
                        const { activity, outputCode } = item;
                        const isSelected = activeActivity?.id === activity.id;
                        const partCount = attendanceCountByActivityMap.get(activity.id) || 0;

                        return (
                          <tr
                            key={activity.id}
                            onClick={() => setSelectedActivityId(activity.id)}
                            className={`cursor-pointer transition ${
                              isSelected
                                ? 'bg-orange-100/80 text-slate-900'
                                : 'hover:bg-orange-50/50 text-slate-800'
                            }`}
                          >
                            <td className="py-2.5 px-2.5 align-top whitespace-nowrap">
                              <div className="font-bold text-orange-800 text-[11px] tabular-nums">
                                {activity.code}
                              </div>
                              <div className="text-[10px] text-slate-400 font-medium">
                                {outputCode}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 align-top min-w-[160px]">
                              <div className="font-semibold text-slate-900 line-clamp-2 leading-snug">
                                {activity.title}
                              </div>
                              <div className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[200px]" title={activity.location}>
                                {activity.location} ·{' '}
                                {activity.startDate
                                  ? activity.endDate && activity.endDate !== activity.startDate
                                    ? `${activity.startDate} – ${activity.endDate}`
                                    : activity.startDate
                                  : isId
                                  ? 'Tgl belum tertera'
                                  : 'Date N/A'}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 align-top text-right font-bold text-slate-900 whitespace-nowrap tabular-nums">
                              {partCount}
                            </td>
                            <td
                              className="py-2.5 px-2 align-top text-center whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => handleExportActivityPdf(item)}
                                className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded text-[10px] font-semibold inline-flex items-center gap-1 transition whitespace-nowrap shrink-0"
                                title={isId ? 'Export daftar peserta kegiatan ini ke PDF' : 'Export participant list to PDF'}
                              >
                                <FileDown className="w-3 h-3" />
                                <span>PDF</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={4} className="py-8 px-4 text-center text-slate-400 text-xs">
                          {isId ? 'Tidak ada kegiatan yang cocok dengan pencarian.' : 'No matching activities found.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <PaginationControls
                currentPage={safeSidebarPage}
                totalItems={filteredSidebarActivities.length}
                itemsPerPage={sidebarPageSize}
                onPageChange={setSidebarPage}
                onItemsPerPageChange={setSidebarPageSize}
                pageSizeOptions={[10, 20, 50]}
                itemLabel={isId ? 'kegiatan' : 'activities'}
                language={language}
                compact
              />
            </div>
          </div>
        </div>

        {/* Right Column: Selected Activity Detail, Anti Double Counting Roster & Registration (7 Cols) */}
        {activeActivity ? (
          <div className="lg:col-span-7 space-y-4">
            {/* Activity Overview Header */}
            <div className="bg-white rounded-xl p-5 border border-orange-100 shadow-2xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded text-xs font-bold bg-orange-100 text-orange-900 border border-orange-200">
                    {activeActivity.code}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    {activeActivity.status}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-500 font-medium">
                    {activeProject?.title}
                  </span>
                  {activeActivityItem && (
                    <button
                      onClick={() => handleExportActivityPdf(activeActivityItem)}
                      className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-semibold flex items-center gap-1 border border-rose-200 transition whitespace-nowrap shrink-0"
                      title={isId ? 'Export detail & presensi kegiatan ke PDF' : 'Export activity details & attendance to PDF'}
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      <span>{isId ? 'Export PDF' : 'Export PDF'}</span>
                    </button>
                  )}
                  {isAdmin && (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          if (onOpenEditActivityModal && activeProject) {
                            onOpenEditActivityModal(activeActivity, activeProject.id, activeActivity.outputId);
                          }
                        }}
                        className="px-2.5 py-1 bg-orange-50 hover:bg-orange-100 text-orange-800 rounded-lg text-xs font-semibold flex items-center gap-1 border border-orange-200 transition"
                        title={isId ? 'Edit detail kegiatan ini' : 'Edit activity details'}
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>{isId ? 'Edit' : 'Edit'}</span>
                      </button>
                      <button
                        onClick={() => {
                          const confirmMsg = isId 
                            ? `Apakah Anda yakin ingin menghapus kegiatan "${activeActivity.title}" beserta data presensinya?`
                            : `Are you sure you want to delete activity "${activeActivity.title}" and its attendances?`;
                          if (confirm(confirmMsg)) {
                            onDeleteActivity?.(activeProject.id, activeActivity.id);
                          }
                        }}
                        className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-semibold flex items-center gap-1 border border-rose-200 transition"
                        title={isId ? 'Hapus kegiatan ini' : 'Delete activity'}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                        <span>{isId ? 'Hapus' : 'Delete'}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {activeActivityItem && (
                <div className="text-xs font-semibold text-orange-800">
                  {activeActivityItem.outputCode} · {activeActivityItem.outputTitle}
                </div>
              )}

              <h2 className="text-lg font-bold text-slate-900">
                {activeActivity.title}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {activeActivity.description}
              </p>

              {/* Activity details row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-orange-50/40 border border-orange-100 p-3 rounded-lg text-xs">
                <div>
                  <span className="text-[10px] text-slate-400 block">{isId ? 'Lokasi:' : 'Location:'}</span>
                  <span className="font-semibold text-slate-800">{activeActivity.location}, {activeActivity.regency}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">{isId ? 'Tanggal:' : 'Date:'}</span>
                  <span className={`font-semibold tabular-nums ${activeActivity.startDate ? 'text-slate-800' : 'text-amber-700 italic'}`}>
                    {activeActivity.startDate
                      ? activeActivity.endDate && activeActivity.endDate !== activeActivity.startDate
                        ? `${activeActivity.startDate} s/d ${activeActivity.endDate}`
                        : activeActivity.startDate
                      : isId
                      ? 'Belum tertera (### di PDF BTT)'
                      : 'Not specified (### in PDF)'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">{isId ? 'Penanggung Jawab (PIC):' : 'Lead Person (PIC):'}</span>
                  <span className="font-semibold text-slate-800">{activeActivity.leadPerson}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">{isId ? 'Anggaran Kegiatan:' : 'Allocated Budget:'}</span>
                  <span className="font-semibold text-slate-800 tabular-nums">Rp {(activeActivity.budgetAllocated / 1000000).toFixed(1)} {isId ? 'Jt' : 'M'}</span>
                </div>
              </div>

              {/* Disaggregation quick badge strip */}
              {activityDisagg && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-orange-100 text-xs">
                  <span className="text-slate-500 font-semibold text-[11px]">{isId ? 'Disagregasi Peserta:' : 'Participant Disaggregation:'}</span>
                  <span className="px-2 py-0.5 rounded bg-pink-50 text-pink-700 border border-pink-200 text-[11px]">
                    ♀ {activityDisagg.genderBreakdown.perempuan} {isId ? 'Perempuan' : 'Female'} ({activityDisagg.genderBreakdown.percentPerempuan}%)
                  </span>
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[11px]">
                    ♂ {activityDisagg.genderBreakdown.lakiLaki} {isId ? 'Laki-laki' : 'Male'}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px]">
                    ♿ {activityDisagg.disabilityBreakdown.disabilityCount} {isId ? 'Disabilitas' : 'Disabilities'}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px]">
                    🌿 {activityDisagg.iplcBreakdown.indigenousPeoples + activityDisagg.iplcBreakdown.localCommunities} IPLC
                  </span>
                </div>
              )}
            </div>

            {/* Participant Attendance Roster with Anti-Double Counting Notice */}
            <div className="bg-white rounded-xl p-5 border border-orange-100 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-orange-100">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-orange-600" />
                    {isId ? `Daftar Presensi Partisipan (${currentParticipants.length} orang terdaftar)` : `Participant Attendance Roster (${currentParticipants.length} registered)`}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {isId 
                      ? 'Sistem mendeteksi apakah penerima manfaat pernah mengikuti kegiatan proyek lainnya untuk mencegah double-counting.'
                      : 'The system automatically tracks prior participant engagements to prevent double-counting in project indicators.'}
                  </p>
                </div>
                {activeActivityItem && (
                  <button
                    type="button"
                    onClick={() => handleExportActivityPdf(activeActivityItem)}
                    className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition whitespace-nowrap shrink-0 self-start sm:self-auto"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>{isId ? 'Export Daftar Peserta (PDF)' : 'Export Participant List (PDF)'}</span>
                  </button>
                )}
              </div>

              {/* Form Input Partisipan / Add Participant */}
              {isAdmin && (
                <div className="bg-orange-50/40 rounded-xl p-4 border border-orange-100 space-y-3">
                  <span className="text-xs font-bold text-slate-800 block">
                    {isId ? '+ Input Partisipan ke Kegiatan Ini' : '+ Add Participant to This Activity'}
                  </span>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="md:col-span-2 space-y-1.5">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        {isId ? 'Pilih Penerima Manfaat dari Database:' : 'Select Beneficiary from Database:'}
                      </label>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-orange-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchBeneficiaryQuery}
                          onChange={(e) => setSearchBeneficiaryQuery(e.target.value)}
                          placeholder={isId ? 'Ketik nama, desa, atau NIK untuk menyaring daftar...' : 'Type name, village, or ID to filter...'}
                          className="w-full text-xs pl-8 pr-2.5 py-1.5 bg-white rounded-lg border border-orange-200 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                        />
                      </div>
                      <select
                        value={selectedBeneficiaryIdToAdd}
                        onChange={(e) => setSelectedBeneficiaryIdToAdd(e.target.value)}
                        className="w-full text-xs p-2 bg-white rounded-lg border border-orange-200 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                      >
                        <option value="">
                          {isId
                            ? `-- Pilih Penerima Manfaat (${filteredDropdownBeneficiaries.length} tampil) --`
                            : `-- Select Beneficiary (${filteredDropdownBeneficiaries.length} shown) --`}
                        </option>
                        {filteredDropdownBeneficiaries.map(b => (
                          <option key={b.id} value={b.id}>
                            {b.fullName} ({formatGender(b.gender, language)}, {b.village}, {formatIplcStatus(b.iplcStatus, language)}) - {b.nikOrIdentifier}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {isId ? 'Peran dalam Kegiatan:' : 'Role in Activity:'}
                      </label>
                      <select
                        value={participantRoleInput}
                        onChange={(e) => setParticipantRoleInput(e.target.value)}
                        className="w-full text-xs p-2 bg-white rounded-lg border border-orange-200 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                      >
                        <option value="Peserta">{isId ? 'Peserta' : 'Participant'}</option>
                        <option value="Narasumber">{isId ? 'Narasumber / Tetua Adat' : 'Resource Person / Elder'}</option>
                        <option value="Fasilitator">{isId ? 'Fasilitator' : 'Facilitator'}</option>
                        <option value="Penerima Bantuan Langsung">{isId ? 'Penerima Bantuan Langsung' : 'Direct Aid Recipient'}</option>
                        <option value="Relawan">{isId ? 'Relawan' : 'Volunteer'}</option>
                      </select>
                    </div>
                  </div>

                  {/* Anti Double-Counting Alert Box for Preview Beneficiary */}
                  {previewBeneficiary && (
                    <div className={`p-3 rounded-lg border text-xs ${
                      previewPastAttendances.length > 0 
                        ? 'bg-amber-50/90 border-amber-300 text-amber-900' 
                        : 'bg-emerald-50/90 border-emerald-300 text-emerald-900'
                    }`}>
                      <div className="flex items-start gap-2">
                        {previewPastAttendances.length > 0 ? (
                          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <p className="font-bold">
                            {previewPastAttendances.length > 0 ? (
                              isId 
                                ? `⚠️ Informasi Anti Double-Counting: ${previewBeneficiary.fullName} sebelumnya sudah tercatat di ${previewPastAttendances.length} kegiatan lain!`
                                : `⚠️ Anti Double-Counting Notice: ${previewBeneficiary.fullName} has already participated in ${previewPastAttendances.length} other activities!`
                            ) : (
                              isId 
                                ? `✅ Partisipan Baru: ${previewBeneficiary.fullName} baru pertama kali mengikuti kegiatan proyek.`
                                : `✅ New Direct Participant: ${previewBeneficiary.fullName} is attending project activities for the first time.`
                            )}
                          </p>
                          <p className="text-[11px] mt-0.5 opacity-90">
                            {previewPastAttendances.length > 0 ? (
                              isId 
                                ? 'Menambahkan partisipan ini akan menambah Partisipasi Kegiatan (+1) namun jumlah Penerima Manfaat Langsung Unik Portofolio TIDAK BERTAMBAH (Anti Double-Counting Terjaga).'
                                : 'Adding this participant increments Activity Participation count (+1) but Unique Direct Beneficiary count remains constant (Anti Double-Counting enforced).'
                            ) : (
                              isId 
                                ? 'Akan menambah Partisipasi Kegiatan (+1) dan menambah Penerima Manfaat Langsung Unik (+1).'
                                : 'Will increment both Activity Participation count (+1) and Unique Direct Beneficiaries count (+1).'
                            )}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3">
                    <input
                      type="text"
                      placeholder={isId ? 'Catatan keikutsertaan / hasil verifikasi...' : 'Participation notes / verification details...'}
                      value={participantNotesInput}
                      onChange={(e) => setParticipantNotesInput(e.target.value)}
                      className="flex-1 text-xs p-2 bg-white rounded-lg border border-orange-200 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                    />

                    <button
                      onClick={handleAddParticipant}
                      disabled={!selectedBeneficiaryIdToAdd}
                      className="px-4 py-2 bg-orange-600 hover:bg-orange-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold flex items-center gap-1 shadow-2xs transition whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" /> {isId ? 'Simpan Presensi' : 'Save Attendance'}
                    </button>
                  </div>
                </div>
              )}

              {/* Participants Table */}
              {currentParticipants.length > 0 ? (
                <div className="rounded-xl border border-orange-100 overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-gradient-to-r from-orange-600 to-amber-500 text-white font-semibold">
                          <th className="py-2.5 px-2.5 w-10 text-center">No</th>
                          <th className="py-2.5 px-3">{isId ? 'Nama & NIK' : 'Name & ID'}</th>
                          <th className="py-2.5 px-2">{isId ? 'Gender & Rentang Usia' : 'Gender & Age Range'}</th>
                          <th className="py-2.5 px-2">{isId ? 'Disabilitas' : 'Disability'}</th>
                          <th className="py-2.5 px-2">{isId ? 'Status IPLC' : 'IPLC Status'}</th>
                          <th className="py-2.5 px-2">{isId ? 'Frekuensi Partisipasi' : 'Participation Count'}</th>
                          <th className="py-2.5 px-3 text-right">{isId ? 'Aksi' : 'Action'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-orange-100/70">
                        {paginatedParticipants.map(({ attendance, beneficiary, totalActivitiesAttended }, idx) => {
                          if (!beneficiary) return null;

                          return (
                            <tr key={attendance.id} className="hover:bg-orange-50/40 transition">
                              <td className="py-2.5 px-2.5 text-center text-slate-400 font-mono tabular-nums">
                                {participantStartIndex + idx + 1}
                              </td>
                              <td className="py-2.5 px-3 font-medium text-slate-900">
                                <div className="font-bold">{beneficiary.fullName}</div>
                                <div className="text-[10px] text-slate-400 font-mono">NIK: {beneficiary.nikOrIdentifier}</div>
                              </td>
                              <td className="py-2.5 px-2 text-slate-700">
                                <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  beneficiary.gender === 'Perempuan' ? 'bg-pink-100 text-pink-800' : 'bg-blue-100 text-blue-800'
                                }`}>
                                  {formatGender(beneficiary.gender, language)}
                                </span>
                                <span className="ml-1.5 text-[11px] text-slate-600 font-medium">
                                  {formatAgeGroup(beneficiary.ageGroup, language)}
                                </span>
                              </td>
                              <td className="py-2.5 px-2">
                                {beneficiary.hasDisability ? (
                                  <div>
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-800">
                                      ♿ {beneficiary.disabilityType}
                                    </span>
                                    {beneficiary.disabilityBarrierNotes && (
                                      <div className="text-[10px] text-slate-500 line-clamp-1" title={beneficiary.disabilityBarrierNotes}>
                                        {beneficiary.disabilityBarrierNotes}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-400 text-[11px]">{isId ? 'Non-Disabilitas' : 'Non-Disability'}</span>
                                )}
                              </td>
                              <td className="py-2.5 px-2">
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  {formatIplcStatus(beneficiary.iplcStatus, language)}
                                </span>
                                {beneficiary.customIplcCommunityName && (
                                  <div className="text-[10px] text-slate-500 font-medium">
                                    {beneficiary.customIplcCommunityName}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2">
                                {totalActivitiesAttended > 1 ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]" title={isId ? 'Partisipan ini sudah mengikuti beberapa kegiatan berbeda, dihitung 1 unik' : 'Attended multiple activities, counted once uniquely'}>
                                    {totalActivitiesAttended}x {isId ? 'Kegiatan (Multi)' : 'Activities (Multi)'}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                                    1x {isId ? 'Kegiatan (Tunggal)' : 'Activity (Single)'}
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                {isAdmin && (
                                  <button
                                    onClick={() => onRemoveAttendance(attendance.id)}
                                    className="text-rose-600 hover:text-rose-800 text-[11px] font-semibold"
                                    title={isId ? 'Hapus dari daftar hadir kegiatan ini' : 'Remove from attendance roster'}
                                  >
                                    {isId ? 'Hapus' : 'Delete'}
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <PaginationControls
                    currentPage={safeParticipantPage}
                    totalItems={currentParticipants.length}
                    itemsPerPage={participantPageSize}
                    onPageChange={setParticipantPage}
                    onItemsPerPageChange={setParticipantPageSize}
                    pageSizeOptions={[10, 15, 25, 50, 100]}
                    itemLabel={isId ? 'peserta' : 'participants'}
                    language={language}
                    compact
                  />
                </div>
              ) : (
                <div className="p-8 text-center bg-orange-50/30 rounded-xl text-slate-400 text-xs border border-orange-100">
                  {isId ? 'Belum ada presensi partisipan pada kegiatan ini.' : 'No participants registered for this activity yet.'}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="lg:col-span-7 p-12 text-center text-slate-400 bg-white rounded-xl border border-orange-100">
            {isId ? 'Pilih kegiatan di tabel sebelah kiri untuk melihat presensi partisipan.' : 'Select an activity in the table on the left to view attendance roster.'}
          </div>
        )}
      </div>
      )}
    </div>
  );
}
