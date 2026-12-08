/**
 * Utilitas Perhitungan Hari Kerja & Format Tanggal WITA (dd MMMM yyyy)
 * Digunakan oleh modul Cuti, Kalender Tim, dan Rekap Bulanan.
 */
import type { EmployeeScheduleExceptionDoc, JamKerjaConfig } from '../types';
import { getEffectiveWorkScheduleForDate } from './scheduleResolver';

const BULAN_ID = [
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
];

const DAY_NAME_TO_INDEX: Record<string, number> = {
  minggu: 0,
  ahad: 0,
  senin: 1,
  selasa: 2,
  rabu: 3,
  kamis: 4,
  jumat: 5,
  "jum'at": 5,
  sabtu: 6,
};

/**
 * Memformat tanggal YYYY-MM-DD ke format wajib KSA: "dd MMMM yyyy" (misal: "06 Desember 2026").
 */
export function formatTanggalDdMmmmYyyy(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '-';
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  const bulan = BULAN_ID[m - 1] || '-';
  const dd = String(d).padStart(2, '0');
  return `${dd} ${bulan} ${y}`;
}

/**
 * Mengurai string hari kerja dari JamKerjaConfig (misal "Senin - Sabtu", "Senin - Jumat", "Senin, Selasa, Rabu")
 * menjadi Set index hari JS (0=Minggu .. 6=Sabtu).
 */
export function parseHariKerjaIndices(hariKerjaStr: string): Set<number> {
  const clean = (hariKerjaStr || 'Senin - Sabtu').trim().toLowerCase();

  // Format rentang: "Senin - Sabtu" atau "Senin s/d Jumat"
  const rangeParts = clean.split(/\s*(?:-|–|s\/d|sd|sampai)\s*/);
  if (rangeParts.length === 2) {
    const startIdx = DAY_NAME_TO_INDEX[rangeParts[0]];
    const endIdx = DAY_NAME_TO_INDEX[rangeParts[1]];
    if (startIdx !== undefined && endIdx !== undefined) {
      const result = new Set<number>();
      let cursor = startIdx;
      for (let guard = 0; guard < 7; guard++) {
        result.add(cursor);
        if (cursor === endIdx) break;
        cursor = (cursor + 1) % 7;
      }
      return result;
    }
  }

  // Format daftar koma: "Senin, Rabu, Jumat"
  const tokens = clean.split(/[,;]+/).map((t) => t.trim());
  const parsed = new Set<number>();
  for (const t of tokens) {
    const idx = DAY_NAME_TO_INDEX[t];
    if (idx !== undefined) parsed.add(idx);
  }
  if (parsed.size > 0) return parsed;

  // Fallback aman: Senin - Sabtu (1..6)
  return new Set([1, 2, 3, 4, 5, 6]);
}

