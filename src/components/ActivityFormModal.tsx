import { useState, useEffect, useRef, FormEvent } from 'react';
import { 
  CalendarCheck2, 
  X, 
  MapPin, 
  Calendar, 
  DollarSign, 
  User, 
  Layers, 
  CheckCircle2,
  FolderKanban,
  FileText
} from 'lucide-react';
import { Project, Activity } from '../types';
import { useLanguage } from '../context/LanguageContext';

interface ActivityFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (projectId: string, outputId: string, activityData: Partial<Activity>) => void;
  projects: Project[];
  defaultProjectId?: string;
  defaultOutputId?: string;
  editingActivity?: Activity | null;
}

export default function ActivityFormModal({
  isOpen,
  onClose,
  onSave,
  projects,
  defaultProjectId,
  defaultOutputId,
  editingActivity
}: ActivityFormModalProps) {
  const { language } = useLanguage();
  const isId = language === 'id';

  // Determine selected project
  const initialProjectId = defaultProjectId && defaultProjectId !== 'all'
    ? defaultProjectId
    : (projects[0]?.id || '');

  const [selectedProjId, setSelectedProjId] = useState<string>(initialProjectId);
  const [selectedOutcomeId, setSelectedOutcomeId] = useState<string>('');
  const [selectedOutputId, setSelectedOutputId] = useState<string>(defaultOutputId || '');

  // Form Fields
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [province, setProvince] = useState('');
  const [regency, setRegency] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [budgetAllocated, setBudgetAllocated] = useState<number>(50000000);
  const [budgetSpent, setBudgetSpent] = useState<number>(0);
  const [status, setStatus] = useState<'Direncanakan' | 'Sedang Berjalan' | 'Selesai' | 'Tertunda'>('Direncanakan');
  const [leadPerson, setLeadPerson] = useState('');

  const currentProject = projects.find(p => p.id === selectedProjId) || projects[0];

  const generateDefaultActivityCode = (proj: Project | undefined, outputId: string) => {
    const targetOutput = proj?.outcomes
      .flatMap(o => o.outputs)
      .find(op => op.id === outputId);
    const count = (targetOutput?.activities.length || 0) + 1;
    const opCodeNum = targetOutput ? targetOutput.code.replace('OP-', '') : '1.1';
    return `ACT-${opCodeNum}.${count}`;
  };

  const wasOpenRef = useRef(false);

  // Initialize modal state once when opened
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const ownerProj = editingActivity
      ? projects.find(p =>
          p.outcomes.some(oc =>
            oc.outputs.some(op => op.activities.some(a => a.id === editingActivity.id))
          )
        )
      : undefined;

    const resolvedProj =
      ownerProj ||
      projects.find(p => p.id === (defaultProjectId && defaultProjectId !== 'all' ? defaultProjectId : '')) ||
      projects[0];

    const resolvedProjId = resolvedProj?.id || '';
    const requestedOutputId = defaultOutputId || editingActivity?.outputId || '';

    const matchedOutcome =
      resolvedProj?.outcomes.find(oc =>
        oc.outputs.some(
          op =>
            op.id === requestedOutputId ||
            (editingActivity ? op.activities.some(a => a.id === editingActivity.id) : false)
        )
      ) || resolvedProj?.outcomes[0];

    const matchedOutput =
      matchedOutcome?.outputs.find(op => op.id === requestedOutputId) ||
      (editingActivity
        ? matchedOutcome?.outputs.find(op => op.activities.some(a => a.id === editingActivity.id))
        : undefined) ||
      matchedOutcome?.outputs[0];

    const resolvedOutcomeId = matchedOutcome?.id || '';
    const resolvedOutputId = matchedOutput?.id || '';

    setSelectedProjId(resolvedProjId);
    setSelectedOutcomeId(resolvedOutcomeId);
    setSelectedOutputId(resolvedOutputId);

    if (editingActivity) {
      setCode(editingActivity.code);
      setTitle(editingActivity.title);
      setDescription(editingActivity.description || '');
      setLocation(editingActivity.location || '');
      setProvince(editingActivity.province || resolvedProj?.province || '');
      setRegency(editingActivity.regency || '');
      setStartDate(editingActivity.startDate || '');
      setEndDate(editingActivity.endDate || '');
      setBudgetAllocated(editingActivity.budgetAllocated || 0);
      setBudgetSpent(editingActivity.budgetSpent || 0);
      setStatus(editingActivity.status || 'Direncanakan');
      setLeadPerson(editingActivity.leadPerson || '');
    } else {
      const today = new Date().toISOString().split('T')[0];
      setCode(generateDefaultActivityCode(resolvedProj, resolvedOutputId));
      setTitle('');
      setDescription('');
      setLocation(isId ? 'Aula Pertemuan Desa / Gedung Komunitas' : 'Village Hall / Community Center');
      setProvince(resolvedProj?.province || 'Jawa Barat');
      setRegency(resolvedProj?.targetLocations[0] || (isId ? 'Kabupaten Terkait' : 'Target Regency'));
      setStartDate(today);
      setEndDate(today);
      setBudgetAllocated(35000000);
      setBudgetSpent(0);
      setStatus('Direncanakan');
      setLeadPerson(resolvedProj?.teamMembers[0]?.name || 'Project Officer');
    }
  }, [isOpen, editingActivity, defaultProjectId, defaultOutputId, projects, isId]);

  const handleProjectChange = (newProjId: string) => {
    setSelectedProjId(newProjId);
    const nextProj = projects.find(p => p.id === newProjId);
    const firstOutcome = nextProj?.outcomes[0];
    const firstOutput = firstOutcome?.outputs[0];
    const nextOutputId = firstOutput?.id || '';
    setSelectedOutcomeId(firstOutcome?.id || '');
    setSelectedOutputId(nextOutputId);

    if (!editingActivity && nextProj) {
      setProvince(nextProj.province || 'Jawa Barat');
      setRegency(nextProj.targetLocations[0] || (isId ? 'Kabupaten Terkait' : 'Target Regency'));
      setLeadPerson(nextProj.teamMembers[0]?.name || 'Project Officer');
      setCode(generateDefaultActivityCode(nextProj, nextOutputId));
    }
  };

  const handleOutcomeChange = (newOutcomeId: string) => {
    setSelectedOutcomeId(newOutcomeId);
    const nextOutcome = currentProject?.outcomes.find(o => o.id === newOutcomeId);
    const nextOutputId = nextOutcome?.outputs[0]?.id || '';
    setSelectedOutputId(nextOutputId);

    if (!editingActivity) {
      setCode(generateDefaultActivityCode(currentProject, nextOutputId));
    }
  };

  const handleOutputChange = (newOutputId: string) => {
    setSelectedOutputId(newOutputId);
    if (!editingActivity) {
      setCode(generateDefaultActivityCode(currentProject, newOutputId));
    }
  };

  if (!isOpen) return null;

  const currentOutcome = currentProject?.outcomes.find(o => o.id === selectedOutcomeId) || currentProject?.outcomes[0];
  const availableOutputs = currentOutcome?.outputs || [];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !selectedProjId || !selectedOutputId) {
      alert(isId ? 'Mohon lengkapi judul kegiatan dan pastikan output proyek terpilih.' : 'Please fill in the activity title and ensure a project output is selected.');
      return;
    }

    onSave(selectedProjId, selectedOutputId, {
      id: editingActivity ? editingActivity.id : `act-${Date.now().toString().slice(-6)}`,
      outputId: selectedOutputId,
      code: code.trim() || `ACT-${Date.now().toString().slice(-4)}`,
      title: title.trim(),
      description: description.trim(),
      location: location.trim() || (isId ? 'Lokasi Kegiatan' : 'Activity Venue'),
      province: province.trim() || currentProject?.province || 'Jawa Barat',
      regency: regency.trim() || (isId ? 'Kabupaten Terkait' : 'Target Regency'),
      startDate: startDate || (editingActivity ? '' : new Date().toISOString().split('T')[0]),
      endDate: endDate || startDate || (editingActivity ? '' : new Date().toISOString().split('T')[0]),
      budgetAllocated: Number(budgetAllocated) || 0,
      budgetSpent: Number(budgetSpent) || 0,
      status: status,
      leadPerson: leadPerson.trim() || 'Project Coordinator',
      indicators: editingActivity?.indicators || [],
      createdAt: editingActivity?.createdAt || new Date().toISOString()
    });

    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl max-w-2xl w-full p-5 sm:p-7 shadow-2xl border border-orange-100 animate-in fade-in zoom-in-95 duration-150 my-auto">
        {/* Header */}
        <div className="flex items-start justify-between pb-4 border-b border-orange-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-200 text-orange-600 flex items-center justify-center">
              <CalendarCheck2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                {editingActivity 
                  ? (isId ? 'Edit Data Kegiatan' : 'Edit Activity Details')
                  : (isId ? 'Tambah Kegiatan Baru' : 'Add New Activity')}
              </h2>
              <p className="text-xs text-slate-500">
                {isId ? 'Input rencana kegiatan lapangan dan alokasikan ke kerangka logis (Output)' : 'Plan field activity and assign it to logframe outputs'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-orange-700 p-1.5 rounded-lg hover:bg-orange-50 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4 pt-4 text-xs">
          {/* Hierarchy Selection: Project, Outcome, Output */}
          <div className="bg-orange-50/50 p-3.5 rounded-xl border border-orange-200/70 space-y-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-orange-800 uppercase tracking-wider">
              <Layers className="w-3.5 h-3.5 text-orange-600" />
              <span>{isId ? 'Hierarki Logframe Proyek' : 'Project Logframe Hierarchy'}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {/* Project Select */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  1. {isId ? 'Pilih Proyek' : 'Select Project'}
                </label>
                <select
                  value={selectedProjId}
                  onChange={(e) => handleProjectChange(e.target.value)}
                  className="w-full p-2 bg-white border border-orange-200 rounded-lg text-slate-800 font-medium focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                >
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>{p.code} - {p.title}</option>
                  ))}
                </select>
              </div>

              {/* Outcome Select */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  2. {isId ? 'Pilih Outcome' : 'Select Outcome'}
                </label>
                <select
                  value={currentOutcome?.id || selectedOutcomeId}
                  onChange={(e) => handleOutcomeChange(e.target.value)}
                  className="w-full p-2 bg-white border border-orange-200 rounded-lg text-slate-800 font-medium focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                >
                  {currentProject?.outcomes.map(o => (
                    <option key={o.id} value={o.id} title={o.title}>
                      {o.code}: {o.title.length > 32 ? `${o.title.substring(0, 32)}...` : o.title}
                    </option>
                  ))}
                </select>
              </div>

              {/* Output Select */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  3. {isId ? 'Pilih Output (Keluaran)' : 'Select Output'}
                </label>
                <select
                  value={selectedOutputId}
                  onChange={(e) => handleOutputChange(e.target.value)}
                  className="w-full p-2 bg-white border border-orange-200 rounded-lg text-slate-800 font-medium focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                  required
                >
                  {availableOutputs.map(op => (
                    <option key={op.id} value={op.id} title={op.title}>
                      {op.code}: {op.title.length > 32 ? `${op.title.substring(0, 32)}...` : op.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Activity Core Info */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Kode Kegiatan *' : 'Activity Code *'}
              </label>
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="ACT-1.1.1"
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl font-bold text-orange-700 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Nama / Judul Kegiatan *' : 'Activity Title / Name *'}
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={isId ? 'Contoh: Pelatihan Fasilitator Pertanian Organik & Diversifikasi Pangan' : 'e.g., Organic Agriculture & Food Diversification Workshop'}
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 font-medium focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {isId ? 'Deskripsi / Sasaran Teknis Kegiatan' : 'Description / Technical Scope'}
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={isId ? 'Jelaskan ruang lingkup, metodologi, dan tujuan pelaksanaan kegiatan ini...' : 'Describe the methodology, scope, and objectives of this activity...'}
              className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
            />
          </div>

          {/* Location & PIC */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Lokasi / Venue Spesifik' : 'Specific Venue / Location'}
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder={isId ? 'Gedung Balai Desa Sukajaya' : 'Community Hall'}
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Kabupaten / Kota' : 'Regency / City'}
              </label>
              <input
                type="text"
                value={regency}
                onChange={(e) => setRegency(e.target.value)}
                placeholder={isId ? 'Kabupaten Garut' : 'Garut Regency'}
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Penanggung Jawab (PIC)' : 'Person in Charge (PIC)'}
              </label>
              <input
                type="text"
                value={leadPerson}
                onChange={(e) => setLeadPerson(e.target.value)}
                placeholder={isId ? 'Nama PIC Lapangan' : 'Field Officer Name'}
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>
          </div>

          {/* Dates & Status */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Tanggal Mulai' : 'Start Date'}
              </label>
              <input
                type="date"
                required={!editingActivity}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Tanggal Selesai' : 'End Date'}
              </label>
              <input
                type="date"
                required={!editingActivity}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Status Pelaksanaan' : 'Execution Status'}
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 font-semibold focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              >
                <option value="Direncanakan">📅 {isId ? 'Direncanakan' : 'Planned'}</option>
                <option value="Sedang Berjalan">⚡ {isId ? 'Sedang Berjalan' : 'In Progress'}</option>
                <option value="Selesai">✅ {isId ? 'Selesai' : 'Completed'}</option>
                <option value="Tertunda">⚠️ {isId ? 'Tertunda' : 'Delayed'}</option>
              </select>
            </div>
          </div>

          {/* Budget */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Alokasi Anggaran (IDR)' : 'Allocated Budget (IDR)'}
              </label>
              <input
                type="number"
                min="0"
                step="1000000"
                value={budgetAllocated}
                onChange={(e) => setBudgetAllocated(Number(e.target.value))}
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 font-medium focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isId ? 'Realisasi Anggaran Terpakai (IDR)' : 'Actual Spent Budget (IDR)'}
              </label>
              <input
                type="number"
                min="0"
                step="1000000"
                value={budgetSpent}
                onChange={(e) => setBudgetSpent(Number(e.target.value))}
                className="w-full p-2.5 bg-orange-50/30 border border-orange-200 rounded-xl text-slate-900 font-medium focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-orange-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition"
            >
              {isId ? 'Batal' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 text-xs font-bold bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-700 hover:to-amber-600 text-white rounded-xl shadow-md shadow-orange-500/20 transition flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {editingActivity 
                  ? (isId ? 'Simpan Perubahan' : 'Save Changes') 
                  : (isId ? 'Simpan Kegiatan Baru' : 'Save New Activity')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
