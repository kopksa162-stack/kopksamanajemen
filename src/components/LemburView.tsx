import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  PlusCircle,
  RefreshCw,
  Timer,
  XCircle,
} from 'lucide-react';
import { fetchApprovalRequests } from '../services/approvalService';
import { fetchMyScheduleExceptions } from '../services/firestoreService';
import { fetchHolidays, readConfigDoc } from '../services/kepegawaianService';
import {
  cancelOvertimeByOwnerAtomic,
  fetchMyOvertimes,
  submitOvertimeRequestAtomic,
} from '../services/overtimeService';
import {
  getIsoDateWita,
  type EmployeeScheduleExceptionDoc,
  type JamKerjaConfig,
  type UserProfile,
} from '../types';
import {
  DEFAULT_PAY_COMPONENTS,
  type ApprovalRequestDoc,
  type HolidayItem,
  type OvertimeDoc,
  type PayComponentsConfig,
} from '../types/kepegawaian';
import {
  calculateOvertimeDurationAndPay,
  summarizeOvertimeForPeriod,
} from '../utils/overtimeCalculator';
import { getEffectiveOvertimePolicyForDate } from '../utils/scheduleResolver';
import { formatTanggalDdMmmmYyyy } from '../utils/workdays';

interface LemburViewProps {
  profile: UserProfile;
  jamKerja: JamKerjaConfig;
  employeeExceptions?: EmployeeScheduleExceptionDoc[];
  isSimulating?: boolean;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

function formatRupiah(nominal: number): string {
  return `Rp ${Math.round(nominal).toLocaleString('id-ID')}`;
}

export const LemburView: React.FC<LemburViewProps> = ({
  profile,
  jamKerja,
  employeeExceptions,
  isSimulating = false,
  onToast,
}) => {
  const todayIso = getIsoDateWita();
  const currentMonth = todayIso.slice(0, 7);

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<OvertimeDoc[]>([]);
  const [approvalReqs, setApprovalReqs] = useState<ApprovalRequestDoc[]>([]);
  const [payConfig, setPayConfig] = useState<PayComponentsConfig>(DEFAULT_PAY_COMPONENTS);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [localExceptions, setLocalExceptions] = useState<EmployeeScheduleExceptionDoc[]>(
    () => employeeExceptions || []
  );
  const [periodeFilter, setPeriodeFilter] = useState(currentMonth);

  const [tanggal, setTanggal] = useState(todayIso);
  const [jamMulai, setJamMulai] = useState(jamKerja.jamPulang || '17:00');
  const [jamSelesai, setJamSelesai] = useState('19:00');
  const [pekerjaan, setPekerjaan] = useState('');
  const [buktiUrl, setBuktiUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  useEffect(() => {
    if (employeeExceptions) setLocalExceptions(employeeExceptions);
  }, [employeeExceptions]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [list, reqs, payCfg, hols, exList] = await Promise.all([
        fetchMyOvertimes(profile.uid, 80),
        fetchApprovalRequests(profile, 80).catch(() => []),
        readConfigDoc<PayComponentsConfig>('payComponents', DEFAULT_PAY_COMPONENTS),
        fetchHolidays().catch(() => []),
        fetchMyScheduleExceptions(profile.uid, 100).catch(() => []),
      ]);
      setItems(list);
      setApprovalReqs(reqs);
      setPayConfig(payCfg);
      setHolidays(hols);
      setLocalExceptions(exList);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat riwayat lembur.', 'error');
    } finally {
      setLoading(false);
    }
  }, [profile, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const holidaysSet = useMemo(() => new Set(holidays.map((h) => h.tanggal)), [holidays]);

  const summary = useMemo(
    () => summarizeOvertimeForPeriod(items, profile.uid, periodeFilter),
    [items, profile.uid, periodeFilter]
  );

  const dayOvertimePolicy = useMemo(
    () =>
      getEffectiveOvertimePolicyForDate({
        uid: profile.uid,
        isoDate: tanggal,
        jamKerja,
        payConfig,
        holidaysSet,
        exceptions: localExceptions,
      }),
    [profile.uid, tanggal, jamKerja, payConfig, holidaysSet, localExceptions]
  );

  const preview = useMemo(
    () =>
      calculateOvertimeDurationAndPay({
        uid: profile.uid,
        tanggal,
        jamMulai,
        jamSelesai,
        hariKerjaStr: jamKerja.hariKerja,
        jamKerja,
        holidaysSet,
        payConfig,
        employeeExceptions: localExceptions,
      }),
    [profile.uid, tanggal, jamMulai, jamSelesai, jamKerja, holidaysSet, payConfig, localExceptions]
  );

  const approvalById = useMemo(() => {
    const map = new Map<string, ApprovalRequestDoc>();
    for (const r of approvalReqs) map.set(r.id, r);
    return map;
  }, [approvalReqs]);

  if (profile.role !== 'Pegawai' && profile.role !== 'Pengurus') {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-6 text-xs text-slate-600">
        Akun <span className="font-semibold">{profile.role}</span> tidak mengajukan lembur.
        Gunakan tab <strong>Persetujuan</strong> atau <strong>Monitoring</strong> untuk pemeriksaan
        dan rekap lembur pegawai.
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSimulating) {
      if (!preview.valid) {
        onToast(preview.error || 'Jam lembur tidak valid.', 'error');
        return;
      }
      if (pekerjaan.trim().length < 5) {
        onToast('Uraian pekerjaan lembur minimal 5 karakter.', 'error');
        return;
      }
      const simOt: OvertimeDoc = {
        id: `SIM_OT_${Date.now()}`,
        uid: profile.uid,
        nama: profile.nama,
        nip: profile.nip,
        role: profile.role === 'Pengurus' ? 'Pengurus' : 'Pegawai',
        jabatanKode: profile.jabatanKode || 'pegawai',
        tanggal,
        periodeBulan: tanggal.slice(0, 7),
        jamMulai,
        jamSelesai,
        durasiJam: preview.durasiJam,
        kategoriHari: preview.kategoriHari,
        tarifPerJam: preview.tarifPerJam,
        estimasiUpah: preview.estimasiUpah,
        pekerjaan: `[Simulasi] ${pekerjaan.trim()}`,
        approvalRequestId: `SIM_APR_${Date.now()}`,
        status: 'menunggu',
      };
      setItems((prev) => [simOt, ...prev]);
      setPekerjaan('');
      setBuktiUrl('');
      onToast(
        'Mode Simulasi: Pengajuan lembur lolos validasi (tampilan lokal, data asli server tidak diubah).',
        'success'
      );
      return;
    }

    setSubmitting(true);
    try {
      await submitOvertimeRequestAtomic({
        pengaju: profile,
        tanggal,
        jamMulai,
        jamSelesai,
        pekerjaan,
        buktiPendukungUrl: buktiUrl,
        jamKerja,
        holidaysSet,
      });
      setPekerjaan('');
      setBuktiUrl('');
      await loadData();
      onToast(
        'Pengajuan lembur berhasil dikirim ke Bendahara & Ketua (Mode B Ketat).',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengirim pengajuan lembur.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (item: OvertimeDoc) => {
    if (isSimulating) {
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: 'dibatalkan' } : row))
      );
      onToast('Mode Simulasi: Pembatalan lembur disimulasikan secara lokal.', 'info');
      return;
    }

    setCancellingId(item.id);
    try {
      await cancelOvertimeByOwnerAtomic(profile, item);
      await loadData();
      onToast('Pengajuan lembur dibatalkan.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membatalkan lembur.', 'error');
    } finally {
      setCancellingId(null);
    }
  };