function parseIsoUtcMidnight(isoDate: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

function toIsoUtc(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface HitungHariKerjaOptions {
  tglMulai: string; // YYYY-MM-DD
  tglSelesai: string; // YYYY-MM-DD
  hariKerjaStr?: string;
  holidaysSet?: Set<string>;
  setengahHari?: boolean;
  uid?: string;
  jamKerja?: Partial<JamKerjaConfig> | null;
  employeeExceptions?: EmployeeScheduleExceptionDoc[];
}

export interface HitungHariKerjaResult {
  valid: boolean;
  jumlahHariKerja: number;
  tanggalKerjaList: string[];
  jumlahHariLiburTerlewati: number;
  error?: string;
}

/**
 * Menghitung jumlah hari kerja antara tglMulai s/d tglSelesai (inklusif)
 * berdasarkan prioritas: Jadwal Khusus Pegawai -> Jadwal Harian Standar -> Default,
 * serta daftar tanggal merah (`holidaysSet`).
 */
export function hitungHariKerja(opts: HitungHariKerjaOptions): HitungHariKerjaResult {
  const startDt = parseIsoUtcMidnight(opts.tglMulai);
  const endDt = parseIsoUtcMidnight(opts.tglSelesai);
  if (!startDt || !endDt) {
    return {
      valid: false,
      jumlahHariKerja: 0,
      tanggalKerjaList: [],
      jumlahHariLiburTerlewati: 0,
      error: 'Format tanggal tidak valid (wajib YYYY-MM-DD).',
    };
  }

  if (endDt.getTime() < startDt.getTime()) {
    return {
      valid: false,
      jumlahHariKerja: 0,
      tanggalKerjaList: [],
      jumlahHariLiburTerlewati: 0,
      error: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.',
    };
  }

  if (opts.setengahHari && opts.tglMulai !== opts.tglSelesai) {
    return {
      valid: false,
      jumlahHariKerja: 0,
      tanggalKerjaList: [],
      jumlahHariLiburTerlewati: 0,
      error: 'Cuti setengah hari hanya berlaku untuk 1 tanggal yang sama.',
    };
  }

  const holidays = opts.holidaysSet || new Set<string>();
  const useScheduleResolver = Boolean(opts.jamKerja || (opts.employeeExceptions && opts.employeeExceptions.length > 0));
  const resolvedJamKerja: Partial<JamKerjaConfig> | undefined = opts.jamKerja
    ? {
        ...opts.jamKerja,
        hariKerja: opts.hariKerjaStr || opts.jamKerja.hariKerja,
      }
    : useScheduleResolver
    ? { hariKerja: opts.hariKerjaStr || 'Senin - Sabtu' }
    : undefined;
  const workingDayIndices = parseHariKerjaIndices(opts.hariKerjaStr || 'Senin - Sabtu');

  const tanggalKerjaList: string[] = [];
  let jumlahHariLiburTerlewati = 0;

  const cursor = new Date(startDt.getTime());
  // Batasi loop maksimal 366 hari per sekali hitung
  for (let i = 0; i < 366 && cursor.getTime() <= endDt.getTime(); i++) {
    const iso = toIsoUtc(cursor);
    if (useScheduleResolver) {
      const effective = getEffectiveWorkScheduleForDate({
        uid: opts.uid,
        isoDate: iso,
        jamKerja: resolvedJamKerja,
        holidaysSet: holidays,
        exceptions: opts.employeeExceptions,
      });
      if (effective.aktif) {
        tanggalKerjaList.push(iso);
      } else if (effective.isHoliday) {
        jumlahHariLiburTerlewati++;
      }
    } else {
      const dayIdx = cursor.getUTCDay();
      if (workingDayIndices.has(dayIdx)) {
        if (holidays.has(iso)) {
          jumlahHariLiburTerlewati++;
        } else {
          tanggalKerjaList.push(iso);
        }
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  if (opts.setengahHari) {
    const hariKerja = tanggalKerjaList.length === 1 ? 0.5 : 0;
    return {
      valid: hariKerja > 0,
      jumlahHariKerja: hariKerja,
      tanggalKerjaList,
      jumlahHariLiburTerlewati,
      error: hariKerja === 0 ? 'Tanggal yang dipilih merupakan hari libur atau non-kerja.' : undefined,
    };
  }

  return {
    valid: tanggalKerjaList.length > 0,
    jumlahHariKerja: tanggalKerjaList.length,
    tanggalKerjaList,
    jumlahHariLiburTerlewati,
    error:
      tanggalKerjaList.length === 0
        ? 'Rentang tanggal tidak memiliki hari kerja aktif.'
        : undefined,
  };
}

/**
 * Menghitung jumlah bulan kerja penuh dari tglMasuk hingga tanggal acuan.
 */
export function hitungMasaKerjaBulan(tglMasukIso: string, acuanIso: string): number {
  const masuk = parseIsoUtcMidnight(tglMasukIso);
  const acuan = parseIsoUtcMidnight(acuanIso);
  if (!masuk || !acuan || acuan.getTime() < masuk.getTime()) return 0;

  let months =
    (acuan.getUTCFullYear() - masuk.getUTCFullYear()) * 12 +
    (acuan.getUTCMonth() - masuk.getUTCMonth());
  if (acuan.getUTCDate() < masuk.getUTCDate()) {
    months--;
  }
  return Math.max(0, months);
}
