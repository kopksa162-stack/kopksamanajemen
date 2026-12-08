import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  PlusCircle,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { fetchApprovalRequests } from '../services/approvalService';
import { fetchMyScheduleExceptions } from '../services/firestoreService';
import { fetchHolidays } from '../services/kepegawaianService';
import {
  cancelMissedAttendanceByOwnerAtomic,
  fetchMyMissedAttendances,
  submitMissedAttendanceAtomic,
} from '../services/missedAttendanceService';
import {
  getIsoDateWita,
  type EmployeeScheduleExceptionDoc,
  type JamKerjaConfig,
  type UserProfile,
} from '../types';
import type {
  ApprovalRequestDoc,
  MissedAttendanceDoc,
  MissedAttendanceJenis,
} from '../types/kepegawaian';
import {
  countMissedAttendanceInMonth,
  MONTHLY_LUPA_ABSEN_WARNING_THRESHOLD,
} from '../utils/missedAttendance';
import { getEffectiveWorkScheduleForDate } from '../utils/scheduleResolver';
import { formatTanggalDdMmmmYyyy } from '../utils/workdays';

interface LupaAbsenViewProps {
  profile: UserProfile;
  jamKerja: JamKerjaConfig;
  employeeExceptions?: EmployeeScheduleExceptionDoc[];
  holidaysSet?: Set<string>;
  isSimulating?: boolean;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const LupaAbsenView: React.FC<LupaAbsenViewProps> = ({
  profile,
  jamKerja,
  employeeExceptions,
  holidaysSet,
  isSimulating = false,
  onToast,
}) => {
  const todayIso = getIsoDateWita();
  const currentMonthPrefix = todayIso.slice(0, 7);

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<MissedAttendanceDoc[]>([]);
  const [approvalReqs, setApprovalReqs] = useState<ApprovalRequestDoc[]>([]);
  const [localExceptions, setLocalExceptions] = useState<EmployeeScheduleExceptionDoc[]>(
    () => employeeExceptions || []
  );
  const [localHolidaysSet, setLocalHolidaysSet] = useState<Set<string>>(
    () => holidaysSet || new Set()
  );

  const [tanggal, setTanggal] = useState(todayIso);
  const [jenis, setJenis] = useState<MissedAttendanceJenis>('masuk');
  const [jamMasuk, setJamMasuk] = useState(jamKerja.jamMasuk || '08:00');
  const [jamPulang, setJamPulang] = useState(jamKerja.jamPulang || '17:00');
  const [alasan, setAlasan] = useState('');
  const [buktiUrl, setBuktiUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  useEffect(() => {
    if (employeeExceptions) setLocalExceptions(employeeExceptions);
  }, [employeeExceptions]);

  useEffect(() => {
    if (holidaysSet) setLocalHolidaysSet(holidaysSet);
  }, [holidaysSet]);

  const effectiveDaySchedule = useMemo(
    () =>
      getEffectiveWorkScheduleForDate({
        uid: profile.uid,
        isoDate: tanggal,
        jamKerja,
        holidaysSet: localHolidaysSet,
        exceptions: localExceptions,
      }),
    [profile.uid, tanggal, jamKerja, localHolidaysSet, localExceptions]
  );

  useEffect(() => {
    setJamMasuk(effectiveDaySchedule.jamMasuk);
    setJamPulang(effectiveDaySchedule.jamPulang);
  }, [tanggal, effectiveDaySchedule.jamMasuk, effectiveDaySchedule.jamPulang]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [list, reqs, exList, hols] = await Promise.all([
        fetchMyMissedAttendances(profile.uid, 60),
        fetchApprovalRequests(profile, 60).catch(() => []),
        fetchMyScheduleExceptions(profile.uid, 100).catch(() => []),
        fetchHolidays().catch(() => []),
      ]);
      setItems(list);
      setApprovalReqs(reqs);
      setLocalExceptions(exList);
      setLocalHolidaysSet(new Set(hols.map((h) => h.tanggal)));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat riwayat lupa absen.', 'error');
    } finally {
      setLoading(false);
    }
  }, [profile, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const monthCount = useMemo(
    () => countMissedAttendanceInMonth(items, profile.uid, currentMonthPrefix),
    [items, profile.uid, currentMonthPrefix]
  );

  const approvalById = useMemo(() => {
    const map = new Map<string, ApprovalRequestDoc>();
    for (const r of approvalReqs) map.set(r.id, r);
    return map;
  }, [approvalReqs]);

  if (profile.role !== 'Pegawai' && profile.role !== 'Pengurus') {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-6 text-xs text-slate-600">
        Akun <span className="font-semibold">{profile.role}</span> tidak mengajukan koreksi lupa
        absen. Gunakan tab <strong>Persetujuan</strong> atau <strong>Monitoring</strong> untuk
        pemeriksaan dan audit.
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSimulating) {
      if (alasan.trim().length < 5) {
        onToast('Alasan lupa absen minimal 5 karakter.', 'error');
        return;
      }
      const simItem: MissedAttendanceDoc = {
        id: `SIM_LA_${Date.now()}`,
        uid: profile.uid,
        nama: profile.nama,
        nip: profile.nip,
        role: profile.role === 'Pengurus' ? 'Pengurus' : 'Pegawai',
        jabatanKode: profile.jabatanKode || 'pegawai',
        tanggal,
        dayKey: tanggal.replace(/-/g, ''),
        jenis,
        jamMasukDiajukan: jenis === 'masuk' || jenis === 'keduanya' ? jamMasuk : undefined,
        jamPulangDiajukan: jenis === 'pulang' || jenis === 'keduanya' ? jamPulang : undefined,
        alasan: `[Simulasi] ${alasan.trim()}`,
        approvalRequestId: `SIM_APR_${Date.now()}`,
        status: 'menunggu',
      };
      setItems((prev) => [simItem, ...prev]);
      setAlasan('');
      setBuktiUrl('');
      onToast(
        'Mode Simulasi: Pengajuan lupa absen lolos validasi (hanya uji lokal, server tidak diubah).',
        'success'
      );
      return;
    }

    setSubmitting(true);
    try {
      await submitMissedAttendanceAtomic({
        pengaju: profile,
        tanggal,
        jenis,
        jamMasukDiajukan: jenis === 'masuk' || jenis === 'keduanya' ? jamMasuk : undefined,
        jamPulangDiajukan: jenis === 'pulang' || jenis === 'keduanya' ? jamPulang : undefined,
        alasan,
        buktiPendukungUrl: buktiUrl,
      });
      setAlasan('');
      setBuktiUrl('');
      await loadData();
      onToast(
        'Pengajuan lupa absen berhasil dikirim untuk diverifikasi Sekretaris.',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengirim pengajuan lupa absen.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (item: MissedAttendanceDoc) => {
    if (isSimulating) {
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: 'dibatalkan' } : row))
      );
      onToast('Mode Simulasi: Pembatalan lupa absen disimulasikan secara lokal.', 'info');
      return;
    }

    setCancellingId(item.id);
    try {
      await cancelMissedAttendanceByOwnerAtomic(profile, item);
      await loadData();
      onToast('Pengajuan lupa absen dibatalkan.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membatalkan pengajuan.', 'error');
    } finally {
      setCancellingId(null);
    }
  };

