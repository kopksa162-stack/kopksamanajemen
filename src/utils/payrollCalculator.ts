import type {
  AbsensiRecord,
  EmployeeScheduleExceptionDoc,
  JamKerjaConfig,
} from '../types';
import type { LeaveDoc, OvertimeDoc, PayLineItem, PaySlipDoc } from '../types/kepegawaian';
import {
  dayKeyWitaToIsoDate,
  getEffectiveWorkScheduleForDate,
} from './scheduleResolver';

const PERIODE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

const BULAN_INDO = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export interface PaySlipCalculationResult {
  valid: boolean;
  error?: string;
  totalPendapatan: number;
  totalPotongan: number;
  gajiBersih: number;
  defisitPotongan: number;
}

export interface MonthlyAttendanceStats {
  totalHadir: number;
  totalTerlambat: number;
  totalMenitTerlambat: number;
  totalMangkir: number;
  totalCuti: number;
  totalLupaAbsen: number;
}

export interface OvertimeSplitSummary {
  jamLemburKerja: number;
  upahLemburKerja: number;
  jamLemburLibur: number;
  upahLemburLibur: number;
  totalJamDisetujui: number;
  totalUpahDisetujui: number;
}

export interface PayrollRunTotals {
  jumlahPegawai: number;
  totalPendapatan: number;
  totalPotongan: number;
  totalGajiBersih: number;
}

export function formatPeriodeBulanLabel(periodeBulan: string): string {
  if (!PERIODE_RE.test(periodeBulan)) return periodeBulan || '-';
  const [yStr, mStr] = periodeBulan.split('-');
  const mIdx = parseInt(mStr, 10) - 1;
  return `${BULAN_INDO[mIdx] || mStr} ${yStr}`;
}

export function formatPeriodeTanggalLabel(
  periodeMulai?: string,
  periodeSelesai?: string,
  fallbackPeriodeBulan?: string
): string {
  if (periodeMulai && periodeSelesai && ISO_DATE_RE.test(periodeMulai) && ISO_DATE_RE.test(periodeSelesai)) {
    const fmt = (iso: string) => {
      const [y, m, d] = iso.split('-');
      const mName = BULAN_INDO[parseInt(m, 10) - 1] || m;
      return `${parseInt(d, 10)} ${mName} ${y}`;
    };
    return `${fmt(periodeMulai)} – ${fmt(periodeSelesai)}`;
  }
  return formatPeriodeBulanLabel(fallbackPeriodeBulan || '');
}

export function formatRupiah(nominal: number): string {
  const safe = Number.isFinite(nominal) ? Math.round(nominal) : 0;
  return `Rp ${safe.toLocaleString('id-ID')}`;
}

