import {
  DAY_KEYS_INDO,
  DAY_LABEL_INDO,
  DEFAULT_JAM_KERJA,
  type DailyWorkSchedule,
  type DayKeyIndo,
  type EmployeeScheduleExceptionDoc,
  type JamKerjaConfig,
  type WeeklyScheduleMap,
} from '../types';
import {
  DEFAULT_PAY_COMPONENTS,
  type OvertimeKategoriHari,
  type PayComponentsConfig,
} from '../types/kepegawaian';

const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const DAY_KEY_WITA_RE = /^[0-9]{8}$/;
const TIME_HM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

const JS_DAY_TO_KEY: Record<number, DayKeyIndo> = {
  0: 'minggu',
  1: 'senin',
  2: 'selasa',
  3: 'rabu',
  4: 'kamis',
  5: 'jumat',
  6: 'sabtu',
};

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

function parseLegacyWorkingDayKeys(hariKerjaStr?: string): Set<DayKeyIndo> {
  const clean = (hariKerjaStr || 'Senin - Sabtu').trim().toLowerCase();
  const rangeParts = clean.split(/\s*(?:-|–|s\/d|sd|sampai)\s*/);
  if (rangeParts.length === 2) {
    const startIdx = DAY_NAME_TO_INDEX[rangeParts[0]];
    const endIdx = DAY_NAME_TO_INDEX[rangeParts[1]];
    if (startIdx !== undefined && endIdx !== undefined) {
      const result = new Set<DayKeyIndo>();
      let cursor = startIdx;
      for (let guard = 0; guard < 7; guard++) {
        const key = JS_DAY_TO_KEY[cursor];
        if (key) result.add(key);
        if (cursor === endIdx) break;
        cursor = (cursor + 1) % 7;
      }
      return result;
    }
  }

  const tokens = clean.split(/[,;]+/).map((t) => t.trim());
  const parsed = new Set<DayKeyIndo>();
  for (const t of tokens) {
    const idx = DAY_NAME_TO_INDEX[t];
    if (idx !== undefined) {
      const key = JS_DAY_TO_KEY[idx];
      if (key) parsed.add(key);
    }
  }
  if (parsed.size > 0) return parsed;
  return new Set(['senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu']);
}

