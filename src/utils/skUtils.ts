import type { UserProfile } from '../types';
import type { SkDocumentDoc, SkStatus } from '../types/kepegawaian';

const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const KODE_RE = /^[a-z0-9_]+$/;
const HTTP_URL_RE = /^https?:\/\/\S+$/i;

export interface SkValidationResult {
  valid: boolean;
  error?: string;
}

export type EffectiveSkStatus = SkStatus | 'segera_berakhir';

export interface SkValidityEvaluation {
  effectiveStatus: EffectiveSkStatus;
  sisaHari?: number;
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00Z`).getTime();
  const to = new Date(`${toIso}T00:00:00Z`).getTime();
  return Math.round((to - from) / (1000 * 60 * 60 * 24));
}

export function validateSkInput(params: {
  nomorSk: string;
  judul: string;
  jenisKode: string;
  targetUid: string;
  tanggalTerbit: string;
  tanggalBerlaku: string;
  tanggalBerakhir?: string;
  fileUrl: string;
}): SkValidationResult {
  const nomor = params.nomorSk.trim();
  const judul = params.judul.trim();
  const fileUrl = params.fileUrl.trim();
  const tglAkhir = (params.tanggalBerakhir || '').trim();

  if (nomor.length < 3 || nomor.length > 60) {
    return { valid: false, error: 'Nomor SK wajib diisi 3 hingga 60 karakter.' };
  }
  if (judul.length < 3 || judul.length > 140) {
    return { valid: false, error: 'Judul SK wajib diisi 3 hingga 140 karakter.' };
  }
  if (!KODE_RE.test(params.jenisKode)) {
    return { valid: false, error: 'Kode jenis SK tidak valid.' };
  }
  if (!params.targetUid.trim()) {
    return { valid: false, error: 'Penerima SK wajib dipilih.' };
  }
  if (!ISO_DATE_RE.test(params.tanggalTerbit) || !ISO_DATE_RE.test(params.tanggalBerlaku)) {
    return { valid: false, error: 'Tanggal terbit dan tanggal berlaku wajib berformat YYYY-MM-DD.' };
  }
  if (tglAkhir) {
    if (!ISO_DATE_RE.test(tglAkhir)) {
      return { valid: false, error: 'Tanggal berakhir SK wajib berformat YYYY-MM-DD.' };
    }
    if (tglAkhir < params.tanggalBerlaku) {
      return { valid: false, error: 'Tanggal berakhir SK tidak boleh sebelum tanggal berlaku.' };
    }
  }
  if (!HTTP_URL_RE.test(fileUrl) || fileUrl.length < 10 || fileUrl.length > 400) {
    return {
      valid: false,
      error: 'Tautan berkas PDF SK wajib berupa URL http:// atau https:// yang valid (10–400 karakter).',
    };
  }

  return { valid: true };
}

/**
 * Mengevaluasi masa berlaku efektif SK berdasarkan status tersimpan dan tanggalBerakhir.
 * Mengembalikan 'segera_berakhir' bila masa berlaku tersisa <= 30 hari.
 */
export function evaluateSkValidity(
  sk: Pick<SkDocumentDoc, 'status' | 'tanggalBerakhir'>,
  todayIso: string
): SkValidityEvaluation {
  if (sk.status === 'dicabut') {
    return { effectiveStatus: 'dicabut' };
  }
  if (sk.status === 'kedaluwarsa') {
    return { effectiveStatus: 'kedaluwarsa' };
  }
  if (sk.tanggalBerakhir && ISO_DATE_RE.test(sk.tanggalBerakhir) && ISO_DATE_RE.test(todayIso)) {
    const sisa = diffDaysIso(todayIso, sk.tanggalBerakhir);
    if (sisa < 0) {
      return { effectiveStatus: 'kedaluwarsa', sisaHari: sisa };
    }
    if (sisa <= 30) {
      return { effectiveStatus: 'segera_berakhir', sisaHari: sisa };
    }
    return { effectiveStatus: 'berlaku', sisaHari: sisa };
  }
  return { effectiveStatus: 'berlaku' };
}

export function canUserManageSk(
  viewer: Pick<UserProfile, 'role' | 'jabatanKode' | 'aktif'>
): boolean {
  if (!viewer.aktif) return false;
  if (viewer.role === 'Admin') return true;
  return viewer.role === 'Pengurus' && (viewer.jabatanKode || '') === 'ketua';
}

export function canUserReadSk(
  sk: Pick<SkDocumentDoc, 'targetUid' | 'sensitif'>,
  viewer: Pick<UserProfile, 'uid' | 'role' | 'jabatanKode' | 'aktif'>
): boolean {
  if (!viewer.aktif) return false;
  if (sk.targetUid === viewer.uid) return true;
  if (viewer.role === 'Admin' || viewer.role === 'Pengawas') return true;
  if (viewer.role === 'Pengurus') {
    if ((viewer.jabatanKode || '') === 'ketua') return true;
    return !sk.sensitif;
  }
  return false;
}

export function isGoogleDriveUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'drive.google.com' ||
      parsed.hostname === 'docs.google.com' ||
      parsed.hostname.endsWith('.drive.google.com')
    );
  } catch {
    return false;
  }
}