export function getDefaultMonthBounds(periodeBulan: string): {
  periodeMulai: string;
  periodeSelesai: string;
} {
  if (!PERIODE_RE.test(periodeBulan)) {
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const last = new Date(Date.UTC(y, now.getUTCMonth() + 1, 0)).getUTCDate();
    return {
      periodeMulai: `${y}-${m}-01`,
      periodeSelesai: `${y}-${m}-${String(last).padStart(2, '0')}`,
    };
  }
  const [yStr, mStr] = periodeBulan.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    periodeMulai: `${yStr}-${mStr}-01`,
    periodeSelesai: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function listDatesInRange(startIso: string, endIso: string, maxDays = 400): string[] {
  if (!ISO_DATE_RE.test(startIso) || !ISO_DATE_RE.test(endIso) || startIso > endIso) {
    return [];
  }
  const [sy, sm, sd] = startIso.split('-').map((n) => parseInt(n, 10));
  const [ey, em, ed] = endIso.split('-').map((n) => parseInt(n, 10));
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const endMs = Date.UTC(ey, em - 1, ed);
  const out: string[] = [];
  for (let i = 0; i < maxDays && cur.getTime() <= endMs; i++) {
    const y = cur.getUTCFullYear();
    const m = String(cur.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cur.getUTCDate()).padStart(2, '0');
    out.push(`${y}-${m}-${d}`);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

export function calculatePaySlipTotals(params: {
  gajiPokok: number;
  komponenPendapatan: PayLineItem[];
  komponenPotongan: PayLineItem[];
  upahLembur: number;
}): PaySlipCalculationResult {
  const gajiPokok = Math.round(Number(params.gajiPokok) || 0);
  const upahLembur = Math.round(Number(params.upahLembur) || 0);

  if (gajiPokok < 0 || upahLembur < 0) {
    return {
      valid: false,
      error: 'Gaji pokok dan upah lembur tidak boleh bernilai negatif.',
      totalPendapatan: 0,
      totalPotongan: 0,
      gajiBersih: 0,
      defisitPotongan: 0,
    };
  }

  let extraPendapatan = 0;
  for (const item of params.komponenPendapatan) {
    const val = Math.round(Number(item.nominal) || 0);
    if (val < 0) {
      return {
        valid: false,
        error: `Komponen pendapatan "${item.nama}" tidak boleh negatif.`,
        totalPendapatan: 0,
        totalPotongan: 0,
        gajiBersih: 0,
        defisitPotongan: 0,
      };
    }
    extraPendapatan += val;
  }

  let totalPotongan = 0;
  for (const item of params.komponenPotongan) {
    const val = Math.round(Number(item.nominal) || 0);
    if (val < 0) {
      return {
        valid: false,
        error: `Komponen potongan "${item.nama}" tidak boleh negatif.`,
        totalPendapatan: 0,
        totalPotongan: 0,
        gajiBersih: 0,
        defisitPotongan: 0,
      };
    }
    totalPotongan += val;
  }

  const totalPendapatan = gajiPokok + extraPendapatan + upahLembur;
  const rawNet = totalPendapatan - totalPotongan;
  const gajiBersih = Math.max(0, rawNet);
  const defisitPotongan = rawNet < 0 ? Math.abs(rawNet) : 0;

  return {
    valid: true,
    totalPendapatan,
    totalPotongan,
    gajiBersih,
    defisitPotongan,
  };
}

function extractHmFromWaktuWita(waktuWita?: string): number | null {
  if (!waktuWita) return null;
  const match = waktuWita.match(/\b([01][0-9]|2[0-3]):([0-5][0-9])(?::[0-5][0-9])?$/);
  if (!match) return null;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

function extractLateMinutesFromStatus(statusKedisiplinan?: string): number {
  if (!statusKedisiplinan) return 0;
  const match = statusKedisiplinan.match(/terlambat\s*\((\d+)\s*mnt\)/i);
  if (!match) return 0;
  return Math.max(0, parseInt(match[1], 10) || 0);
}

function parseHmStr(hm: string): number {
  const [h, m] = hm.split(':').map((n) => parseInt(n, 10));
  return h * 60 + m;
}

/**
 * Mengagregasi kehadiran, keterlambatan (hari & total menit setelah toleransi jadwal berlaku),
 * mangkir (hari kerja efektif tanpa presensi & tanpa cuti penuh hingga batas todayIso),
 * cuti disetujui, dan lupa absen dalam rentang tanggal YYYY-MM-DD .. YYYY-MM-DD.
 */
export function aggregateAttendanceStatsForRange(params: {
  uid: string;
  periodeMulai: string;
  periodeSelesai: string;
  todayIso?: string;
  tglMasuk?: string;
  absensiRecords: (Pick<
    AbsensiRecord,
    'uid' | 'dayKey' | 'type' | 'statusKedisiplinan' | 'sumber'
  > & { waktuWita?: string })[];
  approvedLeaves: (Pick<
    LeaveDoc,
    'uid' | 'status' | 'tglMulai' | 'tglSelesai' | 'durasiHari'
  > & { setengahHari?: boolean })[];
  jamKerja?: Partial<JamKerjaConfig> | null;
  holidaysSet?: Set<string>;
  employeeExceptions?: EmployeeScheduleExceptionDoc[];
}): MonthlyAttendanceStats {
  const { uid, periodeMulai, periodeSelesai, absensiRecords, approvedLeaves } = params;
  const dates = listDatesInRange(periodeMulai, periodeSelesai, 45);
  if (dates.length === 0) {
    return {
      totalHadir: 0,
      totalTerlambat: 0,
      totalMenitTerlambat: 0,
      totalMangkir: 0,
      totalCuti: 0,
      totalLupaAbsen: 0,
    };
  }

  const useScheduleResolver = Boolean(
    params.jamKerja || (params.employeeExceptions && params.employeeExceptions.length > 0)
  );
  const cutoffMangkirIso = params.todayIso && ISO_DATE_RE.test(params.todayIso)
    ? params.todayIso
    : undefined;

  // Indeks presensi per isoDate
  const absByDate = new Map<
    string,
    {
      hasAttendance: boolean;
      hasLupaAbsen: boolean;
      masukRec?: Pick<AbsensiRecord, 'uid' | 'dayKey' | 'type' | 'statusKedisiplinan' | 'sumber'> & {
        waktuWita?: string;
      };
    }
  >();

  for (const rec of absensiRecords) {
    if (rec.uid !== uid || !rec.dayKey) continue;
    const isoDate = dayKeyWitaToIsoDate(rec.dayKey);
    if (!isoDate || isoDate < periodeMulai || isoDate > periodeSelesai) continue;
    const entry = absByDate.get(isoDate) || { hasAttendance: false, hasLupaAbsen: false };
    if (rec.type === 'masuk' || rec.type === 'pulang') {
      entry.hasAttendance = true;
    }
    if (rec.type === 'masuk') {
      entry.masukRec = rec;
    }
    if (rec.sumber === 'lupa_absen') {
      entry.hasLupaAbsen = true;
    }
    absByDate.set(isoDate, entry);
  }

  let totalHadir = 0;
  let totalTerlambat = 0;
  let totalMenitTerlambat = 0;
  let totalMangkir = 0;
  let totalCuti = 0;
  let totalLupaAbsen = 0;

  for (const isoDate of dates) {
    const eff = getEffectiveWorkScheduleForDate({
      uid,
      isoDate,
      jamKerja: params.jamKerja,
      holidaysSet: params.holidaysSet,
      exceptions: params.employeeExceptions,
    });
    const absInfo = absByDate.get(isoDate);

    if (absInfo?.hasAttendance) {
      totalHadir++;
    }
    if (absInfo?.hasLupaAbsen) {
      totalLupaAbsen++;
    }

    if (absInfo?.masukRec) {
      let isLate = false;
      let lateMinutes = 0;
      const actualMin = extractHmFromWaktuWita(absInfo.masukRec.waktuWita);

      if (useScheduleResolver) {
        if (!eff.aktif) {
          isLate = false;
          lateMinutes = 0;
        } else if (actualMin !== null) {
          const limitMin = parseHmStr(eff.jamMasuk) + (eff.toleransiMenit || 0);
          if (actualMin > limitMin) {
            isLate = true;
            lateMinutes = actualMin - limitMin;
          }
        } else {
          isLate = (absInfo.masukRec.statusKedisiplinan || '').toLowerCase().includes('terlambat');
          lateMinutes = extractLateMinutesFromStatus(absInfo.masukRec.statusKedisiplinan);
        }
      } else {
        isLate = (absInfo.masukRec.statusKedisiplinan || '').toLowerCase().includes('terlambat');
        lateMinutes = extractLateMinutesFromStatus(absInfo.masukRec.statusKedisiplinan);
      }

      if (isLate) {
        totalTerlambat++;
        totalMenitTerlambat += lateMinutes;
      }
    }

    // Cek cuti yang disetujui pada tanggal ini
    const leavesOnDay = approvedLeaves.filter(
      (lv) =>
        lv.uid === uid &&
        lv.status === 'disetujui' &&
        lv.tglMulai <= isoDate &&
        lv.tglSelesai >= isoDate
    );
    let hasFullLeave = false;
    if (leavesOnDay.length > 0 && eff.aktif) {
      for (const lv of leavesOnDay) {
        if (!lv.setengahHari) {
          hasFullLeave = true;
        }
        // Hitung proporsional harian hanya jika rentang cuti memotong batas periode
        if (lv.tglMulai < periodeMulai || lv.tglSelesai > periodeSelesai) {
          totalCuti += lv.setengahHari ? 0.5 : 1;
        }
      }
    }

    // Hitung mangkir bila hari kerja aktif, sudah lewat/sampai hari ini, sesudah tglMasuk, tidak hadir & tidak cuti penuh
    const canCheckMangkir =
      cutoffMangkirIso !== undefined &&
      isoDate <= cutoffMangkirIso &&
      (!params.tglMasuk || !ISO_DATE_RE.test(params.tglMasuk) || isoDate >= params.tglMasuk);

    if (canCheckMangkir && eff.aktif && !absInfo?.hasAttendance && !hasFullLeave) {
      totalMangkir++;
    }
  }

  // Untuk cuti yang sepenuhnya berada dalam periode, gunakan durasiHari otoritatif (sudah mengecualikan hari libur)
  for (const lv of approvedLeaves) {
    if (lv.uid !== uid || lv.status !== 'disetujui') continue;
    if (lv.tglMulai >= periodeMulai && lv.tglSelesai <= periodeSelesai) {
      totalCuti += Math.max(0, Number(lv.durasiHari) || 0);
    }
  }

  return {
    totalHadir: Math.min(31, totalHadir),
    totalTerlambat: Math.min(31, totalTerlambat),
    totalMenitTerlambat: Math.max(0, Math.round(totalMenitTerlambat)),
    totalMangkir: Math.min(31, totalMangkir),
    totalCuti: Math.min(31, Math.round(totalCuti * 2) / 2),
    totalLupaAbsen: Math.min(31, totalLupaAbsen),
  };
}

/**
 * Wrapper kompatibilitas untuk periode bulanan YYYY-MM.
 */
export function aggregateMonthlyAttendanceStats(params: {
  uid: string;
  periodeBulan: string;
  todayIso?: string;
  tglMasuk?: string;
  absensiRecords: (Pick<
    AbsensiRecord,
    'uid' | 'dayKey' | 'type' | 'statusKedisiplinan' | 'sumber'
  > & { waktuWita?: string })[];
  approvedLeaves: (Pick<
    LeaveDoc,
    'uid' | 'status' | 'tglMulai' | 'tglSelesai' | 'durasiHari'
  > & { setengahHari?: boolean })[];
  jamKerja?: Partial<JamKerjaConfig> | null;
  holidaysSet?: Set<string>;
  employeeExceptions?: EmployeeScheduleExceptionDoc[];
}): MonthlyAttendanceStats {
  const { periodeMulai, periodeSelesai } = getDefaultMonthBounds(params.periodeBulan);
  return aggregateAttendanceStatsForRange({
    uid: params.uid,
    periodeMulai,
    periodeSelesai,
    todayIso: params.todayIso,
    tglMasuk: params.tglMasuk,
    absensiRecords: params.absensiRecords,
    approvedLeaves: params.approvedLeaves,
    jamKerja: params.jamKerja,
    holidaysSet: params.holidaysSet,
    employeeExceptions: params.employeeExceptions,
  });
}

/**
 * Mengagregasi lembur disetujui dalam rentang tanggal, memisahkan hari kerja dan hari libur,
 * serta mengutamakan tarif SK per pegawai apabila ditetapkan (> 0).
 */
export function summarizeOvertimeSplitForRange(params: {
  overtimes: Pick<
    OvertimeDoc,
    'uid' | 'tanggal' | 'durasiJam' | 'kategoriHari' | 'tarifPerJam' | 'estimasiUpah' | 'status'
  >[];
  uid: string;
  periodeMulai: string;
  periodeSelesai: string;
  skTarifHariKerja?: number;
  skTarifHariLibur?: number;
}): OvertimeSplitSummary {
  let jamLemburKerja = 0;
  let upahLemburKerja = 0;
  let jamLemburLibur = 0;
  let upahLemburLibur = 0;

  const skKerja = Number(params.skTarifHariKerja) || 0;
  const skLibur = Number(params.skTarifHariLibur) || 0;

  for (const ot of params.overtimes) {
    if (ot.uid !== params.uid || ot.status !== 'disetujui') continue;
    if (ot.tanggal < params.periodeMulai || ot.tanggal > params.periodeSelesai) continue;

    const jam = Math.max(0, Number(ot.durasiJam) || 0);
    if (ot.kategoriHari === 'hari_libur') {
      jamLemburLibur += jam;
      upahLemburLibur += skLibur > 0 ? Math.round(jam * skLibur) : Math.max(0, Number(ot.estimasiUpah) || 0);
    } else {
      jamLemburKerja += jam;
      upahLemburKerja += skKerja > 0 ? Math.round(jam * skKerja) : Math.max(0, Number(ot.estimasiUpah) || 0);
    }
  }

  const rKerja = Math.round(jamLemburKerja * 100) / 100;
  const rLibur = Math.round(jamLemburLibur * 100) / 100;
  const uKerja = Math.round(upahLemburKerja);
  const uLibur = Math.round(upahLemburLibur);

  return {
    jamLemburKerja: rKerja,
    upahLemburKerja: uKerja,
    jamLemburLibur: rLibur,
    upahLemburLibur: uLibur,
    totalJamDisetujui: Math.round((rKerja + rLibur) * 100) / 100,
    totalUpahDisetujui: uKerja + uLibur,
  };
}

export function summarizePayrollRun(
  slips: Pick<PaySlipDoc, 'totalPendapatan' | 'totalPotongan' | 'gajiBersih'>[]
): PayrollRunTotals {
  let totalPendapatan = 0;
  let totalPotongan = 0;
  let totalGajiBersih = 0;

  for (const s of slips) {
    totalPendapatan += Math.max(0, Math.round(Number(s.totalPendapatan) || 0));
    totalPotongan += Math.max(0, Math.round(Number(s.totalPotongan) || 0));
    totalGajiBersih += Math.max(0, Math.round(Number(s.gajiBersih) || 0));
  }

  return {
    jumlahPegawai: slips.length,
    totalPendapatan,
    totalPotongan,
    totalGajiBersih,
  };
}
