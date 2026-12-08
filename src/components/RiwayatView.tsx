import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Eye, RefreshCw, X } from 'lucide-react';
import { fetchAbsensiFoto, fetchMyHistory } from '../services/firestoreService';
import { fetchMyLeaves } from '../services/leaveService';
import { dayKeyToIsoDate, type AbsensiRecord, type UserProfile } from '../types';
import type { LeaveDoc } from '../types/kepegawaian';
import { formatTanggalDdMmmmYyyy } from '../utils/workdays';

interface RiwayatViewProps {
  profile: UserProfile;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const RiwayatView: React.FC<RiwayatViewProps> = ({ profile, onToast }) => {
  const [records, setRecords] = useState<AbsensiRecord[]>([]);
  const [myLeaves, setMyLeaves] = useState<LeaveDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [photoModal, setPhotoModal] = useState<{
    record: AbsensiRecord;
    fotoUrl: string | null;
    loading: boolean;
  } | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const [list, leaves] = await Promise.all([
        fetchMyHistory(profile.uid, 60),
        fetchMyLeaves(profile.uid, 40).catch(() => []),
      ]);
      setRecords(list);
      setMyLeaves(leaves);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat riwayat.';
      onToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [profile.uid, onToast]);

  const approvedLeaves = useMemo(
    () => myLeaves.filter((l) => l.status === 'disetujui'),
    [myLeaves]
  );

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleOpenPhoto = async (rec: AbsensiRecord) => {
    setPhotoModal({ record: rec, fotoUrl: null, loading: true });
    try {
      const url = await fetchAbsensiFoto(rec.id);
      setPhotoModal({ record: rec, fotoUrl: url, loading: false });
    } catch {
      setPhotoModal({ record: rec, fotoUrl: null, loading: false });
      onToast('Gagal memuat foto swafoto.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Riwayat Presensi Pribadi</h2>
          <p className="text-xs text-slate-500">
            Menampilkan maksimal 60 catatan presensi terbaru milik Anda.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadHistory()}
          disabled={loading}
          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Muat Ulang</span>
        </button>
      </div>

      {approvedLeaves.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-4 py-3 bg-emerald-50/70 border-b border-emerald-100 flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[#16A34A]" />
            <h3 className="text-xs font-bold text-slate-900">
              Rekap Cuti Disetujui ({approvedLeaves.length}) — Tercatat sebagai Status Cuti (Bukan Alpa)
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {approvedLeaves.map((lv) => (
              <div
                key={lv.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-900 flex items-center gap-2">
                    <span>{lv.jenisNama}</span>
                    <span className="text-[#16A34A] font-bold">· Status: Cuti</span>
                  </div>
                  <p className="text-slate-600">
                    {formatTanggalDdMmmmYyyy(lv.tglMulai)} s.d.{' '}
                    {formatTanggalDdMmmmYyyy(lv.tglSelesai)} ({lv.durasiHari} hari kerja
                    {lv.setengahHari ? `, setengah hari ${lv.sesiSetengahHari || ''}` : ''})
                  </p>
                </div>
                <span className="text-[11px] text-slate-500 italic">{lv.alasan}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Memuat riwayat presensi...</div>
        ) : records.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Belum ada catatan presensi yang tersimpan.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {records.map((rec) => (
              <div
                key={rec.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <span>{rec.type === 'masuk' ? 'Presensi Masuk' : 'Presensi Pulang'}</span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={
                        rec.statusKedisiplinan.includes('Terlambat') ||
                        rec.statusKedisiplinan.includes('Awal')
                          ? 'text-amber-700'
                          : 'text-[#16A34A]'
                      }
                    >
                      {rec.statusKedisiplinan}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {dayKeyToIsoDate(rec.dayKey)} · {rec.waktuWita.split(' ')[1] || rec.waktuWita} WITA · Jarak{' '}
                    {rec.jarakMeter}m (±{rec.accuracy}m)
                  </p>
                </div>

                {rec.hasPhoto ? (
                  <button
                    type="button"
                    onClick={() => void handleOpenPhoto(rec)}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#0F2B5C] flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Lihat Foto</span>
                  </button>
                ) : (
                  <span className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 text-[11px] font-semibold shrink-0">
                    Koreksi Lupa Absen
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal Foto Swafoto */}
      {photoModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full overflow-hidden border border-slate-200 shadow-xl">
            <div className="px-5 py-3.5 bg-[#0F2B5C] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">
                  Bukti Swafoto {photoModal.record.type === 'masuk' ? 'Masuk' : 'Pulang'}
                </h3>
                <p className="text-[11px] text-white/80 font-mono">
                  {photoModal.record.waktuWita} WITA
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPhotoModal(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="aspect-[3/4] max-h-[360px] bg-slate-100 rounded-2xl overflow-hidden flex items-center justify-center">
                {photoModal.loading ? (
                  <p className="text-xs text-slate-500">Memuat foto dari database...</p>
                ) : photoModal.fotoUrl ? (
                  <img
                    src={photoModal.fotoUrl}
                    alt="Swafoto Presensi"
                    className="w-full h-full object-contain bg-slate-950"
                  />
                ) : (
                  <p className="text-xs text-slate-500">Foto tidak ditemukan.</p>
                )}
              </div>
              <div className="text-xs text-slate-600 space-y-0.5">
                <p className="font-semibold text-slate-900">{photoModal.record.nama}</p>
                <p className="font-mono tabular-nums">
                  GPS: {photoModal.record.lat}, {photoModal.record.lng} · Jarak {photoModal.record.jarakMeter}m
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
