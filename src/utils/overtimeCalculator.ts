import type { EmployeeScheduleExceptionDoc, JamKerjaConfig } from '../types';
import {
  DEFAULT_PAY_COMPONENTS,
  type OvertimeDoc,
  type OvertimeKategoriHari,
  type PayComponentsConfig,
} from '../types/kepegawaian';
import { getEffectiveOvertimePolicyForDate } from './scheduleResolver';

const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const TIME_HM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export interface OvertimeCalculationResult {
  valid: boolean;
  durasiJam: number;
  kategoriHari: OvertimeKategoriHari;
  tarifPerJam: number;
  estimasiUpah: number;
  sumberAturan?: string;
  maksJamHarian?: number;
  jamMulaiMinimal?: string;
  error?: string;
}

export interface OvertimePeriodSummary {
  periodeBulan: string;
  totalJamDisetujui: number;
  totalUpahDisetujui: number;
  jumlahDisetujui: number;
  jumlahMenunggu: number;
}

function toMinutes(hm: string): number {
  const [h, m] = hm.split(':').map((n) => parseInt(n, 10));
  return h * 60 + m;
}

/**
 * Menghitung durasi lembur (jam desimal), kategori hari (hari kerja/libur),
 * tarif per jam berdasarkan urutan prioritas:
 *   Jadwal Khusus Pegawai -> Jadwal Harian / Aturan Lembur Per Hari -> Default.
 */
export function calculateOvertimeDurationAndPay(params: {
  tanggal: string;
  jamMulai: string;
  jamSelesai: string;
  uid?: string;
  hariKerjaStr?: string;
  jamKerja?: Partial<JamKerjaConfig> | null;
  holidaysSet?: Set<string>;
  payConfig?: PayComponentsConfig;
  employeeExceptions?: EmployeeScheduleExceptionDoc[];
  gajiPokokDasar?: number;
}): OvertimeCalculationResult {
  const { tanggal, jamMulai, jamSelesai, hariKerjaStr, holidaysSet } = params;
  const payConfig = params.payConfig ?? DEFAULT_PAY_COMPONENTS;

  if (!ISO_DATE_RE.test(tanggal)) {
    return {
      valid: false,
      durasiJam: 0,
      kategoriHari: 'hari_kerja',
      tarifPerJam: 0,
      estimasiUpah: 0,
      error: 'Format tanggal wajib YYYY-MM-DD.',
    };
  }
  if (!TIME_HM_RE.test(jamMulai) || !TIME_HM_RE.test(jamSelesai)) {
    return {
      valid: false,
      durasiJam: 0,
      kategoriHari: 'hari_kerja',
      tarifPerJam: 0,
      estimasiUpah: 0,
      error: 'Format jam mulai/selesai lembur wajib HH:mm.',
    };
  }

  const effectiveJamKerja: Partial<JamKerjaConfig> = params.jamKerja
    ? {
        ...params.jamKerja,
        hariKerja: hariKerjaStr || params.jamKerja.hariKerja,
      }
    : { hariKerja: hariKerjaStr || 'Senin - Sabtu' };

  const policy = getEffectiveOvertimePolicyForDate({
    uid: params.uid,
    isoDate: tanggal,
    jamKerja: effectiveJamKerja,
    payConfig,
    holidaysSet,
    exceptions: params.employeeExceptions,
    gajiPokokDasar: params.gajiPokokDasar,
  });

  if (!policy.diizinkan) {
    return {
      valid: false,
      durasiJam: 0,
      kategoriHari: policy.kategoriHari,
      tarifPerJam: 0,
      estimasiUpah: 0,
      sumberAturan: policy.sourceLabel,
      maksJamHarian: policy.maksJamHarian,
      jamMulaiMinimal: policy.jamMulaiMinimal,
      error: policy.alasanBlokir || 'Pengajuan lembur tidak diizinkan pada tanggal ini.',
    };
  }

  const startMin = toMinutes(jamMulai);
  const endMin = toMinutes(jamSelesai);
  if (endMin <= startMin) {
    return {
      valid: false,
      durasiJam: 0,
      kategoriHari: policy.kategoriHari,
      tarifPerJam: 0,
      estimasiUpah: 0,
      sumberAturan: policy.sourceLabel,
      error: 'Jam selesai lembur harus lebih akhir daripada jam mulai.',
    };
  }

  if (policy.jamMulaiMinimal && startMin < toMinutes(policy.jamMulaiMinimal)) {
    return {
      valid: false,
      durasiJam: 0,
      kategoriHari: policy.kategoriHari,
      tarifPerJam: 0,
      estimasiUpah: 0,
      sumberAturan: policy.sourceLabel,
      jamMulaiMinimal: policy.jamMulaiMinimal,
      error: `Sesuai aturan aktif (${policy.sourceLabel}), jam mulai lembur paling awal pukul ${policy.jamMulaiMinimal} WITA.`,
    };
  }

  const diffMin = endMin - startMin;
  if (diffMin < 30) {
    return {
      valid: false,
      durasiJam: 0,
      kategoriHari: policy.kategoriHari,
      tarifPerJam: 0,
      estimasiUpah: 0,
      sumberAturan: policy.sourceLabel,
      error: 'Durasi lembur minimal 30 menit (0,5 jam).',
    };
  }

  const durasiJam = Math.round((diffMin / 60) * 100) / 100;
  if (durasiJam > policy.maksJamHarian) {
    return {
      valid: false,
      durasiJam,
      kategoriHari: policy.kategoriHari,
      tarifPerJam: 0,
      estimasiUpah: 0,
      sumberAturan: policy.sourceLabel,
      maksJamHarian: policy.maksJamHarian,
      error: `Durasi lembur maksimal ${policy.maksJamHarian} jam per hari sesuai aturan aktif (${policy.sourceLabel}).`,
    };
  }

  const estimasiUpah = Math.round(durasiJam * policy.tarifPerJam);

  return {
    valid: true,
    durasiJam,
    kategoriHari: policy.kategoriHari,
    tarifPerJam: policy.tarifPerJam,
    estimasiUpah,
    sumberAturan: policy.sourceLabel,
    maksJamHarian: policy.maksJamHarian,
    jamMulaiMinimal: policy.jamMulaiMinimal,
  };
}

