import assert from 'node:assert/strict';
import type { CombinedUserRow, UserPrivateInfo, UserProfile } from '../types';
import { DEFAULT_FEATURES_CONFIG } from '../types/kepegawaian';
import {
  buildSyntheticPreviewUser,
  getAllowedTabIdsForProfile,
  getUsersForSimulatedRole,
  resolveEffectiveSession,
  resolveFallbackTab,
} from './impersonation';

const adminProfile: UserProfile = {
  uid: 'admin-1',
  nama: 'Admin KSA',
  role: 'Admin',
  nip: 'ADM-001',
  jabatan: 'Administrator Sistem',
  jabatanKode: 'admin',
  lokasiId: 'LOK-001',
  aktif: true,
};

const adminPriv: UserPrivateInfo = {
  uid: 'admin-1',
  email: 'kopksa162@gmail.com',
  noHp: '628111111111',
};

const peg1: CombinedUserRow = {
  uid: 'peg-1',
  nama: 'Budi Santoso',
  role: 'Pegawai',
  nip: 'PEG-001',
  jabatan: 'Staf Kredit',
  jabatanKode: 'pegawai',
  lokasiId: 'LOK-001',
  aktif: true,
  email: 'budi@ksa.internal',
  noHp: '6281234567890',
};

const peng1: CombinedUserRow = {
  uid: 'peng-1',
  nama: 'Ketut Bendahara',
  role: 'Pengurus',
  nip: 'PGR-002',
  jabatan: 'Bendahara',
  jabatanKode: 'bendahara',
  lokasiId: 'LOK-001',
  aktif: true,
  email: 'bendahara@gmail.com',
  noHp: '628199999999',
};

const inactivePeg: CombinedUserRow = {
  uid: 'peg-2',
  nama: 'Nonaktif User',
  role: 'Pegawai',
  nip: 'PEG-999',
  jabatan: 'Staf Lama',
  jabatanKode: 'pegawai',
  lokasiId: 'LOK-001',
  aktif: false,
};

// 1. Non-Admin tidak boleh bisa mengaktifkan mode simulasi meskipun parameter simulasi diisi
{
  const res = resolveEffectiveSession({
    realProfile: { ...peg1 },
    realPrivateInfo: { uid: peg1.uid, email: peg1.email!, noHp: peg1.noHp! },
    allUsers: [peg1, peng1],
    simulatedRole: 'Pengurus',
    simulatedUserId: peng1.uid,
  });
  assert.equal(res.isSimulating, false);
  assert.equal(res.effectiveProfile.uid, peg1.uid);
  assert.equal(res.effectiveProfile.role, 'Pegawai');
}

// 2. Admin dengan simulatedRole='Admin' tetap memakai identitas Admin asli
{
  const res = resolveEffectiveSession({
    realProfile: adminProfile,
    realPrivateInfo: adminPriv,
    allUsers: [peg1, peng1],
    simulatedRole: 'Admin',
    simulatedUserId: peg1.uid,
  });
  assert.equal(res.isSimulating, false);
  assert.equal(res.effectiveProfile.uid, 'admin-1');
  assert.equal(res.effectivePrivateInfo?.email, 'kopksa162@gmail.com');
}

// 3. Admin memilih Pegawai tertentu -> profil & private info mengikuti Pegawai tanpa menimpa adminProfile
{
  const res = resolveEffectiveSession({
    realProfile: adminProfile,
    realPrivateInfo: adminPriv,
    allUsers: [inactivePeg, peg1, peng1],
    simulatedRole: 'Pegawai',
    simulatedUserId: peg1.uid,
  });
  assert.equal(res.isSimulating, true);
  assert.equal(res.usingSyntheticPreview, false);
  assert.equal(res.effectiveProfile.uid, 'peg-1');
  assert.equal(res.effectiveProfile.nama, 'Budi Santoso');
  assert.equal(res.effectivePrivateInfo?.email, 'budi@ksa.internal');
  // User aktif harus diurutkan sebelum nonaktif
  assert.equal(res.roleUsers[0].uid, 'peg-1');
  assert.equal(res.roleUsers[1].uid, 'peg-2');
  // Data Admin asli tetap utuh
  assert.equal(adminProfile.uid, 'admin-1');
  assert.equal(adminProfile.role, 'Admin');
}

// 4. Jika belum ada user untuk role tertentu (mis. Pengawas kosong), fallback ke pratinjau sintetis
{
  const res = resolveEffectiveSession({
    realProfile: adminProfile,
    realPrivateInfo: adminPriv,
    allUsers: [peg1, peng1],
    simulatedRole: 'Pengawas',
    simulatedUserId: '',
  });
  assert.equal(res.isSimulating, true);
  assert.equal(res.usingSyntheticPreview, true);
  assert.equal(res.effectiveProfile.role, 'Pengawas');
  assert.equal(res.effectiveProfile.uid, buildSyntheticPreviewUser('Pengawas').uid);
}

// 5. Filtering role & fallback tab saat berpindah antar role simulasi
{
  assert.deepEqual(
    getUsersForSimulatedRole([peg1, peng1], 'Pengurus').map((u) => u.uid),
    ['peng-1']
  );

  const tabsPeg = getAllowedTabIdsForProfile(peg1, DEFAULT_FEATURES_CONFIG, true, false);
  assert.equal(tabsPeg.includes('admin'), false);
  assert.equal(tabsPeg.includes('monitoring'), false);
  assert.equal(tabsPeg.includes('beranda'), true);

  assert.equal(
    resolveFallbackTab('admin', peg1, DEFAULT_FEATURES_CONFIG, true, false),
    'beranda'
  );

  const pengawasPreview = buildSyntheticPreviewUser('Pengawas');
  assert.equal(
    resolveFallbackTab('beranda', pengawasPreview, DEFAULT_FEATURES_CONFIG, true, false),
    'monitoring'
  );
  assert.equal(
    resolveFallbackTab('profil', pengawasPreview, DEFAULT_FEATURES_CONFIG, true, false),
    'profil'
  );
}

console.log('impersonation.test.ts: ALL PASSED');
