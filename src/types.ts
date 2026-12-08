import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'Admin' | 'Pengawas' | 'Pengurus' | 'Pegawai';
export type PresensiType = 'masuk' | 'pulang';

export const APP_VERSION = '2.0.0-firebase';

export const ORG_CONFIG = {
  nama: 'Koperasi Karya Sedana Artha',
  tagline: 'Bersatu dalam karya, bertumbuh bersama sejahtera',
  badanHukum: 'Badan Hukum No. 008920/BH/M.KUKM.2/VI/2018 | Tanggal 16 Juni 2018',
  alamat: 'Jl. Rampai, Br. Cengkok, Baha, Kec. Mengwi, Kab. Badung',
  telp: '082135296232',
  email: 'kopksa16@gmail.com',
  adminDatabaseEmail: 'kopksa162@gmail.com',
  sosmed: {
    instagram: 'kop_karyasedanaartha',
    tiktok: 'kop_karyasedanaartha',
    facebook: 'Koperasi Karya Sedana Artha',
  },
  timezone: 'Asia/Makassar',
} as const;

export const DEFAULT_OFFICE: LokasiKantor = {
  id: 'LOK-001',
  nama: 'Kantor Pusat KSA',
  alamat: 'Jl. Rampai, Br. Cengkok, Baha, Kec. Mengwi, Kab. Badung',
  lat: -8.5398,
  lng: 115.1845,
  radiusMeter: 50,
  aktif: true,
  updatedBy: 'system',
};

export type DayKeyIndo =
  | 'senin'
  | 'selasa'
  | 'rabu'
  | 'kamis'
  | 'jumat'
  | 'sabtu'
  | 'minggu';

export const DAY_KEYS_INDO: readonly DayKeyIndo[] = [
  'senin',
  'selasa',
  'rabu',
  'kamis',
  'jumat',
  'sabtu',
  'minggu',
] as const;

export const DAY_LABEL_INDO: Record<DayKeyIndo, string> = {
  senin: 'Senin',
  selasa: 'Selasa',
  rabu: 'Rabu',
  kamis: 'Kamis',
  jumat: 'Jumat',
  sabtu: 'Sabtu',
  minggu: 'Minggu',
};

export interface DailyWorkSchedule {
  aktif: boolean;
  jamMasuk: string;
  jamPulang: string;
  toleransiMenit: number;
}

export type WeeklyScheduleMap = Record<DayKeyIndo, DailyWorkSchedule>;

export const DEFAULT_WEEKLY_SCHEDULE: WeeklyScheduleMap = {
  senin: { aktif: true, jamMasuk: '08:00', jamPulang: '17:00', toleransiMenit: 15 },
  selasa: { aktif: true, jamMasuk: '08:00', jamPulang: '17:00', toleransiMenit: 15 },
  rabu: { aktif: true, jamMasuk: '08:00', jamPulang: '17:00', toleransiMenit: 15 },
  kamis: { aktif: true, jamMasuk: '08:00', jamPulang: '17:00', toleransiMenit: 15 },
  jumat: { aktif: true, jamMasuk: '08:00', jamPulang: '17:00', toleransiMenit: 15 },
  sabtu: { aktif: true, jamMasuk: '08:00', jamPulang: '17:00', toleransiMenit: 15 },
  minggu: { aktif: false, jamMasuk: '08:00', jamPulang: '17:00', toleransiMenit: 15 },
};

export const DEFAULT_JAM_KERJA: JamKerjaConfig = {
  id: 'JAM-001',
  nama: 'Jam Kerja Reguler KSA',
  jamMasuk: '08:00',
  jamPulang: '17:00',
  toleransiMenit: 15,
  hariKerja: 'Senin - Sabtu',
  jadwalHarian: DEFAULT_WEEKLY_SCHEDULE,
  aktif: true,
  updatedBy: 'system',
};

// Konstanta validasi sinkron dengan firebase-blueprint.json & firestore.rules
export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  TIME_PATTERN: /^[0-2][0-9]:[0-5][0-9]$/,
  DAY_KEY_PATTERN: /^[0-9]{8}$/,
  NAMA_MIN: 2,
  NAMA_MAX: 100,
  NIP_MAX: 40,
  JABATAN_MAX: 80,
  EMAIL_MIN: 5,
  EMAIL_MAX: 150,
  NO_HP_MAX: 25,
  LOKASI_NAMA_MAX: 120,
  LOKASI_ALAMAT_MAX: 250,
  RADIUS_MIN: 10,
  RADIUS_MAX: 500,
  TOLERANSI_MIN: 0,
  TOLERANSI_MAX: 120,
  HARI_KERJA_MAX: 30,
  STATUS_MAX: 50,
  DEVICE_MODEL_MAX: 120,
  ANDROID_VER_MAX: 40,
  APP_VER_MAX: 30,
  FOTO_DATAURL_MAX: 32000,
  AUDIT_DETAIL_MAX: 500,
  USERNAME_MIN: 3,
  USERNAME_MAX: 30,
  USERNAME_PATTERN: /^[a-z0-9._-]{3,30}$/,
  RECOVERY_EMAIL_PATTERN: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
  WHATSAPP_PATTERN: /^628[0-9]{7,13}$/,
} as const;

