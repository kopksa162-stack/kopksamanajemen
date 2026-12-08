import React, { useState } from 'react';
import {
  Camera,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Send,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  sendRecoveryPasswordReset,
  signInWithGoogle,
  signInWithUsernameOrEmail,
} from '../firebase';
import { ORG_CONFIG } from '../types';
import { buildAdminResetWhatsAppUrl, isValidRecoveryEmail } from '../utils/authHelpers';

interface LoginViewProps {
  onError?: (msg: string) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ onError }) => {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingCredentials, setLoadingCredentials] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Modal Lupa Password
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [sendingReset, setSendingReset] = useState(false);
  const [resetFeedback, setResetFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const handleGoogleLogin = async () => {
    setLoadingGoogle(true);
    setErrorMsg(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      let friendly = 'Gagal masuk menggunakan akun Google. Pastikan pop-up login tidak diblokir.';
      if (raw.includes('popup-closed-by-user')) {
        friendly = 'Jendela pilih akun Google ditutup sebelum proses selesai.';
      } else if (raw.includes('network-request-failed')) {
        friendly = 'Koneksi internet bermasalah. Periksa jaringan Anda lalu coba lagi.';
      } else if (raw.includes('unauthorized-domain')) {
        friendly = 'Domain situs ini belum terdaftar di Authorized Domains Firebase Authentication.';
      }
      setErrorMsg(friendly);
      onError?.(friendly);
    } finally {
      setLoadingGoogle(false);
    }
  };

  const handleCredentialLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoadingCredentials(true);
    setErrorMsg(null);
    try {
      await signInWithUsernameOrEmail(identifier, password);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      let friendly = raw;
      if (
        raw.includes('auth/invalid-credential') ||
        raw.includes('auth/wrong-password') ||
        raw.includes('auth/user-not-found')
      ) {
        friendly =
          'Username/email atau password tidak sesuai. Jika Anda sudah memverifikasi Email Pemulihan di Profil, Anda juga dapat login menggunakan Email Pemulihan tersebut.';
      } else if (raw.includes('auth/user-disabled')) {
        friendly = 'Akun Anda sedang dinonaktifkan. Hubungi Administrator KSA.';
      } else if (raw.includes('auth/too-many-requests')) {
        friendly = 'Terlalu banyak percobaan gagal. Tunggu beberapa saat atau gunakan Lupa Password.';
      } else if (raw.includes('auth/operation-not-allowed')) {
        friendly = 'Login Email/Password belum diaktifkan oleh Admin di Firebase Console.';
      } else if (raw.includes('network-request-failed')) {
        friendly = 'Koneksi internet bermasalah. Periksa jaringan Anda lalu coba lagi.';
      }
      setErrorMsg(friendly);
      onError?.(friendly);
    } finally {
      setLoadingCredentials(false);
    }
  };

  const openForgotModal = () => {
    setResetIdentifier(identifier.trim());
    setResetFeedback(null);
    setForgotOpen(true);
  };

  const handleSendResetEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetFeedback(null);
    const clean = resetIdentifier.trim().toLowerCase();

    if (!clean.includes('@')) {
      setResetFeedback({
        type: 'info',
        text: 'Akun dengan username internal (@ksa.internal) belum memiliki kotak masuk email langsung. Masukkan Email Pemulihan asli yang sudah Anda verifikasi di Profil, atau klik tombol WhatsApp Admin di bawah.',
      });
      return;
    }

    if (!isValidRecoveryEmail(clean)) {
      setResetFeedback({
        type: 'error',
        text: 'Masukkan alamat Email Pemulihan asli yang valid (bukan domain @ksa.internal).',
      });
      return;
    }

    setSendingReset(true);
    try {
      await sendRecoveryPasswordReset(clean);
      setResetFeedback({
        type: 'success',
        text: `Jika email pemulihan ${clean} sudah tertaut dan terverifikasi pada akun Anda, tautan reset password telah dikirim. Periksa Kotak Masuk atau folder Spam.`,
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      let msg = 'Gagal mengirim tautan reset password.';
      if (raw.includes('auth/too-many-requests')) {
        msg = 'Terlalu banyak permintaan reset. Tunggu beberapa menit sebelum mencoba lagi.';
      } else if (raw.includes('auth/invalid-email')) {
        msg = 'Format email tidak valid.';
      }
      setResetFeedback({ type: 'error', text: msg });
    } finally {
      setSendingReset(false);
    }
  };

  const busy = loadingGoogle || loadingCredentials;
  const adminWaResetUrl = buildAdminResetWhatsAppUrl(ORG_CONFIG.telp, resetIdentifier);

  return (
    <div className="w-full max-w-4xl mx-auto my-auto py-4 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
      {/* Kolom Kiri: Identitas KSA */}
      <div className="lg:col-span-6 bg-[#0F2B5C] text-white rounded-3xl p-6 sm:p-8 flex flex-col justify-between shadow-sm">
        <div className="space-y-5">
          <div className="inline-flex p-3 rounded-2xl bg-white shadow-sm">
            <img
              src="./assets/aistudio/logo_koperasi_413a9e55.png"
              alt="Logo Koperasi Karya Sedana Artha"
              className="w-16 h-16 object-contain"
              referrerPolicy="no-referrer"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = './assets/logo.png';
              }}
            />
          </div>

          <div className="space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight text-balance">
              {ORG_CONFIG.nama}
            </h2>
            <p className="text-sm text-[#EAB308] italic">
              &ldquo;{ORG_CONFIG.tagline}&rdquo;
            </p>
          </div>

          <div className="space-y-3 pt-2 border-t border-white/15 text-xs text-white/85">
            <div className="flex items-start gap-2.5">
              <MapPin className="w-4 h-4 text-[#EAB308] shrink-0 mt-0.5" />
              <span>Validasi Geofencing GPS presisi tinggi dengan deteksi anti-Fake GPS.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Camera className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
              <span>Swafoto langsung ber-watermark waktu WITA dan koordinat kantor.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
              <span>Mendukung login Akun Google dan Username &amp; Password dari Admin.</span>
            </div>
          </div>
        </div>

        <div className="pt-6 mt-6 border-t border-white/15 text-[11px] text-white/75 space-y-1">
          <p>{ORG_CONFIG.alamat}</p>
          <p>
            Telp/WA: {ORG_CONFIG.telp} · Email: {ORG_CONFIG.email}
          </p>
        </div>
      </div>

      {/* Kolom Kanan: Kartu Masuk (Username/Password & Google) */}
      <div className="lg:col-span-6 bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 flex flex-col justify-center space-y-5 shadow-sm">
        <div className="space-y-1.5 border-b border-slate-100 pb-4">
          <h3 className="text-xl font-bold text-slate-900">Masuk ke Sistem Presensi</h3>
          <p className="text-xs sm:text-sm text-slate-500">
            Gunakan Username &amp; Password dari Admin atau masuk dengan akun Google terdaftar.
          </p>
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs leading-relaxed">
            {errorMsg}
          </div>
        )}

        {/* Form Login Username & Password */}
        <form onSubmit={handleCredentialLogin} className="space-y-3.5 text-xs">
          <div className="space-y-1.5">
            <label htmlFor="login-identifier" className="font-semibold text-slate-700">
              Username atau Email Terdaftar
            </label>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="login-identifier"
                type="text"
                required
                autoComplete="username"
                disabled={busy}
                placeholder="Contoh: budi.santoso"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F2B5C] disabled:bg-slate-50"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="login-password" className="font-semibold text-slate-700">
                Password
              </label>
              <button
                type="button"
                onClick={openForgotModal}
                disabled={busy}
                className="text-[11px] font-semibold text-[#0F2B5C] hover:underline cursor-pointer"
              >
                Lupa Password?
              </button>
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="current-password"
                disabled={busy}
                placeholder="Minimal 6 karakter"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full min-h-[44px] pl-10 pr-10 py-2.5 rounded-xl border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F2B5C] disabled:bg-slate-50"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[46px] bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold text-sm py-2.5 px-5 rounded-xl shadow-xs transition flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-60 cursor-pointer"
          >
            {loadingCredentials ? (
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <KeyRound className="w-4 h-4" />
            )}
            <span>{loadingCredentials ? 'Memverifikasi Akun...' : 'Masuk dengan Username'}</span>
          </button>
        </form>

        {/* Pemisah */}
        <div className="relative flex items-center py-0.5">
          <div className="flex-grow border-t border-slate-200" />
          <span className="shrink mx-3 text-[11px] font-medium text-slate-400">
            atau masuk dengan
          </span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        {/* Tombol Google */}
        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={busy}
          className="w-full min-h-[46px] bg-white hover:bg-slate-50 text-slate-900 font-semibold text-sm py-2.5 px-5 rounded-xl border border-slate-300 shadow-xs transition flex items-center justify-center gap-3 active:scale-[0.99] disabled:opacity-60 cursor-pointer"
        >
          {loadingGoogle ? (
            <span className="w-5 h-5 border-2 border-[#0F2B5C] border-t-transparent rounded-full animate-spin" />
          ) : (
            <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
          )}
          <span className="whitespace-nowrap">
            {loadingGoogle ? 'Menghubungkan Akun Google...' : 'Masuk dengan Akun Google'}
          </span>
        </button>

        <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 text-[11px] text-slate-600 leading-relaxed">
          <span className="font-semibold text-slate-800">Catatan Akses:</span> Jika belum memiliki
          akun username atau email undangan, hubungi Administrator KSA di WhatsApp{' '}
          <span className="font-mono font-semibold text-slate-800">{ORG_CONFIG.telp}</span>.
        </div>
      </div>

      {/* Modal Lupa Password */}
      {forgotOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-3xl max-w-md w-full overflow-hidden border border-slate-200 shadow-2xl">
            <div className="px-5 py-4 bg-[#0F2B5C] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#EAB308]" />
                <h3 className="text-sm font-bold">Lupa Password Akun KSA</h3>
              </div>
              <button
                type="button"
                onClick={() => setForgotOpen(false)}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                aria-label="Tutup modal lupa password"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Masukkan <span className="font-semibold text-slate-800">Email Pemulihan asli</span>{' '}
                yang sudah diverifikasi di Profil untuk reset mandiri, atau isi{' '}
                <span className="font-semibold text-slate-800">Username</span> Anda lalu hubungi Admin via WhatsApp.
              </p>

              <form onSubmit={handleSendResetEmail} className="space-y-3">
                <div className="space-y-1.5">
                  <label className="font-semibold text-slate-700 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-[#0F2B5C]" />
                    <span>Email Pemulihan / Username</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="email.pemulihan@gmail.com atau username"
                    value={resetIdentifier}
                    onChange={(e) => setResetIdentifier(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#0F2B5C]"
                  />
                </div>

                {resetFeedback && (
                  <div
                    className={`p-3 rounded-xl border leading-relaxed ${
                      resetFeedback.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : resetFeedback.type === 'error'
                        ? 'bg-red-50 border-red-200 text-red-700'
                        : 'bg-sky-50 border-sky-200 text-sky-900'
                    }`}
                  >
                    {resetFeedback.text}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={sendingReset}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {sendingReset ? 'Mengirim Tautan...' : 'Kirim Link Reset ke Email Pemulihan'}
                  </span>
                </button>
              </form>

              <div className="border-t border-slate-100 pt-4 space-y-2.5">
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Belum menautkan email pemulihan atau masih memakai akun internal{' '}
                  <span className="font-mono">@ksa.internal</span>? Minta reset cepat ke Admin melalui WhatsApp:
                </p>
                <a
                  href={adminWaResetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold flex items-center justify-center gap-2 transition"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Kirim Permintaan Reset ke WhatsApp Admin</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
