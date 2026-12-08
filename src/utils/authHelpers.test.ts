import assert from 'node:assert/strict';
import {
  buildAdminResetWhatsAppUrl,
  extractUsernameFromInternalEmail,
  isInternalAuthEmail,
  isValidRecoveryEmail,
  isValidUsername,
  isValidWhatsAppNumber,
  needsContactCompletion,
  normalizeUsername,
  normalizeWhatsAppNumber,
  resolveAuthLoginEmail,
  usernameToInternalEmail,
} from './authHelpers';
import type { UserProfile } from '../types';

function runAuthHelperTests() {
  // 1. Normalisasi & validasi username
  assert.equal(normalizeUsername('  Budi.Santoso  '), 'budi.santoso');
  assert.equal(normalizeUsername('dewi_sri@ksa.internal'), 'dewi_sri');
  assert.equal(isValidUsername('budi.santoso'), true);
  assert.equal(isValidUsername('staf-01'), true);
  assert.equal(isValidUsername('ab'), false, 'Minimal 3 karakter');
  assert.equal(isValidUsername('budi santoso'), false, 'Spasi tidak diizinkan');
  assert.equal(isValidUsername('budi@gmail.com'), false, 'Simbol @ tidak diizinkan');

  // 2. Mapping ke email internal @ksa.internal
  assert.equal(usernameToInternalEmail('Ketut.Wira'), 'ketut.wira@ksa.internal');
  assert.throws(() => usernameToInternalEmail('a'));
  assert.equal(isInternalAuthEmail('ketut.wira@ksa.internal'), true);
  assert.equal(isInternalAuthEmail('ketut@gmail.com'), false);
  assert.equal(extractUsernameFromInternalEmail('ketut.wira@ksa.internal'), 'ketut.wira');
  assert.equal(extractUsernameFromInternalEmail('ketut@gmail.com'), null);

  // 3. Validasi email pemulihan asli
  assert.equal(isValidRecoveryEmail('staf.ksa@gmail.com'), true);
  assert.equal(isValidRecoveryEmail('budi@ksa.internal'), false, 'Domain internal tidak boleh jadi recovery email');
  assert.equal(isValidRecoveryEmail('invalid-email'), false);

  // 4. Normalisasi & validasi nomor WhatsApp (628...)
  assert.equal(normalizeWhatsAppNumber('0821-3529-6232'), '6282135296232');
  assert.equal(normalizeWhatsAppNumber('+62 821 3529 6232'), '6282135296232');
  assert.equal(normalizeWhatsAppNumber('81234567890'), '6281234567890');
  assert.equal(isValidWhatsAppNumber('082135296232'), true);
  assert.equal(isValidWhatsAppNumber('+6281234567890'), true);
  assert.equal(isValidWhatsAppNumber('12345'), false);
  assert.equal(isValidWhatsAppNumber('0215551234'), false, 'Harus nomor seluler WA 628...');

  // 5. Deteksi modal wajib isi email & WA
  const baseProfile: UserProfile = {
    uid: 'uid-1',
    nama: 'I Wayan Putra',
    role: 'Pegawai',
    nip: 'KSA-001',
    jabatan: 'Staf',
    lokasiId: 'LOK-001',
    aktif: true,
  };
  assert.equal(needsContactCompletion(baseProfile), true);
  assert.equal(
    needsContactCompletion({ ...baseProfile, recoveryEmail: 'wayan@gmail.com' }),
    true
  );
  assert.equal(
    needsContactCompletion({ ...baseProfile, whatsappNumber: '6281234567890' }),
    true
  );
  assert.equal(
    needsContactCompletion({
      ...baseProfile,
      recoveryEmail: 'wayan@ksa.internal',
      whatsappNumber: '6281234567890',
    }),
    true
  );
  assert.equal(
    needsContactCompletion({
      ...baseProfile,
      recoveryEmail: 'wayan@gmail.com',
      whatsappNumber: '6281234567890',
    }),
    false
  );

  // 6. Resolusi identifier login & link WhatsApp reset Admin
  assert.equal(resolveAuthLoginEmail('made.arya'), 'made.arya@ksa.internal');
  assert.equal(resolveAuthLoginEmail('made.arya@gmail.com'), 'made.arya@gmail.com');
  const waUrl = buildAdminResetWhatsAppUrl('082135296232', 'made.arya', 'Made Arya');
  assert.ok(waUrl.startsWith('https://wa.me/6282135296232?text='));
  assert.ok(decodeURIComponent(waUrl).includes('made.arya'));
  assert.ok(decodeURIComponent(waUrl).includes('Made Arya'));

  console.log('ALL AUTH HELPER TESTS PASSED (6/6)');
}

runAuthHelperTests();
