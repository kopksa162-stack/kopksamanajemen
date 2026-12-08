import React, { useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Banknote,
  Building2,
  ChevronDown,
  ChevronUp,
  Download,
  Lock,
  LogOut,
  MailCheck,
  Phone,
  Save,
  UserCheck,
} from 'lucide-react';
import { auth, requestRecoveryEmailVerification, signOutUser } from '../firebase';
import { fetchApprovalRequests } from '../services/approvalService';
import { updateOwnProfile } from '../services/firestoreService';
import { fetchMyPublishedPaySlips } from '../services/payrollService';
import {
  ORG_CONFIG,
  type CombinedUserRow,
  type UserPrivateInfo,
  type UserProfile,
} from '../types';
import type { ApprovalRequestDoc, PaySlipDoc } from '../types/kepegawaian';
import {
  isInternalAuthEmail,
  isValidRecoveryEmail,
  isValidWhatsAppNumber,
  normalizeWhatsAppNumber,
} from '../utils/authHelpers';
import { exportSlipGajiPdf } from '../utils/exportSlipGaji';
import type { SimulationRoleOption } from '../utils/impersonation';
import { formatPeriodeTanggalLabel, formatRupiah } from '../utils/payrollCalculator';
import { SimulationSwitcher } from './SimulationSwitcher';

