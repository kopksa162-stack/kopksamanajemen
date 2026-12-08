import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BLUEPRINT_LIMITS,
  DEFAULT_JAM_KERJA,
  getIsoDateWita,
  sanitizeId,
  sanitizeStr,
  type AbsensiRecord,
  type CombinedUserRow,
  type JamKerjaConfig,
  type UserProfile,
} from '../types';
import {
  DEFAULT_APPROVAL_CONFIG,
  DEFAULT_PAY_COMPONENTS,
  type ApprovalConfig,
  type EmployeeSalaryDoc,
  type LeaveDoc,
  type OvertimeDoc,
  type PayComponentsConfig,
  type PayLineItem,
  type PayrollBatchJenis,
  type PayrollRunDoc,
  type PaySlipDoc,
} from '../types/kepegawaian';
import { createInitialSlotData, resolveRoute } from '../utils/approvalEngine';
import {
  aggregateAttendanceStatsForRange,
  calculatePaySlipTotals,
  formatPeriodeBulanLabel,
  formatPeriodeTanggalLabel,
  getDefaultMonthBounds,
  summarizeOvertimeSplitForRange,
  summarizePayrollRun,
} from '../utils/payrollCalculator';
import {
  calculateAnnualAttendanceRateForYear,
  calculateShuDistribution,
  calculateThrForEmployee,
  type ShuDistributionResult,
  type ShuEmployeeInput,
} from '../utils/thrShuCalculator';
import { fetchEmployeeScheduleExceptions } from './firestoreService';
import { createInAppNotification, fetchHolidays, readConfigDoc } from './kepegawaianService';

const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const PERIODE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function sanitizeLineItems(items: PayLineItem[]): PayLineItem[] {
  return items
    .slice(0, 25)
    .map((item, idx) => ({
      kode: sanitizeId(item.kode, `KOMP_${idx + 1}`).slice(0, 40),
      nama: sanitizeStr(item.nama, 80, `Komponen ${idx + 1}`),
      nominal: Math.max(0, Math.round(Number(item.nominal) || 0)),
    }));
}