  const routeTargetInfo =
    profile.jabatanKode === 'bendahara'
      ? 'Sekretaris 1 (Pengganti Bendahara) + Ketua'
      : profile.jabatanKode === 'ketua'
      ? 'Bendahara + Wakil Ketua (Pengganti Ketua)'
      : 'Bendahara + Ketua (Mode B Ketat)';

  return (
    <div className="space-y-6">
      {/* Header & Ringkasan Bulanan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 bg-[#0F2B5C] text-white rounded-3xl p-6 flex flex-col justify-between space-y-4 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs text-white/75">Pelaporan &amp; Persetujuan Kerja Tambahan</p>
              <h2 className="text-xl font-bold tracking-tight">Pengajuan Lembur Pegawai</h2>
              <p className="text-xs text-white/80">
                Pengajuan lembur yang disetujui penuh oleh pejabat terkait akan masuk ke rekap
                bulanan Monitoring dan siap dihitung di modul Slip Gaji.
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
              Rute Persetujuan: <strong>{routeTargetInfo}</strong>
            </span>
            <span className="font-mono text-[#EAB308]">
              Tarif Dasar: {formatRupiah(payConfig.tarifLemburPerJam)}/jam
            </span>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 flex flex-col justify-between space-y-3 shadow-sm text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 gap-2">
            <div className="flex items-center gap-2">
              <Timer className="w-4 h-4 text-[#0F2B5C]" />
              <h3 className="text-sm font-bold text-slate-900">Rekap Lembur Disetujui</h3>
            </div>
            <input
              type="month"
              value={periodeFilter}
              onChange={(e) => setPeriodeFilter(e.target.value || currentMonth)}
              className="px-2.5 py-1 rounded-lg border border-slate-200 font-mono text-[11px]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <span className="text-slate-500 block">Total Jam Disetujui</span>
              <span className="text-xl font-bold font-mono text-[#0F2B5C] tabular-nums">
                {summary.totalJamDisetujui} jam
              </span>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-100">
              <span className="text-slate-600 block">Estimasi Upah</span>
              <span className="text-xl font-bold font-mono text-[#16A34A] tabular-nums">
                {formatRupiah(summary.totalUpahDisetujui)}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            Periode {periodeFilter}: {summary.jumlahDisetujui} pengajuan disetujui,{' '}
            {summary.jumlahMenunggu} menunggu persetujuan.
          </p>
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
            <h3 className="text-sm font-bold text-slate-900">Buat Pengajuan Lembur</h3>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Tanggal Lembur</label>
            <input
              type="date"
              required
              value={tanggal}
              onChange={(e) => setTanggal(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Jam Mulai (WITA)</label>
              <input
                type="time"
                required
                value={jamMulai}
                onChange={(e) => setJamMulai(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Jam Selesai (WITA)</label>
              <input
                type="time"
                required
                value={jamSelesai}
                onChange={(e) => setJamSelesai(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
              />
            </div>
          </div>

          {/* Preview Kalkulasi Durasi & Estimasi Upah */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-600 border-b border-slate-200 pb-1.5">
              <span className="font-semibold text-slate-700">
                {dayOvertimePolicy.sourceLabel}
              </span>
              <span className="font-mono">
                Maks {dayOvertimePolicy.maksJamHarian} jam/hari
                {dayOvertimePolicy.jamMulaiMinimal
                  ? ` · Mulai ≥ ${dayOvertimePolicy.jamMulaiMinimal}`
                  : ''}
              </span>
            </div>
            {preview.valid ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Durasi &amp; Kategori</span>
                  <span className="font-bold text-[#0F2B5C] font-mono">
                    {preview.durasiJam} jam ·{' '}
                    {preview.kategoriHari === 'hari_libur' ? 'Hari Libur' : 'Hari Kerja'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Tarif Dasar / Jam</span>
                  <span className="font-mono text-slate-800">
                    {formatRupiah(preview.tarifPerJam)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-slate-200 pt-1.5">
                  <span className="font-semibold text-slate-700">Estimasi Upah Lembur</span>
                  <span className="font-bold text-[#16A34A] font-mono text-sm">
                    {formatRupiah(preview.estimasiUpah)}
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 pt-0.5">
                  Catatan: Tarif &amp; skema penggandaan upah lembur mengikuti aturan aktif di atas.
                </p>
              </>
            ) : (
              <div className="flex items-start gap-2 text-red-600 font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{preview.error}</span>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Uraian Pekerjaan Lembur</label>
            <textarea
              rows={3}
              required
              minLength={5}
              maxLength={350}
              placeholder="Jelaskan tugas yang dikerjakan selama lembur (mis. tutup buku kas bulanan)..."
              value={pekerjaan}
              onChange={(e) => setPekerjaan(e.target.value)}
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
            disabled={submitting || !preview.valid}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Mengirim Pengajuan...' : 'Kirim Pengajuan Lembur'}
          </button>
        </form>

        {/* Daftar Riwayat Lembur */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              Riwayat Pengajuan Lembur ({items.length})
            </h3>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Memuat pengajuan lembur...
            </div>
          ) : items.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Belum ada riwayat pengajuan lembur.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {items.map((item) => {
                const req = approvalById.get(item.approvalRequestId);
                const benSlot = req?.slotData?.BENDAHARA;
                const ketSlot = req?.slotData?.KETUA;

                return (
                  <div key={item.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">
                            {formatTanggalDdMmmmYyyy(item.tanggal)}
                          </span>
                          <span className="font-mono text-[#0F2B5C] font-semibold">
                            · {item.jamMulai}–{item.jamSelesai} ({item.durasiJam} jam)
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

                        <p className="text-slate-700">
                          {item.kategoriHari === 'hari_libur' ? 'Hari Libur' : 'Hari Kerja'} · Tarif{' '}
                          <span className="font-mono">{formatRupiah(item.tarifPerJam)}/jam</span> ·{' '}
                          Estimasi{' '}
                          <strong className="font-mono text-[#16A34A]">
                            {formatRupiah(item.estimasiUpah)}
                          </strong>
                        </p>
                        <p className="text-slate-600">{item.pekerjaan}</p>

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

                    {(benSlot || ketSlot) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        {benSlot && (
                          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                            <span className="font-semibold text-slate-800">
                              Slot BENDAHARA: {benSlot.status}
                            </span>
                            {benSlot.approverNama && (
                              <span className="text-slate-600 block">
                                oleh {benSlot.approverNama}
                                {benSlot.sebagaiPengganti ? ' (Pengganti)' : ''}
                              </span>
                            )}
                            {benSlot.catatan && (
                              <span className="text-slate-500 italic block">
                                &ldquo;{benSlot.catatan}&rdquo;
                              </span>
                            )}
                          </div>
                        )}
                        {ketSlot && (
                          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                            <span className="font-semibold text-slate-800">
                              Slot KETUA: {ketSlot.status}
                            </span>
                            {ketSlot.approverNama && (
                              <span className="text-slate-600 block">
                                oleh {ketSlot.approverNama}
                                {ketSlot.sebagaiPengganti ? ' (Pengganti)' : ''}
                              </span>
                            )}
                            {ketSlot.catatan && (
                              <span className="text-slate-500 italic block">
                                &ldquo;{ketSlot.catatan}&rdquo;
                              </span>
                            )}
                          </div>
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
