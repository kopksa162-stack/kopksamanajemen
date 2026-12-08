import React, { useState } from 'react';
import { Calendar, Plus, PowerOff, UserCheck } from 'lucide-react';
import { createDelegation, deactivateDelegation } from '../services/approvalService';
import { getIsoDateWita, type UserProfile } from '../types';
import type { ApprovalSlotName, DelegationDoc } from '../types/kepegawaian';
import { isDelegationActiveOnDate } from '../utils/approvalEngine';
import { formatTanggalDdMmmmYyyy } from '../utils/workdays';

interface DelegasiPanelProps {
  profile: UserProfile;
  delegations: DelegationDoc[];
  eligibleUsers: UserProfile[];
  isSimulating?: boolean;
  onChanged: () => Promise<void>;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const DelegasiPanel: React.FC<DelegasiPanelProps> = ({
  profile,
  delegations,
  eligibleUsers,
  isSimulating = false,
  onChanged,
  onToast,
}) => {
  const canManage =
    profile.role === 'Admin' ||
    (profile.role === 'Pengurus' && (profile.jabatanKode || '') === 'ketua');

  const todayIso = getIsoDateWita();
  const [slot, setSlot] = useState<ApprovalSlotName>('KETUA');
  const [dariUid, setDariUid] = useState('');
  const [keUid, setKeUid] = useState('');
  const [mulai, setMulai] = useState(todayIso);
  const [selesai, setSelesai] = useState(todayIso);
  const [alasan, setAlasan] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    if (isSimulating) {
      onToast('Mode Simulasi: Pembuatan delegasi dinonaktifkan agar data asli tidak berubah.', 'info');
      return;
    }

    const dariUser = eligibleUsers.find((u) => u.uid === dariUid);
    const keUser = eligibleUsers.find((u) => u.uid === keUid);
    if (!dariUser || !keUser) {
      onToast('Pilih pemberi dan penerima delegasi terlebih dahulu.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await createDelegation(profile, {
        slot,
        dariUser: {
          uid: dariUser.uid,
          nama: dariUser.nama,
          jabatanKode: dariUser.jabatanKode || 'pegawai',
        },
        keUser: {
          uid: keUser.uid,
          nama: keUser.nama,
          jabatanKode: keUser.jabatanKode || 'pegawai',
        },
        mulai,
        selesai,
        alasan,
      });
      setAlasan('');
      await onChanged();
      onToast(`Delegasi slot ${slot} berhasil dibuat.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat delegasi.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeactivate = async (del: DelegationDoc) => {
    if (isSimulating) {
      onToast('Mode Simulasi: Nonaktifkan delegasi dinonaktifkan saat mode simulasi.', 'info');
      return;
    }
    setSubmitting(true);
    try {
      await deactivateDelegation(profile, del);
      await onChanged();
      onToast(`Delegasi slot ${del.slot} dinonaktifkan.`, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menonaktifkan delegasi.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {canManage ? (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
            <UserCheck className="w-4 h-4 text-[#0F2B5C]" />
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Buat Delegasi Wewenang Slot (Mode Ketat / Mode B)
              </h4>
              <p className="text-xs text-slate-500">
                Hanya Ketua Pengurus atau Admin yang dapat menunjuk pengganti sementara pada suatu slot persetujuan.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Slot Persetujuan</label>
              <select
                value={slot}
                onChange={(e) => setSlot(e.target.value as ApprovalSlotName)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="KETUA">KETUA</option>
                <option value="SEKRETARIS">SEKRETARIS</option>
                <option value="BENDAHARA">BENDAHARA</option>
                <option value="MENGETAHUI">MENGETAHUI</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Dari Pejabat (Pemegang Utama)</label>
              <select
                required
                value={dariUid}
                onChange={(e) => setDariUid(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="">-- Pilih Pemberi Wewenang --</option>
                {eligibleUsers.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.nama} ({u.jabatanKode || u.role})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Kepada Penerima Delegasi</label>
              <select
                required
                value={keUid}
                onChange={(e) => setKeUid(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="">-- Pilih Pengganti --</option>
                {eligibleUsers
                  .filter((u) => u.uid !== dariUid)
                  .map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.nama} ({u.jabatanKode || u.role})
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Tanggal Mulai</label>
              <input
                type="date"
                required
                value={mulai}
                onChange={(e) => setMulai(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Tanggal Selesai</label>
              <input
                type="date"
                required
                value={selesai}
                onChange={(e) => setSelesai(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Alasan / Keterangan</label>
              <input
                type="text"
                required
                minLength={3}
                placeholder="Mis. Dinas luar kota / cuti tahunan"
                value={alasan}
                onChange={(e) => setAlasan(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>{submitting ? 'Menyimpan...' : 'Aktifkan Delegasi'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-800">
          Pembuatan atau pencabutan delegasi wewenang hanya tersedia untuk <strong>Ketua Pengurus</strong> atau <strong>Admin</strong>. Anda melihat daftar dalam mode baca.
        </div>
      )}

      {/* Daftar Delegasi */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
          <Calendar className="w-4 h-4 text-[#0F2B5C]" />
          <h4 className="text-sm font-bold text-slate-900">Daftar Delegasi Wewenang</h4>
        </div>

        {delegations.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            Belum ada catatan delegasi wewenang.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {delegations.map((d) => {
              const aktifHariIni = isDelegationActiveOnDate(d, todayIso);
              return (
                <div
                  key={d.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#0F2B5C]">{d.slot}</span>
                      <span className="text-slate-700 font-semibold">
                        {d.dariNama} ({d.dariJabatan}) → {d.keNama} ({d.keJabatan})
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          aktifHariIni
                            ? 'text-[#16A34A]'
                            : d.aktif
                            ? 'text-amber-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {aktifHariIni ? '● Aktif Hari Ini' : d.aktif ? '○ Terjadwal / Selesai' : '✕ Nonaktif'}
                      </span>
                    </div>
                    <p className="text-slate-500">
                      Periode: {formatTanggalDdMmmmYyyy(d.mulai)} s.d. {formatTanggalDdMmmmYyyy(d.selesai)} · Alasan: {d.alasan}
                    </p>
                    <p className="text-[11px] text-slate-400">Dibuat oleh: {d.dibuatOlehNama}</p>
                  </div>

                  {canManage && d.aktif && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleDeactivate(d)}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <PowerOff className="w-3.5 h-3.5" />
                      <span>Nonaktifkan</span>
                    </button>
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
