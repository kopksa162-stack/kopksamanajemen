import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Banknote,
  Calculator,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderKanban,
  Gift,
  Lock,
  Send,
  Trash2,
} from 'lucide-react';
import { fetchApprovalRequests } from '../services/approvalService';
import { readConfigDoc } from '../services/kepegawaianService';
import {
  canAuditOrViewAllPayroll,
  canManagePayroll,
  cancelDraftPayrollRunAtomic,
  createOrSubmitPayrollRunAtomic,
  fetchPayrollEligibleUsers,
  fetchPayrollRuns,
  fetchPaySlipsByRunId,
  fetchPaySlipsForActor,
  finalizeDraftPayrollRunAtomic,
  generateMonthlyPayrollDrafts,
  generateShuDrafts,
  generateThrDrafts,
  submitDraftPayrollRunAtomic,
  updateOrFinalizeDraftPayrollRunAtomic,
  type DraftPaySlipInput,
  type PayrollCreationMode,
} from '../services/payrollService';
import { getIsoDateWita, type CombinedUserRow, type UserProfile } from '../types';
import {
  DEFAULT_JABATAN_LIST,
  DEFAULT_PAY_COMPONENTS,
  type ApprovalRequestDoc,
  type JabatanItem,
  type PayComponentsConfig,
  type PayrollBatchJenis,
  type PayrollRunDoc,
  type PaySlipDoc,
} from '../types/kepegawaian';
import { exportSlipGajiPdf } from '../utils/exportSlipGaji';
import {
  calculatePaySlipTotals,
  formatPeriodeBulanLabel,
  formatPeriodeTanggalLabel,
  formatRupiah,
  getDefaultMonthBounds,
  summarizePayrollRun,
} from '../utils/payrollCalculator';
import {
  DEFAULT_SHU_JABATAN_WEIGHTS,
  type ShuDistributionResult,
} from '../utils/thrShuCalculator';
import { MasterSkGajiPanel } from './MasterSkGajiPanel';

interface SlipGajiViewProps {
  profile: UserProfile;
  isSimulating?: boolean;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

type SubTab = 'saya' | 'master' | 'buat' | 'thr_shu' | 'riwayat';
type BonusMode = 'thr' | 'shu';

function statusTextClass(status: string, isLocked?: boolean): string {
  if (isLocked || status === 'terbit' || status === 'disetujui') {
    return 'text-emerald-700 font-bold';
  }
  if (status === 'menunggu') return 'text-amber-700 font-bold';
  if (status === 'ditolak') return 'text-red-700 font-bold';
  if (status === 'dibatalkan') return 'text-slate-500 font-semibold';
  return 'text-[#0F2B5C] font-bold';
}

function statusDisplayLabel(status: string, isLocked?: boolean): string {
  if (isLocked || status === 'disetujui' || status === 'terbit') return 'FINAL (TERKUNCI)';
  if (status === 'draft') return 'DRAFT';
  if (status === 'menunggu') return 'MENUNGGU';
  if (status === 'ditolak') return 'DITOLAK';
  if (status === 'dibatalkan') return 'DIBATALKAN';
  return status.toUpperCase();
}

function jenisLabel(jenis?: PayrollBatchJenis): string {
  if (jenis === 'thr') return 'THR';
  if (jenis === 'shu') return 'JASA SHU';
  return 'BULANAN';
}

export const SlipGajiView: React.FC<SlipGajiViewProps> = ({
  profile,
  isSimulating = false,
  onToast,
}) => {
  const canManage = canManagePayroll(profile);
  const canAudit = canAuditOrViewAllPayroll(profile);

  const [subTab, setSubTab] = useState<SubTab>(canManage ? 'buat' : 'saya');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [eligibleUsers, setEligibleUsers] = useState<UserProfile[]>([]);
  const [jabatanList, setJabatanList] = useState<JabatanItem[]>(DEFAULT_JABATAN_LIST);
  const [payCfg, setPayCfg] = useState<PayComponentsConfig>(DEFAULT_PAY_COMPONENTS);
  const [runs, setRuns] = useState<PayrollRunDoc[]>([]);
  const [slips, setSlips] = useState<PaySlipDoc[]>([]);
  const [approvalReqs, setApprovalReqs] = useState<ApprovalRequestDoc[]>([]);

  // Batch Payroll Periode builder / editor state
  const todayIso = getIsoDateWita();
  const defaultMonth = todayIso.slice(0, 7);
  const defaultBounds = getDefaultMonthBounds(defaultMonth);

  const [quickMonth, setQuickMonth] = useState(defaultMonth);
  const [periodeMulai, setPeriodeMulai] = useState(defaultBounds.periodeMulai);
  const [periodeSelesai, setPeriodeSelesai] = useState(defaultBounds.periodeSelesai);
  const [batchJudul, setBatchJudul] = useState(`Penggajian ${formatPeriodeBulanLabel(defaultMonth)}`);
  const [drafts, setDrafts] = useState<DraftPaySlipInput[]>([]);
  const [expandedDraftUid, setExpandedDraftUid] = useState<string | null>(null);
  const [editingDraftRun, setEditingDraftRun] = useState<PayrollRunDoc | null>(null);
  const [confirmFinalLock, setConfirmFinalLock] = useState(false);

  // THR & SHU state
  const [bonusMode, setBonusMode] = useState<BonusMode>('thr');
  const [thrCutOff, setThrCutOff] = useState(todayIso);
  const [thrIncludeTunjangan, setThrIncludeTunjangan] = useState(true);
  const [thrJudul, setThrJudul] = useState(`THR Keagamaan Tahun ${todayIso.slice(0, 4)}`);
  const [thrDrafts, setThrDrafts] = useState<DraftPaySlipInput[]>([]);
  const [confirmFinalThr, setConfirmFinalThr] = useState(false);

  const [shuTahun, setShuTahun] = useState<number>(Number(todayIso.slice(0, 4)) || 2026);
  const [shuTotalDana, setShuTotalDana] = useState<number>(25000000);
  const [shuBobotMasaKerja, setShuBobotMasaKerja] = useState<number>(30);
  const [shuBobotJabatan, setShuBobotJabatan] = useState<number>(35);
  const [shuBobotKehadiran, setShuBobotKehadiran] = useState<number>(35);
  const [shuBobotPerJabatan, setShuBobotPerJabatan] = useState<Record<string, number>>({
    ...DEFAULT_SHU_JABATAN_WEIGHTS,
  });
  const [shuJudul, setShuJudul] = useState(`Pembagian Jasa SHU Pegawai Tahun ${todayIso.slice(0, 4)}`);
  const [shuResult, setShuResult] = useState<ShuDistributionResult | null>(null);
  const [shuDrafts, setShuDrafts] = useState<DraftPaySlipInput[]>([]);
  const [confirmFinalShu, setConfirmFinalShu] = useState(false);

  // Riwayat & Kunci state
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [confirmLockRunId, setConfirmLockRunId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, jabs, slipList, runList, userList, reqList] = await Promise.all([
        readConfigDoc<PayComponentsConfig>('payComponents', DEFAULT_PAY_COMPONENTS),
        readConfigDoc<JabatanItem[]>('jabatan', DEFAULT_JABATAN_LIST),
        fetchPaySlipsForActor(profile),
        fetchPayrollRuns(profile),
        canAudit ? fetchPayrollEligibleUsers(profile) : Promise.resolve([]),
        fetchApprovalRequests(profile, 80).catch(() => []),
      ]);
      setPayCfg(cfg);
      setJabatanList(jabs);
      setSlips(slipList);
      setRuns(runList);
      setEligibleUsers(userList);
      setApprovalReqs(reqList.filter((r) => r.jenis === 'slipGaji'));
      setSelectedRunId((prev) => prev || runList[0]?.id || '');

      // Tambahkan jabatan baru ke bobot SHU bila belum ada
      setShuBobotPerJabatan((prev) => {
        const merged = { ...prev };
        for (const j of jabs) {
          if (merged[j.kode] === undefined) {
            merged[j.kode] = DEFAULT_SHU_JABATAN_WEIGHTS[j.kode] ?? 1.0;
          }
        }
        return merged;
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat modul Payroll & Slip Gaji.', 'error');
    } finally {
      setLoading(false);
    }
  }, [profile, canAudit, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const approvalByRunId = useMemo(() => {
    const map = new Map<string, ApprovalRequestDoc>();
    for (const r of approvalReqs) {
      map.set(r.modulRefId, r);
    }
    return map;
  }, [approvalReqs]);

  const myPublishedSlips = useMemo(
    () => slips.filter((s) => s.uid === profile.uid && s.status === 'terbit'),
    [slips, profile.uid]
  );

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) || null,
    [runs, selectedRunId]
  );

