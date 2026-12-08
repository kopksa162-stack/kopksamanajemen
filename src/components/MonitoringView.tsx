import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Search,
  Timer,
  X,
} from 'lucide-react';
import { fetchAbsensiFoto, fetchMonitoringRecords } from '../services/firestoreService';
import { fetchLeavesForMonitoring } from '../services/leaveService';
import { fetchAllOvertimes } from '../services/overtimeService';
import {
  dayKeyToIsoDate,
  getIsoDateWita,
  type AbsensiRecord,
  type UserProfile,
} from '../types';
import type { LeaveDoc, OvertimeDoc } from '../types/kepegawaian';
import { exportPresensiToExcel, exportPresensiToPdf } from '../utils/exportReports';
import { formatTanggalDdMmmmYyyy } from '../utils/workdays';

interface MonitoringViewProps {
  profile: UserProfile;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const MonitoringView: React.FC<MonitoringViewProps> = ({ profile, onToast }) => {
  const [records, setRecords] = useState<AbsensiRecord[]>([]);
  const [leaves, setLeaves] = useState<LeaveDoc[]>([]);
  const [overtimes, setOvertimes] = useState<OvertimeDoc[]>([]);
  const [loading, setLoading] = useState(true);

  const todayIso = getIsoDateWita();
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>(todayIso);
  const [filterType, setFilterType] = useState<'all' | 'masuk' | 'pulang'>('all');
  const [searchText, setSearchText] = useState('');

  const [auditModal, setAuditModal] = useState<{
    record: AbsensiRecord;
    fotoUrl: string | null;
    loadingFoto: boolean;
  } | null>(null);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    try {
      const [list, leaveRows, overtimeRows] = await Promise.all([
        fetchMonitoringRecords(profile.role, 200),
        fetchLeavesForMonitoring(150).catch(() => []),
        fetchAllOvertimes(200).catch(() => []),
      ]);
      setRecords(list);
      setLeaves(leaveRows);
      setOvertimes(overtimeRows);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat data monitoring.';
      onToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [profile.role, onToast]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const filteredRecords = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return records.filter((r) => {
      const iso = dayKeyToIsoDate(r.dayKey);
      if (startDate && iso < startDate) return false;
      if (endDate && iso > endDate) return false;
      if (filterType !== 'all' && r.type !== filterType) return false;
      if (q) {
        const hay = `${r.nama} ${r.nip} ${r.role} ${r.statusKedisiplinan}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, startDate, endDate, filterType, searchText]);

  const filteredApprovedLeaves = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return leaves.filter((l) => {
      if (l.status !== 'disetujui') return false;
      if (profile.role === 'Pengurus' && l.role !== 'Pegawai') return false;
      if (startDate && l.tglSelesai < startDate) return false;
      if (endDate && l.tglMulai > endDate) return false;
      if (q) {
        const hay = `${l.nama} ${l.nip} ${l.role} ${l.jenisNama}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [leaves, profile.role, startDate, endDate, searchText]);

  const filteredApprovedOvertimes = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return overtimes.filter((o) => {
      if (o.status !== 'disetujui') return false;
      if (profile.role === 'Pengurus' && o.role !== 'Pegawai') return false;
      if (startDate && o.tanggal < startDate) return false;
      if (endDate && o.tanggal > endDate) return false;
      if (q) {
        const hay = `${o.nama} ${o.nip} ${o.role} ${o.pekerjaan}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overtimes, profile.role, startDate, endDate, searchText]);

  const overtimeTotals = useMemo(() => {
    let totalJam = 0;
    let totalUpah = 0;
    for (const o of filteredApprovedOvertimes) {
      totalJam += o.durasiJam;
      totalUpah += o.estimasiUpah;
    }
    return {
      totalJam: Math.round(totalJam * 100) / 100,
      totalUpah: Math.round(totalUpah),
    };
  }, [filteredApprovedOvertimes]);

  const stats = useMemo(() => {
    let masuk = 0;
    let pulang = 0;
    let terlambat = 0;
    let anomali = 0;
    for (const r of filteredRecords) {
      if (r.type === 'masuk') masuk++;
      if (r.type === 'pulang') pulang++;
      if (r.statusKedisiplinan.toLowerCase().includes('terlambat')) terlambat++;
      if (r.mockDetected || !r.dalamRadius) anomali++;
    }
    return {
      total: filteredRecords.length,
      masuk,
      pulang,
      terlambat,
      anomali,
      cutiDisetujui: filteredApprovedLeaves.length,
    };
  }, [filteredRecords, filteredApprovedLeaves.length]);

  const handleOpenAudit = async (rec: AbsensiRecord) => {
    if (!rec.hasPhoto) {
      setAuditModal({ record: rec, fotoUrl: null, loadingFoto: false });
      return;
    }
    setAuditModal({ record: rec, fotoUrl: null, loadingFoto: true });
    try {
      const url = await fetchAbsensiFoto(rec.id);
      setAuditModal({ record: rec, fotoUrl: url, loadingFoto: false });
    } catch {
      setAuditModal({ record: rec, fotoUrl: null, loadingFoto: false });
      onToast('Gagal memuat bukti foto swafoto.', 'error');
    }
  };

  const handleExportExcel = () => {
    if (filteredRecords.length === 0) {
      onToast('Tidak ada data presensi untuk diekspor.', 'info');
      return;
    }
    try {
      const msg = exportPresensiToExcel(filteredRecords, {
        startDate,
        endDate,
        generatedBy: profile,
      });
      onToast(msg, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal ekspor Excel.', 'error');
    }
  };

  const handleExportPdf = () => {
    if (filteredRecords.length === 0) {
      onToast('Tidak ada data presensi untuk dicetak ke PDF.', 'info');
      return;
    }
    try {
      const msg = exportPresensiToPdf(filteredRecords, {
        startDate,
        endDate,
        generatedBy: profile,
      });
      onToast(msg, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mencetak PDF.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Monitoring &amp; Laporan Presensi</h2>
          <p className="text-xs text-slate-500">
            {profile.role === 'Pengurus'
              ? 'Menampilkan data kehadiran seluruh Pegawai KSA.'
              : 'Menampilkan data kehadiran Pegawai & Pengurus KSA untuk audit.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadRecords()}
            disabled={loading}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>

          {profile.role === 'Admin' && (
            <>
              <button
                type="button"
                onClick={handleExportExcel}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Ekspor Excel</span>
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Cetak PDF</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1">
          <p className="text-xs text-slate-500">Total Catatan</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">{stats.total}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1">
          <p className="text-xs text-slate-500">Masuk / Pulang</p>
          <p className="text-2xl font-bold text-[#0F2B5C] font-mono tabular-nums">
            {stats.masuk} / {stats.pulang}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1">
          <p className="text-xs text-slate-500">Terlambat</p>
          <p className="text-2xl font-bold text-amber-600 font-mono tabular-nums">
            {stats.terlambat}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1">
          <p className="text-xs text-slate-500">Anomali / Mock GPS</p>
          <p className="text-2xl font-bold text-red-600 font-mono tabular-nums">{stats.anomali}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1 col-span-2 lg:col-span-1">
          <p className="text-xs text-slate-500">Cuti Disetujui</p>
          <p className="text-2xl font-bold text-[#16A34A] font-mono tabular-nums">
            {stats.cutiDisetujui}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-slate-600">Dari Tanggal</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#0F2B5C]"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-slate-600">Sampai Tanggal</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#0F2B5C]"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-slate-600">Tipe Presensi</label>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | 'masuk' | 'pulang')}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#0F2B5C]"
          >
            <option value="all">Semua Tipe</option>
            <option value="masuk">Masuk</option>
            <option value="pulang">Pulang</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-slate-600">Cari Nama / NIP</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Ketik nama atau NIP..."
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#0F2B5C]"
            />
          </div>
        </div>
      </div>

      {/* Data Table / List */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Memuat data monitoring...</div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Tidak ada catatan presensi yang sesuai dengan filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Waktu (WITA)</th>
                  <th className="py-3 px-4">Pegawai</th>
                  <th className="py-3 px-4">Tipe</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Jarak / GPS</th>
                  <th className="py-3 px-4 text-right">Audit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-slate-700">
                      {rec.waktuWita}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{rec.nama}</p>
                      <p className="text-[11px] text-slate-500">
                        {rec.nip} · {rec.role}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-800">
                      {rec.type === 'masuk' ? 'Masuk' : 'Pulang'}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={
                          rec.statusKedisiplinan.includes('Terlambat')
                            ? 'text-amber-700 font-semibold'
                            : 'text-[#16A34A] font-semibold'
                        }
                      >
                        {rec.statusKedisiplinan}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {rec.jarakMeter}m (±{rec.accuracy}m)
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void handleOpenAudit(rec)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 text-[#0F2B5C] font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Audit</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rekap Status Cuti Disetujui (terintegrasi agar tidak tercatat Alpa) */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        <div className="px-4 py-3 bg-emerald-50/70 border-b border-emerald-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[#16A34A]" />
            <h3 className="text-xs font-bold text-slate-900">
              Rekap Status Cuti Disetujui ({filteredApprovedLeaves.length}) — Tercatat sebagai Cuti (Bukan Alpa)
            </h3>
          </div>
        </div>
        {filteredApprovedLeaves.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Tidak ada data cuti yang disetujui pada rentang tanggal ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Pegawai / Pengurus</th>
                  <th className="py-2.5 px-4">Jenis Cuti</th>
                  <th className="py-2.5 px-4">Tanggal Cuti</th>
                  <th className="py-2.5 px-4">Durasi</th>
                  <th className="py-2.5 px-4">Status Rekap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredApprovedLeaves.map((lv) => (
                  <tr key={lv.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4">
                      <p className="font-semibold text-slate-900">{lv.nama}</p>
                      <p className="text-[11px] text-slate-500">
                        {lv.nip} · {lv.role}
                      </p>
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-800">{lv.jenisNama}</td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                      {formatTanggalDdMmmmYyyy(lv.tglMulai)} s.d.{' '}
                      {formatTanggalDdMmmmYyyy(lv.tglSelesai)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">
                      {lv.durasiHari} hari{lv.setengahHari ? ` (${lv.sesiSetengahHari || '0,5'})` : ''}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-[#16A34A]">Cuti</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rekap Lembur Disetujui (Siap Rekap Gaji) */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        <div className="px-4 py-3 bg-blue-50/70 border-b border-blue-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Timer className="w-4 h-4 text-[#0F2B5C]" />
            <h3 className="text-xs font-bold text-slate-900">
              Rekap Lembur Disetujui ({filteredApprovedOvertimes.length}) — Siap Rekap Gaji
            </h3>
          </div>
          <div className="text-[11px] font-mono font-bold text-[#0F2B5C]">
            Total: {overtimeTotals.totalJam} jam · Rp {overtimeTotals.totalUpah.toLocaleString('id-ID')}
          </div>
        </div>
        {filteredApprovedOvertimes.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Tidak ada data lembur yang disetujui pada rentang tanggal ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Pegawai / Pengurus</th>
                  <th className="py-2.5 px-4">Tanggal &amp; Jam</th>
                  <th className="py-2.5 px-4">Kategori</th>
                  <th className="py-2.5 px-4">Durasi</th>
                  <th className="py-2.5 px-4">Estimasi Upah</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredApprovedOvertimes.map((ov) => (
                  <tr key={ov.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4">
                      <p className="font-semibold text-slate-900">{ov.nama}</p>
                      <p className="text-[11px] text-slate-500">
                        {ov.nip} · {ov.role}
                      </p>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                      <p className="font-medium">{formatTanggalDdMmmmYyyy(ov.tanggal)}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {ov.jamMulai}–{ov.jamSelesai} WITA
                      </p>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">
                      {ov.kategoriHari === 'hari_libur' ? 'Hari Libur' : 'Hari Kerja'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">
                      {ov.durasiJam} jam
                    </td>
                    <td className="py-2.5 px-4 font-mono font-bold text-[#16A34A]">
                      Rp {ov.estimasiUpah.toLocaleString('id-ID')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Audit Detail Modal */}
      {auditModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full overflow-hidden border border-slate-200 shadow-xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 bg-[#0F2B5C] text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-bold">Audit Lengkap Presensi</h3>
                <p className="text-[11px] text-white/80">
                  {auditModal.record.nama} · {auditModal.record.waktuWita} WITA
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAuditModal(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="aspect-[4/3] bg-slate-100 rounded-2xl overflow-hidden flex items-center justify-center">
                {auditModal.loadingFoto ? (
                  <p className="text-slate-500">Memuat foto swafoto...</p>
                ) : auditModal.fotoUrl ? (
                  <img
                    src={auditModal.fotoUrl}
                    alt="Bukti Swafoto"
                    className="w-full h-full object-contain bg-slate-950"
                  />
                ) : (
                  <p className="text-slate-500 text-center px-4">
                    {auditModal.record.sumber === 'lupa_absen'
                      ? 'Catatan presensi berasal dari koreksi Lupa Absen yang disetujui pejabat (tanpa swafoto kamera).'
                      : 'Foto swafoto tidak tersedia.'}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200/80">
                <div>
                  <span className="text-slate-500 block">NIP / Role</span>
                  <span className="font-semibold text-slate-900">
                    {auditModal.record.nip} · {auditModal.record.role}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Status Kedisiplinan</span>
                  <span className="font-semibold text-slate-900">
                    {auditModal.record.statusKedisiplinan}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Koordinat GPS</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {auditModal.record.lat}, {auditModal.record.lng}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Jarak &amp; Akurasi</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {auditModal.record.jarakMeter}m (±{auditModal.record.accuracy}m)
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Perangkat</span>
                  <span className="font-semibold text-slate-900">
                    {auditModal.record.deviceModel} ({auditModal.record.androidVersion})
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Integritas GPS</span>
                  <span
                    className={
                      auditModal.record.mockDetected || auditModal.record.devOptions
                        ? 'font-semibold text-red-600'
                        : 'font-semibold text-[#16A34A]'
                    }
                  >
                    {auditModal.record.mockDetected
                      ? 'TERDETEKSI MOCK GPS'
                      : auditModal.record.devOptions
                      ? 'Dev Options Aktif'
                      : 'Aman & Terverifikasi'}
                  </span>
                </div>
              </div>

              <a
                href={`https://www.google.com/maps?q=${auditModal.record.lat},${auditModal.record.lng}`}
                target="_blank"
                rel="noreferrer"
                className="w-full min-h-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0F2B5C] font-semibold flex items-center justify-center gap-2 transition"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Buka Titik di Google Maps</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
