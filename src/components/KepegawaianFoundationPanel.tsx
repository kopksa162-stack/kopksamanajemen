import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  Database,
  Download,
  FileBadge,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Timer,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  createInAppNotification,
  deleteHoliday,
  executeUsersMigration,
  fetchHolidays,
  fetchPhase1Configs,
  importHolidaysFromCsv,
  previewUsersMigrationDryRun,
  rollbackUsersMigration,
  saveConfigDoc,
  saveHoliday,
  seedAllDefaultConfigsOnce,
} from '../services/kepegawaianService';
import {
  DAY_KEYS_INDO,
  DAY_LABEL_INDO,
  type DayKeyIndo,
  type JamKerjaConfig,
  type UserProfile,
  type UserRole,
} from '../types';
import {
  DEFAULT_APPROVAL_CONFIG,
  DEFAULT_FEATURES_CONFIG,
  DEFAULT_JABATAN_LIST,
  DEFAULT_LEAVE_POLICY,
  DEFAULT_PAY_COMPONENTS,
  DEFAULT_SK_TYPES,
  type ApprovalConfig,
  type ApprovalMode,
  type ApprovalSlotName,
  type DailyOvertimeRule,
  type FeatureFlagsConfig,
  type HolidayItem,
  type HolidayJenis,
  type JabatanItem,
  type LeavePolicyConfig,
  type MigrationBackupBundle,
  type MigrationDryRunItem,
  type PayComponentsConfig,
  type SkTypeItem,
} from '../types/kepegawaian';
import { formatTanggalDdMmmmYyyy, hitungHariKerja } from '../utils/workdays';
import { CutiAdminPanel } from './CutiAdminPanel';
import { MasterSkGajiPanel } from './MasterSkGajiPanel';

interface KepegawaianFoundationPanelProps {
  profile: UserProfile;
  jamKerja: JamKerjaConfig;
  onFeaturesChanged?: (next: FeatureFlagsConfig) => void;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const KepegawaianFoundationPanel: React.FC<KepegawaianFoundationPanelProps> = ({
  profile,
  jamKerja,
  onFeaturesChanged,
  onToast,
}) => {
  const [loading, setLoading] = useState(true);
  const [features, setFeatures] = useState<FeatureFlagsConfig>({ ...DEFAULT_FEATURES_CONFIG });
  const [jabatanList, setJabatanList] = useState<JabatanItem[]>([...DEFAULT_JABATAN_LIST]);
  const [approvalConfig, setApprovalConfig] = useState<ApprovalConfig>(DEFAULT_APPROVAL_CONFIG);
  const [leavePolicy, setLeavePolicy] = useState<LeavePolicyConfig>(DEFAULT_LEAVE_POLICY);
  const [payComponents, setPayComponents] = useState<PayComponentsConfig>(DEFAULT_PAY_COMPONENTS);
  const [newCompNama, setNewCompNama] = useState('');
  const [newCompJenis, setNewCompJenis] = useState<'pendapatan' | 'potongan'>('pendapatan');
  const [newCompNominal, setNewCompNominal] = useState<number>(0);
  const [skTypes, setSkTypes] = useState<SkTypeItem[]>(DEFAULT_SK_TYPES);
  const [newSkKode, setNewSkKode] = useState('');
  const [newSkNama, setNewSkNama] = useState('');
  const [newSkSensitif, setNewSkSensitif] = useState(false);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);

  // Migrasi users state
  const [dryRunPlan, setDryRunPlan] = useState<MigrationDryRunItem[] | null>(null);
  const [backupBundle, setBackupBundle] = useState<MigrationBackupBundle | null>(null);
  const [migrating, setMigrating] = useState(false);

  // Tambah Jabatan state
  const [newJabatanKode, setNewJabatanKode] = useState('');
  const [newJabatanNama, setNewJabatanNama] = useState('');
  const [newJabatanRole, setNewJabatanRole] = useState<UserRole>('Pengurus');

  // Form Holiday & CSV
  const [holTanggal, setHolTanggal] = useState('');
  const [holNama, setHolNama] = useState('');
  const [holJenis, setHolJenis] = useState<HolidayJenis>('nasional');
  const [csvText, setCsvText] = useState('');