  const slipsInSelectedRun = useMemo(
    () => (selectedRun ? slips.filter((s) => s.runId === selectedRun.id) : []),
    [slips, selectedRun]
  );

  const draftSummary = useMemo(() => {
    const computed = drafts.map((d) =>
      calculatePaySlipTotals({
        gajiPokok: d.gajiPokok,
        komponenPendapatan: d.komponenPendapatan,
        komponenPotongan: d.komponenPotongan,
        upahLembur: d.upahLembur,
      })
    );
    return summarizePayrollRun(
      computed.map((c) => ({
        totalPendapatan: c.totalPendapatan,
        totalPotongan: c.totalPotongan,
        gajiBersih: c.gajiBersih,
      }))
    );
  }, [drafts]);

  const thrTotalNominal = useMemo(
    () =>
      thrDrafts.reduce(
        (acc, d) =>
          acc +
          d.komponenPendapatan.reduce((s, k) => s + Math.max(0, Number(k.nominal) || 0), 0),
        0
      ),
    [thrDrafts]
  );

  const shuWeightSum = useMemo(
    () => Math.round((shuBobotMasaKerja + shuBobotJabatan + shuBobotKehadiran) * 100) / 100,
    [shuBobotMasaKerja, shuBobotJabatan, shuBobotKehadiran]
  );

  const handleQuickMonthChange = (ym: string) => {
    setQuickMonth(ym);
    if (/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(ym)) {
      const bounds = getDefaultMonthBounds(ym);
      setPeriodeMulai(bounds.periodeMulai);
      setPeriodeSelesai(bounds.periodeSelesai);
      setBatchJudul(`Penggajian ${formatPeriodeBulanLabel(ym)}`);
    }
  };