  const routeTargetInfo =
    profile.jabatanKode === 'sekretaris_1'
      ? 'Sekretaris 2'
      : profile.jabatanKode === 'sekretaris_2'
      ? 'Sekretaris 1'
      : 'Sekretaris 1 (pengganti: Sekretaris 2)';

  return (
    <div className="space-y-6">
      {/* Header & Ringkasan Bulanan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 bg-[#0F2B5C] text-white rounded-3xl p-6 flex flex-col justify-between space-y-4 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs text-white/75">Koreksi Kehadiran Resmi</p>
              <h2 className="text-xl font-bold tracking-tight">Pengajuan Lupa Absen</h2>
              <p className="text-xs text-white/80">
                Jika disetujui, catatan presensi tanggal terkait otomatis masuk ke rekap kehadiran
                dengan label <strong>Lupa Absen</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
          </div>

          <div className="bg-white/10 rounded-2xl p-3.5 border border-white/15 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              Rute Verifikasi: <strong>{routeTargetInfo}</strong>
            </span>
            <span className="font-mono text-[#EAB308]">
              {effectiveDaySchedule.aktif
                ? `Shift ${effectiveDaySchedule.jamMasuk} – ${effectiveDaySchedule.jamPulang} WITA`
                : 'Non-Kerja / Libur'}{' '}
              ({effectiveDaySchedule.sourceLabel})
            </span>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 flex flex-col justify-between space-y-3 shadow-sm text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#0F2B5C]" />
              <h3 className="text-sm font-bold text-slate-900">Frekuensi Bulan Ini</h3>
            </div>
            <span className="font-mono text-slate-500">{currentMonthPrefix}</span>
          </div>

          <div>
            <p className="text-2xl font-bold font-mono text-[#0F2B5C] tabular-nums">
              {monthCount} kali
            </p>
            <p className="text-slate-500 mt-1">
              Total pengajuan lupa absen berstatus menunggu atau disetujui pada bulan berjalan.
            </p>
          </div>

          {monthCount >= MONTHLY_LUPA_ABSEN_WARNING_THRESHOLD && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                Anda telah mengajukan lupa absen {monthCount} kali bulan ini. Mohon pastikan selalu
                melakukan presensi selfie harian di kantor.
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Form + Riwayat */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
            <PlusCircle className="w-4 h-4 text-[#0F2B5C]" />
            <h3 className="text-sm font-bold text-slate-900">Buat Pengajuan Lupa Absen</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Tanggal Lupa Absen</label>
              <input
                type="date"
                required
                max={todayIso}
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Jenis Presensi</label>
              <select
                value={jenis}
                onChange={(e) => setJenis(e.target.value as MissedAttendanceJenis)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="masuk">Lupa Absen Masuk</option>
                <option value="pulang">Lupa Absen Pulang</option>
                <option value="keduanya">Masuk &amp; Pulang</option>
              </select>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-0.5">
            <p className="font-semibold text-slate-800">
              Acuan Jadwal ({effectiveDaySchedule.dayLabel}, {formatTanggalDdMmmmYyyy(tanggal)}):{' '}
              {effectiveDaySchedule.sourceLabel}
            </p>
            <p className="font-mono">
              Masuk {effectiveDaySchedule.jamMasuk} · Pulang {effectiveDaySchedule.jamPulang} ·
              Toleransi {effectiveDaySchedule.toleransiMenit} mnt
              {!effectiveDaySchedule.aktif ? ' · Status: Non-Kerja / Libur' : ''}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {(jenis === 'masuk' || jenis === 'keduanya') && (
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">Jam Masuk Aktual (WITA)</label>
                <input
                  type="time"
                  required
                  value={jamMasuk}
                  onChange={(e) => setJamMasuk(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                />
              </div>
            )}

            {(jenis === 'pulang' || jenis === 'keduanya') && (
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">Jam Pulang Aktual (WITA)</label>
                <input
                  type="time"
                  required
                  value={jamPulang}
                  onChange={(e) => setJamPulang(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                />
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Alasan Jelas</label>
            <textarea
              rows={3}
              required
              minLength={5}
              maxLength={350}
              placeholder="Jelaskan alasan lupa absen atau kendala perangkat/tugas luar..."
              value={alasan}
              onChange={(e) => setAlasan(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">
              Tautan Bukti Pendukung (Opsional, https://)
            </label>
            <input
              type="url"
              placeholder="https://drive.google.com/..."
              value={buktiUrl}
              onChange={(e) => setBuktiUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Mengirim Pengajuan...' : 'Kirim Pengajuan Lupa Absen'}
          </button>
        </form>

        {/* Daftar Pengajuan */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              Riwayat Pengajuan Lupa Absen ({items.length})
            </h3>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Memuat pengajuan lupa absen...
            </div>
          ) : items.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Belum ada riwayat pengajuan lupa absen.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {items.map((item) => {
                const req = approvalById.get(item.approvalRequestId);
                const sekSlot = req?.slotData?.SEKRETARIS;

                return (
                  <div key={item.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">
                            {formatTanggalDdMmmmYyyy(item.tanggal)}
                          </span>
                          <span className="font-mono text-[#0F2B5C] font-semibold">
                            · {item.jenis.toUpperCase()}
                          </span>
                          <span
                            className={`font-bold inline-flex items-center gap-1 ${
                              item.status === 'disetujui'
                                ? 'text-[#16A34A]'
                                : item.status === 'ditolak'
                                ? 'text-red-600'
                                : item.status === 'dibatalkan'
                                ? 'text-slate-500'
                                : 'text-amber-700'
                            }`}
                          >
                            {item.status === 'disetujui' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : item.status === 'ditolak' ? (
                              <XCircle className="w-3.5 h-3.5" />
                            ) : (
                              <Clock className="w-3.5 h-3.5" />
                            )}
                            {item.status.toUpperCase()}
                          </span>
                        </div>
                        <p className="text-slate-700 font-mono">
                          {item.jamMasukDiajukan ? `Masuk: ${item.jamMasukDiajukan} WITA` : ''}
                          {item.jamMasukDiajukan && item.jamPulangDiajukan ? ' · ' : ''}
                          {item.jamPulangDiajukan ? `Pulang: ${item.jamPulangDiajukan} WITA` : ''}
                        </p>
                        <p className="text-slate-600">{item.alasan}</p>
                        {item.buktiPendukungUrl && (
                          <a
                            href={item.buktiPendukungUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#0F2B5C] font-semibold hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Lihat Bukti Pendukung</span>
                          </a>
                        )}
                      </div>

                      {item.status === 'menunggu' && (
                        <button
                          type="button"
                          disabled={cancellingId === item.id}
                          onClick={() => void handleCancel(item)}
                          className="px-3 py-1.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer self-start shrink-0"
                        >
                          Batalkan
                        </button>
                      )}
                    </div>

                    {sekSlot && (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-[11px] flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Verifikasi Slot SEKRETARIS: <strong>{sekSlot.status}</strong>
                          {sekSlot.approverNama ? ` oleh ${sekSlot.approverNama}` : ''}
                        </span>
                        {sekSlot.catatan && (
                          <span className="text-slate-500 italic">"{sekSlot.catatan}"</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