/**
 * Mengecek apakah pengajuan lembur baru tumpang tindih jamnya di tanggal yang sama.
 */
export function hasOvertimeTimeOverlap(
  existing: Pick<OvertimeDoc, 'tanggal' | 'jamMulai' | 'jamSelesai' | 'status'>[],
  tanggal: string,
  jamMulai: string,
  jamSelesai: string
): Pick<OvertimeDoc, 'tanggal' | 'jamMulai' | 'jamSelesai' | 'status'> | undefined {
  const newStart = toMinutes(jamMulai);
  const newEnd = toMinutes(jamSelesai);
  return existing.find((item) => {
    if (item.tanggal !== tanggal) return false;
    if (item.status !== 'menunggu' && item.status !== 'disetujui') return false;
    const exStart = toMinutes(item.jamMulai);
    const exEnd = toMinutes(item.jamSelesai);
    return newStart < exEnd && exStart < newEnd;
  });
}

/**
 * Menghitung rekap total jam lembur dan upah lembur yang sudah disetujui pada periode YYYY-MM.
 */
export function summarizeOvertimeForPeriod(
  overtimes: Pick<OvertimeDoc, 'uid' | 'periodeBulan' | 'durasiJam' | 'estimasiUpah' | 'status'>[],
  uid: string,
  periodeBulan: string
): OvertimePeriodSummary {
  let totalJamDisetujui = 0;
  let totalUpahDisetujui = 0;
  let jumlahDisetujui = 0;
  let jumlahMenunggu = 0;

  for (const item of overtimes) {
    if (item.uid !== uid || item.periodeBulan !== periodeBulan) continue;
    if (item.status === 'disetujui') {
      totalJamDisetujui += item.durasiJam;
      totalUpahDisetujui += item.estimasiUpah;
      jumlahDisetujui++;
    } else if (item.status === 'menunggu') {
      jumlahMenunggu++;
    }
  }

  return {
    periodeBulan,
    totalJamDisetujui: Math.round(totalJamDisetujui * 100) / 100,
    totalUpahDisetujui: Math.round(totalUpahDisetujui),
    jumlahDisetujui,
    jumlahMenunggu,
  };
}