async function logPayrollAudit(
  aktor: UserProfile,
  aksi: string,
  target: string,
  detail: string
): Promise<void> {
  const logId = genId('PAYL');
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      aktorUid: aktor.uid,
      aktorNama: sanitizeStr(aktor.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Pengguna KSA'),
      aksi: sanitizeStr(aksi, 80),
      target: sanitizeStr(target, 100),
      detail: sanitizeStr(detail, BLUEPRINT_LIMITS.AUDIT_DETAIL_MAX),
      timestamp: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${logId}`);
  }
}

export function canManagePayroll(actor: UserProfile): boolean {
  if (actor.role === 'Admin') return true;
  if (actor.role === 'Pengurus') {
    const jab = actor.jabatanKode || '';
    return jab === 'ketua' || jab === 'bendahara';
  }
  return false;
}

export function canAuditOrViewAllPayroll(actor: UserProfile): boolean {
  return canManagePayroll(actor) || actor.role === 'Pengawas';
}

export async function fetchPayrollEligibleUsers(actor: UserProfile): Promise<UserProfile[]> {
  if (!canAuditOrViewAllPayroll(actor)) return [];
  try {
    const q =
      actor.role === 'Admin' || actor.role === 'Pengawas'
        ? query(collection(db, 'users'), limit(200))
        : query(
            collection(db, 'users'),
            where('role', 'in', ['Pegawai', 'Pengurus']),
            limit(200)
          );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as UserProfile)
      .filter((u) => u.aktif && (u.role === 'Pegawai' || u.role === 'Pengurus'))
      .sort((a, b) => a.nama.localeCompare(b.nama));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function fetchEmployeeSalaries(actor: UserProfile): Promise<EmployeeSalaryDoc[]> {
  try {
    if (canAuditOrViewAllPayroll(actor)) {
      const snap = await getDocs(query(collection(db, 'employeeSalaries'), limit(200)));
      return snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<EmployeeSalaryDoc, 'id'>) }))
        .sort((a, b) => a.nama.localeCompare(b.nama));
    }
    const ownSnap = await getDoc(doc(db, 'employeeSalaries', actor.uid));
    if (!ownSnap.exists()) return [];
    return [{ id: ownSnap.id, ...(ownSnap.data() as Omit<EmployeeSalaryDoc, 'id'>) }];
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'employeeSalaries');
  }
}

export async function fetchMyEmployeeSalary(uid: string): Promise<EmployeeSalaryDoc | null> {
  try {
    const ownSnap = await getDoc(doc(db, 'employeeSalaries', uid));
    if (!ownSnap.exists()) return null;
    return { id: ownSnap.id, ...(ownSnap.data() as Omit<EmployeeSalaryDoc, 'id'>) };
  } catch {
    return null;
  }
}

export async function saveEmployeeSalary(
  actor: UserProfile,
  params: {
    targetUser: UserProfile;
    gajiPokok: number;
    tunjanganTetap: PayLineItem[];
    potonganTetap: PayLineItem[];
    nomorSkGaji?: string;
    skDocumentId?: string;
    tanggalEfektif?: string;
    tarifLemburHariKerja?: number;
    tarifLemburHariLibur?: number;
    potonganTerlambatPerMenit?: number;
    potonganMangkirPerHari?: number;
    catatan?: string;
  }
): Promise<EmployeeSalaryDoc> {
  if (!canManagePayroll(actor)) {
    throw new Error('Hanya Bendahara, Ketua Pengurus, atau Admin yang dapat mengatur master SK & gaji.');
  }

  const gajiPokok = Math.max(0, Math.round(Number(params.gajiPokok) || 0));
  const tunjanganTetap = sanitizeLineItems(params.tunjanganTetap);
  const potonganTetap = sanitizeLineItems(params.potonganTetap);
  const cleanJabatanKode =
    (params.targetUser.jabatanKode || 'pegawai')
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_') || 'pegawai';

  if (params.tanggalEfektif && !ISO_DATE_RE.test(params.tanggalEfektif)) {
    throw new Error('Format tanggal efektif SK gaji wajib YYYY-MM-DD.');
  }

  const payload: Record<string, unknown> = {
    uid: params.targetUser.uid,
    nama: sanitizeStr(params.targetUser.nama, 100, 'Pegawai KSA'),
    nip: sanitizeStr(params.targetUser.nip, 40, '-'),
    role: params.targetUser.role,
    jabatan: sanitizeStr(params.targetUser.jabatan, 80, 'Staf'),
    jabatanKode: cleanJabatanKode.slice(0, 40),
    gajiPokok,
    tunjanganTetap,
    potonganTetap,
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  };

  const cleanNomorSk = sanitizeStr(params.nomorSkGaji, 80);
  if (cleanNomorSk) {
    payload.nomorSkGaji = cleanNomorSk;
  }
  if (params.skDocumentId && params.skDocumentId.trim()) {
    payload.skDocumentId = sanitizeId(params.skDocumentId.trim(), 'SK');
  }
  if (params.tanggalEfektif) {
    payload.tanggalEfektif = params.tanggalEfektif;
  }
  if (
    params.tarifLemburHariKerja !== undefined &&
    Number.isFinite(params.tarifLemburHariKerja)
  ) {
    payload.tarifLemburHariKerja = Math.max(
      0,
      Math.min(10000000, Math.round(params.tarifLemburHariKerja))
    );
  }
  if (
    params.tarifLemburHariLibur !== undefined &&
    Number.isFinite(params.tarifLemburHariLibur)
  ) {
    payload.tarifLemburHariLibur = Math.max(
      0,
      Math.min(10000000, Math.round(params.tarifLemburHariLibur))
    );
  }
  if (
    params.potonganTerlambatPerMenit !== undefined &&
    Number.isFinite(params.potonganTerlambatPerMenit)
  ) {
    payload.potonganTerlambatPerMenit = Math.max(
      0,
      Math.min(1000000, Math.round(params.potonganTerlambatPerMenit))
    );
  }
  if (
    params.potonganMangkirPerHari !== undefined &&
    Number.isFinite(params.potonganMangkirPerHari)
  ) {
    payload.potonganMangkirPerHari = Math.max(
      0,
      Math.min(50000000, Math.round(params.potonganMangkirPerHari))
    );
  }

  const cleanCatatan = sanitizeStr(params.catatan, 250);
  if (cleanCatatan) {
    payload.catatan = cleanCatatan;
  }

  try {
    await setDoc(doc(db, 'employeeSalaries', params.targetUser.uid), payload);
    await logPayrollAudit(
      actor,
      'SIMPAN_MASTER_GAJI',
      params.targetUser.uid,
      `Master SK Gaji ${params.targetUser.nama}${cleanNomorSk ? ` (${cleanNomorSk})` : ''}: Gaji Pokok Rp ${gajiPokok.toLocaleString('id-ID')}, ${tunjanganTetap.length} tunjangan, ${potonganTetap.length} potongan.`
    );
    return { id: params.targetUser.uid, ...payload } as unknown as EmployeeSalaryDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `employeeSalaries/${params.targetUser.uid}`);
  }
}

export async function fetchPayrollRuns(actor: UserProfile, maxRows = 80): Promise<PayrollRunDoc[]> {
  if (actor.role === 'Pegawai') return [];
  try {
    const snap = await getDocs(query(collection(db, 'payrollRuns'), limit(maxRows)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PayrollRunDoc, 'id'>) }))
      .sort((a, b) => {
        const tCmp = (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0);
        return tCmp !== 0 ? tCmp : b.periodeBulan.localeCompare(a.periodeBulan);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'payrollRuns');
  }
}

export async function fetchPaySlipsForActor(actor: UserProfile, maxRows = 300): Promise<PaySlipDoc[]> {
  try {
    const q = canAuditOrViewAllPayroll(actor)
      ? query(collection(db, 'paySlips'), limit(maxRows))
      : query(
          collection(db, 'paySlips'),
          where('uid', '==', actor.uid),
          where('status', '==', 'terbit'),
          limit(100)
        );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PaySlipDoc, 'id'>) }))
      .sort((a, b) => {
        const pCmp = (b.periodeSelesai || b.periodeBulan).localeCompare(
          a.periodeSelesai || a.periodeBulan
        );
        if (pCmp !== 0) return pCmp;
        const cCmp = (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0);
        return cCmp !== 0 ? cCmp : a.nama.localeCompare(b.nama);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'paySlips');
  }
}

export async function fetchMyPublishedPaySlips(uid: string, maxRows = 100): Promise<PaySlipDoc[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'paySlips'),
        where('uid', '==', uid),
        where('status', '==', 'terbit'),
        limit(maxRows)
      )
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PaySlipDoc, 'id'>) }))
      .sort((a, b) => {
        const pCmp = (b.periodeSelesai || b.periodeBulan).localeCompare(
          a.periodeSelesai || a.periodeBulan
        );
        return pCmp !== 0 ? pCmp : (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'paySlips');
  }
}

export async function fetchPaySlipsByRunId(actor: UserProfile, runId: string): Promise<PaySlipDoc[]> {
  if (!canAuditOrViewAllPayroll(actor)) return [];
  try {
    const snap = await getDocs(
      query(collection(db, 'paySlips'), where('runId', '==', runId), limit(100))
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PaySlipDoc, 'id'>) }))
      .sort((a, b) => a.nama.localeCompare(b.nama));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'paySlips');
  }
}

export interface DraftPaySlipInput {
  slipId?: string;
  uid: string;
  nama: string;
  nip: string;
  role: 'Pengurus' | 'Pegawai';
  jabatan: string;
  jenisSlip?: PayrollBatchJenis;
  periodeMulai?: string;
  periodeSelesai?: string;
  nomorSkGaji?: string;
  tanggalEfektifSk?: string;
  gajiPokok: number;
  komponenPendapatan: PayLineItem[];
  komponenPotongan: PayLineItem[];
  jamLembur: number;
  upahLembur: number;
  jamLemburKerja?: number;
  upahLemburKerja?: number;
  jamLemburLibur?: number;
  upahLemburLibur?: number;
  totalHadir: number;
  totalTerlambat: number;
  totalMenitTerlambat?: number;
  totalMangkir?: number;
  totalCuti: number;
  totalLupaAbsen: number;
  masaKerjaBulan?: number;
  rasioThr?: number;
  bobotShuDetail?: string;
  catatan?: string;
  skWarning?: string;
}

/**
 * Mengambil seluruh bahan hitung penggajian per rentang tanggal:
 * - SK Gaji Pokok aktif (memeriksa tanggalEfektif <= periodeSelesai)
 * - Hadir, cuti, mangkir, menit keterlambatan (mengikuti prioritas jadwal aktif)
 * - Potongan keterlambatan & mangkir sesuai aturan pegawai atau default
 * - Lembur disetujui (dipisah Hari Kerja vs Hari Libur & mengutamakan tarif lembur SK)
 */
export async function generateMonthlyPayrollDrafts(
  actor: UserProfile,
  periodeOrRange: string | { periodeMulai: string; periodeSelesai: string }
): Promise<DraftPaySlipInput[]> {
  if (!canManagePayroll(actor)) {
    throw new Error('Anda tidak memiliki izin membuat draft penggajian.');
  }

  let periodeMulai: string;
  let periodeSelesai: string;
  if (typeof periodeOrRange === 'string') {
    if (!PERIODE_RE.test(periodeOrRange)) {
      throw new Error('Format periode bulan wajib YYYY-MM.');
    }
    const bounds = getDefaultMonthBounds(periodeOrRange);
    periodeMulai = bounds.periodeMulai;
    periodeSelesai = bounds.periodeSelesai;
  } else {
    periodeMulai = periodeOrRange.periodeMulai;
    periodeSelesai = periodeOrRange.periodeSelesai;
    if (!ISO_DATE_RE.test(periodeMulai) || !ISO_DATE_RE.test(periodeSelesai)) {
      throw new Error('Format tanggal periode mulai dan selesai wajib YYYY-MM-DD.');
    }
    if (periodeMulai > periodeSelesai) {
      throw new Error('Tanggal mulai periode harus lebih awal atau sama dengan tanggal selesai.');
    }
    const daySpan =
      Math.round(
        (Date.parse(`${periodeSelesai}T00:00:00Z`) - Date.parse(`${periodeMulai}T00:00:00Z`)) /
          86400000
      ) + 1;
    if (daySpan > 45) {
      throw new Error('Rentang periode penggajian reguler maksimal 45 hari.');
    }
  }

  const todayIso = getIsoDateWita();

  try {
    const absensiQuery =
      actor.role === 'Admin'
        ? query(collection(db, 'absensi'), limit(1500))
        : query(
            collection(db, 'absensi'),
            where('role', 'in', ['Pegawai', 'Pengurus']),
            limit(1500)
          );

    const [
      users,
      salaries,
      payCfg,
      absSnap,
      leavesSnap,
      otSnap,
      jamSnap,
      holidays,
      employeeExceptions,
    ] = await Promise.all([
      fetchPayrollEligibleUsers(actor),
      fetchEmployeeSalaries(actor),
      readConfigDoc<PayComponentsConfig>('payComponents', DEFAULT_PAY_COMPONENTS),
      getDocs(absensiQuery),
      getDocs(query(collection(db, 'leaves'), where('status', '==', 'disetujui'), limit(400))),
      getDocs(query(collection(db, 'overtimeRequests'), where('status', '==', 'disetujui'), limit(500))),
      getDoc(doc(db, 'jam_kerja', 'JAM-001')),
      fetchHolidays().catch(() => []),
      fetchEmployeeScheduleExceptions().catch(() => []),
    ]);

    const jamKerja: JamKerjaConfig = jamSnap.exists()
      ? { id: jamSnap.id, ...(jamSnap.data() as Omit<JamKerjaConfig, 'id'>) }
      : { ...DEFAULT_JAM_KERJA };
    const holidaysSet = new Set(holidays.map((h) => h.tanggal));

    const salaryMap = new Map(salaries.map((s) => [s.uid, s]));
    const absensiRecords = absSnap.docs.map((d) => d.data() as AbsensiRecord);
    const approvedLeaves = leavesSnap.docs.map((d) => d.data() as LeaveDoc);
    const approvedOvertimes = otSnap.docs.map((d) => d.data() as OvertimeDoc);
    const activeDefaultComponents = (payCfg.komponen || []).filter((k) => k.aktif);

    return users.map((u) => {
      const master = salaryMap.get(u.uid);
      const isSkActiveForPeriod =
        Boolean(master) && (!master?.tanggalEfektif || master.tanggalEfektif <= periodeSelesai);

      const gajiPokok = isSkActiveForPeriod ? master!.gajiPokok : 0;

      const komponenPendapatan: PayLineItem[] =
        isSkActiveForPeriod && master?.tunjanganTetap?.length
          ? master.tunjanganTetap.map((t) => ({ ...t }))
          : activeDefaultComponents
              .filter((k) => k.jenis === 'pendapatan')
              .map((k) => ({ kode: k.kode, nama: k.nama, nominal: k.nominalDefault }));

      const komponenPotongan: PayLineItem[] =
        isSkActiveForPeriod && master?.potonganTetap?.length
          ? master.potonganTetap.map((p) => ({ ...p }))
          : activeDefaultComponents
              .filter((k) => k.jenis === 'potongan')
              .map((k) => ({ kode: k.kode, nama: k.nama, nominal: k.nominalDefault }));

      const otSummary = summarizeOvertimeSplitForRange({
        overtimes: approvedOvertimes,
        uid: u.uid,
        periodeMulai,
        periodeSelesai,
        skTarifHariKerja: isSkActiveForPeriod ? master?.tarifLemburHariKerja : undefined,
        skTarifHariLibur: isSkActiveForPeriod ? master?.tarifLemburHariLibur : undefined,
      });

      const stats = aggregateAttendanceStatsForRange({
        uid: u.uid,
        periodeMulai,
        periodeSelesai,
        todayIso,
        tglMasuk: u.tglMasuk,
        absensiRecords,
        approvedLeaves,
        jamKerja,
        holidaysSet,
        employeeExceptions,
      });

      const latePenaltyRate =
        master?.potonganTerlambatPerMenit !== undefined
          ? master.potonganTerlambatPerMenit
          : payCfg.potonganTerlambatPerMenitDefault ?? 0;
      const absentPenaltyRate =
        master?.potonganMangkirPerHari !== undefined
          ? master.potonganMangkirPerHari
          : payCfg.potonganMangkirPerHariDefault ?? 0;

      const latePenaltyNominal = Math.round(stats.totalMenitTerlambat * Math.max(0, latePenaltyRate));
      const absentPenaltyNominal = Math.round(stats.totalMangkir * Math.max(0, absentPenaltyRate));

      if (latePenaltyNominal > 0) {
        komponenPotongan.push({
          kode: 'POT_TERLAMBAT',
          nama: `Potongan Terlambat (${stats.totalMenitTerlambat} mnt)`,
          nominal: latePenaltyNominal,
        });
      }
      if (absentPenaltyNominal > 0) {
        komponenPotongan.push({
          kode: 'POT_MANGKIR',
          nama: `Potongan Mangkir (${stats.totalMangkir} hari)`,
          nominal: absentPenaltyNominal,
        });
      }

      let skWarning: string | undefined;
      if (!master) {
        skWarning = 'Master SK & Gaji belum diatur.';
      } else if (!isSkActiveForPeriod && master.tanggalEfektif) {
        skWarning = `SK berlaku efektif per ${master.tanggalEfektif} (sesudah periode selesai).`;
      }

      return {
        uid: u.uid,
        nama: sanitizeStr(u.nama, 100, 'Pegawai KSA'),
        nip: sanitizeStr(u.nip, 40, '-'),
        role: u.role === 'Pengurus' ? 'Pengurus' : 'Pegawai',
        jabatan: sanitizeStr(u.jabatan, 80, 'Staf'),
        jenisSlip: 'bulanan',
        periodeMulai,
        periodeSelesai,
        nomorSkGaji: isSkActiveForPeriod ? master?.nomorSkGaji : undefined,
        tanggalEfektifSk: isSkActiveForPeriod ? master?.tanggalEfektif : undefined,
        gajiPokok,
        komponenPendapatan,
        komponenPotongan,
        jamLembur: otSummary.totalJamDisetujui,
        upahLembur: otSummary.totalUpahDisetujui,
        jamLemburKerja: otSummary.jamLemburKerja,
        upahLemburKerja: otSummary.upahLemburKerja,
        jamLemburLibur: otSummary.jamLemburLibur,
        upahLemburLibur: otSummary.upahLemburLibur,
        totalHadir: stats.totalHadir,
        totalTerlambat: stats.totalTerlambat,
        totalMenitTerlambat: stats.totalMenitTerlambat,
        totalMangkir: stats.totalMangkir,
        totalCuti: stats.totalCuti,
        totalLupaAbsen: stats.totalLupaAbsen,
        catatan: '',
        skWarning,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'paySlips/draft');
  }
}

/**
 * Menghitung draft THR otomatis berdasarkan masa kerja pegawai pada tanggal patokan (cut-off).
 */
export async function generateThrDrafts(
  actor: UserProfile,
  params: {
    tanggalCutOff: string;
    includeTunjanganTetap: boolean;
  }
): Promise<DraftPaySlipInput[]> {
  if (!canManagePayroll(actor)) {
    throw new Error('Anda tidak memiliki izin menghitung draft THR.');
  }
  if (!ISO_DATE_RE.test(params.tanggalCutOff)) {
    throw new Error('Format tanggal patokan THR wajib YYYY-MM-DD.');
  }

  try {
    const [users, salaries, payCfg] = await Promise.all([
      fetchPayrollEligibleUsers(actor),
      fetchEmployeeSalaries(actor),
      readConfigDoc<PayComponentsConfig>('payComponents', DEFAULT_PAY_COMPONENTS),
    ]);

    const salaryMap = new Map(salaries.map((s) => [s.uid, s]));
    const activeDefaultPendapatan = (payCfg.komponen || [])
      .filter((k) => k.aktif && k.jenis === 'pendapatan')
      .map((k) => ({ kode: k.kode, nama: k.nama, nominal: k.nominalDefault }));

    return users.map((u) => {
      const master = salaryMap.get(u.uid);
      const isSkActive =
        Boolean(master) && (!master?.tanggalEfektif || master.tanggalEfektif <= params.tanggalCutOff);
      const baseSalary = isSkActive ? master!.gajiPokok : 0;
      const fixedAllowances =
        isSkActive && master?.tunjanganTetap?.length ? master.tunjanganTetap : activeDefaultPendapatan;

      const thr = calculateThrForEmployee({
        gajiPokok: baseSalary,
        tunjanganTetap: fixedAllowances,
        includeTunjanganTetap: params.includeTunjanganTetap,
        tglMasuk: u.tglMasuk,
        tanggalCutOff: params.tanggalCutOff,
      });

      return {
        uid: u.uid,
        nama: sanitizeStr(u.nama, 100, 'Pegawai KSA'),
        nip: sanitizeStr(u.nip, 40, '-'),
        role: u.role === 'Pengurus' ? 'Pengurus' : 'Pegawai',
        jabatan: sanitizeStr(u.jabatan, 80, 'Staf'),
        jenisSlip: 'thr',
        periodeMulai: params.tanggalCutOff,
        periodeSelesai: params.tanggalCutOff,
        nomorSkGaji: isSkActive ? master?.nomorSkGaji : undefined,
        tanggalEfektifSk: isSkActive ? master?.tanggalEfektif : undefined,
        gajiPokok: 0,
        komponenPendapatan: [
          {
            kode: 'THR',
            nama:
              thr.statusKelayakan === 'penuh'
                ? 'Tunjangan Hari Raya (100%)'
                : thr.statusKelayakan === 'proporsional'
                ? `Tunjangan Hari Raya (${thr.masaKerjaBulan}/12)`
                : 'Tunjangan Hari Raya (< 1 bln)',
            nominal: thr.nominalThr,
          },
        ],
        komponenPotongan: [],
        jamLembur: 0,
        upahLembur: 0,
        totalHadir: 0,
        totalTerlambat: 0,
        totalMenitTerlambat: 0,
        totalMangkir: 0,
        totalCuti: 0,
        totalLupaAbsen: 0,
        masaKerjaBulan: thr.masaKerjaBulan,
        rasioThr: thr.rasioThr,
        catatan: thr.keterangan,
        skWarning: !master
          ? 'Master SK & Gaji belum diatur.'
          : !isSkActive
          ? `SK berlaku efektif per ${master.tanggalEfektif}.`
          : undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'paySlips/thrDraft');
  }
}

/**
 * Menghitung distribusi Jasa SHU tahunan pegawai berdasarkan bobot masa kerja, jabatan, dan kehadiran tahunan.
 */
export async function generateShuDrafts(
  actor: UserProfile,
  params: {
    tahunBuku: number;
    totalDanaShuPegawai: number;
    bobotMasaKerjaPersen: number;
    bobotJabatanPersen: number;
    bobotKehadiranPersen: number;
    bobotPerJabatan: Record<string, number>;
  }
): Promise<{ distribution: ShuDistributionResult; drafts: DraftPaySlipInput[] }> {
  if (!canManagePayroll(actor)) {
    throw new Error('Anda tidak memiliki izin menghitung pembagian Jasa SHU.');
  }

  const todayIso = getIsoDateWita();

  try {
    const absensiQuery =
      actor.role === 'Admin'
        ? query(collection(db, 'absensi'), limit(2000))
        : query(
            collection(db, 'absensi'),
            where('role', 'in', ['Pegawai', 'Pengurus']),
            limit(2000)
          );

    const [users, salaries, absSnap, leavesSnap, jamSnap, holidays, employeeExceptions] =
      await Promise.all([
        fetchPayrollEligibleUsers(actor),
        fetchEmployeeSalaries(actor),
        getDocs(absensiQuery),
        getDocs(query(collection(db, 'leaves'), where('status', '==', 'disetujui'), limit(500))),
        getDoc(doc(db, 'jam_kerja', 'JAM-001')),
        fetchHolidays().catch(() => []),
        fetchEmployeeScheduleExceptions().catch(() => []),
      ]);

    const jamKerja: JamKerjaConfig = jamSnap.exists()
      ? { id: jamSnap.id, ...(jamSnap.data() as Omit<JamKerjaConfig, 'id'>) }
      : { ...DEFAULT_JAM_KERJA };
    const holidaysSet = new Set(holidays.map((h) => h.tanggal));
    const salaryMap = new Map(salaries.map((s) => [s.uid, s]));
    const absensiRecords = absSnap.docs.map((d) => d.data() as AbsensiRecord);
    const approvedLeaves = leavesSnap.docs.map((d) => d.data() as LeaveDoc);

    const shuInputs: ShuEmployeeInput[] = users.map((u) => {
      const rate = calculateAnnualAttendanceRateForYear({
        uid: u.uid,
        tahunBuku: params.tahunBuku,
        todayIso,
        tglMasuk: u.tglMasuk,
        absensiRecords,
        approvedLeaves,
        jamKerja,
        holidaysSet,
        employeeExceptions,
      });

      return {
        uid: u.uid,
        nama: sanitizeStr(u.nama, 100, 'Pegawai KSA'),
        nip: sanitizeStr(u.nip, 40, '-'),
        role: u.role === 'Pengurus' ? 'Pengurus' : 'Pegawai',
        jabatan: sanitizeStr(u.jabatan, 80, 'Staf'),
        jabatanKode: u.jabatanKode || 'pegawai',
        tglMasuk: u.tglMasuk,
        tingkatKehadiran: rate.tingkatKehadiran,
        hariHadir: rate.hariHadir,
        hariKerjaEfektif: rate.hariKerjaEfektif,
      };
    });

    const distribution = calculateShuDistribution({
      tahunBuku: params.tahunBuku,
      totalDanaShuPegawai: params.totalDanaShuPegawai,
      bobotMasaKerjaPersen: params.bobotMasaKerjaPersen,
      bobotJabatanPersen: params.bobotJabatanPersen,
      bobotKehadiranPersen: params.bobotKehadiranPersen,
      bobotPerJabatan: params.bobotPerJabatan,
      employees: shuInputs,
    });

    if (!distribution.valid) {
      throw new Error(distribution.error || 'Perhitungan distribusi Jasa SHU tidak valid.');
    }

    const startYear = `${params.tahunBuku}-01-01`;
    const endYear = `${params.tahunBuku}-12-31`;

    const drafts: DraftPaySlipInput[] = distribution.rows.map((row) => {
      const master = salaryMap.get(row.uid);
      return {
        uid: row.uid,
        nama: row.nama,
        nip: row.nip,
        role: row.role,
        jabatan: row.jabatan,
        jenisSlip: 'shu',
        periodeMulai: startYear,
        periodeSelesai: endYear,
        nomorSkGaji: master?.nomorSkGaji,
        tanggalEfektifSk: master?.tanggalEfektif,
        gajiPokok: 0,
        komponenPendapatan: [
          {
            kode: 'JASA_SHU',
            nama: `Pembagian Jasa SHU Tahun Buku ${params.tahunBuku}`,
            nominal: row.nominalShu,
          },
        ],
        komponenPotongan: [],
        jamLembur: 0,
        upahLembur: 0,
        totalHadir: Math.min(366, row.hariHadir),
        totalTerlambat: 0,
        totalMenitTerlambat: 0,
        totalMangkir: 0,
        totalCuti: 0,
        totalLupaAbsen: 0,
        masaKerjaBulan: row.masaKerjaBulan,
        bobotShuDetail: sanitizeStr(row.detailRingkas, 250),
        catatan: `Kehadiran tahunan ${Math.round(row.tingkatKehadiran * 100)}% (${row.hariHadir}/${row.hariKerjaEfektif} hk)`,
      };
    });

    return { distribution, drafts };
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.LIST, 'paySlips/shuDraft');
  }
}

export type PayrollCreationMode = 'draft' | 'menunggu' | 'final';

export async function createOrSubmitPayrollRunAtomic(params: {
  actor: UserProfile;
  periodeBulan: string;
  judul: string;
  drafts: DraftPaySlipInput[];
  submitForApproval?: boolean;
  mode?: PayrollCreationMode;
  jenisBatch?: PayrollBatchJenis;
  periodeMulai?: string;
  periodeSelesai?: string;
  tahunBuku?: number;
  totalDanaShu?: number;
  knownReviewers: CombinedUserRow[];
}): Promise<PayrollRunDoc> {
  const { actor, periodeBulan, judul, drafts, knownReviewers } = params;
  const resolvedMode: PayrollCreationMode =
    params.mode ?? (params.submitForApproval ? 'menunggu' : 'draft');
  const jenisBatch: PayrollBatchJenis = params.jenisBatch ?? 'bulanan';

  if (!canManagePayroll(actor)) {
    throw new Error('Hanya Bendahara, Ketua Pengurus, atau Admin yang dapat membuat batch payroll.');
  }
  if (!PERIODE_RE.test(periodeBulan)) {
    throw new Error('Periode bulan wajib berformat YYYY-MM.');
  }
  const cleanJudul = sanitizeStr(judul, 140);
  if (cleanJudul.length < 3) {
    throw new Error('Judul batch penggajian minimal 3 karakter.');
  }
  if (drafts.length === 0 || drafts.length > 50) {
    throw new Error('Jumlah penerima slip gaji per batch harus antara 1 sampai 50 orang.');
  }

  // Pastikan tidak ada duplikasi batch aktif sejenis pada periode yang sama
  const existingSnap = await getDocs(
    query(collection(db, 'payrollRuns'), where('periodeBulan', '==', periodeBulan), limit(25))
  );
  const conflict = existingSnap.docs.find((d) => {
    const existingRun = d.data() as PayrollRunDoc;
    const isActiveStatus =
      existingRun.status === 'draft' ||
      existingRun.status === 'menunggu' ||
      existingRun.status === 'disetujui';
    if (!isActiveStatus) return false;
    const existingJenis = existingRun.jenisBatch || 'bulanan';
    if (existingJenis !== jenisBatch) return false;
    if (
      jenisBatch === 'bulanan' &&
      params.periodeMulai &&
      params.periodeSelesai &&
      existingRun.periodeMulai &&
      existingRun.periodeSelesai
    ) {
      return !(
        params.periodeSelesai < existingRun.periodeMulai ||
        params.periodeMulai > existingRun.periodeSelesai
      );
    }
    return true;
  });
  if (conflict) {
    const cData = conflict.data() as PayrollRunDoc;
    throw new Error(
      `Batch ${jenisBatch.toUpperCase()} untuk periode ${formatPeriodeTanggalLabel(
        params.periodeMulai,
        params.periodeSelesai,
        periodeBulan
      )} sudah tersedia dengan status "${cData.status}".`
    );
  }

  const runId = genId('PRUN');
  const actorJabatan =
    (actor.jabatanKode || 'pegawai').toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'pegawai';

  const calculatedSlips = drafts.map((d) => {
    const cleanPendapatan = sanitizeLineItems(d.komponenPendapatan);
    const cleanPotongan = sanitizeLineItems(d.komponenPotongan);
    const calc = calculatePaySlipTotals({
      gajiPokok: d.gajiPokok,
      komponenPendapatan: cleanPendapatan,
      komponenPotongan: cleanPotongan,
      upahLembur: d.upahLembur,
    });
    if (!calc.valid) {
      throw new Error(`Nominal tidak valid untuk ${d.nama}: ${calc.error}`);
    }
    const slipId = `${runId}_${d.uid}`;
    return {
      slipId,
      raw: d,
      cleanPendapatan,
      cleanPotongan,
      calc,
    };
  });

  const runTotals = summarizePayrollRun(
    calculatedSlips.map((s) => ({
      totalPendapatan: s.calc.totalPendapatan,
      totalPotongan: s.calc.totalPotongan,
      gajiBersih: s.calc.gajiBersih,
    }))
  );
  const slipIds = calculatedSlips.map((s) => s.slipId);

  let reqId: string | undefined;
  let routeSlotsTargetJabatans = new Set<string>();
  let approvalPayload: Record<string, unknown> | null = null;

  if (resolvedMode === 'menunggu') {
    const approvalCfg = await readConfigDoc<ApprovalConfig>('approval', DEFAULT_APPROVAL_CONFIG);
    const route = resolveRoute('slipGaji', { jabatanKode: actorJabatan }, approvalCfg);
    const { slotNames, requiredSlots, slotData } = createInitialSlotData(route);
    reqId = genId('REQ');
    routeSlotsTargetJabatans = new Set(route.slots.map((s) => s.pemegangUtamaJabatan));

    approvalPayload = {
      jenis: 'slipGaji',
      modulRefId: runId,
      judul: cleanJudul,
      ringkasan: sanitizeStr(
        `Batch ${jenisBatch.toUpperCase()} ${formatPeriodeTanggalLabel(
          params.periodeMulai,
          params.periodeSelesai,
          periodeBulan
        )} (${runTotals.jumlahPegawai} pegawai, total bersih Rp ${runTotals.totalGajiBersih.toLocaleString('id-ID')})`,
        400
      ),
      pengajuUid: actor.uid,
      pengajuNama: sanitizeStr(actor.nama, 100, 'Pejabat KSA'),
      pengajuJabatan: actorJabatan,
      status: 'menunggu',
      modePengganti: route.modePengganti,
      slotNames,
      requiredSlots,
      approvedByUids: [] as string[],
      slotData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  }

  const runStatus =
    resolvedMode === 'final' ? 'disetujui' : resolvedMode === 'menunggu' ? 'menunggu' : 'draft';
  const slipStatus =
    resolvedMode === 'final' ? 'terbit' : resolvedMode === 'menunggu' ? 'menunggu' : 'draft';
  const isFinal = resolvedMode === 'final';

  const runPayload: Record<string, unknown> = {
    periodeBulan,
    jenisBatch,
    judul: cleanJudul,
    jumlahPegawai: runTotals.jumlahPegawai,
    slipIds,
    totalPendapatan: runTotals.totalPendapatan,
    totalPotongan: runTotals.totalPotongan,
    totalGajiBersih: runTotals.totalGajiBersih,
    status: runStatus,
    isLocked: isFinal,
    dibuatOlehUid: actor.uid,
    dibuatOlehNama: sanitizeStr(actor.nama, 100, 'Pejabat KSA'),
    dibuatOlehJabatan: actorJabatan,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (params.periodeMulai && ISO_DATE_RE.test(params.periodeMulai)) {
    runPayload.periodeMulai = params.periodeMulai;
  }
  if (params.periodeSelesai && ISO_DATE_RE.test(params.periodeSelesai)) {
    runPayload.periodeSelesai = params.periodeSelesai;
  }
  if (params.tahunBuku) {
    runPayload.tahunBuku = params.tahunBuku;
  }
  if (params.totalDanaShu !== undefined) {
    runPayload.totalDanaShu = Math.max(0, Math.round(params.totalDanaShu));
  }
  if (reqId) {
    runPayload.approvalRequestId = reqId;
  }
  if (isFinal) {
    runPayload.lockedAt = serverTimestamp();
    runPayload.lockedByUid = actor.uid;
    runPayload.lockedByNama = sanitizeStr(actor.nama, 100, 'Pejabat KSA');
  }

  try {
    await runTransaction(db, async (tx) => {
      if (reqId && approvalPayload) {
        tx.set(doc(db, 'approval_requests', reqId), approvalPayload);
      }
      tx.set(doc(db, 'payrollRuns', runId), runPayload);

      for (const item of calculatedSlips) {
        const slipDocPayload: Record<string, unknown> = {
          runId,
          periodeBulan,
          jenisSlip: item.raw.jenisSlip || jenisBatch,
          uid: item.raw.uid,
          nama: sanitizeStr(item.raw.nama, 100, 'Pegawai KSA'),
          nip: sanitizeStr(item.raw.nip, 40, '-'),
          role: item.raw.role,
          jabatan: sanitizeStr(item.raw.jabatan, 80, 'Staf'),
          gajiPokok: Math.max(0, Math.round(item.raw.gajiPokok)),
          komponenPendapatan: item.cleanPendapatan,
          komponenPotongan: item.cleanPotongan,
          jamLembur: Math.max(0, Math.round(item.raw.jamLembur * 100) / 100),
          upahLembur: Math.max(0, Math.round(item.raw.upahLembur)),
          totalHadir: Math.min(366, Math.max(0, Math.round(item.raw.totalHadir))),
          totalTerlambat: Math.min(366, Math.max(0, Math.round(item.raw.totalTerlambat))),
          totalMenitTerlambat: Math.min(20000, Math.max(0, Math.round(item.raw.totalMenitTerlambat ?? 0))),
          totalMangkir: Math.min(366, Math.max(0, Math.round(item.raw.totalMangkir ?? 0))),
          totalCuti: Math.min(366, Math.max(0, Math.round(item.raw.totalCuti * 2) / 2)),
          totalLupaAbsen: Math.min(366, Math.max(0, Math.round(item.raw.totalLupaAbsen))),
          totalPendapatan: item.calc.totalPendapatan,
          totalPotongan: item.calc.totalPotongan,
          gajiBersih: item.calc.gajiBersih,
          status: slipStatus,
          isLocked: isFinal,
          createdByUid: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        const pMulai = item.raw.periodeMulai || params.periodeMulai;
        const pSelesai = item.raw.periodeSelesai || params.periodeSelesai;
        if (pMulai && ISO_DATE_RE.test(pMulai)) slipDocPayload.periodeMulai = pMulai;
        if (pSelesai && ISO_DATE_RE.test(pSelesai)) slipDocPayload.periodeSelesai = pSelesai;
        if (item.raw.nomorSkGaji) {
          slipDocPayload.nomorSkGaji = sanitizeStr(item.raw.nomorSkGaji, 80);
        }
        if (item.raw.tanggalEfektifSk && ISO_DATE_RE.test(item.raw.tanggalEfektifSk)) {
          slipDocPayload.tanggalEfektifSk = item.raw.tanggalEfektifSk;
        }
        if (item.raw.jamLemburKerja !== undefined) {
          slipDocPayload.jamLemburKerja = Math.max(0, Math.round(item.raw.jamLemburKerja * 100) / 100);
        }
        if (item.raw.upahLemburKerja !== undefined) {
          slipDocPayload.upahLemburKerja = Math.max(0, Math.round(item.raw.upahLemburKerja));
        }
        if (item.raw.jamLemburLibur !== undefined) {
          slipDocPayload.jamLemburLibur = Math.max(0, Math.round(item.raw.jamLemburLibur * 100) / 100);
        }
        if (item.raw.upahLemburLibur !== undefined) {
          slipDocPayload.upahLemburLibur = Math.max(0, Math.round(item.raw.upahLemburLibur));
        }
        if (item.raw.masaKerjaBulan !== undefined) {
          slipDocPayload.masaKerjaBulan = Math.min(720, Math.max(0, Math.round(item.raw.masaKerjaBulan)));
        }
        if (item.raw.rasioThr !== undefined) {
          slipDocPayload.rasioThr = Math.min(1, Math.max(0, Number(item.raw.rasioThr)));
        }
        if (item.raw.bobotShuDetail) {
          slipDocPayload.bobotShuDetail = sanitizeStr(item.raw.bobotShuDetail, 250);
        }
        if (isFinal) {
          slipDocPayload.lockedAt = serverTimestamp();
        }
        const cleanCatatan = sanitizeStr(item.raw.catatan, 250);
        if (cleanCatatan) {
          slipDocPayload.catatan = cleanCatatan;
        }

        tx.set(doc(db, 'paySlips', item.slipId), slipDocPayload);
      }
    });

    await logPayrollAudit(
      actor,
      isFinal
        ? 'FINAL_KUNCI_PAYROLL'
        : resolvedMode === 'menunggu'
        ? 'AJUKAN_BATCH_PAYROLL'
        : 'SIMPAN_DRAFT_PAYROLL',
      runId,
      `${cleanJudul} (${runTotals.jumlahPegawai} slip, total bersih Rp ${runTotals.totalGajiBersih.toLocaleString('id-ID')})`
    );

    if (resolvedMode === 'menunggu') {
      const recipients = knownReviewers.filter(
        (u) =>
          u.aktif &&
          u.uid !== actor.uid &&
          u.jabatanKode &&
          routeSlotsTargetJabatans.has(u.jabatanKode)
      );
      await Promise.allSettled(
        recipients.slice(0, 6).map((r) =>
          createInAppNotification(actor.uid, {
            targetUid: r.uid,
            judul: `Persetujuan Batch ${jenisBatch.toUpperCase()} (${formatPeriodeBulanLabel(periodeBulan)})`,
            pesan: `${actor.nama} mengajukan ${cleanJudul} senilai Rp ${runTotals.totalGajiBersih.toLocaleString('id-ID')}.`,
            modul: 'persetujuan',
            tautanTab: 'persetujuan',
          })
        )
      );
    } else if (isFinal) {
      await Promise.allSettled(
        calculatedSlips.slice(0, 50).map((s) =>
          createInAppNotification(actor.uid, {
            targetUid: s.raw.uid,
            judul: `Slip ${jenisBatch.toUpperCase()} Terbit (${formatPeriodeBulanLabel(periodeBulan)})`,
            pesan: `${cleanJudul} telah dikunci final oleh ${actor.nama}. Silakan buka menu Profil > Slip Gaji Digital Anda.`,
            modul: 'slipGaji',
            tautanTab: 'profil',
          })
        )
      );
    }

    return { id: runId, ...runPayload } as unknown as PayrollRunDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `payrollRuns/${runId}`);
  }
}

/**
 * Memperbarui atau langsung mengunci Final (Snapshot Permanen) batch berstatus Draft.
 */
export async function updateOrFinalizeDraftPayrollRunAtomic(params: {
  actor: UserProfile;
  run: PayrollRunDoc;
  judul: string;
  drafts: DraftPaySlipInput[];
  finalizeLock: boolean;
}): Promise<void> {
  const { actor, run, judul, drafts, finalizeLock } = params;
  if (!canManagePayroll(actor)) {
    throw new Error('Anda tidak memiliki izin mengubah batch draft ini.');
  }
  if (run.status !== 'draft' || run.isLocked) {
    throw new Error('Batch ini sudah tidak berstatus draft atau sudah terkunci permanen.');
  }
  const cleanJudul = sanitizeStr(judul, 140);
  if (cleanJudul.length < 3) {
    throw new Error('Judul batch minimal 3 karakter.');
  }

  const calculatedSlips = drafts.map((d) => {
    const cleanPendapatan = sanitizeLineItems(d.komponenPendapatan);
    const cleanPotongan = sanitizeLineItems(d.komponenPotongan);
    const calc = calculatePaySlipTotals({
      gajiPokok: d.gajiPokok,
      komponenPendapatan: cleanPendapatan,
      komponenPotongan: cleanPotongan,
      upahLembur: d.upahLembur,
    });
    if (!calc.valid) {
      throw new Error(`Nominal tidak valid untuk ${d.nama}: ${calc.error}`);
    }
    const slipId = d.slipId || `${run.id}_${d.uid}`;
    return { slipId, raw: d, cleanPendapatan, cleanPotongan, calc };
  });

  const runTotals = summarizePayrollRun(
    calculatedSlips.map((s) => ({
      totalPendapatan: s.calc.totalPendapatan,
      totalPotongan: s.calc.totalPotongan,
      gajiBersih: s.calc.gajiBersih,
    }))
  );

  try {
    await runTransaction(db, async (tx) => {
      const runRef = doc(db, 'payrollRuns', run.id);
      const runSnap = await tx.get(runRef);
      if (!runSnap.exists()) throw new Error('Batch payroll tidak ditemukan.');
      const cur = runSnap.data() as PayrollRunDoc;
      if (cur.status !== 'draft' || cur.isLocked) {
        throw new Error('Batch sudah terkunci atau tidak berstatus draft.');
      }

      const slipSnaps = await Promise.all(
        calculatedSlips.map((item) => tx.get(doc(db, 'paySlips', item.slipId)))
      );

      const runPatch: Record<string, unknown> = {
        judul: cleanJudul,
        jumlahPegawai: runTotals.jumlahPegawai,
        slipIds: calculatedSlips.map((s) => s.slipId),
        totalPendapatan: runTotals.totalPendapatan,
        totalPotongan: runTotals.totalPotongan,
        totalGajiBersih: runTotals.totalGajiBersih,
        status: finalizeLock ? 'disetujui' : 'draft',
        isLocked: finalizeLock,
        updatedAt: serverTimestamp(),
      };
      if (finalizeLock) {
        runPatch.lockedAt = serverTimestamp();
        runPatch.lockedByUid = actor.uid;
        runPatch.lockedByNama = sanitizeStr(actor.nama, 100, 'Pejabat KSA');
      }
      tx.update(runRef, runPatch);

      calculatedSlips.forEach((item, idx) => {
        const sSnap = slipSnaps[idx];
        if (!sSnap?.exists()) return;
        const slipPatch: Record<string, unknown> = {
          gajiPokok: Math.max(0, Math.round(item.raw.gajiPokok)),
          komponenPendapatan: item.cleanPendapatan,
          komponenPotongan: item.cleanPotongan,
          jamLembur: Math.max(0, Math.round(item.raw.jamLembur * 100) / 100),
          upahLembur: Math.max(0, Math.round(item.raw.upahLembur)),
          totalHadir: Math.min(366, Math.max(0, Math.round(item.raw.totalHadir))),
          totalTerlambat: Math.min(366, Math.max(0, Math.round(item.raw.totalTerlambat))),
          totalMenitTerlambat: Math.min(20000, Math.max(0, Math.round(item.raw.totalMenitTerlambat ?? 0))),
          totalMangkir: Math.min(366, Math.max(0, Math.round(item.raw.totalMangkir ?? 0))),
          totalCuti: Math.min(366, Math.max(0, Math.round(item.raw.totalCuti * 2) / 2)),
          totalLupaAbsen: Math.min(366, Math.max(0, Math.round(item.raw.totalLupaAbsen))),
          totalPendapatan: item.calc.totalPendapatan,
          totalPotongan: item.calc.totalPotongan,
          gajiBersih: item.calc.gajiBersih,
          status: finalizeLock ? 'terbit' : 'draft',
          isLocked: finalizeLock,
          updatedAt: serverTimestamp(),
        };
        if (item.raw.jamLemburKerja !== undefined) {
          slipPatch.jamLemburKerja = Math.max(0, Math.round(item.raw.jamLemburKerja * 100) / 100);
        }
        if (item.raw.upahLemburKerja !== undefined) {
          slipPatch.upahLemburKerja = Math.max(0, Math.round(item.raw.upahLemburKerja));
        }
        if (item.raw.jamLemburLibur !== undefined) {
          slipPatch.jamLemburLibur = Math.max(0, Math.round(item.raw.jamLemburLibur * 100) / 100);
        }
        if (item.raw.upahLemburLibur !== undefined) {
          slipPatch.upahLemburLibur = Math.max(0, Math.round(item.raw.upahLemburLibur));
        }
        if (item.raw.masaKerjaBulan !== undefined) {
          slipPatch.masaKerjaBulan = Math.min(720, Math.max(0, Math.round(item.raw.masaKerjaBulan)));
        }
        if (item.raw.rasioThr !== undefined) {
          slipPatch.rasioThr = Math.min(1, Math.max(0, Number(item.raw.rasioThr)));
        }
        if (item.raw.bobotShuDetail) {
          slipPatch.bobotShuDetail = sanitizeStr(item.raw.bobotShuDetail, 250);
        }
        if (finalizeLock) {
          slipPatch.lockedAt = serverTimestamp();
        }
        const cleanCat = sanitizeStr(item.raw.catatan, 250);
        if (cleanCat) {
          slipPatch.catatan = cleanCat;
        }
        tx.update(sSnap.ref, slipPatch);
      });
    });

    await logPayrollAudit(
      actor,
      finalizeLock ? 'KUNCI_FINAL_DRAFT_PAYROLL' : 'PERBARUI_DRAFT_PAYROLL',
      run.id,
      `${cleanJudul} (${runTotals.jumlahPegawai} slip, total bersih Rp ${runTotals.totalGajiBersih.toLocaleString('id-ID')})`
    );

    if (finalizeLock) {
      await Promise.allSettled(
        calculatedSlips.slice(0, 50).map((s) =>
          createInAppNotification(actor.uid, {
            targetUid: s.raw.uid,
            judul: `Slip ${(run.jenisBatch || 'bulanan').toUpperCase()} Terbit`,
            pesan: `${cleanJudul} telah dikunci final oleh ${actor.nama}.`,
            modul: 'slipGaji',
            tautanTab: 'profil',
          })
        )
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `payrollRuns/${run.id}`);
  }
}

export async function finalizeDraftPayrollRunAtomic(params: {
  actor: UserProfile;
  run: PayrollRunDoc;
}): Promise<void> {
  const { actor, run } = params;
  if (!canManagePayroll(actor)) {
    throw new Error('Anda tidak memiliki wewenang mengunci batch slip gaji ini.');
  }
  if (run.status !== 'draft' || run.isLocked) {
    throw new Error('Hanya batch draft belum terkunci yang dapat dikunci final.');
  }

  let slipRecipients: { uid: string; nama: string }[] = [];

  try {
    await runTransaction(db, async (tx) => {
      const runRef = doc(db, 'payrollRuns', run.id);
      const runSnap = await tx.get(runRef);
      if (!runSnap.exists()) throw new Error('Dokumen batch payroll tidak ditemukan.');
      const cur = runSnap.data() as PayrollRunDoc;
      if (cur.status !== 'draft' || cur.isLocked) {
        throw new Error('Batch sudah tidak berstatus draft.');
      }

      const slipSnaps = await Promise.all(
        cur.slipIds.map((sid) => tx.get(doc(db, 'paySlips', sid)))
      );

      tx.update(runRef, {
        status: 'disetujui',
        isLocked: true,
        lockedAt: serverTimestamp(),
        lockedByUid: actor.uid,
        lockedByNama: sanitizeStr(actor.nama, 100, 'Pejabat KSA'),
        updatedAt: serverTimestamp(),
      });

      const tmpRecipients: { uid: string; nama: string }[] = [];
      for (const sSnap of slipSnaps) {
        if (!sSnap.exists()) continue;
        const sData = sSnap.data() as PaySlipDoc;
        if (sData.status === 'draft') {
          tx.update(sSnap.ref, {
            status: 'terbit',
            isLocked: true,
            lockedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          tmpRecipients.push({ uid: sData.uid, nama: sData.nama });
        }
      }
      slipRecipients = tmpRecipients;
    });

    await logPayrollAudit(
      actor,
      'KUNCI_FINAL_BATCH_PAYROLL',
      run.id,
      `Mengunci final batch "${run.judul}" (${slipRecipients.length} slip diterbitkan permanen).`
    );

    await Promise.allSettled(
      slipRecipients.slice(0, 50).map((r) =>
        createInAppNotification(actor.uid, {
          targetUid: r.uid,
          judul: `Slip ${(run.jenisBatch || 'bulanan').toUpperCase()} Terbit (${formatPeriodeBulanLabel(run.periodeBulan)})`,
          pesan: `${run.judul} telah dikunci final. Lihat slip di menu Profil.`,
          modul: 'slipGaji',
          tautanTab: 'profil',
        })
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `payrollRuns/${run.id}`);
  }
}

export async function submitDraftPayrollRunAtomic(params: {
  actor: UserProfile;
  run: PayrollRunDoc;
  knownReviewers: CombinedUserRow[];
}): Promise<void> {
  const { actor, run, knownReviewers } = params;
  if (!canManagePayroll(actor)) {
    throw new Error('Anda tidak memiliki wewenang mengajukan batch slip gaji ini.');
  }
  if (run.status !== 'draft' || run.isLocked) {
    throw new Error(`Hanya batch berstatus draft yang dapat diajukan (status saat ini: ${run.status}).`);
  }

  const approvalCfg = await readConfigDoc<ApprovalConfig>('approval', DEFAULT_APPROVAL_CONFIG);
  const actorJabatan =
    (actor.jabatanKode || 'pegawai').toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'pegawai';
  const route = resolveRoute('slipGaji', { jabatanKode: actorJabatan }, approvalCfg);
  const { slotNames, requiredSlots, slotData } = createInitialSlotData(route);
  const reqId = genId('REQ');

  try {
    await runTransaction(db, async (tx) => {
      const runRef = doc(db, 'payrollRuns', run.id);
      const runSnap = await tx.get(runRef);
      if (!runSnap.exists()) {
        throw new Error('Dokumen batch payroll tidak ditemukan.');
      }
      const currentRun = runSnap.data() as PayrollRunDoc;
      if (currentRun.status !== 'draft' || currentRun.isLocked) {
        throw new Error('Batch payroll sudah tidak berstatus draft.');
      }

      const slipSnaps = await Promise.all(
        currentRun.slipIds.map((sid) => tx.get(doc(db, 'paySlips', sid)))
      );

      tx.set(doc(db, 'approval_requests', reqId), {
        jenis: 'slipGaji',
        modulRefId: run.id,
        judul: currentRun.judul,
        ringkasan: sanitizeStr(
          `Batch ${(currentRun.jenisBatch || 'bulanan').toUpperCase()} ${formatPeriodeTanggalLabel(
            currentRun.periodeMulai,
            currentRun.periodeSelesai,
            currentRun.periodeBulan
          )} (${currentRun.jumlahPegawai} pegawai, total bersih Rp ${currentRun.totalGajiBersih.toLocaleString('id-ID')})`,
          400
        ),
        pengajuUid: actor.uid,
        pengajuNama: sanitizeStr(actor.nama, 100, 'Pejabat KSA'),
        pengajuJabatan: actorJabatan,
        status: 'menunggu',
        modePengganti: route.modePengganti,
        slotNames,
        requiredSlots,
        approvedByUids: [] as string[],
        slotData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(runRef, {
        status: 'menunggu',
        approvalRequestId: reqId,
        updatedAt: serverTimestamp(),
      });

      for (const sSnap of slipSnaps) {
        if (!sSnap.exists()) continue;
        if ((sSnap.data() as PaySlipDoc).status === 'draft') {
          tx.update(sSnap.ref, {
            status: 'menunggu',
            updatedAt: serverTimestamp(),
          });
        }
      }
    });

    await logPayrollAudit(
      actor,
      'AJUKAN_DRAFT_PAYROLL',
      run.id,
      `Mengajukan draft batch "${run.judul}" ke alur persetujuan (${reqId}).`
    );

    const targetJabs = new Set(route.slots.map((s) => s.pemegangUtamaJabatan));
    const recipients = knownReviewers.filter(
      (u) => u.aktif && u.uid !== actor.uid && u.jabatanKode && targetJabs.has(u.jabatanKode)
    );
    await Promise.allSettled(
      recipients.slice(0, 6).map((r) =>
        createInAppNotification(actor.uid, {
          targetUid: r.uid,
          judul: `Persetujuan Batch Slip Gaji (${formatPeriodeBulanLabel(run.periodeBulan)})`,
          pesan: `${actor.nama} mengajukan ${run.judul} untuk persetujuan.`,
          modul: 'persetujuan',
          tautanTab: 'persetujuan',
        })
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `payrollRuns/${run.id}`);
  }
}

export async function cancelDraftPayrollRunAtomic(
  actor: UserProfile,
  run: PayrollRunDoc,
  alasan = 'Dibatalkan sebelum diajukan'
): Promise<void> {
  if (!canManagePayroll(actor)) {
    throw new Error('Anda tidak memiliki wewenang membatalkan draft ini.');
  }
  if (run.status !== 'draft' || run.isLocked) {
    throw new Error('Batch yang sedang menunggu atau sudah terkunci tidak dapat dibatalkan di sini.');
  }
  const cleanAlasan = sanitizeStr(alasan, 250, 'Dibatalkan oleh penyusun');

  try {
    await runTransaction(db, async (tx) => {
      const runRef = doc(db, 'payrollRuns', run.id);
      const runSnap = await tx.get(runRef);
      if (!runSnap.exists()) throw new Error('Batch payroll tidak ditemukan.');
      const currentRun = runSnap.data() as PayrollRunDoc;
      if (currentRun.status !== 'draft' || currentRun.isLocked) {
        throw new Error('Batch payroll sudah tidak berstatus draft.');
      }

      const slipSnaps = await Promise.all(
        currentRun.slipIds.map((sid) => tx.get(doc(db, 'paySlips', sid)))
      );

      tx.update(runRef, {
        status: 'dibatalkan',
        catatanPembatalan: cleanAlasan,
        updatedAt: serverTimestamp(),
      });

      for (const sSnap of slipSnaps) {
        if (!sSnap.exists()) continue;
        if ((sSnap.data() as PaySlipDoc).status === 'draft') {
          tx.update(sSnap.ref, {
            status: 'dibatalkan',
            catatan: cleanAlasan,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });

    await logPayrollAudit(actor, 'BATALKAN_DRAFT_PAYROLL', run.id, `Draft "${run.judul}" dibatalkan.`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `payrollRuns/${run.id}`);
  }
}