  const handlePullPeriodDrafts = async () => {
    setEditingDraftRun(null);
    setConfirmFinalLock(false);
    setBusy(true);
    try {
      const list = await generateMonthlyPayrollDrafts(profile, {
        periodeMulai,
        periodeSelesai,
      });
      setDrafts(list);
      setBatchJudul(`Penggajian ${formatPeriodeTanggalLabel(periodeMulai, periodeSelesai)}`);
      if (list.length > 0) setExpandedDraftUid(list[0].uid);
      onToast(
        `Berhasil menarik data ${list.length} pegawai (SK Gaji aktif, hadir/mangkir/telat, & lembur kerja/libur).`,
        'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menarik data periode.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateOrSavePeriodBatch = async (mode: PayrollCreationMode) => {
    if (isSimulating) {
      onToast(
        'Mode Simulasi: Simpan/Kunci batch Payroll dinonaktifkan agar data gaji asli di server tetap aman.',
        'info'
      );
      return;
    }
    if (drafts.length === 0) {
      onToast('Tarik data periode terlebih dahulu sebelum menyimpan batch.', 'error');
      return;
    }
    setBusy(true);
    try {
      if (editingDraftRun) {
        await updateOrFinalizeDraftPayrollRunAtomic({
          actor: profile,
          run: editingDraftRun,
          judul: batchJudul,
          drafts,
          finalizeLock: mode === 'final',
        });
        setEditingDraftRun(null);
        setDrafts([]);
        setConfirmFinalLock(false);
        setSelectedRunId(editingDraftRun.id);
        setSubTab('riwayat');
        await loadData();
        onToast(
          mode === 'final'
            ? 'Batch draft dikunci menjadi FINAL & diterbitkan permanen ke slip pegawai.'
            : 'Perubahan draft payroll berhasil disimpan.',
          'success'
        );
      } else {
        const reviewers: CombinedUserRow[] = eligibleUsers.map((u) => ({ ...u }));
        const targetBulan = periodeSelesai.slice(0, 7);
        const run = await createOrSubmitPayrollRunAtomic({
          actor: profile,
          periodeBulan: targetBulan,
          periodeMulai,
          periodeSelesai,
          jenisBatch: 'bulanan',
          judul: batchJudul,
          drafts,
          mode,
          knownReviewers: reviewers,
        });
        setDrafts([]);
        setConfirmFinalLock(false);
        setSelectedRunId(run.id);
        setSubTab('riwayat');
        await loadData();
        onToast(
          mode === 'final'
            ? 'Batch payroll FINAL & TERKUNCI permanen. Slip otomatis terbit ke Profil pegawai.'
            : mode === 'menunggu'
            ? 'Batch slip gaji diajukan ke alur persetujuan.'
            : 'Draft batch slip gaji disimpan.',
          'success'
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memproses batch payroll.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDraftIntoEditor = async (run: PayrollRunDoc) => {
    if (run.status !== 'draft' || run.isLocked) {
      onToast('Hanya batch berstatus Draft yang dapat diedit.', 'error');
      return;
    }
    setBusy(true);
    try {
      const runSlips = await fetchPaySlipsByRunId(profile, run.id);
      if (runSlips.length === 0) {
        onToast('Slip dalam draft ini tidak ditemukan.', 'error');
        return;
      }
      const mapped: DraftPaySlipInput[] = runSlips.map((s) => ({
        slipId: s.id,
        uid: s.uid,
        nama: s.nama,
        nip: s.nip,
        role: s.role === 'Pengurus' ? 'Pengurus' : 'Pegawai',
        jabatan: s.jabatan,
        jenisSlip: s.jenisSlip || run.jenisBatch || 'bulanan',
        periodeMulai: s.periodeMulai || run.periodeMulai,
        periodeSelesai: s.periodeSelesai || run.periodeSelesai,
        nomorSkGaji: s.nomorSkGaji,
        tanggalEfektifSk: s.tanggalEfektifSk,
        gajiPokok: s.gajiPokok,
        komponenPendapatan: s.komponenPendapatan.map((k) => ({ ...k })),
        komponenPotongan: s.komponenPotongan.map((k) => ({ ...k })),
        jamLembur: s.jamLembur,
        upahLembur: s.upahLembur,
        jamLemburKerja: s.jamLemburKerja,
        upahLemburKerja: s.upahLemburKerja,
        jamLemburLibur: s.jamLemburLibur,
        upahLemburLibur: s.upahLemburLibur,
        totalHadir: s.totalHadir,
        totalTerlambat: s.totalTerlambat,
        totalMenitTerlambat: s.totalMenitTerlambat ?? 0,
        totalMangkir: s.totalMangkir ?? 0,
        totalCuti: s.totalCuti,
        totalLupaAbsen: s.totalLupaAbsen,
        masaKerjaBulan: s.masaKerjaBulan,
        rasioThr: s.rasioThr,
        bobotShuDetail: s.bobotShuDetail,
        catatan: s.catatan || '',
      }));

      setEditingDraftRun(run);
      setBatchJudul(run.judul);
      if (run.periodeMulai) setPeriodeMulai(run.periodeMulai);
      if (run.periodeSelesai) setPeriodeSelesai(run.periodeSelesai);
      setDrafts(mapped);
      setExpandedDraftUid(mapped[0]?.uid || null);
      setConfirmFinalLock(false);
      setSubTab('buat');
      onToast(`Draft "${run.judul}" dimuat ke editor.`, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat draft.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCalculateThr = async () => {
    setConfirmFinalThr(false);
    setBusy(true);
    try {
      const list = await generateThrDrafts(profile, {
        tanggalCutOff: thrCutOff,
        includeTunjanganTetap: thrIncludeTunjangan,
      });
      setThrDrafts(list);
      onToast(`Kalkulasi THR selesai untuk ${list.length} pegawai/pengurus.`, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghitung THR.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveThrBatch = async (mode: PayrollCreationMode) => {
    if (isSimulating) {
      onToast(
        'Mode Simulasi: Simpan/Kunci batch THR dinonaktifkan agar data asli di server tidak berubah.',
        'info'
      );
      return;
    }
    if (thrDrafts.length === 0) {
      onToast('Hitung THR terlebih dahulu.', 'error');
      return;
    }
    setBusy(true);
    try {
      const reviewers: CombinedUserRow[] = eligibleUsers.map((u) => ({ ...u }));
      const run = await createOrSubmitPayrollRunAtomic({
        actor: profile,
        periodeBulan: thrCutOff.slice(0, 7),
        periodeMulai: thrCutOff,
        periodeSelesai: thrCutOff,
        jenisBatch: 'thr',
        judul: thrJudul,
        drafts: thrDrafts,
        mode,
        knownReviewers: reviewers,
      });
      setThrDrafts([]);
      setConfirmFinalThr(false);
      setSelectedRunId(run.id);
      setSubTab('riwayat');
      await loadData();
      onToast(
        mode === 'final'
          ? 'Slip THR dikunci FINAL & terbit permanen ke Profil pegawai.'
          : mode === 'menunggu'
          ? 'Batch THR diajukan ke persetujuan.'
          : 'Draft batch THR disimpan.',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan batch THR.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCalculateShu = async () => {
    setConfirmFinalShu(false);
    setBusy(true);
    try {
      const res = await generateShuDrafts(profile, {
        tahunBuku: shuTahun,
        totalDanaShuPegawai: shuTotalDana,
        bobotMasaKerjaPersen: shuBobotMasaKerja,
        bobotJabatanPersen: shuBobotJabatan,
        bobotKehadiranPersen: shuBobotKehadiran,
        bobotPerJabatan: shuBobotPerJabatan,
      });
      setShuResult(res.distribution);
      setShuDrafts(res.drafts);
      onToast(
        `Distribusi Jasa SHU Rp ${shuTotalDana.toLocaleString('id-ID')} dihitung untuk ${res.drafts.length} pegawai.`,
        'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghitung pembagian SHU.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveShuBatch = async (mode: PayrollCreationMode) => {
    if (isSimulating) {
      onToast(
        'Mode Simulasi: Simpan/Kunci batch Jasa SHU dinonaktifkan agar data asli di server tidak berubah.',
        'info'
      );
      return;
    }
    if (shuDrafts.length === 0) {
      onToast('Hitung pembagian Jasa SHU terlebih dahulu.', 'error');
      return;
    }
    setBusy(true);
    try {
      const reviewers: CombinedUserRow[] = eligibleUsers.map((u) => ({ ...u }));
      const run = await createOrSubmitPayrollRunAtomic({
        actor: profile,
        periodeBulan: `${shuTahun}-12`,
        periodeMulai: `${shuTahun}-01-01`,
        periodeSelesai: `${shuTahun}-12-31`,
        jenisBatch: 'shu',
        tahunBuku: shuTahun,
        totalDanaShu: shuTotalDana,
        judul: shuJudul,
        drafts: shuDrafts,
        mode,
        knownReviewers: reviewers,
      });
      setShuDrafts([]);
      setShuResult(null);
      setConfirmFinalShu(false);
      setSelectedRunId(run.id);
      setSubTab('riwayat');
      await loadData();
      onToast(
        mode === 'final'
          ? 'Slip Jasa SHU dikunci FINAL & terbit permanen ke Profil pegawai.'
          : mode === 'menunggu'
          ? 'Batch Jasa SHU diajukan ke persetujuan.'
          : 'Draft batch Jasa SHU disimpan.',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan batch Jasa SHU.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFinalizeExistingDraft = async (run: PayrollRunDoc) => {
    if (isSimulating) {
      onToast('Mode Simulasi: Kunci Final batch dinonaktifkan agar data asli server tidak berubah.', 'info');
      return;
    }
    setBusy(true);
    try {
      await finalizeDraftPayrollRunAtomic({ actor: profile, run });
      setConfirmLockRunId(null);
      await loadData();
      onToast(`Batch "${run.judul}" dikunci FINAL & slip diterbitkan permanen.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengunci final batch.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitExistingDraft = async (run: PayrollRunDoc) => {
    if (isSimulating) {
      onToast('Mode Simulasi: Pengajuan draft ke persetujuan dinonaktifkan saat simulasi.', 'info');
      return;
    }
    setBusy(true);
    try {
      const reviewers: CombinedUserRow[] = eligibleUsers.map((u) => ({ ...u }));
      await submitDraftPayrollRunAtomic({ actor: profile, run, knownReviewers: reviewers });
      await loadData();
      onToast('Batch draft diajukan ke Kotak Persetujuan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengajukan draft batch.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelExistingDraft = async (run: PayrollRunDoc) => {
    if (isSimulating) {
      onToast('Mode Simulasi: Pembatalan draft dinonaktifkan agar data asli server tidak berubah.', 'info');
      return;
    }
    setBusy(true);
    try {
      await cancelDraftPayrollRunAtomic(profile, run);
      await loadData();
      onToast('Draft batch payroll dibatalkan.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membatalkan draft.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadSlip = (slip: PaySlipDoc) => {
    try {
      const req = approvalByRunId.get(slip.runId);
      const msg = exportSlipGajiPdf(slip, req);
      onToast(msg, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mencetak PDF Slip.', 'error');
    }
  };

  const updateDraftItem = (uid: string, updater: (prev: DraftPaySlipInput) => DraftPaySlipInput) => {
    setDrafts((prev) => prev.map((item) => (item.uid === uid ? updater(item) : item)));
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500">
        Memuat modul Payroll &amp; Slip Gaji KSA...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Navigasi Sub-Tab */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0F2B5C]/10 text-[#0F2B5C] flex items-center justify-center shrink-0">
            <Banknote className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Kelola Payroll, THR &amp; Jasa SHU KSA
            </h2>
            <p className="text-xs text-slate-500">
              Kalkulasi otomatis dari Master SK, jadwal kerja &amp; lembur; periode dapat disimpan sebagai Draft atau dikunci Final permanen.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('saya')}
            className={`min-h-[38px] px-3.5 py-2 rounded-xl font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'saya'
                ? 'bg-[#0F2B5C] text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Slip Saya ({myPublishedSlips.length})
          </button>
          {canAudit && (
            <>
              <button
                type="button"
                onClick={() => setSubTab('master')}
                className={`min-h-[38px] px-3.5 py-2 rounded-xl font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === 'master'
                    ? 'bg-[#0F2B5C] text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Master SK &amp; Gaji
              </button>
              {canManage && (
                <>
                  <button
                    type="button"
                    onClick={() => setSubTab('buat')}
                    className={`min-h-[38px] px-3.5 py-2 rounded-xl font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      subTab === 'buat'
                        ? 'bg-[#0F2B5C] text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Payroll Periode
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('thr_shu')}
                    className={`min-h-[38px] px-3.5 py-2 rounded-xl font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      subTab === 'thr_shu'
                        ? 'bg-[#0F2B5C] text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    THR &amp; Jasa SHU
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setSubTab('riwayat')}
                className={`min-h-[38px] px-3.5 py-2 rounded-xl font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === 'riwayat'
                    ? 'bg-[#0F2B5C] text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Riwayat &amp; Kunci ({runs.length})
              </button>
            </>
          )}
        </div>
      </div>

      {/* SUB-TAB 1: SLIP SAYA */}
      {subTab === 'saya' && (
        <div className="space-y-4">
          {myPublishedSlips.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
              <FileSpreadsheet className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">
                Belum ada Slip Gaji, THR, atau SHU yang diterbitkan
              </p>
              <p className="text-xs text-slate-500">
                Slip yang sudah berstatus Final (Terkunci) akan tampil otomatis di sini serta di menu Profil Anda.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {myPublishedSlips.map((slip) => (
                <div
                  key={slip.id}
                  className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs"
                >
                  <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        {jenisLabel(slip.jenisSlip)} ·{' '}
                        {formatPeriodeTanggalLabel(
                          slip.periodeMulai,
                          slip.periodeSelesai,
                          slip.periodeBulan
                        )}
                      </span>
                      <h3 className="text-lg font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                        {formatRupiah(slip.gajiBersih)}
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Bersih Diterima{slip.nomorSkGaji ? ` · SK ${slip.nomorSkGaji}` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1 shrink-0">
                      <Lock className="w-3.5 h-3.5" /> FINAL
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs bg-slate-50 p-3 rounded-xl">
                    <div>
                      <span className="text-slate-500 block">Gaji Pokok SK</span>
                      <span className="font-semibold text-slate-800 font-mono tabular-nums">
                        {formatRupiah(slip.gajiPokok)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Lembur Disetujui</span>
                      <span className="font-semibold text-slate-800 font-mono tabular-nums">
                        {slip.jamLembur} jam ({formatRupiah(slip.upahLembur)})
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Total Pendapatan</span>
                      <span className="font-semibold text-[#16A34A] font-mono tabular-nums">
                        {formatRupiah(slip.totalPendapatan)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Total Potongan</span>
                      <span className="font-semibold text-amber-700 font-mono tabular-nums">
                        - {formatRupiah(slip.totalPotongan)}
                      </span>
                    </div>
                  </div>

                  <div className="text-[11px] text-slate-600 flex flex-wrap gap-3">
                    {slip.jenisSlip === 'thr' ? (
                      <>
                        <span>
                          Masa Kerja: <strong>{slip.masaKerjaBulan ?? 0}</strong> bln
                        </span>
                        <span>
                          Proporsi THR: <strong>{Math.round((slip.rasioThr ?? 0) * 100)}%</strong>
                        </span>
                      </>
                    ) : slip.jenisSlip === 'shu' ? (
                      <span>{slip.bobotShuDetail || slip.catatan}</span>
                    ) : (
                      <>
                        <span>
                          Hadir: <strong>{slip.totalHadir}</strong> hr
                        </span>
                        <span>
                          Telat: <strong>{slip.totalTerlambat}</strong>x ({slip.totalMenitTerlambat ?? 0} mnt)
                        </span>
                        <span>
                          Mangkir: <strong>{slip.totalMangkir ?? 0}</strong> hr
                        </span>
                        <span>
                          Cuti: <strong>{slip.totalCuti}</strong> hk
                        </span>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDownloadSlip(slip)}
                    className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Unduh Slip Resmi (PDF)</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: MASTER SK & GAJI */}
      {subTab === 'master' && canAudit && (
        <MasterSkGajiPanel
          profile={profile}
          isSimulating={isSimulating}
          onToast={onToast}
          onSaved={() => void loadData()}
        />
      )}

      {/* SUB-TAB 3: PAYROLL PERIODE (OTOMATIS + DRAFT EDIT + LOCK) */}
      {subTab === 'buat' && canManage && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5 text-xs">
          {editingDraftRun && (
            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-2 text-blue-900">
              <div>
                <strong>Mode Edit Draft:</strong> {editingDraftRun.judul} ({formatPeriodeTanggalLabel(editingDraftRun.periodeMulai, editingDraftRun.periodeSelesai, editingDraftRun.periodeBulan)})
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingDraftRun(null);
                  setDrafts([]);
                }}
                className="px-3 py-1 rounded-lg bg-white border border-blue-200 font-semibold cursor-pointer"
              >
                Keluar Mode Edit
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end border-b border-slate-100 pb-4">
            <div className="md:col-span-2 space-y-1">
              <label className="font-semibold text-slate-700 block">Pilih Bulan (Cepat)</label>
              <input
                type="month"
                disabled={Boolean(editingDraftRun)}
                value={quickMonth}
                onChange={(e) => handleQuickMonthChange(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 disabled:bg-slate-100"
              />
            </div>
            <div className="md:col-span-2 space-y-1">
              <label className="font-semibold text-slate-700 block">Periode Mulai</label>
              <input
                type="date"
                disabled={Boolean(editingDraftRun)}
                value={periodeMulai}
                onChange={(e) => setPeriodeMulai(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 font-mono disabled:bg-slate-100"
              />
            </div>
            <div className="md:col-span-2 space-y-1">
              <label className="font-semibold text-slate-700 block">Periode Selesai</label>
              <input
                type="date"
                disabled={Boolean(editingDraftRun)}
                value={periodeSelesai}
                onChange={(e) => setPeriodeSelesai(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 font-mono disabled:bg-slate-100"
              />
            </div>
            <div className="md:col-span-3 space-y-1">
              <label className="font-semibold text-slate-700 block">Judul Batch Payroll</label>
              <input
                type="text"
                value={batchJudul}
                onChange={(e) => setBatchJudul(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            {!editingDraftRun && (
              <div className="md:col-span-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePullPeriodDrafts()}
                  className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Calculator className="w-4 h-4 shrink-0" />
                  <span className="truncate">{busy ? 'Menghitung...' : 'Hitung Payroll Otomatis'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="text-[11px] text-slate-500 flex flex-wrap gap-4">
            <span>
              Standar Potongan Telat Global:{' '}
              <strong className="font-mono text-slate-800">
                {formatRupiah(payCfg.potonganTerlambatPerMenitDefault ?? 0)}/mnt
              </strong>
            </span>
            <span>
              Standar Potongan Mangkir Global:{' '}
              <strong className="font-mono text-slate-800">
                {formatRupiah(payCfg.potonganMangkirPerHariDefault ?? 0)}/hari
              </strong>
            </span>
          </div>

          {drafts.length === 0 ? (
            <div className="p-8 text-center text-slate-500 border border-dashed border-slate-200 rounded-xl">
              Tentukan rentang tanggal periode lalu klik <strong>Hitung Payroll Otomatis</strong> untuk menarik Gaji Pokok SK aktif, kehadiran/cuti/mangkir, keterlambatan per menit sesuai jadwal aktif, dan lembur disetujui (Hari Kerja vs Hari Libur).
            </div>
          ) : (
            <>
              {/* Ringkasan Batch Preview */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <span className="text-slate-500 block">Penerima Slip</span>
                  <span className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                    {draftSummary.jumlahPegawai} orang
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Total Pendapatan Kotor</span>
                  <span className="text-sm font-bold text-[#16A34A] font-mono tabular-nums">
                    {formatRupiah(draftSummary.totalPendapatan)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Total Potongan</span>
                  <span className="text-sm font-bold text-amber-700 font-mono tabular-nums">
                    {formatRupiah(draftSummary.totalPotongan)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Total Gaji Bersih</span>
                  <span className="text-sm font-bold text-[#0F2B5C] font-mono tabular-nums">
                    {formatRupiah(draftSummary.totalGajiBersih)}
                  </span>
                </div>
              </div>

              {/* Daftar Draft Pegawai */}
              <div className="space-y-2.5">
                {drafts.map((item) => {
                  const calc = calculatePaySlipTotals({
                    gajiPokok: item.gajiPokok,
                    komponenPendapatan: item.komponenPendapatan,
                    komponenPotongan: item.komponenPotongan,
                    upahLembur: item.upahLembur,
                  });
                  const isOpen = expandedDraftUid === item.uid;
                  return (
                    <div key={item.uid} className="border border-slate-200 rounded-xl overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setExpandedDraftUid(isOpen ? null : item.uid)}
                        className="w-full px-4 py-3 bg-slate-50/70 hover:bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <div>
                          <span className="font-bold text-slate-900">{item.nama}</span>
                          <span className="text-slate-500 ml-2">
                            {item.jabatan}
                            {item.nomorSkGaji ? ` · SK ${item.nomorSkGaji}` : ''}
                            {` · Hadir ${item.totalHadir}h · Cuti ${item.totalCuti}h · Mangkir ${item.totalMangkir ?? 0}h · Telat ${item.totalTerlambat}x (${item.totalMenitTerlambat ?? 0}m) · Lembur ${item.jamLembur}j`}
                          </span>
                          {item.skWarning && (
                            <span className="block text-[11px] text-amber-700 font-semibold mt-0.5">
                              {item.skWarning}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 font-mono tabular-nums">
                          {calc.defisitPotongan > 0 && (
                            <span className="text-red-600 font-semibold">
                              Defisit {formatRupiah(calc.defisitPotongan)}
                            </span>
                          )}
                          <span className="font-bold text-[#0F2B5C]">
                            Bersih: {formatRupiah(calc.gajiBersih)}
                          </span>
                        </div>
                      </button>

                      {isOpen && (
                        <div className="p-4 bg-white border-t border-slate-100 space-y-3">
                          {(item.jamLemburKerja !== undefined || item.jamLemburLibur !== undefined) && (
                            <div className="text-[11px] text-slate-600 bg-slate-50 px-3 py-2 rounded-lg flex flex-wrap gap-4">
                              <span>
                                Lembur Hari Kerja: <strong>{item.jamLemburKerja ?? 0} jam</strong> (
                                {formatRupiah(item.upahLemburKerja ?? 0)})
                              </span>
                              <span>
                                Lembur Hari Libur: <strong>{item.jamLemburLibur ?? 0} jam</strong> (
                                {formatRupiah(item.upahLemburLibur ?? 0)})
                              </span>
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="space-y-1">
                              <label className="font-semibold text-slate-700">Gaji Pokok (Rp)</label>
                              <input
                                type="number"
                                min={0}
                                value={item.gajiPokok}
                                onChange={(e) =>
                                  updateDraftItem(item.uid, (prev) => ({
                                    ...prev,
                                    gajiPokok: Math.max(0, Number(e.target.value) || 0),
                                  }))
                                }
                                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="font-semibold text-slate-700">
                                Total Upah Lembur ({item.jamLembur} jam)
                              </label>
                              <input
                                type="number"
                                min={0}
                                value={item.upahLembur}
                                onChange={(e) =>
                                  updateDraftItem(item.uid, (prev) => ({
                                    ...prev,
                                    upahLembur: Math.max(0, Number(e.target.value) || 0),
                                  }))
                                }
                                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="font-semibold text-slate-700">Catatan Slip</label>
                              <input
                                type="text"
                                value={item.catatan || ''}
                                onChange={(e) =>
                                  updateDraftItem(item.uid, (prev) => ({
                                    ...prev,
                                    catatan: e.target.value,
                                  }))
                                }
                                placeholder="Opsional"
                                className="w-full px-3 py-1.5 rounded-lg border border-slate-200"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-emerald-800">Tunjangan / Tambahan</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraftItem(item.uid, (prev) => ({
                                      ...prev,
                                      komponenPendapatan: [
                                        ...prev.komponenPendapatan,
                                        {
                                          kode: `BONUS_${prev.komponenPendapatan.length + 1}`,
                                          nama: 'Insentif / Tunjangan',
                                          nominal: 0,
                                        },
                                      ],
                                    }))
                                  }
                                  className="text-[11px] font-semibold text-[#0F2B5C] hover:underline cursor-pointer"
                                >
                                  + Tambah Baris
                                </button>
                              </div>
                              {item.komponenPendapatan.map((kp, idx) => (
                                <div key={`${kp.kode}_${idx}`} className="grid grid-cols-12 gap-1.5">
                                  <input
                                    type="text"
                                    value={kp.nama}
                                    onChange={(e) =>
                                      updateDraftItem(item.uid, (prev) => {
                                        const next = [...prev.komponenPendapatan];
                                        next[idx] = { ...kp, nama: e.target.value };
                                        return { ...prev, komponenPendapatan: next };
                                      })
                                    }
                                    className="col-span-7 px-2 py-1 rounded-lg border border-slate-200"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    value={kp.nominal}
                                    onChange={(e) =>
                                      updateDraftItem(item.uid, (prev) => {
                                        const next = [...prev.komponenPendapatan];
                                        next[idx] = {
                                          ...kp,
                                          nominal: Math.max(0, Number(e.target.value) || 0),
                                        };
                                        return { ...prev, komponenPendapatan: next };
                                      })
                                    }
                                    className="col-span-4 px-2 py-1 rounded-lg border border-slate-200 font-mono tabular-nums"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateDraftItem(item.uid, (prev) => ({
                                        ...prev,
                                        komponenPendapatan: prev.komponenPendapatan.filter(
                                          (_, i) => i !== idx
                                        ),
                                      }))
                                    }
                                    className="col-span-1 text-red-600 hover:bg-red-50 rounded cursor-pointer flex items-center justify-center"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>

                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-amber-800">Potongan</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraftItem(item.uid, (prev) => ({
                                      ...prev,
                                      komponenPotongan: [
                                        ...prev.komponenPotongan,
                                        {
                                          kode: `POT_TAMB_${prev.komponenPotongan.length + 1}`,
                                          nama: 'Potongan Tambahan',
                                          nominal: 0,
                                        },
                                      ],
                                    }))
                                  }
                                  className="text-[11px] font-semibold text-[#0F2B5C] hover:underline cursor-pointer"
                                >
                                  + Tambah Baris
                                </button>
                              </div>
                              {item.komponenPotongan.map((kp, idx) => (
                                <div key={`${kp.kode}_${idx}`} className="grid grid-cols-12 gap-1.5">
                                  <input
                                    type="text"
                                    value={kp.nama}
                                    onChange={(e) =>
                                      updateDraftItem(item.uid, (prev) => {
                                        const next = [...prev.komponenPotongan];
                                        next[idx] = { ...kp, nama: e.target.value };
                                        return { ...prev, komponenPotongan: next };
                                      })
                                    }
                                    className="col-span-7 px-2 py-1 rounded-lg border border-slate-200"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    value={kp.nominal}
                                    onChange={(e) =>
                                      updateDraftItem(item.uid, (prev) => {
                                        const next = [...prev.komponenPotongan];
                                        next[idx] = {
                                          ...kp,
                                          nominal: Math.max(0, Number(e.target.value) || 0),
                                        };
                                        return { ...prev, komponenPotongan: next };
                                      })
                                    }
                                    className="col-span-4 px-2 py-1 rounded-lg border border-slate-200 font-mono tabular-nums"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateDraftItem(item.uid, (prev) => ({
                                        ...prev,
                                        komponenPotongan: prev.komponenPotongan.filter(
                                          (_, i) => i !== idx
                                        ),
                                      }))
                                    }
                                    className="col-span-1 text-red-600 hover:bg-red-50 rounded cursor-pointer flex items-center justify-center"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Aksi Simpan Draft / Final Kunci / Ajukan Persetujuan */}
              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCreateOrSavePeriodBatch('draft')}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold cursor-pointer disabled:opacity-50"
                >
                  {editingDraftRun ? 'Simpan Perubahan Draft' : 'Simpan Sebagai Draft'}
                </button>

                {!editingDraftRun && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCreateOrSavePeriodBatch('menunggu')}
                    className="min-h-[42px] px-4 py-2 rounded-xl border border-[#0F2B5C] bg-white hover:bg-[#0F2B5C]/5 text-[#0F2B5C] font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                    <span>Ajukan Persetujuan</span>
                  </button>
                )}

                {!confirmFinalLock ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmFinalLock(true)}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Lock className="w-4 h-4" />
                    <span>Finalkan &amp; Kunci Permanen</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCreateOrSavePeriodBatch('final')}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
                    >
                      Ya, Kunci Snapshot Final
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmFinalLock(false)}
                      className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 4: THR & JASA SHU TAHUNAN */}
      {subTab === 'thr_shu' && canManage && (
        <div className="space-y-5 text-xs">
          {/* Switcher THR vs SHU */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Kalkulasi THR Otomatis &amp; Pembagian Jasa SHU Pegawai
              </h3>
              <p className="text-[11px] text-slate-500">
                Mendukung penyimpanan Draft, Persetujuan berjenjang, maupun Kunci Final Snapshot ke Profil pegawai.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setBonusMode('thr')}
                className={`min-h-[38px] px-4 py-2 rounded-xl font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  bonusMode === 'thr'
                    ? 'bg-[#0F2B5C] text-white'
                    : 'border border-slate-200 bg-white text-slate-700'
                }`}
              >
                <Gift className="w-4 h-4" />
                <span>THR Keagamaan</span>
              </button>
              <button
                type="button"
                onClick={() => setBonusMode('shu')}
                className={`min-h-[38px] px-4 py-2 rounded-xl font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  bonusMode === 'shu'
                    ? 'bg-[#0F2B5C] text-white'
                    : 'border border-slate-200 bg-white text-slate-700'
                }`}
              >
                <Award className="w-4 h-4" />
                <span>Jasa SHU Tahunan</span>
              </button>
            </div>
          </div>

          {bonusMode === 'thr' ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end border-b border-slate-100 pb-4">
                <div className="md:col-span-3 space-y-1">
                  <label className="font-semibold text-slate-700 block">Tanggal Patokan THR</label>
                  <input
                    type="date"
                    value={thrCutOff}
                    onChange={(e) => setThrCutOff(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                  />
                </div>
                <div className="md:col-span-4 space-y-1">
                  <label className="font-semibold text-slate-700 block">Judul Batch THR</label>
                  <input
                    type="text"
                    value={thrJudul}
                    onChange={(e) => setThrJudul(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
                <label className="md:col-span-3 flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={thrIncludeTunjangan}
                    onChange={(e) => setThrIncludeTunjangan(e.target.checked)}
                    className="accent-[#0F2B5C]"
                  />
                  <span>Sertakan Tunjangan Tetap</span>
                </label>
                <div className="md:col-span-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCalculateThr()}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Menghitung...' : 'Hitung THR'}
                  </button>
                </div>
              </div>

              {thrDrafts.length === 0 ? (
                <p className="py-6 text-center text-slate-500">
                  Klik <strong>Hitung THR</strong> untuk menghitung THR otomatis berdasarkan masa kerja (≥ 12 bln = 100%, 1–11 bln = proporsional X/12).
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                    <span>
                      Penerima: <strong>{thrDrafts.length} pegawai</strong>
                    </span>
                    <span className="font-bold text-[#0F2B5C] font-mono tabular-nums text-sm">
                      Total THR: {formatRupiah(thrTotalNominal)}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-[420px] overflow-y-auto">
                    {thrDrafts.map((item, idx) => (
                      <div key={item.uid} className="p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <div className="sm:col-span-5">
                          <p className="font-bold text-slate-900">{item.nama}</p>
                          <p className="text-[11px] text-slate-500">
                            {item.jabatan} · Masa kerja {item.masaKerjaBulan ?? 0} bln · Rasio{' '}
                            {Math.round((item.rasioThr ?? 0) * 100)}%
                          </p>
                        </div>
                        <div className="sm:col-span-4 text-[11px] text-slate-600">
                          {item.catatan}
                        </div>
                        <div className="sm:col-span-3">
                          <input
                            type="number"
                            min={0}
                            step={50000}
                            value={item.komponenPendapatan[0]?.nominal ?? 0}
                            onChange={(e) => {
                              const nextVal = Math.max(0, Number(e.target.value) || 0);
                              setThrDrafts((prev) =>
                                prev.map((d, i) =>
                                  i === idx
                                    ? {
                                        ...d,
                                        komponenPendapatan: [
                                          { ...(d.komponenPendapatan[0] || { kode: 'THR', nama: 'THR' }), nominal: nextVal },
                                        ],
                                      }
                                    : d
                                )
                              );
                            }}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-right font-semibold"
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap justify-end gap-3 pt-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveThrBatch('draft')}
                      className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white font-semibold cursor-pointer"
                    >
                      Simpan Draft THR
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveThrBatch('menunggu')}
                      className="min-h-[40px] px-4 py-2 rounded-xl border border-[#0F2B5C] text-[#0F2B5C] font-semibold cursor-pointer"
                    >
                      Ajukan Persetujuan
                    </button>
                    {!confirmFinalThr ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmFinalThr(true)}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-[#16A34A] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Lock className="w-4 h-4" /> Finalkan &amp; Kunci THR
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveThrBatch('final')}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer"
                      >
                        Konfirmasi Kunci Final THR
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            /* MODE SHU */
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-2 space-y-1">
                  <label className="font-semibold text-slate-700 block">Tahun Buku</label>
                  <input
                    type="number"
                    min={2020}
                    max={2100}
                    value={shuTahun}
                    onChange={(e) => {
                      const yr = Number(e.target.value) || 2026;
                      setShuTahun(yr);
                      setShuJudul(`Pembagian Jasa SHU Pegawai Tahun ${yr}`);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono tabular-nums"
                  />
                </div>
                <div className="md:col-span-4 space-y-1">
                  <label className="font-semibold text-slate-700 block">
                    Total Dana Jasa SHU Pegawai (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={500000}
                    value={shuTotalDana}
                    onChange={(e) => setShuTotalDana(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono tabular-nums font-semibold"
                  />
                </div>
                <div className="md:col-span-6 space-y-1">
                  <label className="font-semibold text-slate-700 block">Judul Batch Jasa SHU</label>
                  <input
                    type="text"
                    value={shuJudul}
                    onChange={(e) => setShuJudul(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              {/* Bobot Komposisi % */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Bobot Masa Kerja (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={shuBobotMasaKerja}
                    onChange={(e) => setShuBobotMasaKerja(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Bobot Jabatan (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={shuBobotJabatan}
                    onChange={(e) => setShuBobotJabatan(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700 block">Bobot Kehadiran (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={shuBobotKehadiran}
                    onChange={(e) => setShuBobotKehadiran(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono tabular-nums"
                  />
                </div>
                <div className="flex flex-col justify-end">
                  <span className="text-[11px] text-slate-500">Total Persentase Bobot</span>
                  <span
                    className={`text-sm font-bold font-mono tabular-nums ${
                      Math.abs(shuWeightSum - 100) < 0.01 ? 'text-[#16A34A]' : 'text-red-600'
                    }`}
                  >
                    {shuWeightSum}% {Math.abs(shuWeightSum - 100) < 0.01 ? '(Valid)' : '(Harus 100%)'}
                  </span>
                </div>
              </div>

              {/* Pengali Jabatan */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">Poin Bobot Per Jabatan</span>
                  <button
                    type="button"
                    disabled={busy || Math.abs(shuWeightSum - 100) > 0.01}
                    onClick={() => void handleCalculateShu()}
                    className="min-h-[38px] px-4 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {busy ? 'Menghitung...' : 'Hitung Pembagian Jasa SHU'}
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {jabatanList.map((j) => (
                    <div key={j.kode} className="p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-slate-700" title={j.nama}>
                        {j.nama}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        step={0.1}
                        value={shuBobotPerJabatan[j.kode] ?? 1.0}
                        onChange={(e) =>
                          setShuBobotPerJabatan({
                            ...shuBobotPerJabatan,
                            [j.kode]: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-16 px-2 py-1 rounded-lg border border-slate-200 font-mono tabular-nums text-right"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {shuResult && shuDrafts.length > 0 && (
                <>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-[420px] overflow-y-auto">
                    {shuResult.rows.map((r) => (
                      <div key={r.uid} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-bold text-slate-900">
                            {r.nama} <span className="font-normal text-slate-500">· {r.jabatan}</span>
                          </p>
                          <p className="text-[11px] text-slate-500">{r.detailRingkas}</p>
                        </div>
                        <span className="font-mono tabular-nums font-bold text-[#0F2B5C] text-sm">
                          {formatRupiah(r.nominalShu)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap justify-end gap-3 pt-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveShuBatch('draft')}
                      className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white font-semibold cursor-pointer"
                    >
                      Simpan Draft SHU
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveShuBatch('menunggu')}
                      className="min-h-[40px] px-4 py-2 rounded-xl border border-[#0F2B5C] text-[#0F2B5C] font-semibold cursor-pointer"
                    >
                      Ajukan Persetujuan
                    </button>
                    {!confirmFinalShu ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmFinalShu(true)}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-[#16A34A] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Lock className="w-4 h-4" /> Finalkan &amp; Kunci SHU
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveShuBatch('final')}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 text-white font-bold cursor-pointer"
                      >
                        Konfirmasi Kunci Final SHU
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 5: RIWAYAT & KUNCI PERIODE */}
      {subTab === 'riwayat' && canAudit && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start text-xs">
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <FolderKanban className="w-4 h-4 text-[#0F2B5C]" />
              <h3 className="text-sm font-bold text-slate-900">Daftar Batch Payroll</h3>
            </div>
            {runs.length === 0 ? (
              <p className="text-slate-500 py-6 text-center">Belum ada batch penggajian.</p>
            ) : (
              <div className="space-y-2.5 max-h-[540px] overflow-y-auto">
                {runs.map((run) => {
                  const active = run.id === selectedRunId;
                  const locked = Boolean(run.isLocked || run.status === 'disetujui');
                  return (
                    <div
                      key={run.id}
                      onClick={() => setSelectedRunId(run.id)}
                      className={`p-3.5 rounded-xl border transition cursor-pointer space-y-2 ${
                        active
                          ? 'border-[#0F2B5C] bg-[#0F2B5C]/5'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-slate-900">{run.judul}</p>
                          <p className="text-[11px] text-slate-500">
                            {jenisLabel(run.jenisBatch)} ·{' '}
                            {formatPeriodeTanggalLabel(
                              run.periodeMulai,
                              run.periodeSelesai,
                              run.periodeBulan
                            )}{' '}
                            · {run.jumlahPegawai} penerima
                          </p>
                        </div>
                        <span className={`text-[10px] shrink-0 ${statusTextClass(run.status, locked)}`}>
                          {statusDisplayLabel(run.status, locked)}
                        </span>
                      </div>

                      <div className="font-mono tabular-nums font-semibold text-[#0F2B5C]">
                        Total Bersih: {formatRupiah(run.totalGajiBersih)}
                      </div>

                      {run.status === 'draft' && !locked && canManage && (
                        <div className="flex flex-wrap gap-1.5 pt-1" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleLoadDraftIntoEditor(run)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>

                          {confirmLockRunId === run.id ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleFinalizeExistingDraft(run)}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white font-bold cursor-pointer"
                            >
                              Konfirmasi Kunci
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmLockRunId(run.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#16A34A] text-white font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Lock className="w-3 h-3" /> Kunci Final
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSubmitExistingDraft(run)}
                            className="px-2.5 py-1.5 rounded-lg border border-[#0F2B5C] text-[#0F2B5C] font-semibold cursor-pointer"
                          >
                            Ajukan
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCancelExistingDraft(run)}
                            className="px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
                          >
                            Batalkan
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
            <div className="border-b border-slate-100 pb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {selectedRun ? selectedRun.judul : 'Pilih Batch Payroll'}
                </h3>
                {selectedRun && (
                  <p className="text-[11px] text-slate-500">
                    Status:{' '}
                    <strong>{statusDisplayLabel(selectedRun.status, selectedRun.isLocked)}</strong> ·{' '}
                    {slipsInSelectedRun.length} slip
                    {selectedRun.lockedByNama ? ` · Dikunci oleh ${selectedRun.lockedByNama}` : ''}
                  </p>
                )}
              </div>
              {selectedRun && (selectedRun.isLocked || selectedRun.status === 'disetujui') && (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                  <Lock className="w-4 h-4" /> Snapshot Permanen (Tidak Dapat Diubah)
                </span>
              )}
            </div>

            {slipsInSelectedRun.length === 0 ? (
              <p className="text-slate-500 py-8 text-center">
                Pilih batch di sebelah kiri untuk melihat rincian slip gaji per pegawai.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl max-h-[500px] overflow-y-auto">
                {slipsInSelectedRun.map((slip) => (
                  <div key={slip.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-bold text-slate-900">{slip.nama}</p>
                      <p className="text-[11px] text-slate-500">
                        {slip.jabatan} · Pokok {formatRupiah(slip.gajiPokok)} · Tambahan/Lembur{' '}
                        {formatRupiah(
                          slip.upahLembur +
                            slip.komponenPendapatan.reduce((a, b) => a + b.nominal, 0)
                        )}{' '}
                        · Potongan {formatRupiah(slip.totalPotongan)}
                      </p>
                      {slip.bobotShuDetail && (
                        <p className="text-[11px] text-slate-500">{slip.bobotShuDetail}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono tabular-nums font-bold text-[#0F2B5C]">
                        {formatRupiah(slip.gajiBersih)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDownloadSlip(slip)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> PDF
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Catatan Kepatuhan Pajak/BPJS */}
      <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
        <p>
          <strong>Catatan Snapshot &amp; Kepatuhan:</strong> Slip yang sudah berstatus Final (Terkunci) tersimpan sebagai arsip permanen dan langsung tampil di menu Profil masing-masing pegawai.
        </p>
      </div>
    </div>
  );
};
