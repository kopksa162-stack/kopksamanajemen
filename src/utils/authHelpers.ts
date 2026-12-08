import type { UserProfile } from '../types';

export const INTERNAL_AUTH_DOMAIN = '@ksa.internal';
export const USERNAME_PATTERN = /^[a-z0-9._-]{3,30}$/;
export const RECOVERY_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const WHATSAPP_NUMBER_PATTERN = /^628[0-9]{7,13}$/;

export function normalizeUsername(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.endsWith(INTERNAL_AUTH_DOMAIN)) {
    return trimmed.slice(0, -INTERNAL_AUTH_DOMAIN.length);
  }
  return trimmed;
}

export function isValidUsername(raw: string | undefined | null): boolean {
  const normalized = normalizeUsername(raw);
  return USERNAME_PATTERN.test(normalized);
}

export function usernameToInternalEmail(username: string): string {
  const normalized = normalizeUsername(username);
  if (!USERNAME_PATTERN.test(normalized)) {
    throw new Error('Username harus 3–30 karakter dan hanya boleh berisi huruf kecil, angka, titik (.), garis bawah (_), atau tanda hubung (-).');
  }
  return `${normalized}${INTERNAL_AUTH_DOMAIN}`;
}

export function isInternalAuthEmail(email: string | undefined | null): boolean {
  return (email ?? '').trim().toLowerCase().endsWith(INTERNAL_AUTH_DOMAIN);
}

export function extractUsernameFromInternalEmail(email: string | undefined | null): string | null {
  const clean = (email ?? '').trim().toLowerCase();
  if (!clean.endsWith(INTERNAL_AUTH_DOMAIN)) return null;
  const candidate = clean.slice(0, -INTERNAL_AUTH_DOMAIN.length);
  return USERNAME_PATTERN.test(candidate) ? candidate : null;
}

export function isValidRecoveryEmail(raw: string | undefined | null): boolean {
  const clean = (raw ?? '').trim().toLowerCase();
  if (clean.length < 5 || clean.length > 150) return false;
  if (isInternalAuthEmail(clean)) return false;
  return RECOVERY_EMAIL_PATTERN.test(clean);
}

export function normalizeWhatsAppNumber(raw: string | undefined | null): string {
  const digits = (raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0062')) {
    return `62${digits.slice(4)}`;
  }
  if (digits.startsWith('620')) {
    return `62${digits.slice(3)}`;
  }
  if (digits.startsWith('62')) {
    return digits;
  }
  if (digits.startsWith('08')) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith('8') && digits.length >= 9 && digits.length <= 14) {
    return `62${digits}`;
  }
  return digits;
}

export function isValidWhatsAppNumber(raw: string | undefined | null): boolean {
  const normalized = normalizeWhatsAppNumber(raw);
  return WHATSAPP_NUMBER_PATTERN.test(normalized);
}

export function needsContactCompletion(profile: UserProfile | null | undefined): boolean {
  if (!profile) return false;
  return !isValidRecoveryEmail(profile.recoveryEmail) || !isValidWhatsAppNumber(profile.whatsappNumber);
}

export function resolveAuthLoginEmail(identifier: string): string {
  const clean = identifier.trim().toLowerCase();
  if (!clean) {
    throw new Error('Masukkan username atau email terdaftar terlebih dahulu.');
  }
  if (clean.includes('@')) {
    if (!RECOVERY_EMAIL_PATTERN.test(clean) && !isInternalAuthEmail(clean)) {
      throw new Error('Format email login tidak valid.');
    }
    return clean;
  }
  return usernameToInternalEmail(clean);
}

export function buildAdminResetWhatsAppUrl(
  adminTelp: string,
  identifier: string,
  nama?: string
): string {
  const normalizedAdmin = normalizeWhatsAppNumber(adminTelp);
  const cleanId = identifier.trim() || '(belum diisi)';
  const cleanNama = (nama ?? '').trim();
  const lines = [
    'Halo Admin KSA Presensi,',
    '',
    'Saya membutuhkan bantuan reset password untuk akun berikut:',
    `- Username / Email: ${cleanId}`,
    ...(cleanNama ? [`- Nama Pegawai: ${cleanNama}`] : []),
    '',
    'Terima kasih.',
  ];
  return `https://wa.me/${normalizedAdmin}?text=${encodeURIComponent(lines.join('\n'))}`;
}
