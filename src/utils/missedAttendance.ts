import type { JamKerjaConfig, PresensiType } from '../types';
import type { MissedAttendanceDoc, MissedAttendanceJenis } from '../types/kepegawaian';

export const MAX_DAYS_BACK_LUPA_ABSEN = 30;
export const MONTHLY_LUPA_ABSEN_WARNING_THRESHOLD = 3;

const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const TIME_HM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function parseIsoDayMs(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  return Date.UTC(y, m - 1, d);
}

function parseHmMinutes(hm: string): number {
  const [hh, mm] = hm.split(':').map((n) => parseInt(n, 10));
  return hh * 60 + mm;
}

export function isoDateToDayKey(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

export function buildCorrectionTypes(jenis: MissedAttendanceJenis): PresensiType[] {
  if (jenis === 'keduanya') return ['masuk', 'pulang'];
  return [jenis];
}

export function hasMissedAttendanceOverlap(
  a: MissedAttendanceJenis,
  b: MissedAttendanceJenis
): boolean {
  if (a === 'keduanya' || b === 'keduanya') return true;
  return a === b;
}

export function findConflictingMissedRequest(
  existing: Pick<MissedAttendanceDoc, 'tanggal' | 'jenis' | 'status'>[],
  tanggal: string,
  jenis: MissedAttendanceJenis
): Pick<MissedAttendanceDoc, 'tanggal' | 'jenis' | 'status'> | undefined {
  return existing.find(
    (item) =>
      item.tanggal === tanggal &&
      (item.status === 'menunggu' || item.status === 'disetujui') &&
      hasMissedAttendanceOverlap(item.jenis, jenis)
  );
}

export function countMissedAttendanceInMonth(
  requests: Pick<MissedAttendanceDoc, 'uid' | 'tanggal' | 'status'>[],
  uid: string,
  yyyyMm: string
): number {
  return requests.filter(
    (r) =>
      r.uid === uid &&
      r.tanggal.startsWith(yyyyMm) &&
      (r.status === 'menunggu' || r.status === 'disetujui')
  ).length;
}

export function validateMissedAttendanceInput(params: {
  tanggal: string;
  todayIso: string;
  jenis: MissedAttendanceJenis;
  jamMasukDiajukan?: string;
  jamPulangDiajukan?: string;
  alasan: string;
  buktiPendukungUrl?: string;
  maxDaysBack?: number;
}): { valid: boolean; error?: string } {
  const { tanggal, todayIso, jenis, jamMasukDiajukan, jamPulangDiajukan, alasan, buktiPendukungUrl } =
    params;
  const maxDaysBack = params.maxDaysBack ?? MAX_DAYS_BACK_LUPA_ABSEN;

  if (!ISO_DATE_RE.test(tanggal)) {
    return { valid: false, error: 'Format tanggal wajib YYYY-MM-DD.' };
  }
  if (tanggal > todayIso) {
    return {
      valid: false,
      error: 'Pengajuan lupa absen tidak dapat dibuat untuk tanggal di masa depan.',
    };
  }

  const diffDays = Math.round((parseIsoDayMs(todayIso) - parseIsoDayMs(tanggal)) / 86400000);
  if (diffDays > maxDaysBack) {
    return {
      valid: false,
      error: `Pengajuan lupa absen maksimal ${maxDaysBack} hari ke belakang dari hari ini.`,
    };
  }

  const needMasuk = jenis === 'masuk' || jenis === 'keduanya';
  const needPulang = jenis === 'pulang' || jenis === 'keduanya';

  if (needMasuk && (!jamMasukDiajukan || !TIME_HM_RE.test(jamMasukDiajukan))) {
    return { valid: false, error: 'Jam masuk yang diajukan wajib valid (format HH:mm).' };
  }
  if (needPulang && (!jamPulangDiajukan || !TIME_HM_RE.test(jamPulangDiajukan))) {
    return { valid: false, error: 'Jam pulang yang diajukan wajib valid (format HH:mm).' };
  }
  if (needMasuk && needPulang && jamMasukDiajukan && jamPulangDiajukan) {
    if (parseHmMinutes(jamPulangDiajukan) <= parseHmMinutes(jamMasukDiajukan)) {
      return {
        valid: false,
        error: 'Jam pulang yang diajukan harus lebih akhir daripada jam masuk.',
      };
    }
  }

  const cleanAlasan = alasan.trim();
  if (cleanAlasan.length < 5) {
    return { valid: false, error: 'Alasan lupa absen wajib diisi minimal 5 karakter.' };
  }

  const cleanUrl = (buktiPendukungUrl || '').trim();
  if (cleanUrl && !/^https?:\/\//i.test(cleanUrl)) {
    return { valid: false, error: 'Tautan bukti pendukung wajib diawali https:// atau http://' };
  }

  return { valid: true };
}

/**
 * Menghitung label status kedisiplinan untuk catatan presensi hasil koreksi lupa absen (<= 50 karakter).
 */
export function computeCorrectionStatusKedisiplinan(
  type: PresensiType,
  submittedHm: string,
  jamKerja: Pick<JamKerjaConfig, 'jamMasuk' | 'jamPulang' | 'toleransiMenit'>
): string {
  const actualMin = parseHmMinutes(submittedHm);
  if (type === 'masuk') {
    const targetMin = parseHmMinutes(jamKerja.jamMasuk) + (jamKerja.toleransiMenit || 0);
    if (actualMin <= targetMin) return 'Lupa Absen (Tepat Waktu)';
    const lateMin = actualMin - parseHmMinutes(jamKerja.jamMasuk);
    return `Lupa Absen (Terlambat ${lateMin}m)`.slice(0, 50);
  }
  const targetPulang = parseHmMinutes(jamKerja.jamPulang);
  if (actualMin < targetPulang) {
    return 'Lupa Absen (Pulang Awal)';
  }
  return 'Lupa Absen (Tepat Waktu)';
}
