import React, { useCallback, useEffect, useState } from 'react';
import { Calculator, Database, Plus, Save, Users } from 'lucide-react';
import { fetchAllUsers } from '../services/firestoreService';
import { saveConfigDoc } from '../services/kepegawaianService';
import {
  adminAdjustLeaveBalance,
  ensureActiveLeaveBalance,
  fetchAllLeaveBalances,
  fetchLeaveTypes,
  saveLeaveType,
  seedDefaultLeaveTypesOnce,
} from '../services/leaveService';
import { getIsoDateWita, type CombinedUserRow, type UserProfile } from '../types';
import {
  DEFAULT_LEAVE_POLICY,
  type LeaveBalanceDoc,
  type LeavePolicyConfig,
  type LeaveTypeDoc,
} from '../types/kepegawaian';
import {
  hitungPenggantianCuti,
  type PenggantianCutiResult,
} from '../utils/leaveCalculator';

interface CutiAdminPanelProps {
  profile: UserProfile;
  initialPolicy: LeavePolicyConfig;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const CutiAdminPanel: React.FC<CutiAdminPanelProps> = ({
  profile,
  initialPolicy,
  onToast,
}) => {
  const [policy, setPolicy] = useState<LeavePolicyConfig>(initialPolicy);
  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeDoc[]>([]);
  const [balances, setBalances] = useState<LeaveBalanceDoc[]>([]);
  const [users, setUsers] = useState<CombinedUserRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Tambah jenis cuti
  const [newKode, setNewKode] = useState('');
  const [newNama, setNewNama] = useState('');
  const [newJatah, setNewJatah] = useState(3);
  const [newPotong, setNewPotong] = useState(false);
  const [newLampiran, setNewLampiran] = useState(true);

  // Kalkulator Penggantian Cuti
  const [calcUid, setCalcUid] = useState('');
  const [calcTglBerhenti, setCalcTglBerhenti] = useState(getIsoDateWita());
  const [calcResult, setCalcResult] = useState<PenggantianCutiResult | null>(null);

  useEffect(() => {
    setPolicy(initialPolicy);
  }, [initialPolicy]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [types, bals, allUsers] = await Promise.all([
        fetchLeaveTypes(),
        fetchAllLeaveBalances(),
        fetchAllUsers('Admin'),
      ]);
      setLeaveTypes(types);
      setBalances(bals);
      setUsers(allUsers.filter((u) => u.role === 'Pegawai' || u.role === 'Pengurus'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat manajemen cuti Admin.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveConfigDoc(profile, 'leavePolicy', policy);
      onToast('Kebijakan cuti (config/leavePolicy) berhasil disimpan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan kebijakan cuti.', 'error');
    }
  };

  const handleSeedLeaveTypes = async () => {
    try {
      const count = await seedDefaultLeaveTypesOnce(profile);
      await loadData();
      onToast(
        count > 0
          ? `${count} jenis cuti default berhasil diinisialisasi.`
          : 'Jenis cuti default sudah tersedia.',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal inisialisasi jenis cuti.', 'error');
    }
  };

  const handleAddType = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveLeaveType(profile, {
        kode: newKode,
        nama: newNama,
        jatah: newJatah,
        memotongSaldo: newPotong,
        perluLampiran: newLampiran,
        aktif: true,
      });
      setNewKode('');
      setNewNama('');
      await loadData();
      onToast('Jenis cuti baru ditambahkan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan jenis cuti.', 'error');
    }
  };

  const handleGenerateAllBalances = async () => {
    try {
      let count = 0;
      for (const u of users) {
        await ensureActiveLeaveBalance(profile, u, policy);
        count++;
      }
      await loadData();
      onToast(`Saldo cuti siklus aktif disinkronkan untuk ${count} pegawai/pengurus.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal sinkronisasi saldo cuti.', 'error');
    }
  };

  const handleCalculatePenggantian = () => {
    const user = users.find((u) => u.uid === calcUid);
    if (!user) {
      onToast('Pilih pegawai terlebih dahulu.', 'error');
      return;
    }
    const bal = balances.find((b) => b.uid === user.uid);
    const res = hitungPenggantianCuti({
      uid: user.uid,
      nama: user.nama,
      tglMasuk: user.tglMasuk || getIsoDateWita(),
      tglBerhenti: calcTglBerhenti,
      terpakaiSiklusBerjalan: bal?.terpakai ?? 0,
      policy,
    });
    setCalcResult(res);
  };

  return (
    <div className="space-y-6">
      {/* 1. Editor config/leavePolicy */}
      <form
        onSubmit={handleSavePolicy}
        className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Kebijakan Cuti Tahunan (`config/leavePolicy`)
            </h4>
            <p className="text-slate-500">
              Parameter jatah tahunan, masa kerja minimal, siklus, dan penggantian sisa cuti.
            </p>
          </div>
          <button
            type="submit"
            className="min-h-[38px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Simpan Kebijakan Cuti</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Jatah Tahunan (HK)</label>
            <input
              type="number"
              min={0}
              max={60}
              value={policy.jatahTahunan}
              onChange={(e) => setPolicy({ ...policy, jatahTahunan: Number(e.target.value) || 0 })}
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Masa Kerja Min (Bln)</label>
            <input
              type="number"
              min={0}
              max={60}
              value={policy.masaKerjaMinimalBulan}
              onChange={(e) =>
                setPolicy({ ...policy, masaKerjaMinimalBulan: Number(e.target.value) || 0 })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Siklus Tahunan</label>
            <select
              value={policy.siklus}
              onChange={(e) =>
                setPolicy({ ...policy, siklus: e.target.value as 'tanggalMasuk' | 'tahunKalender' })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
            >
              <option value="tanggalMasuk">Tanggal Masuk</option>
              <option value="tahunKalender">Tahun Kalender</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Maks Bawaan (HK)</label>
            <input
              type="number"
              min={0}
              max={30}
              value={policy.maksBawaan}
              onChange={(e) => setPolicy({ ...policy, maksBawaan: Number(e.target.value) || 0 })}
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Berlaku Bawaan (Hr)</label>
            <input
              type="number"
              min={0}
              max={365}
              value={policy.masaBerlakuBawaanHari}
              onChange={(e) =>
                setPolicy({ ...policy, masaBerlakuBawaanHari: Number(e.target.value) || 0 })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Tarif Ganti/Hr (Rp)</label>
            <input
              type="number"
              min={0}
              value={policy.nominalPenggantianPerHari ?? 0}
              onChange={(e) =>
                setPolicy({ ...policy, nominalPenggantianPerHari: Number(e.target.value) || 0 })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input
              type="checkbox"
              checked={policy.izinkanSetengahHari}
              onChange={(e) => setPolicy({ ...policy, izinkanSetengahHari: e.target.checked })}
              className="accent-[#0F2B5C]"
            />
            <span>Izinkan pengajuan cuti setengah hari (0,5 hari kerja)</span>
          </label>
          <span className="text-[11px] text-amber-800 bg-amber-50 px-3 py-1 rounded-lg border border-amber-200">
            [PERLU DIVERIFIKASI ke peraturan koperasi / Dinas Koperasi / konsultan hukum]
          </span>
        </div>
      </form>

      {/* 2. Manajemen Jenis Cuti (`leaveTypes`) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start text-xs">
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <h4 className="text-sm font-bold text-slate-900">Jenis Cuti (`leaveTypes`)</h4>
            <button
              type="button"
              onClick={() => void handleSeedLeaveTypes()}
              className="px-3 py-1.5 rounded-xl bg-[#0F2B5C] text-white font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" />
              <span>Seed Default</span>
            </button>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl max-h-52 overflow-y-auto">
            {leaveTypes.map((t) => (
              <div key={t.id} className="px-3.5 py-2 flex items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-900">{t.nama}</span>
                  <span className="font-mono text-slate-400 ml-2">({t.kode})</span>
                </div>
                <span className="text-slate-600">
                  Jatah {t.jatah}h · {t.memotongSaldo ? 'Potong Saldo' : 'Non-Saldo'}
                  {t.perluLampiran ? ' · Wajib Lampiran' : ''}
                </span>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddType} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <input
              type="text"
              required
              placeholder="kode (mis. melahirkan)"
              value={newKode}
              onChange={(e) => setNewKode(e.target.value)}
              className="px-2.5 py-2 rounded-xl border border-slate-200 font-mono"
            />
            <input
              type="text"
              required
              placeholder="Nama Jenis Cuti"
              value={newNama}
              onChange={(e) => setNewNama(e.target.value)}
              className="px-2.5 py-2 rounded-xl border border-slate-200"
            />
            <input
              type="number"
              min={0}
              max={365}
              value={newJatah}
              onChange={(e) => setNewJatah(Number(e.target.value) || 0)}
              className="px-2.5 py-2 rounded-xl border border-slate-200"
            />
            <button
              type="submit"
              className="min-h-[38px] px-3 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Simpan</span>
            </button>
            <label className="col-span-2 flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newPotong}
                onChange={(e) => setNewPotong(e.target.checked)}
                className="accent-[#0F2B5C]"
              />
              <span>Memotong Saldo Tahunan</span>
            </label>
            <label className="col-span-2 flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newLampiran}
                onChange={(e) => setNewLampiran(e.target.checked)}
                className="accent-[#0F2B5C]"
              />
              <span>Wajib Lampiran</span>
            </label>
          </form>
        </div>

        {/* 3. Kalkulator Penggantian Cuti Saat Berhenti */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
            <Calculator className="w-4 h-4 text-[#0F2B5C]" />
            <h4 className="text-sm font-bold text-slate-900">
              Kalkulator <code className="font-mono">hitungPenggantianCuti()</code>
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={calcUid}
              onChange={(e) => setCalcUid(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">-- Pilih Pegawai --</option>
              {users.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.nama}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={calcTglBerhenti}
              onChange={(e) => setCalcTglBerhenti(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200"
            />
            <button
              type="button"
              onClick={handleCalculatePenggantian}
              className="min-h-[38px] px-3 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold cursor-pointer"
            >
              Hitung Sisa Hak
            </button>
          </div>

          {calcResult && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <p className="font-bold text-slate-900">
                {calcResult.nama} — Sisa Penggantian: {calcResult.sisaPenggantianHari} hari
                {calcResult.nominalRupiah !== null &&
                  ` (Rp ${calcResult.nominalRupiah.toLocaleString('id-ID')})`}
              </p>
              <p className="text-slate-600">{calcResult.catatan}</p>
            </div>
          )}
        </div>
      </div>

      {/* 4. Daftar Saldo Cuti Pegawai (`leaveBalances`) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0F2B5C]" />
            <h4 className="text-sm font-bold text-slate-900">
              Saldo Cuti Siklus Aktif (`leaveBalances`)
            </h4>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerateAllBalances()}
            className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-[#0F2B5C] text-white font-semibold cursor-pointer"
          >
            Sinkronisasi Saldo Semua Pegawai/Pengurus
          </button>
        </div>

        {balances.length === 0 ? (
          <p className="text-slate-500 text-center py-4">
            Belum ada saldo cuti tercatat. Klik tombol sinkronisasi di atas untuk membuat saldo awal.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {balances.map((b) => (
              <div
                key={b.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div>
                  <span className="font-semibold text-slate-900">{b.nama}</span>
                  <span className="font-mono text-slate-500 ml-2">
                    ({b.siklusKey}: {b.berlakuMulai}..{b.berlakuSampai})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono">
                  <span>Hak: {b.hak}</span>
                  <span>Bawaan: {b.bawaan}</span>
                  <span>Terpakai: {b.terpakai}</span>
                  <span className="text-amber-700">Pending: {b.pending}</span>
                  <span className="font-bold text-[#16A34A]">Sisa: {b.sisa}</span>
                  <button
                    type="button"
                    onClick={() =>
                      void adminAdjustLeaveBalance(profile, b, {
                        hak: policy.jatahTahunan,
                        bawaan: Math.min(policy.maksBawaan, b.bawaan),
                        terpakai: b.terpakai,
                      }).then(() => {
                        onToast(`Hak cuti ${b.nama} disetel ke ${policy.jatahTahunan} hari.`, 'success');
                        void loadData();
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 font-sans font-semibold cursor-pointer"
                  >
                    Set Hak = {policy.jatahTahunan}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