export function isoDateToDayKeyIndo(isoDate: string): DayKeyIndo | null {
  if (!ISO_DATE_RE.test(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return JS_DAY_TO_KEY[dt.getUTCDay()] ?? null;
}

export function dayKeyWitaToIsoDate(dayKey: string): string | null {
  if (!DAY_KEY_WITA_RE.test(dayKey)) return null;
  return `${dayKey.slice(0, 4)}-${dayKey.slice(4, 6)}-${dayKey.slice(6, 8)}`;
}

function parseIsoUtcMs(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  return Date.UTC(y, m - 1, d);
}

function validHm(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  return TIME_HM_RE.test(val) ? val : undefined;
}

function clampToleransi(val: unknown, fallback: number): number {
  if (typeof val !== 'number' || Number.isNaN(val)) return fallback;
  return Math.min(120, Math.max(0, Math.round(val)));
}

/**
 * Membangun jadwal 7 hari (Senin - Minggu) yang lengkap dari JamKerjaConfig
 * dengan fallback aman ke pengaturan flat lama (`hariKerja`, `jamMasuk`, `jamPulang`, `toleransiMenit`).
 */
export function buildWeeklyScheduleFromJamKerja(
  jamKerja?: Partial<JamKerjaConfig> | null
): WeeklyScheduleMap {
  const legacyDays = parseLegacyWorkingDayKeys(jamKerja?.hariKerja || DEFAULT_JAM_KERJA.hariKerja);
  const baseMasuk = validHm(jamKerja?.jamMasuk) || DEFAULT_JAM_KERJA.jamMasuk;
  const basePulang = validHm(jamKerja?.jamPulang) || DEFAULT_JAM_KERJA.jamPulang;
  const baseTol = clampToleransi(jamKerja?.toleransiMenit, DEFAULT_JAM_KERJA.toleransiMenit);

  const out = {} as WeeklyScheduleMap;
  for (const dayKey of DAY_KEYS_INDO) {
    const custom = jamKerja?.jadwalHarian?.[dayKey];
    if (custom) {
      out[dayKey] = {
        aktif: typeof custom.aktif === 'boolean' ? custom.aktif : legacyDays.has(dayKey),
        jamMasuk: validHm(custom.jamMasuk) || baseMasuk,
        jamPulang: validHm(custom.jamPulang) || basePulang,
        toleransiMenit: clampToleransi(custom.toleransiMenit, baseTol),
      };
    } else {
      out[dayKey] = {
        aktif: legacyDays.has(dayKey),
        jamMasuk: baseMasuk,
        jamPulang: basePulang,
        toleransiMenit: baseTol,
      };
    }
  }
  return out;
}

/**
 * Menghasilkan label ringkas <= 30 karakter (misal "Senin - Sabtu", "Senin - Jumat")
 * agar field lama `hariKerja` selalu sinkron dengan `jadwalHarian`.
 */
export function summarizeWeeklyScheduleLabel(jadwal: WeeklyScheduleMap): string {
  const activeIndices: number[] = [];
  DAY_KEYS_INDO.forEach((k, idx) => {
    if (jadwal[k]?.aktif) activeIndices.push(idx);
  });

  if (activeIndices.length === 0) return 'Libur Semua';
  if (activeIndices.length === 7) return 'Senin - Minggu';

  // Cek apakah berurutan dari indeks pertama hingga terakhir
  const first = activeIndices[0];
  const last = activeIndices[activeIndices.length - 1];
  const contiguous = activeIndices.length === last - first + 1;
  if (contiguous && activeIndices.length >= 2) {
    const full = `${DAY_LABEL_INDO[DAY_KEYS_INDO[first]]} - ${DAY_LABEL_INDO[DAY_KEYS_INDO[last]]}`;
    if (full.length <= 30) return full;
  }

  const shortNames = activeIndices.map((idx) => DAY_LABEL_INDO[DAY_KEYS_INDO[idx]].slice(0, 3));
  const joined = shortNames.join(', ');
  if (joined.length <= 30) return joined;
  return `${activeIndices.length} Hari Kerja`;
}

/**
 * Mencari pengecualian jadwal pegawai yang paling spesifik untuk tanggal tertentu.
 */
export function findMatchingEmployeeException(params: {
  uid?: string;
  isoDate: string;
  exceptions?: EmployeeScheduleExceptionDoc[];
}): EmployeeScheduleExceptionDoc | null {
  const { uid, isoDate, exceptions } = params;
  if (!exceptions || exceptions.length === 0 || !ISO_DATE_RE.test(isoDate)) return null;
  const dayKeyIndo = isoDateToDayKeyIndo(isoDate);
  if (!dayKeyIndo) return null;

  const matches = exceptions.filter((ex) => {
    if (!ex || ex.aktif !== true) return false;
    if (uid && ex.uid !== uid) return false;
    if (!ISO_DATE_RE.test(ex.tanggalMulai) || !ISO_DATE_RE.test(ex.tanggalSelesai)) return false;
    if (isoDate < ex.tanggalMulai || isoDate > ex.tanggalSelesai) return false;
    if (ex.hariKhusus && ex.hariKhusus.length > 0 && !ex.hariKhusus.includes(dayKeyIndo)) {
      return false;
    }
    return true;
  });

  if (matches.length === 0) return null;

  matches.sort((a, b) => {
    const spanA = parseIsoUtcMs(a.tanggalSelesai) - parseIsoUtcMs(a.tanggalMulai);
    const spanB = parseIsoUtcMs(b.tanggalSelesai) - parseIsoUtcMs(b.tanggalMulai);
    if (spanA !== spanB) return spanA - spanB; // Rentang paling sempit / tanggal tunggal menang

    const specA = a.hariKhusus && a.hariKhusus.length > 0 ? 0 : 1;
    const specB = b.hariKhusus && b.hariKhusus.length > 0 ? 0 : 1;
    if (specA !== specB) return specA - specB;

    const tsA = a.updatedAt?.seconds ?? 0;
    const tsB = b.updatedAt?.seconds ?? 0;
    if (tsA !== tsB) return tsB - tsA;

    return (b.id || '').localeCompare(a.id || '');
  });

  return matches[0];
}

export type ScheduleResolutionSource = 'khusus_pegawai' | 'harian_standar' | 'default';

export interface EffectiveWorkScheduleResult {
  isoDate: string;
  dayKeyIndo: DayKeyIndo;
  dayLabel: string;
  aktif: boolean;
  isHoliday: boolean;
  jamMasuk: string;
  jamPulang: string;
  toleransiMenit: number;
  source: ScheduleResolutionSource;
  sourceLabel: string;
  exception?: EmployeeScheduleExceptionDoc;
}

/**
 * Menyelesaikan jadwal kerja efektif pegawai pada tanggal tertentu
 * dengan urutan prioritas ketat:
 *   1. Jadwal Khusus Pegawai (EmployeeScheduleExceptionDoc)
 *   2. Jadwal Harian Standar (jamKerja.jadwalHarian[hari])
 *   3. Default (jamKerja flat / DEFAULT_JAM_KERJA)
 */
export function getEffectiveWorkScheduleForDate(params: {
  uid?: string;
  isoDate: string;
  jamKerja?: Partial<JamKerjaConfig> | null;
  holidaysSet?: Set<string>;
  exceptions?: EmployeeScheduleExceptionDoc[];
}): EffectiveWorkScheduleResult {
  const dayKeyIndo = isoDateToDayKeyIndo(params.isoDate) ?? 'senin';
  const dayLabel = DAY_LABEL_INDO[dayKeyIndo];
  const isHoliday = Boolean(params.holidaysSet?.has(params.isoDate));

  const legacyDays = parseLegacyWorkingDayKeys(
    params.jamKerja?.hariKerja || DEFAULT_JAM_KERJA.hariKerja
  );
  const defaultEntry: DailyWorkSchedule = {
    aktif: legacyDays.has(dayKeyIndo),
    jamMasuk: validHm(params.jamKerja?.jamMasuk) || DEFAULT_JAM_KERJA.jamMasuk,
    jamPulang: validHm(params.jamKerja?.jamPulang) || DEFAULT_JAM_KERJA.jamPulang,
    toleransiMenit: clampToleransi(
      params.jamKerja?.toleransiMenit,
      DEFAULT_JAM_KERJA.toleransiMenit
    ),
  };

  const dailyStandard = params.jamKerja?.jadwalHarian?.[dayKeyIndo];
  const hasDailyStandard = Boolean(dailyStandard);
  const baseSchedule: DailyWorkSchedule = dailyStandard
    ? {
        aktif:
          typeof dailyStandard.aktif === 'boolean'
            ? dailyStandard.aktif
            : defaultEntry.aktif,
        jamMasuk: validHm(dailyStandard.jamMasuk) || defaultEntry.jamMasuk,
        jamPulang: validHm(dailyStandard.jamPulang) || defaultEntry.jamPulang,
        toleransiMenit: clampToleransi(dailyStandard.toleransiMenit, defaultEntry.toleransiMenit),
      }
    : defaultEntry;

  const baseSource: ScheduleResolutionSource = hasDailyStandard ? 'harian_standar' : 'default';

  // Prioritas 1: Jadwal Khusus / Pengecualian Pegawai
  const exception = findMatchingEmployeeException({
    uid: params.uid,
    isoDate: params.isoDate,
    exceptions: params.exceptions,
  });

  if (exception) {
    const aktif = exception.statusHari === 'kerja';
    return {
      isoDate: params.isoDate,
      dayKeyIndo,
      dayLabel,
      aktif,
      isHoliday,
      jamMasuk: validHm(exception.jamMasuk) || baseSchedule.jamMasuk,
      jamPulang: validHm(exception.jamPulang) || baseSchedule.jamPulang,
      toleransiMenit:
        typeof exception.toleransiMenit === 'number'
          ? clampToleransi(exception.toleransiMenit, baseSchedule.toleransiMenit)
          : baseSchedule.toleransiMenit,
      source: 'khusus_pegawai',
      sourceLabel: `Jadwal Khusus: ${exception.judul}`,
      exception,
    };
  }

  // Prioritas 2 (Jadwal Harian Standar) & 3 (Default), dipotong hari libur kalender
  const aktifSetelahLibur = baseSchedule.aktif && !isHoliday;
  return {
    isoDate: params.isoDate,
    dayKeyIndo,
    dayLabel,
    aktif: aktifSetelahLibur,
    isHoliday,
    jamMasuk: baseSchedule.jamMasuk,
    jamPulang: baseSchedule.jamPulang,
    toleransiMenit: baseSchedule.toleransiMenit,
    source: baseSource,
    sourceLabel:
      baseSource === 'harian_standar'
        ? `Jadwal Harian (${dayLabel})`
        : 'Jadwal Default',
  };
}

export interface EffectiveOvertimePolicyResult {
  workSchedule: EffectiveWorkScheduleResult;
  diizinkan: boolean;
  alasanBlokir?: string;
  kategoriHari: OvertimeKategoriHari;
  tarifPerJam: number;
  pengaliDipakai: number;
  jamMulaiMinimal?: string;
  maksJamHarian: number;
  source: ScheduleResolutionSource;
  sourceLabel: string;
}

/**
 * Menyelesaikan kebijakan lembur efektif untuk pegawai dan tanggal tertentu
 * dengan urutan prioritas:
 *   1. Pengecualian Khusus Pegawai (EmployeeScheduleExceptionDoc)
 *   2. Aturan Lembur Per Hari (payConfig.aturanLemburPerHari[hari]) & Kategori Hari Kerja Efektif
 *   3. Default (payConfig hari kerja vs hari libur)
 */
export function getEffectiveOvertimePolicyForDate(params: {
  uid?: string;
  isoDate: string;
  jamKerja?: Partial<JamKerjaConfig> | null;
  payConfig?: PayComponentsConfig;
  holidaysSet?: Set<string>;
  exceptions?: EmployeeScheduleExceptionDoc[];
  gajiPokokDasar?: number;
}): EffectiveOvertimePolicyResult {
  const payConfig = params.payConfig ?? DEFAULT_PAY_COMPONENTS;
  const workSchedule = getEffectiveWorkScheduleForDate({
    uid: params.uid,
    isoDate: params.isoDate,
    jamKerja: params.jamKerja,
    holidaysSet: params.holidaysSet,
    exceptions: params.exceptions,
  });

  const ex = workSchedule.exception;
  const dayRule = payConfig.aturanLemburPerHari?.[workSchedule.dayKeyIndo];

  // Tentukan izin lembur
  let diizinkan = true;
  let alasanBlokir: string | undefined;
  if (ex && typeof ex.lemburDiizinkan === 'boolean') {
    diizinkan = ex.lemburDiizinkan;
    if (!diizinkan) {
      alasanBlokir = `Lembur dinonaktifkan oleh aturan khusus pegawai (${ex.judul}) pada tanggal ${params.isoDate}.`;
    }
  } else if (dayRule && dayRule.aktif === false) {
    diizinkan = false;
    alasanBlokir = `Lembur tidak dibuka pada hari ${workSchedule.dayLabel} sesuai pengaturan jam lembur.`;
  }

  // Tentukan kategori hari (hari_kerja vs hari_libur)
  let kategoriHari: OvertimeKategoriHari = workSchedule.aktif ? 'hari_kerja' : 'hari_libur';
  if (ex?.kategoriHariLembur && ex.kategoriHariLembur !== 'auto') {
    kategoriHari = ex.kategoriHariLembur;
  } else if (dayRule?.sebagaiHariLibur) {
    kategoriHari = 'hari_libur';
  }

  // Tentukan batas minimal jam mulai lembur (jika diatur)
  const jamMulaiMinimal =
    validHm(ex?.jamMulaiLembur) ??
    validHm(dayRule?.jamMulaiHitung) ??
    (kategoriHari === 'hari_kerja' ? validHm(payConfig.jamMulaiLemburHariKerja) : undefined);

  // Tentukan batas maksimal jam lembur harian
  const defaultMaksHari =
    kategoriHari === 'hari_libur'
      ? (payConfig.maksJamLemburHariLibur ?? 12)
      : (payConfig.maksJamLemburHariKerja ?? 12);
  const rawMaks =
    typeof ex?.maksJamLemburHarian === 'number' && ex.maksJamLemburHarian > 0
      ? ex.maksJamLemburHarian
      : typeof dayRule?.maksJamHarian === 'number' && dayRule.maksJamHarian > 0
      ? dayRule.maksJamHarian
      : defaultMaksHari;
  const maksJamHarian = Math.min(12, Math.max(0.5, rawMaks));

  // Tentukan pengali & tarif per jam
  const basePengali =
    kategoriHari === 'hari_libur'
      ? (payConfig.pengaliHariLibur ?? payConfig.pengaliLembur ?? 1.5)
      : (payConfig.pengaliLembur ?? 1.5);
  const pengaliDipakai =
    typeof ex?.pengaliLemburKhusus === 'number' && ex.pengaliLemburKhusus >= 0.5
      ? ex.pengaliLemburKhusus
      : typeof dayRule?.pengali === 'number' && dayRule.pengali >= 0.5
      ? dayRule.pengali
      : basePengali;

  const baseFlatRate =
    kategoriHari === 'hari_libur' && typeof payConfig.tarifLemburLiburPerJam === 'number'
      ? payConfig.tarifLemburLiburPerJam
      : payConfig.tarifLemburPerJam;

  let tarifPerJam = Math.max(0, Math.round(baseFlatRate || 0));
  if (typeof ex?.tarifLemburKhusus === 'number' && ex.tarifLemburKhusus >= 0) {
    tarifPerJam = Math.round(ex.tarifLemburKhusus);
  } else if (typeof dayRule?.tarifPerJam === 'number' && dayRule.tarifPerJam >= 0) {
    tarifPerJam = Math.round(dayRule.tarifPerJam);
  } else if (
    payConfig.gunakanRumusProporsional &&
    params.gajiPokokDasar &&
    params.gajiPokokDasar > 0
  ) {
    const pembagi = Math.max(1, payConfig.pembagiJamBulan || 173);
    tarifPerJam = Math.round((params.gajiPokokDasar / pembagi) * Math.max(0.5, pengaliDipakai));
  }

  let source: ScheduleResolutionSource = workSchedule.source;
  let sourceLabel = workSchedule.sourceLabel;
  if (
    ex &&
    (ex.lemburDiizinkan === false ||
      ex.jamMulaiLembur ||
      typeof ex.maksJamLemburHarian === 'number' ||
      (ex.kategoriHariLembur && ex.kategoriHariLembur !== 'auto') ||
      typeof ex.tarifLemburKhusus === 'number' ||
      typeof ex.pengaliLemburKhusus === 'number')
  ) {
    source = 'khusus_pegawai';
    sourceLabel = `Aturan Khusus Lembur: ${ex.judul}`;
  } else if (dayRule) {
    source = 'harian_standar';
    sourceLabel = `Aturan Lembur Hari ${workSchedule.dayLabel}`;
  }

  return {
    workSchedule,
    diizinkan,
    alasanBlokir,
    kategoriHari,
    tarifPerJam,
    pengaliDipakai,
    jamMulaiMinimal,
    maksJamHarian,
    source,
    sourceLabel,
  };
}
