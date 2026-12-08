import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileDown,
  PlusCircle,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { fetchApprovalRequests } from '../services/approvalService';
import { fetchMyScheduleExceptions } from '../services/firestoreService';
import { fetchHolidays, readConfigDoc } from '../services/kepegawaianService';
import {
  cancelLeaveByOwnerAtomic,
  ensureActiveLeaveBalance,
  fetchLeaveTypes,
  fetchMyLeaves,
  submitLeaveRequestAtomic,
} from '../services/leaveService';
import {
  getIsoDateWita,
  type EmployeeScheduleExceptionDoc,
  type JamKerjaConfig,
  type UserProfile,
} from '../types';
import {
  DEFAULT_LEAVE_POLICY,
  type ApprovalRequestDoc,
  type HolidayItem,
  type LeaveBalanceDoc,
  type LeaveDoc,
  type LeavePolicyConfig,
  type LeaveTypeDoc,
} from '../types/kepegawaian';
import { exportSuratCutiPdf } from '../utils/exportSuratCuti';
import { computeActiveLeaveCycle } from '../utils/leaveCalculator';
import { formatTanggalDdMmmmYyyy, hitungHariKerja } from '../utils/workdays';

interface CutiViewProps {
  profile: UserProfile;
  jamKerja: JamKerjaConfig;
  employeeExceptions?: EmployeeScheduleExceptionDoc[];
  isSimulating?: boolean;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const CutiView: React.FC<CutiViewProps> = ({
  profile,
  jamKerja,
  employeeExceptions,
  isSimulating = false,
  onToast,
}) => {
  const [loading, setLoading] = useState(true);
  const [policy, setPolicy] = useState<LeavePolicyConfig>(DEFAULT_LEAVE_POLICY);
  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeDoc[]>([]);
  const [balance, setBalance] = useState<LeaveBalanceDoc | null>(null);
  const [leaves, setLeaves] = useState<LeaveDoc[]>([]);
  const [approvalReqs, setApprovalReqs] = useState<ApprovalRequestDoc[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [scheduleExceptions, setScheduleExceptions] = useState<EmployeeScheduleExceptionDoc[]>(
    () => employeeExceptions || []
  );

  // Form Pengajuan Cuti
  const todayIso = getIsoDateWita();
  const [jenisKode, setJenisKode] = useState('tahunan');
  const [tglMulai, setTglMulai] = useState(todayIso);
  const [tglSelesai, setTglSelesai] = useState(todayIso);
  const [setengahHari, setSetengahHari] = useState(false);
  const [sesiSetengahHari, setSesiSetengahHari] = useState<'pagi' | 'siang'>('pagi');
  const [alasan, setAlasan] = useState('');
  const [lampiranUrl, setLampiranUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  useEffect(() => {
    if (employeeExceptions) {
      setScheduleExceptions(employeeExceptions);
    }
  }, [employeeExceptions]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [pol, types, myLeaves, hols, reqs, exList] = await Promise.all([
        readConfigDoc<LeavePolicyConfig>('leavePolicy', DEFAULT_LEAVE_POLICY),
        fetchLeaveTypes(),
        fetchMyLeaves(profile.uid),
        fetchHolidays(),
        fetchApprovalRequests(profile, 60).catch(() => []),
        fetchMyScheduleExceptions(profile.uid, 100).catch(() => []),
      ]);
      setPolicy(pol);
      setLeaveTypes(types.filter((t) => t.aktif));
      setLeaves(myLeaves);
      setHolidays(hols);
      setApprovalReqs(reqs);
      setScheduleExceptions(exList);

      if (profile.role === 'Pegawai' || profile.role === 'Pengurus') {
        const bal = await ensureActiveLeaveBalance(profile, profile, pol, {
          readOnly: isSimulating,
        });
        setBalance(bal);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat data cuti.', 'error');
    } finally {
      setLoading(false);
    }
  }, [profile, isSimulating, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const holidaysSet = useMemo(() => new Set(holidays.map((h) => h.tanggal)), [holidays]);

  const selectedType = useMemo(
    () => leaveTypes.find((t) => t.kode === jenisKode) || leaveTypes[0],
    [leaveTypes, jenisKode]
  );

  const cycleInfo = useMemo(
    () => computeActiveLeaveCycle(profile.tglMasuk, todayIso, policy),
    [profile.tglMasuk, todayIso, policy]
  );

  const durationCalc = useMemo(
    () =>
      hitungHariKerja({
        uid: profile.uid,
        tglMulai,
        tglSelesai,
        hariKerjaStr: jamKerja.hariKerja,
        jamKerja,
        holidaysSet,
        employeeExceptions: scheduleExceptions,
        setengahHari: setengahHari && tglMulai === tglSelesai,
      }),
    [profile.uid, tglMulai, tglSelesai, jamKerja, holidaysSet, scheduleExceptions, setengahHari]
  );

  const approvalMap = useMemo(() => {
    const map = new Map<string, ApprovalRequestDoc>();
    for (const r of approvalReqs) {
      map.set(r.id, r);
    }
    return map;
  }, [approvalReqs]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedType) return;
    if (isSimulating) {
      if (!durationCalc.valid) {
        onToast(durationCalc.error || 'Rentang tanggal cuti tidak valid.', 'error');
        return;
      }
      if (alasan.trim().length < 3) {
        onToast('Alasan pengajuan cuti minimal 3 karakter.', 'error');
        return;
      }
      const simLeave: LeaveDoc = {
        id: `SIM_CUTI_${Date.now()}`,
        uid: profile.uid,
        nama: profile.nama,
        nip: profile.nip,
        role: profile.role === 'Pengurus' ? 'Pengurus' : 'Pegawai',
        jabatanKode: profile.jabatanKode || 'pegawai',
        jenisKode: selectedType.kode,
        jenisNama: `${selectedType.nama} (Simulasi)`,
        memotongSaldo: selectedType.memotongSaldo,
        tglMulai,
        tglSelesai,
        setengahHari: setengahHari && tglMulai === tglSelesai,
        sesiSetengahHari: setengahHari && tglMulai === tglSelesai ? sesiSetengahHari : undefined,
        durasiHari: durationCalc.jumlahHariKerja,
        alasan: alasan.trim(),
        approvalRequestId: `SIM_APR_${Date.now()}`,
        status: 'menunggu',
      };
      setLeaves((prev) => [simLeave, ...prev]);
      setAlasan('');
      setLampiranUrl('');
      setSetengahHari(false);
      onToast(
        'Mode Simulasi: Uji pengajuan cuti lolos validasi (tampilan lokal, data asli server tidak diubah).',
        'success'
      );
      return;
    }

    setSubmitting(true);
    try {
      await submitLeaveRequestAtomic({
        pengaju: profile,
        leaveType: selectedType,
        tglMulai,
        tglSelesai,
        setengahHari: setengahHari && tglMulai === tglSelesai,
        sesiSetengahHari,
        alasan,
        lampiranUrl,
        jamKerja,
        holidaysSet,
        policy,
      });
      setAlasan('');
      setLampiranUrl('');
      setSetengahHari(false);
      await loadData();
      onToast('Pengajuan cuti berhasil dikirim dan menunggu persetujuan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengajukan cuti.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelLeave = async (leave: LeaveDoc) => {
    if (isSimulating) {
      setLeaves((prev) =>
        prev.map((l) => (l.id === leave.id ? { ...l, status: 'dibatalkan' } : l))
      );
      onToast('Mode Simulasi: Pembatalan cuti disimulasikan secara lokal (server tidak diubah).', 'info');
      return;
    }

    setCancellingId(leave.id);
    try {
      await cancelLeaveByOwnerAtomic(profile, leave);
      await loadData();
      onToast('Pengajuan cuti dibatalkan dan saldo dikembalikan.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membatalkan cuti.', 'error');
    } finally {
      setCancellingId(null);
    }
  };

  if (profile.role !== 'Pegawai' && profile.role !== 'Pengurus') {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
        <CalendarDays className="w-8 h-8 text-[#0F2B5C] mx-auto" />
        <p className="text-sm font-bold text-slate-900">Pengajuan Cuti Khusus Pegawai &amp; Pengurus</p>
        <p className="text-xs text-slate-500">
          Role Admin dan Pengawas tidak mengajukan cuti pribadi. Pengelolaan kebijakan &amp; saldo cuti tersedia di menu{' '}
          <strong>Admin → Kepegawaian</strong>.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Kartu Saldo Cuti */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-5 bg-[#0F2B5C] text-white rounded-2xl p-6 flex flex-col justify-between space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs text-white/75 font-medium">Saldo Cuti Tahunan Anda</p>
              <h2 className="text-2xl font-bold mt-1">
                Sisa cuti {balance ? balance.sisa : 0} dari{' '}
                {balance ? balance.hak + balance.bawaan : 0} hari
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              title="Muat ulang saldo"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center bg-white/10 rounded-xl p-3 text-xs">
            <div>
              <span className="block text-[10px] text-white/70">Hak</span>
              <span className="font-bold">{balance?.hak ?? 0}</span>
            </div>
            <div>
              <span className="block text-[10px] text-white/70">Bawaan</span>
              <span className="font-bold">{balance?.bawaan ?? 0}</span>
            </div>
            <div>
              <span className="block text-[10px] text-white/70">Terpakai</span>
              <span className="font-bold">{balance?.terpakai ?? 0}</span>
            </div>
            <div>
              <span className="block text-[10px] text-white/70">Ditahan</span>
              <span className="font-bold text-[#EAB308]">{balance?.pending ?? 0}</span>
            </div>
          </div>

          <div className="text-[11px] text-white/80 space-y-1">
            <p>
              Periode Siklus:{' '}
              {balance
                ? `${formatTanggalDdMmmmYyyy(balance.berlakuMulai)} – ${formatTanggalDdMmmmYyyy(balance.berlakuSampai)}`
                : '-'}
            </p>
            <p>
              Masa Kerja: <strong>{cycleInfo.masaKerjaBulan} bulan</strong>{' '}
              {!cycleInfo.memenuhiMasaKerja && (
                <span className="text-amber-300">
                  (Minimal {policy.masaKerjaMinimalBulan} bulan untuk cuti tahunan)
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Form Pengajuan Cuti */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
            <PlusCircle className="w-4 h-4 text-[#0F2B5C]" />
            <h3 className="text-sm font-bold text-slate-900">Ajukan Cuti / Izin Kerja</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Jenis Cuti / Izin</label>
              <select
                value={jenisKode}
                onChange={(e) => setJenisKode(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                {leaveTypes.map((t) => (
                  <option key={t.id} value={t.kode}>
                    {t.nama} {t.memotongSaldo ? '(Potong Saldo)' : '(Non-Saldo)'}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Tanggal Mulai</label>
              <input
                type="date"
                required
                value={tglMulai}
                onChange={(e) => {
                  setTglMulai(e.target.value);
                  if (e.target.value > tglSelesai) setTglSelesai(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Tanggal Selesai</label>
              <input
                type="date"
                required
                min={tglMulai}
                value={tglSelesai}
                onChange={(e) => setTglSelesai(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
          </div>

          {policy.izinkanSetengahHari && tglMulai === tglSelesai && (
            <div className="flex flex-wrap items-center gap-4 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={setengahHari}
                  onChange={(e) => setSetengahHari(e.target.checked)}
                  className="accent-[#0F2B5C]"
                />
                <span>Ambil Cuti Setengah Hari (0,5 hari kerja)</span>
              </label>
              {setengahHari && (
                <select
                  value={sesiSetengahHari}
                  onChange={(e) => setSesiSetengahHari(e.target.value as 'pagi' | 'siang')}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="pagi">Sesi Pagi</option>
                  <option value="siang">Sesi Siang</option>
                </select>
              )}
            </div>
          )}

          {/* Ringkasan Durasi Hari Kerja Otomatis */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
            {durationCalc.valid ? (
              <div>
                <span className="font-bold text-[#0F2B5C]">
                  Estimasi Durasi: {durationCalc.jumlahHariKerja} hari kerja
                </span>
                <span className="text-slate-500 ml-2">
                  (Jadwal {jamKerja.hariKerja}, libur dilewati: {durationCalc.jumlahHariLiburTerlewati} hari)
                </span>
              </div>
            ) : (
              <span className="text-red-600 font-semibold">{durationCalc.error}</span>
            )}
          </div>

          {selectedType?.memotongSaldo && !cycleInfo.memenuhiMasaKerja && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Hak cuti tahunan baru aktif setelah <strong>{policy.masaKerjaMinimalBulan} bulan</strong> bekerja (masa kerja Anda: {cycleInfo.masaKerjaBulan} bulan). Pilih Cuti Sakit / Izin Alasan Penting jika mendesak.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Alasan Pengajuan</label>
              <input
                type="text"
                required
                minLength={3}
                placeholder="Jelaskan keperluan cuti/izin..."
                value={alasan}
                onChange={(e) => setAlasan(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">
                Tautan Lampiran {selectedType?.perluLampiran ? '(Wajib untuk jenis ini)' : '(Opsional)'}
              </label>
              <input
                type="url"
                required={Boolean(selectedType?.perluLampiran)}
                placeholder="https://drive.google.com/..."
                value={lampiranUrl}
                onChange={(e) => setLampiranUrl(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              {policy.catatanKebijakan}
            </span>
            <button
              type="submit"
              disabled={submitting || !durationCalc.valid}
              className="min-h-[40px] px-5 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Mengirim...' : 'Kirim Pengajuan Cuti'}
            </button>
          </div>
        </form>
      </div>

      {/* Daftar Riwayat Cuti Pribadi */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2.5">
          Riwayat &amp; Status Persetujuan Cuti Anda
        </h3>

        {loading ? (
          <p className="text-xs text-slate-500 py-6 text-center">Memuat riwayat cuti...</p>
        ) : leaves.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            Belum ada pengajuan cuti yang tersimpan.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {leaves.map((l) => {
              const req = approvalMap.get(l.approvalRequestId);
              const canCancel =
                l.tglMulai > todayIso && (l.status === 'menunggu' || l.status === 'disetujui');

              return (
                <div key={l.id} className="py-4 space-y-3 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-slate-900">{l.jenisNama}</span>
                        <span className="font-mono text-slate-500">({l.durasiHari} hk)</span>
                        <span
                          className={`font-bold flex items-center gap-1 ${
                            l.status === 'disetujui'
                              ? 'text-[#16A34A]'
                              : l.status === 'ditolak'
                              ? 'text-red-600'
                              : l.status === 'dibatalkan'
                              ? 'text-slate-500'
                              : 'text-amber-700'
                          }`}
                        >
                          {l.status === 'disetujui' && <CheckCircle2 className="w-3.5 h-3.5" />}
                          {l.status === 'ditolak' && <XCircle className="w-3.5 h-3.5" />}
                          {l.status === 'menunggu' && <Clock className="w-3.5 h-3.5" />}
                          <span>{l.status.toUpperCase()}</span>
                        </span>
                      </div>
                      <p className="text-slate-700 font-medium">
                        {formatTanggalDdMmmmYyyy(l.tglMulai)} s.d.{' '}
                        {formatTanggalDdMmmmYyyy(l.tglSelesai)}
                        {l.setengahHari ? ` (Setengah hari - ${l.sesiSetengahHari || 'pagi'})` : ''}
                      </p>
                      <p className="text-slate-500">Alasan: {l.alasan}</p>
                    </div>

                    <div className="flex flex-wrap gap-2 shrink-0">
                      {l.status === 'disetujui' && (
                        <button
                          type="button"
                          onClick={() => {
                            const msg = exportSuratCutiPdf(l, req);
                            onToast(msg, 'success');
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>Unduh Surat Cuti</span>
                        </button>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          disabled={cancellingId === l.id}
                          onClick={() => void handleCancelLeave(l)}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
                        >
                          {cancellingId === l.id ? 'Membatalkan...' : 'Batalkan Cuti'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Status per Slot Persetujuan */}
                  {req && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {req.slotNames.map((sName) => {
                        const entry = req.slotData[sName];
                        if (!entry) return null;
                        return (
                          <div
                            key={sName}
                            className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between"
                          >
                            <span className="font-semibold text-slate-700">{sName}</span>
                            <span className="font-mono text-[11px] text-slate-600">
                              {entry.status}
                              {entry.approverNama ? ` · ${entry.approverNama}` : ''}
                            </span>
                          </div>
                        );
                      })}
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
