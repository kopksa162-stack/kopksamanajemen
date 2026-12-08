import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  ExternalLink,
  FileBadge,
  Lock,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { SK_STORAGE_MODE } from '../config/envConfig';
import { readConfigDoc } from '../services/kepegawaianService';
import {
  createSkDocument,
  fetchAccessibleSkDocuments,
  fetchTargetUsersForSk,
  markSkReadByTarget,
  updateSkDocumentStatus,
} from '../services/skService';
import { getIsoDateWita, type UserProfile } from '../types';
import {
  DEFAULT_SK_TYPES,
  type SkDocumentDoc,
  type SkStatus,
  type SkTypeItem,
} from '../types/kepegawaian';
import { exportSkSummaryPdf } from '../utils/exportSkSummary';
import {
  canUserManageSk,
  evaluateSkValidity,
  isGoogleDriveUrl,
  type EffectiveSkStatus,
} from '../utils/skUtils';
import { formatTanggalDdMmmmYyyy } from '../utils/workdays';

interface SkViewProps {
  profile: UserProfile;
  isSimulating?: boolean;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const SkView: React.FC<SkViewProps> = ({ profile, isSimulating = false, onToast }) => {
  const todayIso = getIsoDateWita();
  const canManage = canUserManageSk(profile);

  const [loading, setLoading] = useState(true);
  const [skList, setSkList] = useState<SkDocumentDoc[]>([]);
  const [skTypes, setSkTypes] = useState<SkTypeItem[]>(DEFAULT_SK_TYPES);
  const [targetUsers, setTargetUsers] = useState<UserProfile[]>([]);

  // Filter daftar SK
  const [searchText, setSearchText] = useState('');
  const [filterJenis, setFilterJenis] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | EffectiveSkStatus>('all');
  const [onlyMine, setOnlyMine] = useState(false);

  // Form terbit SK (Admin / Ketua)
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [nomorSk, setNomorSk] = useState('');
  const [judul, setJudul] = useState('');
  const [jenisKode, setJenisKode] = useState(DEFAULT_SK_TYPES[0].kode);
  const [targetUid, setTargetUid] = useState('');
  const [tanggalTerbit, setTanggalTerbit] = useState(todayIso);
  const [tanggalBerlaku, setTanggalBerlaku] = useState(todayIso);
  const [tanggalBerakhir, setTanggalBerakhir] = useState('');
  const [sensitif, setSensitif] = useState(false);
  const [fileUrl, setFileUrl] = useState('');
  const [ringkasan, setRingkasan] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Aksi per item
  const [busySkId, setBusySkId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<SkDocumentDoc | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [docsList, typesList, usersList] = await Promise.all([
        fetchAccessibleSkDocuments(profile, 150),
        readConfigDoc<SkTypeItem[]>('skTypes', DEFAULT_SK_TYPES),
        canManage ? fetchTargetUsersForSk(profile).catch(() => []) : Promise.resolve([]),
      ]);
      setSkList(docsList);
      setSkTypes(typesList);
      setTargetUsers(usersList);
      if (usersList.length > 0 && !targetUid) {
        setTargetUid(usersList[0].uid);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat arsip Berkas SK.', 'error');
    } finally {
      setLoading(false);
    }
  }, [profile, canManage, targetUid, onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeSkTypes = useMemo(() => skTypes.filter((t) => t.aktif), [skTypes]);

  const handleJenisChange = (nextKode: string) => {
    setJenisKode(nextKode);
    const found = skTypes.find((t) => t.kode === nextKode);
    if (found) {
      setSensitif(Boolean(found.otomatisSensitif));
    }
  };

  const enrichedList = useMemo(() => {
    return skList.map((sk) => ({
      sk,
      validity: evaluateSkValidity(sk, todayIso),
    }));
  }, [skList, todayIso]);

  const stats = useMemo(() => {
    let unreadOwn = 0;
    let expiringOrExpired = 0;
    let activeCount = 0;
    for (const item of enrichedList) {
      if (item.sk.targetUid === profile.uid && !item.sk.dibacaOlehTarget) {
        unreadOwn++;
      }
      if (
        item.validity.effectiveStatus === 'segera_berakhir' ||
        item.validity.effectiveStatus === 'kedaluwarsa'
      ) {
        expiringOrExpired++;
      }
      if (
        item.validity.effectiveStatus === 'berlaku' ||
        item.validity.effectiveStatus === 'segera_berakhir'
      ) {
        activeCount++;
      }
    }
    return {
      total: enrichedList.length,
      activeCount,
      unreadOwn,
      expiringOrExpired,
    };
  }, [enrichedList, profile.uid]);

  const filteredList = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return enrichedList.filter(({ sk, validity }) => {
      if (onlyMine && sk.targetUid !== profile.uid) return false;
      if (filterJenis !== 'all' && sk.jenisKode !== filterJenis) return false;
      if (filterStatus !== 'all' && validity.effectiveStatus !== filterStatus) return false;
      if (q) {
        const hay =
          `${sk.nomorSk} ${sk.judul} ${sk.targetNama} ${sk.targetNip} ${sk.jenisNama}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedList, onlyMine, profile.uid, filterJenis, filterStatus, searchText]);

  const handleCreateSk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSimulating) {
      onToast('Mode Simulasi: Penerbitan SK dinonaktifkan agar data server asli tidak berubah.', 'info');
      return;
    }
    const jenisItem = skTypes.find((t) => t.kode === jenisKode) || activeSkTypes[0];
    const targetUser = targetUsers.find((u) => u.uid === targetUid);
    if (!jenisItem) {
      onToast('Jenis SK belum dipilih atau belum aktif.', 'error');
      return;
    }
    if (!targetUser) {
      onToast('Penerima SK wajib dipilih.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await createSkDocument(profile, {
        nomorSk,
        judul,
        jenisItem,
        targetUser,
        tanggalTerbit,
        tanggalBerlaku,
        tanggalBerakhir: tanggalBerakhir || undefined,
        sensitif,
        fileUrl,
        ringkasan,
      });
      setNomorSk('');
      setJudul('');
      setTanggalBerakhir('');
      setFileUrl('');
      setRingkasan('');
      setShowCreateForm(false);
      await loadAll();
      onToast(`SK untuk ${targetUser.nama} berhasil diterbitkan & dinotifikasikan.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menerbitkan Berkas SK.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkRead = async (sk: SkDocumentDoc) => {
    if (isSimulating) {
      setSkList((prev) =>
        prev.map((row) => (row.id === sk.id ? { ...row, dibacaOlehTarget: true } : row))
      );
      onToast(`Mode Simulasi: Konfirmasi baca SK ${sk.nomorSk} disimulasikan secara lokal.`, 'info');
      return;
    }

    setBusySkId(sk.id);
    try {
      await markSkReadByTarget(profile, sk);
      await loadAll();
      onToast(`SK ${sk.nomorSk} telah dikonfirmasi diterima/dibaca.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengonfirmasi baca SK.', 'error');
    } finally {
      setBusySkId(null);
    }
  };

  const handleConfirmStatusChange = async (
    sk: SkDocumentDoc,
    nextStatus: SkStatus,
    catatan: string
  ) => {
    if (isSimulating) {
      onToast('Mode Simulasi: Perubahan status SK dinonaktifkan agar arsip asli tetap aman.', 'info');
      setRevokeTarget(null);
      setRevokeReason('');
      return;
    }

    setBusySkId(sk.id);
    try {
      await updateSkDocumentStatus(profile, sk, {
        status: nextStatus,
        catatanStatus: catatan,
      });
      setRevokeTarget(null);
      setRevokeReason('');
      await loadAll();
      onToast(`Status SK ${sk.nomorSk} diperbarui menjadi "${nextStatus}".`, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui status SK.', 'error');
    } finally {
      setBusySkId(null);
    }
  };

  const handleExportPdf = (sk: SkDocumentDoc) => {
    try {
      const msg = exportSkSummaryPdf(sk);
      onToast(msg, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mencetak ringkasan SK.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Banner Utama & Ringkasan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 bg-[#0F2B5C] text-white rounded-3xl p-6 flex flex-col justify-between space-y-4 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs text-white/75">Arsip Keputusan Resmi Koperasi</p>
              <h2 className="text-xl font-bold tracking-tight">Berkas Surat Keputusan (SK)</h2>
              <p className="text-xs text-white/80">
                Menyimpan tautan arsip SK pengangkatan, kontrak, penugasan, hingga dokumen
                sensitif dengan pembatasan akses per peran.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void loadAll()}
                disabled={loading}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Segarkan</span>
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setShowCreateForm((v) => !v)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#EAB308] hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>{showCreateForm ? 'Tutup Form' : 'Terbitkan SK'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="bg-white/10 rounded-2xl p-3.5 border border-white/15 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              Mode Penyimpanan:{' '}
              <strong>
                {SK_STORAGE_MODE === 'drive_link'
                  ? 'Tautan Google Drive / PDF (Spark Gratis)'
                  : 'Firebase Storage'}
              </strong>
            </span>
            <span className="text-[#EAB308] font-semibold">
              {canManage
                ? 'Akses Penerbitan Penuh'
                : profile.role === 'Pengawas'
                ? 'Akses Audit Pengawas'
                : profile.role === 'Pengurus'
                ? 'Non-Sensitif + SK Pribadi'
                : 'Hanya SK Milik Pribadi'}
            </span>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 grid grid-cols-3 gap-3 items-center shadow-sm text-xs">
          <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-slate-500 block">Total SK</span>
            <span className="text-2xl font-bold font-mono text-[#0F2B5C] tabular-nums">
              {stats.total}
            </span>
            <span className="text-[10px] text-slate-500 block">{stats.activeCount} berlaku</span>
          </div>
          <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-100 space-y-1">
            <span className="text-amber-800 block">Belum Dibaca</span>
            <span className="text-2xl font-bold font-mono text-amber-700 tabular-nums">
              {stats.unreadOwn}
            </span>
            <span className="text-[10px] text-amber-700 block">SK milik Anda</span>
          </div>
          <div className="p-3 rounded-2xl bg-red-50/70 border border-red-100 space-y-1">
            <span className="text-red-800 block">Perlu Perhatian</span>
            <span className="text-2xl font-bold font-mono text-red-700 tabular-nums">
              {stats.expiringOrExpired}
            </span>
            <span className="text-[10px] text-red-700 block">&le;30 hari / habis</span>
          </div>
        </div>
      </div>

      {/* Form Terbitkan SK (Khusus Admin & Ketua Pengurus) */}
      {canManage && showCreateForm && (
        <form
          onSubmit={handleCreateSk}
          className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs shadow-sm"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <FileBadge className="w-4 h-4 text-[#0F2B5C]" />
              <h3 className="text-sm font-bold text-slate-900">Terbitkan Berkas SK Baru</h3>
            </div>
            <span className="text-[11px] text-slate-500">
              Penerbit: {profile.nama} ({profile.role})
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Nomor SK</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={60}
                placeholder="015/SK-KSA/XII/2026"
                value={nomorSk}
                onChange={(e) => setNomorSk(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Jenis SK</label>
              <select
                value={jenisKode}
                onChange={(e) => handleJenisChange(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                {activeSkTypes.map((t) => (
                  <option key={t.kode} value={t.kode}>
                    {t.nama}
                    {t.otomatisSensitif ? ' (Sensitif)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Penerima SK</label>
              <select
                value={targetUid}
                onChange={(e) => setTargetUid(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                {targetUsers.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.nama} — {u.role} ({u.nip})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1 sm:col-span-2 lg:col-span-1">
              <label className="font-semibold text-slate-700">Judul SK</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={140}
                placeholder="SK Pengangkatan Staf Operasional"
                value={judul}
                onChange={(e) => setJudul(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Tanggal Terbit</label>
              <input
                type="date"
                required
                value={tanggalTerbit}
                onChange={(e) => setTanggalTerbit(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Tanggal Berlaku</label>
              <input
                type="date"
                required
                value={tanggalBerlaku}
                onChange={(e) => setTanggalBerlaku(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">
                Tanggal Berakhir (Opsional)
              </label>
              <input
                type="date"
                value={tanggalBerakhir}
                onChange={(e) => setTanggalBerakhir(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            <div className="lg:col-span-8 space-y-1">
              <label className="font-semibold text-slate-700">
                Tautan Berkas PDF Resmi (Google Drive / HTTPS)
              </label>
              <input
                type="url"
                required
                placeholder="https://drive.google.com/file/d/..."
                value={fileUrl}
                onChange={(e) => setFileUrl(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
              <p className="text-[11px] text-slate-500">
                Pastikan izin Google Drive disetel terbatas (Viewer hanya untuk penerima/pengurus
                berwenang) sebelum menempelkan tautan.
              </p>
            </div>

            <label className="lg:col-span-4 flex items-center justify-between p-3 rounded-xl border border-amber-200 bg-amber-50/70 cursor-pointer mt-4 lg:mt-5">
              <div>
                <span className="font-bold text-amber-950 block">Tandai SK Sensitif</span>
                <span className="text-[10px] text-amber-800">
                  Disembunyikan dari Pengurus non-Ketua
                </span>
              </div>
              <input
                type="checkbox"
                checked={sensitif}
                onChange={(e) => setSensitif(e.target.checked)}
                className="accent-[#0F2B5C] w-4 h-4"
              />
            </label>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Ringkasan Keputusan (Opsional)</label>
            <textarea
              rows={2}
              maxLength={400}
              placeholder="Ringkasan pokok isi SK untuk memudahkan pencarian..."
              value={ringkasan}
              onChange={(e) => setRingkasan(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[40px] px-5 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Menerbitkan SK...' : 'Simpan & Terbitkan SK'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-slate-600">Cari Nomor / Judul / Nama</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Ketik nomor SK atau nama..."
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-slate-600">Jenis SK</label>
          <select
            value={filterJenis}
            onChange={(e) => setFilterJenis(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
          >
            <option value="all">Semua Jenis SK</option>
            {skTypes.map((t) => (
              <option key={t.kode} value={t.kode}>
                {t.nama}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-slate-600">Status Masa Berlaku</label>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as 'all' | EffectiveSkStatus)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
          >
            <option value="all">Semua Status</option>
            <option value="berlaku">Berlaku</option>
            <option value="segera_berakhir">Segera Berakhir (&le;30 hari)</option>
            <option value="kedaluwarsa">Kedaluwarsa</option>
            <option value="dicabut">Dicabut</option>
          </select>
        </div>

        <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer self-end">
          <span className="font-semibold text-slate-700">Hanya SK Milik Saya</span>
          <input
            type="checkbox"
            checked={onlyMine}
            onChange={(e) => setOnlyMine(e.target.checked)}
            className="accent-[#0F2B5C] w-4 h-4"
          />
        </label>
      </div>

      {/* Daftar SK */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Daftar Berkas SK ({filteredList.length})
          </h3>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Memuat berkas SK...</div>
        ) : filteredList.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Belum ada berkas SK yang sesuai filter atau hak akses Anda.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredList.map(({ sk, validity }) => {
              const isOwn = sk.targetUid === profile.uid;
              const isDrive = isGoogleDriveUrl(sk.fileUrl);

              return (
                <div key={sk.id} className="p-5 space-y-3 text-xs">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#0F2B5C]">{sk.nomorSk}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-bold text-slate-900 text-sm">{sk.judul}</span>

                        {sk.sensitif && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-semibold text-[10px]">
                            <Lock className="w-3 h-3" />
                            SENSITIF
                          </span>
                        )}

                        {validity.effectiveStatus === 'berlaku' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-[#16A34A] font-bold text-[10px]">
                            <ShieldCheck className="w-3 h-3" />
                            BERLAKU
                          </span>
                        )}
                        {validity.effectiveStatus === 'segera_berakhir' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-bold text-[10px]">
                            <AlertTriangle className="w-3 h-3" />
                            SEGERA BERAKHIR ({validity.sisaHari} hari lagi)
                          </span>
                        )}
                        {validity.effectiveStatus === 'kedaluwarsa' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-bold text-[10px]">
                            KEDALUWARSA
                          </span>
                        )}
                        {validity.effectiveStatus === 'dicabut' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 text-red-700 font-bold text-[10px]">
                            <Ban className="w-3 h-3" />
                            DICABUT
                          </span>
                        )}
                      </div>

                      <p className="text-slate-700">
                        Penerima: <strong>{sk.targetNama}</strong> ({sk.targetNip} ·{' '}
                        {sk.targetJabatan}) · Jenis: <strong>{sk.jenisNama}</strong>
                      </p>

                      <p className="text-slate-500">
                        Terbit: {formatTanggalDdMmmmYyyy(sk.tanggalTerbit)} · Berlaku:{' '}
                        {formatTanggalDdMmmmYyyy(sk.tanggalBerlaku)}
                        {sk.tanggalBerakhir
                          ? ` s.d. ${formatTanggalDdMmmmYyyy(sk.tanggalBerakhir)}`
                          : ' (Tanpa batas akhir)'}{' '}
                        · Diterbitkan oleh {sk.diterbitkanOlehNama}
                      </p>

                      {sk.ringkasan && <p className="text-slate-600">{sk.ringkasan}</p>}
                      {sk.catatanStatus && (
                        <p className="text-red-700 font-medium">
                          Catatan Status: {sk.catatanStatus}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href={sk.fileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{isDrive ? 'Buka PDF di Drive' : 'Buka Berkas PDF'}</span>
                      </a>

                      <button
                        type="button"
                        onClick={() => handleExportPdf(sk)}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Ringkasan PDF</span>
                      </button>

                      {isOwn && !sk.dibacaOlehTarget && (
                        <button
                          type="button"
                          disabled={busySkId === sk.id}
                          onClick={() => void handleMarkRead(sk)}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Tandai Dibaca</span>
                        </button>
                      )}

                      {canManage && sk.status !== 'dicabut' && (
                        <button
                          type="button"
                          disabled={busySkId === sk.id}
                          onClick={() => {
                            setRevokeTarget(sk);
                            setRevokeReason('');
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>Cabut</span>
                        </button>
                      )}

                      {canManage && sk.status === 'dicabut' && (
                        <button
                          type="button"
                          disabled={busySkId === sk.id}
                          onClick={() =>
                            void handleConfirmStatusChange(
                              sk,
                              'berlaku',
                              'Diaktifkan kembali oleh pejabat berwenang'
                            )
                          }
                          className="min-h-[36px] px-3 py-1.5 rounded-xl border border-emerald-200 text-[#16A34A] hover:bg-emerald-50 font-semibold cursor-pointer"
                        >
                          Aktifkan Ulang
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      Status Penerimaan:{' '}
                      {sk.dibacaOlehTarget ? (
                        <strong className="text-[#16A34A]">Sudah Dibaca / Diterima Penerima</strong>
                      ) : (
                        <strong className="text-amber-700">Belum Dikonfirmasi Penerima</strong>
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Cabut SK */}
      {revokeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 border border-slate-200 shadow-xl text-xs">
            <h3 className="text-sm font-bold text-slate-900">
              Cabut Berkas SK ({revokeTarget.nomorSk})
            </h3>
            <p className="text-slate-600">
              Dokumen tidak dihapus agar jejak audit tetap utuh. Masukkan alasan pencabutan SK
              untuk <strong>{revokeTarget.targetNama}</strong>:
            </p>
            <textarea
              rows={3}
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Contoh: Diganti dengan SK pembaruan nomor 021/SK-KSA/XII/2026"
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busySkId === revokeTarget.id || revokeReason.trim().length < 3}
                onClick={() =>
                  void handleConfirmStatusChange(revokeTarget, 'dicabut', revokeReason.trim())
                }
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                Konfirmasi Cabut SK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