export function sanitizeStr(val: string | undefined | null, maxLen: number, fallback = ''): string {
  const clean = (val ?? '').trim();
  if (!clean) return fallback.slice(0, maxLen);
  return clean.slice(0, maxLen);
}

export function sanitizeId(val: string | undefined | null, fallback = 'LOK-001'): string {
  const clean = (val ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return (clean || fallback).slice(0, 64);
}

export interface UserProfile {
  uid: string;
  nama: string;
  role: UserRole;
  nip: string;
  jabatan: string;
  jabatanKode?: string;
  tglMasuk?: string;
  statusKepegawaian?: 'tetap' | 'kontrak' | 'magang' | 'pengurus' | 'pengawas';
  unit?: string;
  lokasiId: string;
  aktif: boolean;
  inviteId?: string;
  username?: string;
  recoveryEmail?: string;
  whatsappNumber?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  noHp: string;
  updatedAt?: Timestamp;
}

export interface UserInvite {
  id: string;
  email: string;
  nama: string;
  role: UserRole;
  nip: string;
  jabatan: string;
  jabatanKode?: string;
  tglMasuk?: string;
  statusKepegawaian?: 'tetap' | 'kontrak' | 'magang' | 'pengurus' | 'pengawas';
  unit?: string;
  noHp: string;
  lokasiId: string;
  aktif: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CombinedUserRow extends UserProfile {
  email?: string;
  noHp?: string;
}

export interface LokasiKantor {
  id: string;
  nama: string;
  alamat: string;
  lat: number;
  lng: number;
  radiusMeter: number;
  aktif: boolean;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface JamKerjaConfig {
  id: string;
  nama: string;
  jamMasuk: string;
  jamPulang: string;
  toleransiMenit: number;
  hariKerja: string;
  jadwalHarian?: Partial<WeeklyScheduleMap>;
  aktif: boolean;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export type ScheduleExceptionScope = 'tanggal_tertentu' | 'rentang_tanggal' | 'hari_tertentu';

export interface EmployeeScheduleExceptionDoc {
  id: string;
  uid: string;
  nama: string;
  nip: string;
  judul: string;
  alasan?: string;
  tipeCakupan?: ScheduleExceptionScope;
  tanggalMulai: string; // YYYY-MM-DD
  tanggalSelesai: string; // YYYY-MM-DD
  hariKhusus?: DayKeyIndo[];
  statusHari: 'kerja' | 'libur';
  jamMasuk?: string;
  jamPulang?: string;
  toleransiMenit?: number;
  lemburDiizinkan?: boolean;
  jamMulaiLembur?: string;
  maksJamLemburHarian?: number;
  kategoriHariLembur?: 'auto' | 'hari_kerja' | 'hari_libur';
  tarifLemburKhusus?: number;
  pengaliLemburKhusus?: number;
  aktif: boolean;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AbsensiRecord {
  id: string;
  uid: string;
  nama: string;
  nip: string;
  role: 'Pengurus' | 'Pegawai';
  dayKey: string; // YYYYMMDD WITA
  timestampServer?: Timestamp;
  waktuWita: string; // YYYY-MM-DD HH:mm:ss
  lokasiId: string;
  type: PresensiType;
  lat: number;
  lng: number;
  accuracy: number;
  jarakMeter: number;
  dalamRadius: boolean;
  statusKedisiplinan: string;
  deviceModel: string;
  androidVersion: string;
  appVersion: string;
  mockDetected: boolean;
  devOptions: boolean;
  hasPhoto: boolean;
  sumber?: 'selfie' | 'lupa_absen';
  lupaAbsenId?: string;
  disetujuiOlehUid?: string;
}

export interface AbsensiFoto {
  id: string;
  uid: string;
  role: 'Pengurus' | 'Pegawai';
  fotoDataUrl: string;
  createdAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  aktorUid: string;
  aktorNama: string;
  aksi: string;
  target: string;
  detail: string;
  timestamp?: Timestamp;
}

export interface GeoLocationState {
  lat: number;
  lng: number;
  accuracy: number;
  distanceMeters: number;
  inRadius: boolean;
  mockDetected: boolean;
  devOptions: boolean;
  source: 'android' | 'browser';
  timestamp: number;
}

export interface AndroidDeviceInfo {
  model?: string;
  manufacturer?: string;
  androidVersion?: string;
  sdkInt?: number;
  appVersion?: string;
  isDevOptionsEnabled?: boolean;
  isAdbEnabled?: boolean;
  isMockAppInstalled?: boolean;
  isSecure?: boolean;
}

export interface AndroidLocationPayload {
  ok: boolean;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  mockDetected?: boolean;
  timestamp?: number;
  error?: string;
}

declare global {
  interface Window {
    AndroidBridge?: {
      isAndroid?: () => boolean;
      getDeviceInfo?: () => string;
      getBridgeCapabilities?: () => string;
      requestSecureLocation?: () => void;
      saveFile?: (base64Data: string, fileName: string, mimeType: string) => void;
      openExternalUrl?: (url: string) => void;
      showToast?: (message: string) => void;
    };
    onAndroidLocationReceived?: (payload: AndroidLocationPayload) => void;
  }
}

export function getWitaParts(date: Date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: ORG_CONFIG.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

export function getDayKeyWita(date: Date = new Date()): string {
  const p = getWitaParts(date);
  return `${p.year}${p.month}${p.day}`;
}

export function getIsoDateWita(date: Date = new Date()): string {
  const p = getWitaParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

export function formatWitaTime(date: Date = new Date()): string {
  const p = getWitaParts(date);
  return `${p.hour}:${p.minute}:${p.second}`;
}

export function formatWitaTimestampString(date: Date = new Date()): string {
  const p = getWitaParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

export function formatWitaReadableDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: ORG_CONFIG.timezone,
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function dayKeyToIsoDate(dayKey: string): string {
  if (!dayKey || dayKey.length !== 8) return dayKey || '-';
  return `${dayKey.slice(0, 4)}-${dayKey.slice(4, 6)}-${dayKey.slice(6, 8)}`;
}

/**
 * Menghitung jarak antara dua koordinat GPS dalam satuan meter menggunakan Rumus Haversine.
 */
export function calculateDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function computeStatusKedisiplinan(
  type: PresensiType,
  jamKerja: Pick<JamKerjaConfig, 'jamMasuk' | 'jamPulang' | 'toleransiMenit'>,
  date: Date = new Date()
): string {
  const p = getWitaParts(date);
  const nowMinutes = parseInt(p.hour, 10) * 60 + parseInt(p.minute, 10);

  if (type === 'masuk') {
    const [mH, mM] = jamKerja.jamMasuk.split(':').map((n) => parseInt(n, 10));
    const batasMinutes = mH * 60 + mM + (jamKerja.toleransiMenit || 0);
    if (nowMinutes <= batasMinutes) {
      return 'Tepat Waktu';
    }
    const diff = nowMinutes - (mH * 60 + mM);
    return `Terlambat (${diff} mnt)`;
  }

  const [pH, pM] = jamKerja.jamPulang.split(':').map((n) => parseInt(n, 10));
  const pulangMinutes = pH * 60 + pM;
  if (nowMinutes < pulangMinutes) {
    return 'Pulang Awal';
  }
  return 'Selesai Tugas';
}

export function getDeviceMetadata(): {
  deviceModel: string;
  androidVersion: string;
  appVersion: string;
  devOptions: boolean;
} {
  try {
    if (window.AndroidBridge && typeof window.AndroidBridge.getDeviceInfo === 'function') {
      const parsed: AndroidDeviceInfo = JSON.parse(window.AndroidBridge.getDeviceInfo());
      const model = [parsed.manufacturer, parsed.model].filter(Boolean).join(' ') || 'Android Native';
      return {
        deviceModel: sanitizeStr(model, BLUEPRINT_LIMITS.DEVICE_MODEL_MAX, 'Android Device'),
        androidVersion: sanitizeStr(parsed.androidVersion ? `Android ${parsed.androidVersion}` : 'Android', BLUEPRINT_LIMITS.ANDROID_VER_MAX, 'Android'),
        appVersion: sanitizeStr(parsed.appVersion || APP_VERSION, BLUEPRINT_LIMITS.APP_VER_MAX, APP_VERSION),
        devOptions: Boolean(parsed.isDevOptionsEnabled || parsed.isAdbEnabled),
      };
    }
  } catch {
    // fallback browser info
  }

  const ua = navigator.userAgent || '';
  let model = 'Browser / PWA Web';
  if (/Android/i.test(ua)) model = 'Android Browser / PWA';
  else if (/iPhone|iPad/i.test(ua)) model = 'iOS Safari / PWA';
  else if (/Windows|Macintosh|Linux/i.test(ua)) model = 'Desktop Browser';

  return {
    deviceModel: sanitizeStr(model, BLUEPRINT_LIMITS.DEVICE_MODEL_MAX, 'PWA Browser'),
    androidVersion: sanitizeStr(navigator.platform || 'Web', BLUEPRINT_LIMITS.ANDROID_VER_MAX, 'Web'),
    appVersion: APP_VERSION,
    devOptions: false,
  };
}
