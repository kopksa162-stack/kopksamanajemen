import assert from 'node:assert/strict';
import {
  canUserManageSk,
  canUserReadSk,
  evaluateSkValidity,
  isGoogleDriveUrl,
  validateSkInput,
} from './skUtils';

// 1. Validasi input lengkap (sukses)
const validInput = validateSkInput({
  nomorSk: '015/SK-KSA/XII/2026',
  judul: 'SK Pengangkatan Pegawai Tetap',
  jenisKode: 'pengangkatan_pegawai',
  targetUid: 'USR_001',
  tanggalTerbit: '2026-12-01',
  tanggalBerlaku: '2026-12-01',
  tanggalBerakhir: '2027-12-01',
  fileUrl: 'https://drive.google.com/file/d/abc123/view',
});
assert.equal(validInput.valid, true);

// 2. Tolak URL non-HTTP (anti javascript: XSS) & tanggal berakhir sebelum berlaku
const badUrl = validateSkInput({
  nomorSk: '016/SK-KSA/XII/2026',
  judul: 'SK Uji Keamanan URL',
  jenisKode: 'lainnya',
  targetUid: 'USR_001',
  tanggalTerbit: '2026-12-01',
  tanggalBerlaku: '2026-12-01',
  fileUrl: 'javascript:alert(1)',
});
assert.equal(badUrl.valid, false);

const badDates = validateSkInput({
  nomorSk: '017/SK-KSA/XII/2026',
  judul: 'SK Uji Tanggal',
  jenisKode: 'kontrak_perpanjangan',
  targetUid: 'USR_001',
  tanggalTerbit: '2026-12-01',
  tanggalBerlaku: '2026-12-15',
  tanggalBerakhir: '2026-12-10',
  fileUrl: 'https://drive.google.com/file/d/xyz/view',
});
assert.equal(badDates.valid, false);

// 3. Evaluasi masa berlaku SK (berlaku, segera_berakhir <= 30 hari, kedaluwarsa, dicabut)
assert.equal(
  evaluateSkValidity({ status: 'berlaku', tanggalBerakhir: '2027-06-01' }, '2026-12-06').effectiveStatus,
  'berlaku'
);
const soon = evaluateSkValidity({ status: 'berlaku', tanggalBerakhir: '2026-12-20' }, '2026-12-06');
assert.equal(soon.effectiveStatus, 'segera_berakhir');
assert.equal(soon.sisaHari, 14);

assert.equal(
  evaluateSkValidity({ status: 'berlaku', tanggalBerakhir: '2026-12-01' }, '2026-12-06').effectiveStatus,
  'kedaluwarsa'
);
assert.equal(
  evaluateSkValidity({ status: 'dicabut', tanggalBerakhir: '2027-12-01' }, '2026-12-06').effectiveStatus,
  'dicabut'
);

// 4. Kontrol akses RBAC SK sensitif vs non-sensitif
const skSensitif = { targetUid: 'PEG_1', sensitif: true };
const skNormal = { targetUid: 'PEG_1', sensitif: false };

assert.equal(canUserReadSk(skSensitif, { uid: 'PEG_1', role: 'Pegawai', jabatanKode: 'pegawai', aktif: true }), true);
assert.equal(canUserReadSk(skSensitif, { uid: 'PEG_2', role: 'Pegawai', jabatanKode: 'pegawai', aktif: true }), false);
assert.equal(canUserReadSk(skSensitif, { uid: 'BEN_1', role: 'Pengurus', jabatanKode: 'bendahara', aktif: true }), false);
assert.equal(canUserReadSk(skNormal, { uid: 'BEN_1', role: 'Pengurus', jabatanKode: 'bendahara', aktif: true }), true);
assert.equal(canUserReadSk(skSensitif, { uid: 'KET_1', role: 'Pengurus', jabatanKode: 'ketua', aktif: true }), true);
assert.equal(canUserReadSk(skSensitif, { uid: 'PGW_1', role: 'Pengawas', jabatanKode: 'ketua_pengawas', aktif: true }), true);
assert.equal(canUserReadSk(skSensitif, { uid: 'ADM_1', role: 'Admin', jabatanKode: 'admin', aktif: true }), true);

// 5. Hak kelola/terbit SK hanya Admin & Ketua Pengurus aktif
assert.equal(canUserManageSk({ role: 'Admin', jabatanKode: 'admin', aktif: true }), true);
assert.equal(canUserManageSk({ role: 'Pengurus', jabatanKode: 'ketua', aktif: true }), true);
assert.equal(canUserManageSk({ role: 'Pengurus', jabatanKode: 'sekretaris_1', aktif: true }), false);
assert.equal(canUserManageSk({ role: 'Pegawai', jabatanKode: 'pegawai', aktif: true }), false);

// 6. Deteksi URL Google Drive
assert.equal(isGoogleDriveUrl('https://drive.google.com/file/d/123/view'), true);
assert.equal(isGoogleDriveUrl('https://example.com/sk.pdf'), false);

console.log('SEMUA UJI MODUL BERKAS SK LULUS (6/6).');
