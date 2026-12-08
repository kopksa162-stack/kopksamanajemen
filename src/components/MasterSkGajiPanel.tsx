import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileBadge, Plus, Save, Search, Trash2, Users } from 'lucide-react';
import { readConfigDoc } from '../services/kepegawaianService';
import {
  canAuditOrViewAllPayroll,
  canManagePayroll,
  fetchEmployeeSalaries,
  fetchPayrollEligibleUsers,
  saveEmployeeSalary,
} from '../services/payrollService';
import { fetchAccessibleSkDocuments } from '../services/skService';
import { getIsoDateWita, type UserProfile } from '../types';
import {
  DEFAULT_PAY_COMPONENTS,
  type EmployeeSalaryDoc,
  type PayComponentsConfig,
  type PayLineItem,
  type SkDocumentDoc,
} from '../types/kepegawaian';
import { formatRupiah } from '../utils/payrollCalculator';

interface MasterSkGajiPanelProps {
  profile: UserProfile;
  isSimulating?: boolean;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
  onSaved?: () => void;
}

export const MasterSkGajiPanel: React.FC<MasterSkGajiPanelProps> = ({
  profile,
  isSimulating = false,
  onToast,
  onSaved,
}) => {
  const canManage = canManagePayroll(profile);
  const canAudit = canAuditOrViewAllPayroll(profile);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [eligibleUsers, setEligibleUsers] = useState<UserProfile[]>([]);
  const [salaries, setSalaries] = useState<EmployeeSalaryDoc[]>([]);
  const [skDocs, setSkDocs] = useState<SkDocumentDoc[]>([]);
  const [payCfg, setPayCfg] = useState<PayComponentsConfig>(DEFAULT_PAY_COMPONENTS);

  const [selectedUserUid, setSelectedUserUid] = useState('');
  const [nomorSkGaji, setNomorSkGaji] = useState('');
  const [skDocumentId, setSkDocumentId] = useState('');
  const [tanggalEfektif, setTanggalEfektif] = useState(getIsoDateWita().slice(0, 8) + '01');
  const [gajiPokok, setGajiPokok] = useState<number>(0);
  const [tunjanganTetap, setTunjanganTetap] = useState<PayLineItem[]>([]);
  const [potonganTetap, setPotonganTetap] = useState<PayLineItem[]>([]);
  const [tarifLemburKerjaStr, setTarifLemburKerjaStr] = useState('');
  const [tarifLemburLiburStr, setTarifLemburLiburStr] = useState('');
  const [potTerlambatStr, setPotTerlambatStr] = useState('');
  const [potMangkirStr, setPotMangkirStr] = useState('');
  const [catatan, setCatatan] = useState('');

  const loadMasterData = useCallback(async () => {
    if (!canAudit) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [cfg, userList, salaryList, skList] = await Promise.all([
        readConfigDoc<PayComponentsConfig>('payComponents', DEFAULT_PAY_COMPONENTS),
        fetchPayrollEligibleUsers(profile),
        fetchEmployeeSalaries(profile),
        fetchAccessibleSkDocuments(profile, 150).catch(() => []),
      ]);
      setPayCfg(cfg);
      setEligibleUsers(userList);
      setSalaries(salaryList);
      setSkDocs(skList);
      setSelectedUserUid((prev) => prev || userList[0]?.uid || '');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat Master SK & Gaji.', 'error');
    } finally {
      setLoading(false);
    }
  }, [canAudit, profile, onToast]);

  useEffect(() => {
    void loadMasterData();
  }, [loadMasterData]);

  useEffect(() => {
    if (!selectedUserUid) return;
    const existing = salaries.find((s) => s.uid === selectedUserUid);
    const activeCfg = (payCfg.komponen || []).filter((k) => k.aktif);
    if (existing) {
      setNomorSkGaji(existing.nomorSkGaji || '');
      setSkDocumentId(existing.skDocumentId || '');
      setTanggalEfektif(existing.tanggalEfektif || getIsoDateWita().slice(0, 8) + '01');
      setGajiPokok(existing.gajiPokok);
      setTunjanganTetap(existing.tunjanganTetap.map((t) => ({ ...t })));
      setPotonganTetap(existing.potonganTetap.map((p) => ({ ...p })));
      setTarifLemburKerjaStr(
        existing.tarifLemburHariKerja !== undefined ? String(existing.tarifLemburHariKerja) : ''
      );
      setTarifLemburLiburStr(
        existing.tarifLemburHariLibur !== undefined ? String(existing.tarifLemburHariLibur) : ''
      );
      setPotTerlambatStr(
        existing.potonganTerlambatPerMenit !== undefined
          ? String(existing.potonganTerlambatPerMenit)
          : ''
      );
      setPotMangkirStr(
        existing.potonganMangkirPerHari !== undefined
          ? String(existing.potonganMangkirPerHari)
          : ''
      );
      setCatatan(existing.catatan || '');
    } else {
      setNomorSkGaji('');
      setSkDocumentId('');
      setTanggalEfektif(getIsoDateWita().slice(0, 8) + '01');
      setGajiPokok(0);
      setTunjanganTetap(
        activeCfg
          .filter((k) => k.jenis === 'pendapatan')
          .map((k) => ({ kode: k.kode, nama: k.nama, nominal: k.nominalDefault }))
      );
      setPotonganTetap(
        activeCfg
          .filter((k) => k.jenis === 'potongan')
          .map((k) => ({ kode: k.kode, nama: k.nama, nominal: k.nominalDefault }))
      );
      setTarifLemburKerjaStr('');
      setTarifLemburLiburStr('');
      setPotTerlambatStr('');
      setPotMangkirStr('');
      setCatatan('');
    }
  }, [selectedUserUid, salaries, payCfg]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return eligibleUsers;
    return eligibleUsers.filter(
      (u) =>
        u.nama.toLowerCase().includes(q) ||
        u.jabatan.toLowerCase().includes(q) ||
        (u.nip || '').toLowerCase().includes(q)
    );
  }, [eligibleUsers, searchQuery]);

  const skForSelectedUser = useMemo(() => {
    return skDocs.filter((sk) => sk.targetUid === selectedUserUid && sk.status === 'berlaku');
  }, [skDocs, selectedUserUid]);

  const selectedTarget = useMemo(
    () => eligibleUsers.find((u) => u.uid === selectedUserUid) || null,
    [eligibleUsers, selectedUserUid]
  );

  const handleLinkSkDoc = (docId: string) => {
    setSkDocumentId(docId);
    const chosen = skDocs.find((s) => s.id === docId);
    if (chosen) {
      setNomorSkGaji(chosen.nomorSk);
      if (chosen.tanggalBerlaku) {
        setTanggalEfektif(chosen.tanggalBerlaku);
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSimulating) {
      onToast(
        'Mode Simulasi: Simpan Master SK & Gaji dinonaktifkan agar data pegawai asli di server tetap aman.',
        'info'
      );
      return;
    }
    if (!selectedTarget) {
      onToast('Pilih pegawai atau pengurus terlebih dahulu.', 'error');
      return;
    }

    const parseOptionalNum = (val: string): number | undefined => {
      const t = val.trim();
      if (t === '') return undefined;
      const n = Number(t);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };

    setBusy(true);
    try {
      await saveEmployeeSalary(profile, {
        targetUser: selectedTarget,
        gajiPokok,
        tunjanganTetap,
        potonganTetap,
        nomorSkGaji: nomorSkGaji.trim() || undefined,
        skDocumentId: skDocumentId.trim() || undefined,
        tanggalEfektif: tanggalEfektif.trim() || undefined,
        tarifLemburHariKerja: parseOptionalNum(tarifLemburKerjaStr),
        tarifLemburHariLibur: parseOptionalNum(tarifLemburLiburStr),
        potonganTerlambatPerMenit: parseOptionalNum(potTerlambatStr),
        potonganMangkirPerHari: parseOptionalNum(potMangkirStr),
        catatan,
      });
      await loadMasterData();
      onSaved?.();
      onToast(`Master SK & komponen gaji ${selectedTarget.nama} disimpan.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan Master SK Gaji.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!canAudit) return null;

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-xs text-slate-500">
        Memuat Master SK &amp; Komponen Gaji...
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Kiri: Daftar Pegawai */}
      <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0F2B5C]" />
            <h3 className="text-sm font-bold text-slate-900">
              Master SK &amp; Gaji ({eligibleUsers.length})
            </h3>
          </div>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            {salaries.length} terdata
          </span>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Cari nama, jabatan, atau NIP..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
        </div>

        <div className="max-h-[520px] overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl text-xs">
          {filteredUsers.map((u) => {
            const sal = salaries.find((s) => s.uid === u.uid);
            const selected = u.uid === selectedUserUid;
            return (
              <button
                key={u.uid}
                type="button"
                onClick={() => setSelectedUserUid(u.uid)}
                className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 transition cursor-pointer ${
                  selected ? 'bg-[#0F2B5C]/10' : 'hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 truncate">{u.nama}</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {u.jabatan} · {u.role}
                    {sal?.nomorSkGaji ? ` · SK ${sal.nomorSkGaji}` : ''}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  {sal ? (
                    <>
                      <span className="text-[#16A34A] font-semibold font-mono tabular-nums block">
                        {formatRupiah(sal.gajiPokok)}
                      </span>
                      {sal.tanggalEfektif && (
                        <span className="text-[10px] text-slate-400 font-mono">
                          efektif {sal.tanggalEfektif}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-slate-400">Belum diatur</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Kanan: Editor SK Gaji & Komponen */}
      <form
        onSubmit={handleSave}
        className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-5 text-xs"
      >
        <div className="border-b border-slate-100 pb-3 flex items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <FileBadge className="w-4 h-4 text-[#0F2B5C] mt-0.5 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                SK Gaji Pokok &amp; Aturan Komponen: {selectedTarget?.nama || '-'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Digunakan otomatis oleh modul Penggajian Bulanan, Lembur, dan perhitungan THR.
              </p>
            </div>
          </div>
          {!canManage && (
            <span className="text-[11px] font-semibold text-slate-600 shrink-0">
              Mode Baca (Pengawas)
            </span>
          )}
        </div>

        {/* Bagian 1: Referensi SK & Tanggal Efektif */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="font-semibold text-slate-700 block">Tautkan Berkas SK (Opsional)</label>
            <select
              disabled={!canManage}
              value={skDocumentId}
              onChange={(e) => handleLinkSkDoc(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">Input manual nomor SK</option>
              {skForSelectedUser.map((sk) => (
                <option key={sk.id} value={sk.id}>
                  {sk.nomorSk} — {sk.judul}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-semibold text-slate-700 block">Nomor SK Gaji Pokok</label>
            <input
              type="text"
              disabled={!canManage}
              value={nomorSkGaji}
              onChange={(e) => setNomorSkGaji(e.target.value)}
              placeholder="Mis. SK-GAJI/KSA/2026/01"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="font-semibold text-slate-700 block">Tanggal Efektif Berlaku</label>
            <input
              type="date"
              disabled={!canManage}
              value={tanggalEfektif}
              onChange={(e) => setTanggalEfektif(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>
        </div>

        {/* Gaji Pokok */}
        <div className="space-y-1">
          <label className="font-semibold text-slate-700 block">Gaji Pokok SK (Rp)</label>
          <input
            type="number"
            min={0}
            step={50000}
            disabled={!canManage}
            value={gajiPokok}
            onChange={(e) => setGajiPokok(Math.max(0, Number(e.target.value) || 0))}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono tabular-nums text-sm font-semibold"
          />
        </div>

        {/* Tunjangan Tetap & Potongan Tetap */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 border-t border-slate-100">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-emerald-800">Tunjangan Tetap</span>
              {canManage && (
                <button
                  type="button"
                  onClick={() =>
                    setTunjanganTetap([
                      ...tunjanganTetap,
                      {
                        kode: `TUNJ_${tunjanganTetap.length + 1}`,
                        nama: 'Tunjangan Tetap',
                        nominal: 0,
                      },
                    ])
                  }
                  className="text-[11px] font-semibold text-[#0F2B5C] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah
                </button>
              )}
            </div>
            {tunjanganTetap.length === 0 ? (
              <p className="text-[11px] text-slate-400">Belum ada tunjangan tetap.</p>
            ) : (
              tunjanganTetap.map((item, idx) => (
                <div key={`${item.kode}_${idx}`} className="grid grid-cols-12 gap-1.5 items-center">
                  <input
                    type="text"
                    disabled={!canManage}
                    value={item.nama}
                    onChange={(e) => {
                      const next = [...tunjanganTetap];
                      next[idx] = { ...item, nama: e.target.value };
                      setTunjanganTetap(next);
                    }}
                    className="col-span-6 px-2.5 py-1.5 rounded-lg border border-slate-200"
                  />
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    disabled={!canManage}
                    value={item.nominal}
                    onChange={(e) => {
                      const next = [...tunjanganTetap];
                      next[idx] = { ...item, nominal: Math.max(0, Number(e.target.value) || 0) };
                      setTunjanganTetap(next);
                    }}
                    className="col-span-5 px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums"
                  />
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => setTunjanganTetap(tunjanganTetap.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-amber-800">Potongan Tetap</span>
              {canManage && (
                <button
                  type="button"
                  onClick={() =>
                    setPotonganTetap([
                      ...potonganTetap,
                      {
                        kode: `POT_${potonganTetap.length + 1}`,
                        nama: 'Potongan Tetap',
                        nominal: 0,
                      },
                    ])
                  }
                  className="text-[11px] font-semibold text-[#0F2B5C] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah
                </button>
              )}
            </div>
            {potonganTetap.length === 0 ? (
              <p className="text-[11px] text-slate-400">Belum ada potongan tetap.</p>
            ) : (
              potonganTetap.map((item, idx) => (
                <div key={`${item.kode}_${idx}`} className="grid grid-cols-12 gap-1.5 items-center">
                  <input
                    type="text"
                    disabled={!canManage}
                    value={item.nama}
                    onChange={(e) => {
                      const next = [...potonganTetap];
                      next[idx] = { ...item, nama: e.target.value };
                      setPotonganTetap(next);
                    }}
                    className="col-span-6 px-2.5 py-1.5 rounded-lg border border-slate-200"
                  />
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    disabled={!canManage}
                    value={item.nominal}
                    onChange={(e) => {
                      const next = [...potonganTetap];
                      next[idx] = { ...item, nominal: Math.max(0, Number(e.target.value) || 0) };
                      setPotonganTetap(next);
                    }}
                    className="col-span-5 px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums"
                  />
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => setPotonganTetap(potonganTetap.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Aturan Tarif Lembur & Potongan Keterlambatan/Mangkir Khusus Pegawai */}
        <div className="pt-3 border-t border-slate-100 space-y-2.5">
          <div>
            <span className="font-bold text-slate-900 block">
              Aturan Tarif Lembur &amp; Potongan Disiplin Khusus Pegawai (Opsional)
            </span>
            <p className="text-[11px] text-slate-500">
              Kosongkan untuk mengikuti tarif standar kantor; isi angka (termasuk 0) untuk menimpa khusus pegawai ini.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700 block">
                Lembur Hari Kerja / Jam
              </label>
              <input
                type="number"
                min={0}
                step={1000}
                disabled={!canManage}
                placeholder={`Std: ${formatRupiah(payCfg.tarifLemburPerJam)}`}
                value={tarifLemburKerjaStr}
                onChange={(e) => setTarifLemburKerjaStr(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700 block">
                Lembur Hari Libur / Jam
              </label>
              <input
                type="number"
                min={0}
                step={1000}
                disabled={!canManage}
                placeholder={`Std: ${formatRupiah(payCfg.tarifLemburLiburPerJam ?? payCfg.tarifLemburPerJam)}`}
                value={tarifLemburLiburStr}
                onChange={(e) => setTarifLemburLiburStr(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700 block">
                Pot. Terlambat / Menit
              </label>
              <input
                type="number"
                min={0}
                step={500}
                disabled={!canManage}
                placeholder={`Std: ${formatRupiah(payCfg.potonganTerlambatPerMenitDefault ?? 0)}`}
                value={potTerlambatStr}
                onChange={(e) => setPotTerlambatStr(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 font-mono tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700 block">
                Pot. Mangkir / Hari
              </label>
              <input
                type="number"
                min={0}
                step={10000}
                disabled={!canManage}
                placeholder={`Std: ${formatRupiah(payCfg.potonganMangkirPerHariDefault ?? 0)}`}
                value={potMangkirStr}
                onChange={(e) => setPotMangkirStr(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 font-mono tabular-nums"
              />
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <label className="font-semibold text-slate-700 block">Catatan Internal SK (Opsional)</label>
          <input
            type="text"
            disabled={!canManage}
            value={catatan}
            onChange={(e) => setCatatan(e.target.value)}
            placeholder="Mis. Kenaikan berkala tahunan sesuai rapat pengurus..."
            className="w-full px-3 py-2 rounded-xl border border-slate-200"
          />
        </div>

        {canManage && (
          <button
            type="submit"
            disabled={busy || !selectedUserUid}
            className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{busy ? 'Menyimpan...' : 'Simpan Master SK & Komponen Gaji'}</span>
          </button>
        )}
      </form>
    </div>
  );
};