  // Kalkulator Uji Hari Kerja
  const [calcMulai, setCalcMulai] = useState('2026-12-07');
  const [calcSelesai, setCalcSelesai] = useState('2026-12-12');
  const [calcSetengah, setCalcSetengah] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgs, hols] = await Promise.all([fetchPhase1Configs(), fetchHolidays()]);
      setFeatures(cfgs.features);
      setJabatanList(cfgs.jabatan);
      setApprovalConfig(cfgs.approval);
      setLeavePolicy(cfgs.leavePolicy);
      setPayComponents(cfgs.payComponents);
      setSkTypes(cfgs.skTypes);
      setHolidays(hols);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat fondasi kepegawaian.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const holidaysSet = useMemo(() => new Set(holidays.map((h) => h.tanggal)), [holidays]);

  const workdayPreview = useMemo(() => {
    return hitungHariKerja({
      tglMulai: calcMulai,
      tglSelesai: calcSelesai,
      hariKerjaStr: jamKerja.hariKerja,
      jamKerja,
      holidaysSet,
      setengahHari: calcSetengah,
    });
  }, [calcMulai, calcSelesai, calcSetengah, jamKerja, holidaysSet]);

  const handleSeedConfigs = async () => {
    try {
      const count = await seedAllDefaultConfigsOnce(profile);
      await loadAll();
      onToast(
        count > 0
          ? `${count} dokumen konfigurasi default berhasil diinisialisasi.`
          : 'Seluruh dokumen konfigurasi sudah tersedia.',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal inisialisasi config.', 'error');
    }
  };

  const handleSaveFeatures = async () => {
    try {
      const saved = await saveConfigDoc(profile, 'features', features);
      onFeaturesChanged?.(saved);
      onToast('Feature flags modul kepegawaian disimpan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan feature flags.', 'error');
    }
  };

  const handleSaveApprovalConfig = async () => {
    try {
      await saveConfigDoc(profile, 'approval', approvalConfig);
      onToast('Konfigurasi rute & mode persetujuan (config/approval) disimpan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi persetujuan.', 'error');
    }
  };

  const handleSavePayComponents = async (nextCfg: PayComponentsConfig = payComponents) => {
    try {
      const cleanedDaily: Partial<Record<DayKeyIndo, DailyOvertimeRule>> = {};
      if (nextCfg.aturanLemburPerHari) {
        for (const k of DAY_KEYS_INDO) {
          const r = nextCfg.aturanLemburPerHari[k];
          if (!r) continue;
          const cleanRule: DailyOvertimeRule = {
            aktif: Boolean(r.aktif),
            sebagaiHariLibur: Boolean(r.sebagaiHariLibur),
          };
          if (r.jamMulaiHitung && /^[0-2][0-9]:[0-5][0-9]$/.test(r.jamMulaiHitung)) {
            cleanRule.jamMulaiHitung = r.jamMulaiHitung;
          }
          if (typeof r.maksJamHarian === 'number' && !Number.isNaN(r.maksJamHarian) && r.maksJamHarian > 0) {
            cleanRule.maksJamHarian = Math.min(12, Math.max(0.5, r.maksJamHarian));
          }
          if (typeof r.tarifPerJam === 'number' && !Number.isNaN(r.tarifPerJam) && r.tarifPerJam >= 0) {
            cleanRule.tarifPerJam = Math.round(r.tarifPerJam);
          }
          if (typeof r.pengali === 'number' && !Number.isNaN(r.pengali) && r.pengali >= 0.5) {
            cleanRule.pengali = Math.min(5, r.pengali);
          }
          cleanedDaily[k] = cleanRule;
        }
      }

      const sanitizedCfg: PayComponentsConfig = {
        ...nextCfg,
        tarifLemburPerJam: Math.max(0, Math.round(nextCfg.tarifLemburPerJam || 0)),
        tarifLemburLiburPerJam:
          typeof nextCfg.tarifLemburLiburPerJam === 'number'
            ? Math.max(0, Math.round(nextCfg.tarifLemburLiburPerJam))
            : Math.max(0, Math.round(nextCfg.tarifLemburPerJam || 0)),
        pembagiJamBulan: Math.max(1, Math.round(nextCfg.pembagiJamBulan || 173)),
        pengaliLembur: Math.max(0.5, Number(nextCfg.pengaliLembur || 1.5)),
        pengaliHariLibur: Math.max(0.5, Number(nextCfg.pengaliHariLibur ?? 2.0)),
        jamMulaiLemburHariKerja:
          nextCfg.jamMulaiLemburHariKerja &&
          /^[0-2][0-9]:[0-5][0-9]$/.test(nextCfg.jamMulaiLemburHariKerja)
            ? nextCfg.jamMulaiLemburHariKerja
            : '',
        maksJamLemburHariKerja: Math.min(
          12,
          Math.max(0.5, Number(nextCfg.maksJamLemburHariKerja ?? 12))
        ),
        maksJamLemburHariLibur: Math.min(
          12,
          Math.max(0.5, Number(nextCfg.maksJamLemburHariLibur ?? 12))
        ),
        potonganTerlambatPerMenitDefault: Math.max(
          0,
          Math.round(Number(nextCfg.potonganTerlambatPerMenitDefault ?? 0))
        ),
        potonganMangkirPerHariDefault: Math.max(
          0,
          Math.round(Number(nextCfg.potonganMangkirPerHariDefault ?? 0))
        ),
        aturanLemburPerHari: Object.keys(cleanedDaily).length > 0 ? cleanedDaily : undefined,
      };

      await saveConfigDoc(profile, 'payComponents', sanitizedCfg);
      setPayComponents(sanitizedCfg);
      onToast('Pengaturan jam lembur fleksibel & komponen gaji disimpan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan komponen gaji.', 'error');
    }
  };

  const handleAddPayComponent = async (e: React.FormEvent) => {
    e.preventDefault();
    const nama = newCompNama.trim();
    if (nama.length < 2) {
      onToast('Nama komponen gaji minimal 2 karakter.', 'error');
      return;
    }
    const prefix = newCompJenis === 'pendapatan' ? 'TUNJ' : 'POT';
    const slug = nama.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24);
    const kode = `${prefix}_${slug || Date.now()}`;
    if (payComponents.komponen.some((k) => k.kode === kode)) {
      onToast(`Kode komponen "${kode}" sudah ada.`, 'error');
      return;
    }
    const nextCfg: PayComponentsConfig = {
      ...payComponents,
      komponen: [
        ...payComponents.komponen,
        {
          kode,
          nama,
          jenis: newCompJenis,
          nominalDefault: Math.max(0, Math.round(newCompNominal || 0)),
          aktif: true,
        },
      ],
    };
    await handleSavePayComponents(nextCfg);
    setNewCompNama('');
    setNewCompNominal(0);
  };

  const handleSaveSkTypes = async (nextList: SkTypeItem[] = skTypes) => {
    try {
      await saveConfigDoc(profile, 'skTypes', nextList);
      setSkTypes(nextList);
      onToast('Konfigurasi jenis berkas SK (config/skTypes) disimpan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan jenis SK.', 'error');
    }
  };

  const handleAddSkType = async (e: React.FormEvent) => {
    e.preventDefault();
    const kode = newSkKode.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const nama = newSkNama.trim();
    if (!kode || nama.length < 3) {
      onToast('Kode dan nama jenis SK wajib diisi minimal 3 karakter.', 'error');
      return;
    }
    if (skTypes.some((s) => s.kode === kode)) {
      onToast(`Kode jenis SK "${kode}" sudah terdaftar.`, 'error');
      return;
    }
    const next = [...skTypes, { kode, nama, otomatisSensitif: newSkSensitif, aktif: true }];
    await handleSaveSkTypes(next);
    setNewSkKode('');
    setNewSkNama('');
    setNewSkSensitif(false);
  };

  const handleAddJabatan = async (e: React.FormEvent) => {
    e.preventDefault();
    const kode = newJabatanKode.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const nama = newJabatanNama.trim();
    if (!kode || nama.length < 2) {
      onToast('Kode dan nama jabatan wajib diisi dengan benar.', 'error');
      return;
    }
    if (jabatanList.some((j) => j.kode === kode)) {
      onToast(`Kode jabatan "${kode}" sudah ada.`, 'error');
      return;
    }
    const next = [...jabatanList, { kode, nama, roleDefault: newJabatanRole, aktif: true }];
    try {
      await saveConfigDoc(profile, 'jabatan', next);
      setJabatanList(next);
      setNewJabatanKode('');
      setNewJabatanNama('');
      onToast(`Jabatan "${nama}" ditambahkan ke config/jabatan.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan jabatan.', 'error');
    }
  };

  const handleDryRunMigration = async () => {
    setMigrating(true);
    try {
      const res = await previewUsersMigrationDryRun();
      setDryRunPlan(res.plan);
      setBackupBundle(res.backup);
      const count = res.plan.filter((p) => p.needsUpdate).length;
      onToast(
        `Simulasi (Dry-Run) selesai: ${count} dari ${res.plan.length} akun perlu dilengkapi field kepegawaian.`,
        'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menjalankan simulasi migrasi.', 'error');
    } finally {
      setMigrating(false);
    }
  };

  const handleDownloadBackupJson = () => {
    if (!backupBundle) return;
    const fileName = `Backup_Users_Sebelum_Migrasi_KSA_${Date.now()}.json`;
    const jsonString = JSON.stringify(backupBundle, null, 2);

    if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
      const bytes = new TextEncoder().encode(jsonString);
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      const base64 = btoa(binary);
      window.AndroidBridge.saveFile(base64, fileName, 'application/json');
      onToast(`File cadangan (${fileName}) dikirim ke unduhan Android.`, 'success');
      return;
    }

    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    onToast('File cadangan JSON berhasil diunduh.', 'success');
  };

  const handleExecuteMigration = async () => {
    if (!dryRunPlan) return;
    setMigrating(true);
    try {
      const updated = await executeUsersMigration(profile, dryRunPlan);
      onToast(
        updated > 0
          ? `Migrasi berhasil diterapkan pada ${updated} akun pegawai/pengurus.`
          : 'Semua akun sudah memiliki field kepegawaian (idempoten).',
        'success'
      );
      await handleDryRunMigration();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengeksekusi migrasi.', 'error');
    } finally {
      setMigrating(false);
    }
  };

  const handleRollbackMigration = async () => {
    if (!backupBundle) {
      onToast('Jalankan Dry-Run terlebih dahulu agar snapshot backup tersedia.', 'error');
      return;
    }
    setMigrating(true);
    try {
      const reverted = await rollbackUsersMigration(profile, backupBundle);
      onToast(`Rollback selesai pada ${reverted} akun ke kondisi sebelum migrasi.`, 'info');
      await handleDryRunMigration();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menjalankan rollback.', 'error');
    } finally {
      setMigrating(false);
    }
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveHoliday(profile, { tanggal: holTanggal, nama: holNama, jenis: holJenis });
      setHolTanggal('');
      setHolNama('');
      const next = await fetchHolidays();
      setHolidays(next);
      onToast('Hari libur berhasil disimpan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan hari libur.', 'error');
    }
  };

  const handleImportCsv = async () => {
    try {
      const total = await importHolidaysFromCsv(profile, csvText);
      setCsvText('');
      const next = await fetchHolidays();
      setHolidays(next);
      onToast(`${total} hari libur berhasil diimpor dari CSV.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengimpor CSV.', 'error');
    }
  };

  const handleSendTestNotification = async () => {
    try {
      await createInAppNotification(profile.uid, {
        targetUid: profile.uid,
        judul: 'Fondasi Kepegawaian Aktif',
        pesan: 'Notifikasi dalam aplikasi Fase 1 berjalan normal di proyek Firebase KSA.',
        modul: 'kepegawaian',
        tautanTab: 'admin',
      });
      onToast('Notifikasi uji coba dikirim ke kotak masuk Anda (lihat ikon lonceng di atas).', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengirim notifikasi uji.', 'error');
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-xs text-slate-500">Memuat fondasi kepegawaian...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Bar Aksi Cepat Inisialisasi */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Fondasi Data Kepegawaian (Fase 1)</h3>
          <p className="text-xs text-slate-500">
            Atur feature flags modul, daftar jabatan, migrasi data pengguna, dan kalender hari libur.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleSeedConfigs()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Inisialisasi Config Default</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSendTestNotification()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Uji Notifikasi</span>
          </button>
        </div>
      </div>

      {/* 1. Feature Flags + 2. Daftar Jabatan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
            <Sliders className="w-4 h-4 text-[#0F2B5C]" />
            <h4 className="text-sm font-bold text-slate-900">Feature Flags (`config/features`)</h4>
          </div>
          <div className="space-y-2.5 text-xs">
            {(
              [
                { key: 'cuti', label: 'Modul Cuti & Saldo (Fase 3)' },
                { key: 'lupaAbsen', label: 'Modul Lupa Absen (Fase 4)' },
                { key: 'lembur', label: 'Modul Lembur (Fase 5)' },
                { key: 'sk', label: 'Modul Berkas SK (Fase 6)' },
                { key: 'slipGaji', label: 'Modul Slip Gaji (Fase 7)' },
                { key: 'pendukung', label: 'Notifikasi & Fondasi (Aktif)' },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between p-2.5 rounded-xl border border-slate-100 bg-slate-50/70 cursor-pointer"
              >
                <span className="font-medium text-slate-800">{item.label}</span>
                <input
                  type="checkbox"
                  checked={features[item.key]}
                  onChange={(e) => setFeatures({ ...features, [item.key]: e.target.checked })}
                  className="accent-[#0F2B5C] w-4 h-4"
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void handleSaveFeatures()}
            className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Simpan Feature Flags</span>
          </button>
        </div>

        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <h4 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2.5">
            Daftar Jabatan (`config/jabatan`)
          </h4>
          <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl text-xs">
            {jabatanList.map((j) => (
              <div key={j.kode} className="px-3.5 py-2 flex items-center justify-between">
                <div>
                  <span className="font-semibold text-slate-900">{j.nama}</span>
                  <span className="text-slate-400 font-mono ml-2">({j.kode})</span>
                </div>
                <span className="text-slate-600">{j.roleDefault}</span>
              </div>
            ))}
          </div>
          <form onSubmit={handleAddJabatan} className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <input
              type="text"
              placeholder="kode (mis. bendahara_2)"
              value={newJabatanKode}
              onChange={(e) => setNewJabatanKode(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
            <input
              type="text"
              placeholder="Nama Jabatan"
              value={newJabatanNama}
              onChange={(e) => setNewJabatanNama(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200"
            />
            <select
              value={newJabatanRole}
              onChange={(e) => setNewJabatanRole(e.target.value as UserRole)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
            >
              <option value="Pegawai">Pegawai</option>
              <option value="Pengurus">Pengurus</option>
              <option value="Pengawas">Pengawas</option>
              <option value="Admin">Admin</option>
            </select>
            <button
              type="submit"
              className="min-h-[38px] px-3 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah</span>
            </button>
          </form>
        </div>
      </div>

      {/* 3. Migrasi Field Kepegawaian Users (Dry-Run + Backup + Rollback) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Skrip Migrasi Idempoten `users` (Dry-Run &amp; Rollback)
            </h4>
            <p className="text-xs text-slate-500">
              Menambahkan `jabatanKode`, `statusKepegawaian`, `tglMasuk`, dan `unit` secara aman tanpa mengubah field lama.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleDryRunMigration()}
              disabled={migrating}
              className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>1. Simulasi (Dry-Run)</span>
            </button>
            {backupBundle && (
              <button
                type="button"
                onClick={handleDownloadBackupJson}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>2. Unduh Backup JSON</span>
              </button>
            )}
            {dryRunPlan && dryRunPlan.some((p) => p.needsUpdate) && (
              <button
                type="button"
                onClick={() => void handleExecuteMigration()}
                disabled={migrating}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#16A34A] text-white text-xs font-semibold cursor-pointer"
              >
                3. Jalankan Migrasi
              </button>
            )}
            {backupBundle && (
              <button
                type="button"
                onClick={() => void handleRollbackMigration()}
                disabled={migrating}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Rollback</span>
              </button>
            )}
          </div>
        </div>

        {dryRunPlan && (
          <div className="max-h-56 overflow-y-auto border border-slate-100 rounded-xl divide-y divide-slate-100 text-xs">
            {dryRunPlan.map((item) => (
              <div key={item.uid} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-900">{item.nama}</span>
                  <span className="text-slate-500 ml-2">
                    ({item.role} · {item.currentJabatan})
                  </span>
                </div>
                <div className="font-mono text-[11px]">
                  {item.needsUpdate ? (
                    <span className="text-amber-700">
                      + {item.proposedJabatanKode} · {item.proposedStatusKepegawaian} · {item.proposedTglMasuk}
                    </span>
                  ) : (
                    <span className="text-[#16A34A]">Sudah termigrasi ({item.currentJabatanKode})</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. Manajemen Hari Libur + Kalkulator Uji Hari Kerja */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
            <Calendar className="w-4 h-4 text-[#0F2B5C]" />
            <h4 className="text-sm font-bold text-slate-900">
              Hari Libur (`holidays`) — Nasional, Cuti Bersama, Adat Bali
            </h4>
          </div>

          <form onSubmit={handleAddHoliday} className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <input
              type="date"
              required
              value={holTanggal}
              onChange={(e) => setHolTanggal(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200"
            />
            <input
              type="text"
              required
              placeholder="Nama Hari Libur"
              value={holNama}
              onChange={(e) => setHolNama(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200"
            />
            <select
              value={holJenis}
              onChange={(e) => setHolJenis(e.target.value as HolidayJenis)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
            >
              <option value="nasional">Nasional</option>
              <option value="cuti_bersama">Cuti Bersama</option>
              <option value="adat_bali">Adat Bali</option>
            </select>
            <button
              type="submit"
              className="min-h-[38px] px-3 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold cursor-pointer"
            >
              Tambah Libur
            </button>
          </form>

          <div className="space-y-2 text-xs">
            <label className="font-semibold text-slate-700 block">
              Impor Massal CSV (format per baris: YYYY-MM-DD,Nama Libur,nasional|cuti_bersama|adat_bali)
            </label>
            <textarea
              rows={2}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="2026-12-25,Hari Raya Natal,nasional"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono text-[11px]"
            />
            <button
              type="button"
              onClick={() => void handleImportCsv()}
              disabled={!csvText.trim()}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Impor CSV Libur</span>
            </button>
          </div>

          <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl text-xs">
            {holidays.length === 0 ? (
              <p className="p-4 text-slate-500 text-center">Belum ada data hari libur tersimpan.</p>
            ) : (
              holidays.map((h) => (
                <div key={h.id} className="px-3.5 py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">
                      {formatTanggalDdMmmmYyyy(h.tanggal)}
                    </span>
                    <span className="text-slate-600 ml-2">
                      · {h.nama} ({h.jenis})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void deleteHoliday(profile, h.id, h.nama).then(() => loadAll())
                    }
                    className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                    title="Hapus"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Kalkulator Uji Hari Kerja */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <h4 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2.5">
            Uji Utilitas Hitung Hari Kerja
          </h4>
          <p className="text-xs text-slate-500">
            Jadwal aktif: <span className="font-semibold text-slate-800">{jamKerja.hariKerja}</span> · Otomatis mengecualikan hari non-kerja &amp; daftar libur di samping.
          </p>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Mulai</label>
              <input
                type="date"
                value={calcMulai}
                onChange={(e) => setCalcMulai(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Selesai</label>
              <input
                type="date"
                value={calcSelesai}
                onChange={(e) => setCalcSelesai(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={calcSetengah}
              onChange={(e) => setCalcSetengah(e.target.checked)}
              className="accent-[#0F2B5C]"
            />
            <span>Simulasikan setengah hari (0,5 hari kerja)</span>
          </label>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
            {workdayPreview.valid ? (
              <>
                <p className="font-bold text-[#0F2B5C] text-sm">
                  Hasil: {workdayPreview.jumlahHariKerja} hari kerja
                </p>
                <p className="text-slate-600">
                  Hari libur nasional/adat terlewati: {workdayPreview.jumlahHariLiburTerlewati} hari
                </p>
              </>
            ) : (
              <p className="text-red-600 font-semibold">{workdayPreview.error}</p>
            )}
          </div>
        </div>
      </div>

      {/* 5. Konfigurasi Slot & Mode Persetujuan (Fase 2: config/approval) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Konfigurasi Slot &amp; Mode Persetujuan (`config/approval`)
            </h4>
            <p className="text-slate-500">
              Mode A (Longgar): pengganti boleh kapan saja. Mode B (Ketat): pengganti wajib delegasi aktif atau pemegang utama adalah pengaju.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSaveApprovalConfig()}
            className="min-h-[38px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Simpan Config Persetujuan</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(['KETUA', 'SEKRETARIS', 'BENDAHARA', 'MENGETAHUI'] as ApprovalSlotName[]).map((slot) => (
            <div key={slot} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="font-bold text-[#0F2B5C]">Slot {slot}</div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Pemegang Utama</label>
                  <select
                    value={approvalConfig.slots[slot].pemegangUtama}
                    onChange={(e) =>
                      setApprovalConfig({
                        ...approvalConfig,
                        slots: {
                          ...approvalConfig.slots,
                          [slot]: { ...approvalConfig.slots[slot], pemegangUtama: e.target.value },
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    {jabatanList.map((j) => (
                      <option key={j.kode} value={j.kode}>
                        {j.nama} ({j.kode})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Pengganti</label>
                  <select
                    value={approvalConfig.slots[slot].pengganti}
                    onChange={(e) =>
                      setApprovalConfig({
                        ...approvalConfig,
                        slots: {
                          ...approvalConfig.slots,
                          [slot]: { ...approvalConfig.slots[slot], pengganti: e.target.value },
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    {jabatanList.map((j) => (
                      <option key={j.kode} value={j.kode}>
                        {j.nama} ({j.kode})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 pt-2">
          {(
            [
              { key: 'cuti', label: 'Mode Cuti' },
              { key: 'lupaAbsen', label: 'Mode Lupa Absen' },
              { key: 'lembur', label: 'Mode Lembur' },
              { key: 'slipGaji', label: 'Mode Slip Gaji' },
            ] as const
          ).map((m) => (
            <div key={m.key} className="space-y-1">
              <label className="font-semibold text-slate-700">{m.label}</label>
              <select
                value={approvalConfig.modePerModul[m.key]}
                onChange={(e) =>
                  setApprovalConfig({
                    ...approvalConfig,
                    modePerModul: {
                      ...approvalConfig.modePerModul,
                      [m.key]: e.target.value as ApprovalMode,
                    },
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="A">Mode A (Longgar)</option>
                <option value="B">Mode B (Ketat)</option>
              </select>
            </div>
          ))}
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Batas Eskalasi (HK)</label>
            <input
              type="number"
              min={1}
              max={14}
              value={approvalConfig.batasEskalasiHariKerja}
              onChange={(e) =>
                setApprovalConfig({
                  ...approvalConfig,
                  batasEskalasiHariKerja: Math.max(1, Number(e.target.value) || 3),
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200"
            />
          </div>
        </div>
      </div>

      {/* 6. Konfigurasi Jam Lembur Fleksibel & Komponen Gaji (config/payComponents) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-start gap-2">
            <Timer className="w-4 h-4 text-[#0F2B5C] mt-0.5 shrink-0" />
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Pengaturan Jam Lembur Fleksibel &amp; Komponen Gaji (`config/payComponents`)
              </h4>
              <p className="text-slate-500">
                Bedakan tarif/batas lembur hari kerja vs hari libur, atur aturan lembur per hari (Senin – Minggu), serta kelola komponen pendapatan &amp; potongan Slip Gaji.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSavePayComponents()}
            className="min-h-[38px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Simpan Aturan Lembur</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Tarif Hari Kerja / Jam (Rp)</label>
            <input
              type="number"
              min={0}
              step={1000}
              value={payComponents.tarifLemburPerJam}
              onChange={(e) =>
                setPayComponents({
                  ...payComponents,
                  tarifLemburPerJam: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Tarif Hari Libur / Jam (Rp)</label>
            <input
              type="number"
              min={0}
              step={1000}
              value={payComponents.tarifLemburLiburPerJam ?? payComponents.tarifLemburPerJam}
              onChange={(e) =>
                setPayComponents({
                  ...payComponents,
                  tarifLemburLiburPerJam: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Pembagi Jam Bulanan</label>
            <input
              type="number"
              min={1}
              max={300}
              value={payComponents.pembagiJamBulan}
              onChange={(e) =>
                setPayComponents({
                  ...payComponents,
                  pembagiJamBulan: Math.max(1, Number(e.target.value) || 173),
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>

          <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer self-end">
            <span className="font-semibold text-slate-800">Rumus Proporsional</span>
            <input
              type="checkbox"
              checked={payComponents.gunakanRumusProporsional}
              onChange={(e) =>
                setPayComponents({
                  ...payComponents,
                  gunakanRumusProporsional: e.target.checked,
                })
              }
              className="accent-[#0F2B5C] w-4 h-4"
            />
          </label>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Pengali Hari Kerja</label>
            <input
              type="number"
              min={0.5}
              max={5}
              step={0.1}
              value={payComponents.pengaliLembur}
              onChange={(e) =>
                setPayComponents({
                  ...payComponents,
                  pengaliLembur: Math.max(0.5, Number(e.target.value) || 1.5),
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Pengali Hari Libur</label>
            <input
              type="number"
              min={0.5}
              max={5}
              step={0.1}
              value={payComponents.pengaliHariLibur ?? 2.0}
              onChange={(e) =>
                setPayComponents({
                  ...payComponents,
                  pengaliHariLibur: Math.max(0.5, Number(e.target.value) || 2.0),
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">
              Mulai Lembur Min. Hari Kerja
            </label>
            <input
              type="time"
              value={payComponents.jamMulaiLemburHariKerja || ''}
              onChange={(e) =>
                setPayComponents({
                  ...payComponents,
                  jamMulaiLemburHariKerja: e.target.value,
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Maks Kerja</label>
              <input
                type="number"
                min={0.5}
                max={12}
                step={0.5}
                value={payComponents.maksJamLemburHariKerja ?? 12}
                onChange={(e) =>
                  setPayComponents({
                    ...payComponents,
                    maksJamLemburHariKerja: Math.min(12, Math.max(0.5, Number(e.target.value) || 12)),
                  })
                }
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Maks Libur</label>
              <input
                type="number"
                min={0.5}
                max={12}
                step={0.5}
                value={payComponents.maksJamLemburHariLibur ?? 12}
                onChange={(e) =>
                  setPayComponents({
                    ...payComponents,
                    maksJamLemburHariLibur: Math.min(12, Math.max(0.5, Number(e.target.value) || 12)),
                  })
                }
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 font-mono"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">
              Potongan Terlambat Default / Menit (Rp)
            </label>
            <input
              type="number"
              min={0}
              step={500}
              value={payComponents.potonganTerlambatPerMenitDefault ?? 0}
              onChange={(e) =>
                setPayComponents({
                  ...payComponents,
                  potonganTerlambatPerMenitDefault: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono tabular-nums"
            />
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">
              Potongan Mangkir Default / Hari (Rp)
            </label>
            <input
              type="number"
              min={0}
              step={10000}
              value={payComponents.potonganMangkirPerHariDefault ?? 0}
              onChange={(e) =>
                setPayComponents({
                  ...payComponents,
                  potonganMangkirPerHariDefault: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono tabular-nums"
            />
          </div>
        </div>

        <p className="text-[11px] text-slate-500">
          Jika rumus proporsional aktif dan gaji pokok tersedia, tarif/jam = (Gaji Pokok / {payComponents.pembagiJamBulan}) × pengali ({payComponents.pengaliLembur}x hari kerja, {payComponents.pengaliHariLibur ?? 2}x hari libur); bila gaji pokok belum diatur, sistem menggunakan tarif datar per kategori hari.
        </p>

        {/* Aturan Jam Lembur Per Hari (Senin - Minggu) */}
        <div className="pt-3 border-t border-slate-100 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="font-bold text-slate-800">
                Aturan Lembur Per Hari (Senin – Minggu)
              </div>
              <p className="text-[11px] text-slate-500">
                Opsional: timpa izin lembur, kategori hari libur, jam mulai minimal, batas jam harian, atau tarif khusus untuk hari tertentu dalam sepekan.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              {!payComponents.aturanLemburPerHari ? (
                <button
                  type="button"
                  onClick={() => {
                    const initMap: Partial<Record<DayKeyIndo, DailyOvertimeRule>> = {};
                    for (const k of DAY_KEYS_INDO) {
                      const isMinggu = k === 'minggu';
                      initMap[k] = {
                        aktif: true,
                        sebagaiHariLibur: isMinggu,
                      };
                    }
                    setPayComponents({ ...payComponents, aturanLemburPerHari: initMap });
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-[#0F2B5C] cursor-pointer"
                >
                  Aktifkan Pengaturan Per Hari
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setPayComponents({ ...payComponents, aturanLemburPerHari: undefined })
                  }
                  className="px-3 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 font-semibold text-red-700 cursor-pointer"
                >
                  Reset ke Aturan Umum Saja
                </button>
              )}
            </div>
          </div>

          {payComponents.aturanLemburPerHari && (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {DAY_KEYS_INDO.map((dayKey) => {
                const rule: DailyOvertimeRule = payComponents.aturanLemburPerHari?.[dayKey] || {
                  aktif: true,
                  sebagaiHariLibur: dayKey === 'minggu',
                };
                const updateRule = (patch: Partial<DailyOvertimeRule>) => {
                  setPayComponents({
                    ...payComponents,
                    aturanLemburPerHari: {
                      ...payComponents.aturanLemburPerHari,
                      [dayKey]: { ...rule, ...patch },
                    },
                  });
                };

                return (
                  <div
                    key={dayKey}
                    className={`p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center ${
                      rule.aktif ? 'bg-white' : 'bg-slate-50 text-slate-500'
                    }`}
                  >
                    <div className="md:col-span-2 font-bold text-slate-900">
                      {DAY_LABEL_INDO[dayKey]}
                    </div>

                    <label className="md:col-span-2 flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rule.aktif}
                        onChange={(e) => updateRule({ aktif: e.target.checked })}
                        className="accent-[#16A34A]"
                      />
                      <span>Lembur Dibuka</span>
                    </label>

                    <label className="md:col-span-2 flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!rule.aktif}
                        checked={rule.sebagaiHariLibur}
                        onChange={(e) => updateRule({ sebagaiHariLibur: e.target.checked })}
                        className="accent-[#0F2B5C]"
                      />
                      <span>Tarif Libur</span>
                    </label>

                    <div className="md:col-span-2">
                      <input
                        type="time"
                        disabled={!rule.aktif}
                        title="Jam mulai minimal lembur"
                        value={rule.jamMulaiHitung || ''}
                        onChange={(e) => updateRule({ jamMulaiHitung: e.target.value })}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 font-mono disabled:bg-slate-100"
                      />
                    </div>

                    <div className="md:col-span-2 flex items-center gap-1">
                      <input
                        type="number"
                        min={0.5}
                        max={12}
                        step={0.5}
                        disabled={!rule.aktif}
                        placeholder="Maks jam"
                        value={rule.maksJamHarian ?? ''}
                        onChange={(e) =>
                          updateRule({
                            maksJamHarian:
                              e.target.value === '' ? undefined : Number(e.target.value),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 font-mono disabled:bg-slate-100"
                      />
                      <span className="text-[10px] text-slate-500">jam</span>
                    </div>

                    <div className="md:col-span-2">
                      <input
                        type="number"
                        min={0}
                        step={1000}
                        disabled={!rule.aktif}
                        placeholder="Tarif khusus Rp"
                        value={rule.tarifPerJam ?? ''}
                        onChange={(e) =>
                          updateRule({
                            tarifPerJam:
                              e.target.value === '' ? undefined : Number(e.target.value),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 font-mono disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Daftar Komponen Pendapatan & Potongan Default Slip Gaji */}
        <div className="pt-3 border-t border-slate-100 space-y-3">
          <div className="font-bold text-slate-800">
            Template Komponen Pendapatan &amp; Potongan Default (Slip Gaji)
          </div>
          <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl max-h-48 overflow-y-auto">
            {payComponents.komponen.map((comp, idx) => (
              <div key={comp.kode} className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-900">{comp.nama}</span>
                  <span className="ml-2 text-[10px] font-mono text-slate-400">({comp.kode})</span>
                  <span
                    className={`ml-2 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                      comp.jenis === 'pendapatan'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {comp.jenis}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    value={comp.nominalDefault}
                    onChange={(e) => {
                      const next = [...payComponents.komponen];
                      next[idx] = { ...comp, nominalDefault: Math.max(0, Number(e.target.value) || 0) };
                      setPayComponents({ ...payComponents, komponen: next });
                    }}
                    className="w-32 px-2.5 py-1 rounded-lg border border-slate-200 font-mono"
                  />
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={comp.aktif}
                      onChange={(e) => {
                        const next = [...payComponents.komponen];
                        next[idx] = { ...comp, aktif: e.target.checked };
                        setPayComponents({ ...payComponents, komponen: next });
                      }}
                      className="accent-[#0F2B5C]"
                    />
                    <span>Aktif</span>
                  </label>
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddPayComponent} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="text"
              placeholder="Nama Komponen (mis. Tunjangan Jabatan)"
              value={newCompNama}
              onChange={(e) => setNewCompNama(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200"
            />
            <select
              value={newCompJenis}
              onChange={(e) => setNewCompJenis(e.target.value as 'pendapatan' | 'potongan')}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white"
            >
              <option value="pendapatan">Pendapatan (+)</option>
              <option value="potongan">Potongan (-)</option>
            </select>
            <input
              type="number"
              min={0}
              step={10000}
              placeholder="Nominal Default (Rp)"
              value={newCompNominal}
              onChange={(e) => setNewCompNominal(Math.max(0, Number(e.target.value) || 0))}
              className="px-3 py-2 rounded-xl border border-slate-200 font-mono"
            />
            <button
              type="submit"
              className="min-h-[38px] px-3 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Komponen</span>
            </button>
          </form>
        </div>
      </div>

      {/* 7. Konfigurasi Jenis Berkas SK (Fase 6: config/skTypes) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-start gap-2">
            <FileBadge className="w-4 h-4 text-[#0F2B5C] mt-0.5 shrink-0" />
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Daftar Jenis Berkas SK (`config/skTypes`)
              </h4>
              <p className="text-slate-500">
                Kelola kategori SK yang tersedia dan tandai kategori yang otomatis bersifat sensitif (hanya penerima, Ketua, Pengawas, dan Admin).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSaveSkTypes(skTypes)}
            className="min-h-[38px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Simpan Jenis SK</span>
          </button>
        </div>

        <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl">
          {skTypes.map((st, idx) => (
            <div key={st.kode} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-900">{st.nama}</span>
                <span className="text-slate-400 font-mono ml-2">({st.kode})</span>
              </div>
              <div className="flex items-center gap-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={st.otomatisSensitif}
                    onChange={(e) => {
                      const next = [...skTypes];
                      next[idx] = { ...st, otomatisSensitif: e.target.checked };
                      setSkTypes(next);
                    }}
                    className="accent-amber-600"
                  />
                  <span className="text-amber-800 font-medium">Sensitif</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={st.aktif}
                    onChange={(e) => {
                      const next = [...skTypes];
                      next[idx] = { ...st, aktif: e.target.checked };
                      setSkTypes(next);
                    }}
                    className="accent-[#0F2B5C]"
                  />
                  <span className="text-slate-700 font-medium">Aktif</span>
                </label>
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleAddSkType} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <input
            type="text"
            placeholder="kode (mis. sk_bonus)"
            value={newSkKode}
            onChange={(e) => setNewSkKode(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 font-mono"
          />
          <input
            type="text"
            placeholder="Nama Jenis SK"
            value={newSkNama}
            onChange={(e) => setNewSkNama(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200"
          />
          <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
            <input
              type="checkbox"
              checked={newSkSensitif}
              onChange={(e) => setNewSkSensitif(e.target.checked)}
              className="accent-amber-600"
            />
            <span>Otomatis Sensitif</span>
          </label>
          <button
            type="submit"
            className="min-h-[38px] px-3 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold flex items-center justify-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah Jenis SK</span>
          </button>
        </form>
      </div>

      {/* 8. Master SK Gaji Pokok & Komponen Gaji Pegawai */}
      <div className="space-y-3">
        <div className="bg-white rounded-2xl border border-slate-200 px-5 py-4">
          <h4 className="text-sm font-bold text-slate-900">
            Master SK &amp; Komponen Gaji Per Pegawai
          </h4>
          <p className="text-xs text-slate-500">
            Catat SK Gaji Pokok, tanggal efektif berlaku, tunjangan tetap, potongan tetap, serta aturan tarif lembur dan potongan disiplin masing-masing pegawai.
          </p>
        </div>
        <MasterSkGajiPanel profile={profile} onToast={onToast} />
      </div>

      {/* 9. Manajemen Kebijakan, Jenis & Saldo Cuti (Fase 3) */}
      <CutiAdminPanel profile={profile} initialPolicy={leavePolicy} onToast={onToast} />
    </div>
  );
};
