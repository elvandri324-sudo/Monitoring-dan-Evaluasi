import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface LoginPageProps {
  onSignInWithGoogle: () => Promise<void>;
  isConnecting: boolean;
  errorMessage: string | null;
  errorCode: string | null;
}

export default function LoginPage({
  onSignInWithGoogle,
  isConnecting,
  errorMessage,
  errorCode,
}: LoginPageProps) {
  const { language, setLanguage } = useLanguage();
  const isId = language === 'id';
  const [copiedHost, setCopiedHost] = useState(false);

  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';

  const handleCopyHost = () => {
    if (!currentHost || typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard.writeText(currentHost);
    setCopiedHost(true);
    setTimeout(() => setCopiedHost(false), 2000);
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-white via-[#FFFBF7] to-orange-50/70 flex flex-col justify-center items-center p-4 sm:p-6 py-8 sm:py-10 overflow-x-hidden">
      <div className="w-full max-w-md min-w-0">
        {/* Brand Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-orange-500 via-orange-600 to-amber-500 text-white shadow-lg shadow-orange-500/30 mb-3">
            <BarChart3 className="w-8 h-8" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            M&E Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {isId
              ? 'Sistem Informasi Monitoring dan Evaluasi Proyek Real-Time'
              : 'Real-Time Integrated Project Monitoring & Evaluation System'}
          </p>

          {/* Language Toggle */}
          <div className="inline-flex items-center bg-white p-1 rounded-xl border border-orange-200/80 shadow-2xs mt-3 text-xs">
            <button
              type="button"
              onClick={() => setLanguage('id')}
              className={`px-2.5 py-1 rounded-lg font-bold transition flex items-center gap-1 ${
                isId ? 'bg-orange-600 text-white shadow-2xs' : 'text-slate-600 hover:text-orange-700'
              }`}
            >
              <span>🇮🇩</span>
              <span>Bahasa ID</span>
            </button>
            <button
              type="button"
              onClick={() => setLanguage('en')}
              className={`px-2.5 py-1 rounded-lg font-bold transition flex items-center gap-1 ${
                !isId ? 'bg-orange-600 text-white shadow-2xs' : 'text-slate-600 hover:text-orange-700'
              }`}
            >
              <span>🇬🇧</span>
              <span>English</span>
            </button>
          </div>
        </div>

        {/* Sign-In Card */}
        <div className="bg-white rounded-2xl border border-orange-100 shadow-xl shadow-orange-950/5 p-6 sm:p-8 space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900">
              {isId ? 'Masuk ke Dashboard' : 'Sign in to Dashboard'}
            </h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              {isId
                ? 'Masuk dengan akun Google Anda untuk mengakses dan menyimpan seluruh data monitoring secara real time dari perangkat mana saja.'
                : 'Sign in with your Google account to view and save all monitoring data in real time from any device.'}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-orange-50/60 border border-orange-100 flex items-start gap-3">
            <Cloud className="w-5 h-5 text-orange-600 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-700 space-y-1">
              <p className="font-semibold text-slate-900">
                {isId ? 'Sinkronisasi Cloud Real-Time Aktif' : 'Real-Time Cloud Sync Enabled'}
              </p>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {isId
                  ? 'Semua perubahan proyek, kegiatan, penerima manfaat, dan laporan tersimpan langsung di database cloud dan tampil seragam di semua browser.'
                  : 'All project, activity, beneficiary, and report updates save directly to the cloud database and stay in sync across every browser.'}
              </p>
            </div>
          </div>

          {/* Error Notice */}
          {errorMessage && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2.5 text-rose-900 text-xs">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <p className="flex-1 font-medium leading-relaxed">{errorMessage}</p>
              </div>

              {errorCode === 'auth/unauthorized-domain' && currentHost && (
                <div className="bg-white border border-rose-200 rounded-lg p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <code className="text-[11px] font-mono text-slate-800 truncate">{currentHost}</code>
                    <button
                      type="button"
                      onClick={handleCopyHost}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-orange-50 hover:bg-orange-100 text-orange-700 font-semibold text-[11px] shrink-0"
                    >
                      {copiedHost ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedHost ? (isId ? 'Tersalin' : 'Copied') : (isId ? 'Salin' : 'Copy')}</span>
                    </button>
                  </div>
                  <a
                    href="https://console.firebase.google.com/project/promising-bolt-zbcxw/authentication/settings"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-700 hover:text-orange-800 hover:underline"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{isId ? 'Buka Pengaturan Authorized Domains Firebase' : 'Open Firebase Authorized Domains Settings'}</span>
                  </a>
                </div>
              )}

              {errorCode === 'auth/popup-blocked' && currentUrl && (
                <a
                  href={currentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-lg bg-white border border-rose-200 hover:bg-rose-100/50 text-rose-800 font-semibold text-[11px] transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{isId ? 'Buka Aplikasi di Tab Browser Penuh' : 'Open App in Full Browser Tab'}</span>
                </a>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => void onSignInWithGoogle()}
            disabled={isConnecting}
            className="w-full py-3 px-4 bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-700 hover:to-amber-600 disabled:opacity-60 text-white font-semibold text-sm rounded-xl shadow-md shadow-orange-500/30 flex items-center justify-center gap-2.5 transition cursor-pointer"
          >
            {isConnecting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>{isId ? 'Menghubungkan ke Cloud...' : 'Connecting to Cloud...'}</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>{isId ? 'Masuk dengan Akun Google' : 'Sign in with Google'}</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>

          {/* Feature Highlights */}
          <div className="pt-2 border-t border-orange-100 flex items-center justify-around text-[11px] text-slate-500">
            <span className="flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-orange-500" />
              {isId ? 'Simpan Real-Time' : 'Real-Time Save'}
            </span>
            <span className="flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-orange-500" />
              {isId ? 'Akses Multi-Perangkat' : 'Cross-Device Sync'}
            </span>
          </div>
        </div>

        <div className="text-center mt-6 text-xs text-slate-400">
          &copy; {new Date().getFullYear()}{' '}
          {isId
            ? 'Sistem Informasi Monitoring dan Evaluasi Proyek'
            : 'Project Monitoring & Evaluation Information System'}
        </div>
      </div>
    </div>
  );
}