interface ProfilViewProps {
  profile: UserProfile;
  privateInfo: UserPrivateInfo | null;
  isSimulating?: boolean;
  isRealAdmin?: boolean;
  simulatedRole?: SimulationRoleOption;
  simulatedUserId?: string;
  simRoleUsers?: CombinedUserRow[];
  loadingSimUsers?: boolean;
  onChangeSimulatedRole?: (role: SimulationRoleOption) => void;
  onChangeSimulatedUserId?: (userId: string) => void;
  onRefreshSimUsers?: () => void;
  onExitSimulation?: () => void;
  onProfileUpdated: (next: UserProfile, nextPriv: UserPrivateInfo | null) => void;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const ProfilView: React.FC<ProfilViewProps> = ({
  profile,
  privateInfo,
  isSimulating = false,
  isRealAdmin = false,
  simulatedRole = 'Admin',
  simulatedUserId = '',
  simRoleUsers = [],
  loadingSimUsers = false,
  onChangeSimulatedRole,
  onChangeSimulatedUserId,
  onRefreshSimUsers,
  onExitSimulation,
  onProfileUpdated,
  onToast,
}) => {
  const [nama, setNama] = useState(profile.nama);
  const [recoveryEmail, setRecoveryEmail] = useState(profile.recoveryEmail || '');
  const [whatsappNumber, setWhatsappNumber] = useState(
    profile.whatsappNumber || (privateInfo?.noHp && privateInfo.noHp !== '-' ? privateInfo.noHp : '')
  );
  const [saving, setSaving] = useState(false);
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [mySlips, setMySlips] = useState<PaySlipDoc[]>([]);
  const [loadingSlips, setLoadingSlips] = useState(true);
  const [slipFilter, setSlipFilter] = useState<'semua' | 'bulanan' | 'thr' | 'shu'>('semua');
  const [expandedSlipId, setExpandedSlipId] = useState<string | null>(null);
  const [approvalReqs, setApprovalReqs] = useState<ApprovalRequestDoc[]>([]);

  useEffect(() => {
    setNama(profile.nama);
    setRecoveryEmail(profile.recoveryEmail || '');
    setWhatsappNumber(
      profile.whatsappNumber || (privateInfo?.noHp && privateInfo.noHp !== '-' ? privateInfo.noHp : '')
    );
  }, [profile.uid, profile.nama, profile.recoveryEmail, profile.whatsappNumber, privateInfo?.noHp]);

  const authUser = auth.currentUser;
  const currentAuthEmail = isSimulating
    ? privateInfo?.email || (profile.username ? `${profile.username}@ksa.internal` : '-')
    : authUser?.email || privateInfo?.email || '-';
  const isInternalAuth = isInternalAuthEmail(currentAuthEmail);
  const isAuthEmailVerified = isSimulating
    ? Boolean(currentAuthEmail && currentAuthEmail !== '-' && !isInternalAuth)
    : Boolean(authUser?.emailVerified);
  const normalizedWaPreview = normalizeWhatsAppNumber(whatsappNumber);

  useEffect(() => {
    let cancelled = false;
    setLoadingSlips(true);
    Promise.all([
      fetchMyPublishedPaySlips(profile.uid, 100),
      fetchApprovalRequests(profile, 60).catch(() => []),
    ])
      .then(([slips, reqs]) => {
        if (cancelled) return;
        setMySlips(slips);
        setApprovalReqs(reqs.filter((r) => r.jenis === 'slipGaji'));
        if (slips.length > 0) {
          setExpandedSlipId((prev) => prev || slips[0].id);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingSlips(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profile]);

  const filteredSlips = useMemo(() => {
    if (slipFilter === 'semua') return mySlips;
    return mySlips.filter((s) => (s.jenisSlip || 'bulanan') === slipFilter);
  }, [mySlips, slipFilter]);

  const approvalByRunId = useMemo(() => {
    const map = new Map<string, ApprovalRequestDoc>();
    for (const r of approvalReqs) {
      map.set(r.modulRefId, r);
    }
    return map;
  }, [approvalReqs]);

  const handleDownloadSlip = (slip: PaySlipDoc) => {
    try {
      const msg = exportSlipGajiPdf(slip, approvalByRunId.get(slip.runId));
      onToast(msg, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengunduh PDF Slip.', 'error');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSimulating) {
      onToast(
        'Mode Simulasi: Perubahan profil tidak disimpan ke server agar data akun pegawai asli tetap aman.',
        'info'
      );
      return;
    }
    if (nama.trim().length < 2) {
      onToast('Nama lengkap minimal 2 karakter.', 'error');
      return;
    }
    if (!isValidRecoveryEmail(recoveryEmail)) {
      onToast('Masukkan Email Pemulihan asli yang valid (bukan @ksa.internal).', 'error');
      return;
    }
    if (!isValidWhatsAppNumber(normalizedWaPreview)) {
      onToast('Nomor WhatsApp wajib valid format Indonesia (628... atau 08...).', 'error');
      return;
    }

    setSaving(true);
    try {
      const saved = await updateOwnProfile(profile.uid, {
        nama,
        noHp: normalizedWaPreview,
        recoveryEmail,
        whatsappNumber: normalizedWaPreview,
      });

      const nextProfile: UserProfile = {
        ...profile,
        nama: nama.trim(),
        recoveryEmail: saved.recoveryEmail ?? recoveryEmail.trim().toLowerCase(),
        whatsappNumber: saved.whatsappNumber ?? normalizedWaPreview,
      };
      const nextPriv: UserPrivateInfo | null = privateInfo
        ? { ...privateInfo, noHp: saved.whatsappNumber ?? normalizedWaPreview }
        : null;

      onProfileUpdated(nextProfile, nextPriv);
      onToast('Profil dan kontak pemulihan Anda berhasil diperbarui.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui profil.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyRecoveryEmail = async () => {
    if (isSimulating) {
      onToast(
        'Mode Simulasi: Verifikasi email Auth dinonaktifkan agar akun Auth Admin tidak berubah.',
        'info'
      );
      return;
    }
    const cleanEmail = recoveryEmail.trim().toLowerCase();
    if (!isValidRecoveryEmail(cleanEmail)) {
      onToast('Masukkan Email Pemulihan asli yang valid terlebih dahulu.', 'error');
      return;
    }
    if (whatsappNumber.trim() && !isValidWhatsAppNumber(normalizedWaPreview)) {
      onToast('Perbaiki format Nomor WhatsApp terlebih dahulu sebelum menyimpan.', 'error');
      return;
    }

    setVerifyingEmail(true);
    try {
      // Simpan ke Firestore lebih dulu agar profil sinkron
      const saved = await updateOwnProfile(profile.uid, {
        nama: nama.trim().length >= 2 ? nama : profile.nama,
        noHp: isValidWhatsAppNumber(normalizedWaPreview)
          ? normalizedWaPreview
          : profile.whatsappNumber || privateInfo?.noHp || '-',
        recoveryEmail: cleanEmail,
        whatsappNumber: isValidWhatsAppNumber(normalizedWaPreview)
          ? normalizedWaPreview
          : undefined,
      });

      onProfileUpdated(
        {
          ...profile,
          nama: nama.trim().length >= 2 ? nama.trim() : profile.nama,
          recoveryEmail: saved.recoveryEmail ?? cleanEmail,
          whatsappNumber: saved.whatsappNumber ?? profile.whatsappNumber,
        },
        privateInfo
          ? {
              ...privateInfo,
              noHp: saved.whatsappNumber ?? privateInfo.noHp,
            }
          : null
      );

      await requestRecoveryEmailVerification(cleanEmail);
      onToast(
        `Tautan verifikasi dikirim ke ${cleanEmail}. Klik link di email Anda agar reset password mandiri aktif.`,
        'success'
      );
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('auth/requires-recent-login')) {
        onToast(
          'Demi keamanan, silakan keluar akun lalu masuk kembali sebelum mengirim verifikasi email baru.',
          'error'
        );
      } else if (raw.includes('auth/email-already-in-use')) {
        onToast('Email tersebut sudah terdaftar pada akun lain di sistem.', 'error');
      } else {
        onToast(raw || 'Gagal mengirim tautan verifikasi email.', 'error');
      }
    } finally {
      setVerifyingEmail(false);
    }
  };

  const handleLogout = async () => {
    if (isSimulating) {
      onExitSimulation?.();
      return;
    }
    await signOutUser();
    onToast('Anda telah keluar dari sesi aplikasi.', 'info');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {isRealAdmin && onChangeSimulatedRole && onChangeSimulatedUserId && (
        <div className="lg:col-span-12">
          <SimulationSwitcher
            variant="card"
            simulatedRole={simulatedRole}
            simulatedUserId={simulatedUserId}
            roleUsers={simRoleUsers}
            loadingUsers={loadingSimUsers}
            onChangeRole={onChangeSimulatedRole}
            onChangeUserId={onChangeSimulatedUserId}
            onRefreshUsers={onRefreshSimUsers}
          />
        </div>
      )}
      {/* Kartu Profil Pegawai */}
      <form
        onSubmit={handleSaveProfile}
        className="lg:col-span-6 bg-white rounded-3xl border border-slate-200 p-6 space-y-4 shadow-sm"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <UserCheck className="w-5 h-5 text-[#0F2B5C]" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">Profil Akun Anda</h3>
              <p className="text-[11px] text-slate-500">
                Role: {profile.role} · NIP: {profile.nip}
                {profile.statusKepegawaian ? ` · Status: ${profile.statusKepegawaian}` : ''}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <label className="font-semibold text-slate-700">Username Login</label>
            <input
              type="text"
              disabled
              value={profile.username ? `@${profile.username}` : 'Login Akun Google'}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-600 font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <label className="font-semibold text-slate-700">Identitas Auth Saat Ini</label>
            <input
              type="text"
              disabled
              value={currentAuthEmail}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-500 font-mono"
            />
          </div>
        </div>

        <div className="space-y-1.5 text-xs">
          <label className="font-semibold text-slate-700">Nama Lengkap</label>
          <input
            type="text"
            required
            minLength={2}
            value={nama}
            onChange={(e) => setNama(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <label className="font-semibold text-slate-700">Jabatan (Ditetapkan Admin)</label>
            <input
              type="text"
              disabled
              value={`${profile.jabatan}${profile.jabatanKode ? ` (${profile.jabatanKode})` : ''}`}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-500"
            />
          </div>
          <div className="space-y-1.5">
            <label className="font-semibold text-slate-700">Unit / Tanggal Masuk</label>
            <input
              type="text"
              disabled
              value={`${profile.unit || 'Kantor Pusat'} · ${profile.tglMasuk || '-'}`}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-500"
            />
          </div>
        </div>

        {/* Email Pemulihan + Verifikasi Firebase Auth */}
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <label className="font-semibold text-slate-800">Email Pemulihan Asli</label>
            {isAuthEmailVerified && !isInternalAuth ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16A34A]">
                <BadgeCheck className="w-3.5 h-3.5" />
                <span>Terverifikasi Auth</span>
              </span>
            ) : (
              <span className="text-[11px] font-medium text-amber-700">
                Belum ditautkan ke Auth
              </span>
            )}
          </div>
          <input
            type="email"
            required
            placeholder="email.pribadi@gmail.com"
            value={recoveryEmail}
            onChange={(e) => setRecoveryEmail(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
          />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-0.5">
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Verifikasi ke Firebase Auth agar fitur Lupa Password dapat mengirim tautan langsung ke email ini.
            </p>
            <button
              type="button"
              onClick={() => void handleVerifyRecoveryEmail()}
              disabled={verifyingEmail || saving}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white border border-[#0F2B5C]/30 text-[#0F2B5C] hover:bg-[#0F2B5C]/5 text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
            >
              <MailCheck className="w-3.5 h-3.5" />
              <span>{verifyingEmail ? 'Mengirim...' : 'Verifikasi Email'}</span>
            </button>
          </div>
        </div>

        <div className="space-y-1.5 text-xs">
          <label className="font-semibold text-slate-700 flex items-center gap-1.5">
            <Phone className="w-3.5 h-3.5 text-[#16A34A]" />
            <span>Nomor WhatsApp Aktif (Format 628...)</span>
          </label>
          <input
            type="tel"
            required
            placeholder="0821xxxxxxxx atau 62821xxxxxxxx"
            value={whatsappNumber}
            onChange={(e) => setWhatsappNumber(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 font-mono"
          />
          <p className="text-[11px] text-slate-500">
            Format tersimpan:{' '}
            <span className="font-mono font-semibold text-slate-700">
              {normalizedWaPreview || '-'}
            </span>
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Profil'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>{isSimulating ? 'Keluar Mode Simulasi' : 'Keluar Akun'}</span>
          </button>
        </div>
      </form>

      {/* Kartu Tentang Koperasi */}
      <div className="lg:col-span-6 bg-white rounded-3xl border border-slate-200 p-6 space-y-5 shadow-sm">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
          <img
            src="./assets/aistudio/logo_koperasi_413a9e55.png"
            alt="Logo KSA"
            className="w-12 h-12 object-contain rounded-xl border border-slate-100 p-1"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = './assets/logo.png';
            }}
          />
          <div>
            <h3 className="text-base font-bold text-[#0F2B5C]">{ORG_CONFIG.nama}</h3>
            <p className="text-xs italic text-slate-500">&ldquo;{ORG_CONFIG.tagline}&rdquo;</p>
          </div>
        </div>

        <div className="space-y-3 text-xs text-slate-600 leading-relaxed">
          <div className="flex items-start gap-2.5">
            <Building2 className="w-4 h-4 text-[#0F2B5C] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">{ORG_CONFIG.badanHukum}</p>
              <p>{ORG_CONFIG.alamat}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <div>
              <span className="text-slate-400 block">Kontak Resmi / WA</span>
              <span className="font-semibold text-slate-900 font-mono">{ORG_CONFIG.telp}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Email Resmi Koperasi</span>
              <span className="font-semibold text-slate-900">{ORG_CONFIG.email}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Instagram &amp; TikTok</span>
              <span className="font-semibold text-slate-900">@{ORG_CONFIG.sosmed.instagram}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Facebook</span>
              <span className="font-semibold text-slate-900">{ORG_CONFIG.sosmed.facebook}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Slip Gaji, THR & Jasa SHU Digital Saya */}
      <div className="lg:col-span-12 bg-white rounded-3xl border border-slate-200 p-6 space-y-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-2.5">
            <Banknote className="w-5 h-5 text-[#0F2B5C] mt-0.5 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Slip Gaji, THR &amp; Jasa SHU Digital Saya
              </h3>
              <p className="text-xs text-slate-500">
                Arsip permanen slip yang telah dikunci Final oleh pengelola Payroll KSA.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 text-xs">
            {(
              [
                { id: 'semua', label: 'Semua' },
                { id: 'bulanan', label: 'Gaji Periode' },
                { id: 'thr', label: 'THR' },
                { id: 'shu', label: 'Jasa SHU' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSlipFilter(f.id)}
                className={`min-h-[34px] px-3 py-1.5 rounded-xl font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  slipFilter === f.id
                    ? 'bg-[#0F2B5C] text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {loadingSlips ? (
          <p className="text-xs text-slate-500 py-6 text-center">Memuat riwayat slip digital...</p>
        ) : filteredSlips.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-2xl">
            Belum ada slip digital berstatus Final (Terkunci) untuk kategori ini.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredSlips.map((slip) => {
              const isOpen = expandedSlipId === slip.id;
              const jenis = slip.jenisSlip || 'bulanan';
              const jenisTitle =
                jenis === 'thr'
                  ? 'Tunjangan Hari Raya (THR)'
                  : jenis === 'shu'
                  ? 'Pembagian Jasa SHU'
                  : 'Slip Gaji Periode';

              return (
                <div key={slip.id} className="border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="p-4 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setExpandedSlipId(isOpen ? null : slip.id)}
                      className="text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500">
                        <span className="text-[#0F2B5C]">{jenisTitle}</span>
                        <span>·</span>
                        <span>
                          {formatPeriodeTanggalLabel(
                            slip.periodeMulai,
                            slip.periodeSelesai,
                            slip.periodeBulan
                          )}
                        </span>
                        {slip.nomorSkGaji && (
                          <>
                            <span>·</span>
                            <span className="font-mono">SK {slip.nomorSkGaji}</span>
                          </>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-3">
                        <span className="text-base font-bold text-slate-900 font-mono tabular-nums">
                          {formatRupiah(slip.gajiBersih)}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                          <Lock className="w-3 h-3" /> Final Terkunci
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0 text-xs">
                      <button
                        type="button"
                        onClick={() => handleDownloadSlip(slip)}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedSlipId(isOpen ? null : slip.id)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1 cursor-pointer"
                      >
                        <span>{isOpen ? 'Tutup' : 'Rincian'}</span>
                        {isOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="p-4 bg-white border-t border-slate-100 space-y-4 text-xs">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Rincian Pendapatan */}
                        <div className="space-y-1.5">
                          <h4 className="font-bold text-emerald-800 border-b border-slate-100 pb-1">
                            Rincian Pendapatan
                          </h4>
                          {(slip.gajiPokok > 0 || jenis === 'bulanan') && (
                            <div className="flex justify-between py-0.5">
                              <span className="text-slate-600">Gaji Pokok (SK)</span>
                              <span className="font-mono tabular-nums font-medium">
                                {formatRupiah(slip.gajiPokok)}
                              </span>
                            </div>
                          )}
                          {slip.komponenPendapatan.map((kp, i) => (
                            <div key={`${kp.kode}_${i}`} className="flex justify-between py-0.5">
                              <span className="text-slate-600">{kp.nama}</span>
                              <span className="font-mono tabular-nums font-medium">
                                {formatRupiah(kp.nominal)}
                              </span>
                            </div>
                          ))}
                          {(slip.jamLemburKerja ?? 0) > 0 && (
                            <div className="flex justify-between py-0.5">
                              <span className="text-slate-600">
                                Lembur Hari Kerja ({slip.jamLemburKerja} jam)
                              </span>
                              <span className="font-mono tabular-nums font-medium">
                                {formatRupiah(slip.upahLemburKerja ?? 0)}
                              </span>
                            </div>
                          )}
                          {(slip.jamLemburLibur ?? 0) > 0 && (
                            <div className="flex justify-between py-0.5">
                              <span className="text-slate-600">
                                Lembur Hari Libur ({slip.jamLemburLibur} jam)
                              </span>
                              <span className="font-mono tabular-nums font-medium">
                                {formatRupiah(slip.upahLemburLibur ?? 0)}
                              </span>
                            </div>
                          )}
                          {(slip.jamLemburKerja ?? 0) === 0 &&
                            (slip.jamLemburLibur ?? 0) === 0 &&
                            slip.upahLembur > 0 && (
                              <div className="flex justify-between py-0.5">
                                <span className="text-slate-600">
                                  Upah Lembur ({slip.jamLembur} jam)
                                </span>
                                <span className="font-mono tabular-nums font-medium">
                                  {formatRupiah(slip.upahLembur)}
                                </span>
                              </div>
                            )}
                          <div className="flex justify-between pt-1.5 border-t border-slate-100 font-bold text-[#16A34A]">
                            <span>Total Pendapatan Kotor</span>
                            <span className="font-mono tabular-nums">
                              {formatRupiah(slip.totalPendapatan)}
                            </span>
                          </div>
                        </div>

                        {/* Rincian Potongan & Ringkasan */}
                        <div className="space-y-1.5">
                          <h4 className="font-bold text-amber-800 border-b border-slate-100 pb-1">
                            Rincian Potongan
                          </h4>
                          {slip.komponenPotongan.length === 0 ? (
                            <div className="flex justify-between py-0.5 text-slate-400">
                              <span>Tidak ada potongan</span>
                              <span className="font-mono tabular-nums">{formatRupiah(0)}</span>
                            </div>
                          ) : (
                            slip.komponenPotongan.map((kp, i) => (
                              <div key={`${kp.kode}_${i}`} className="flex justify-between py-0.5">
                                <span className="text-slate-600">{kp.nama}</span>
                                <span className="font-mono tabular-nums font-medium text-amber-800">
                                  - {formatRupiah(kp.nominal)}
                                </span>
                              </div>
                            ))
                          )}
                          <div className="flex justify-between pt-1.5 border-t border-slate-100 font-bold text-amber-700">
                            <span>Total Potongan</span>
                            <span className="font-mono tabular-nums">
                              - {formatRupiah(slip.totalPotongan)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          {jenis === 'thr' ? (
                            <span>
                              Masa Kerja: <strong>{slip.masaKerjaBulan ?? 0} bulan</strong> · Rasio{' '}
                              <strong>{Math.round((slip.rasioThr ?? 0) * 100)}%</strong>
                            </span>
                          ) : jenis === 'shu' ? (
                            <span>{slip.bobotShuDetail || slip.catatan}</span>
                          ) : (
                            <span>
                              Hadir <strong>{slip.totalHadir}</strong> hr · Cuti{' '}
                              <strong>{slip.totalCuti}</strong> hk · Mangkir{' '}
                              <strong>{slip.totalMangkir ?? 0}</strong> hr · Telat{' '}
                              <strong>{slip.totalTerlambat}</strong>x ({slip.totalMenitTerlambat ?? 0}{' '}
                              mnt)
                            </span>
                          )}
                        </div>
                        {slip.catatan && (
                          <span className="text-slate-500">Catatan: {slip.catatan}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
