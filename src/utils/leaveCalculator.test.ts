import assert from 'node:assert/strict';
import { DEFAULT_LEAVE_POLICY } from '../types/kepegawaian';
import {
  computeActiveLeaveCycle,
  hasDateRangeOverlap,
  hitungPenggantianCuti,
} from './leaveCalculator';

function runLeaveCalculatorTests(): void {
  // 1. Pegawai baru (< 12 bulan) belum berhak cuti tahunan (hak = 0)
  const baru = computeActiveLeaveCycle('2026-03-01', '2026-12-06', DEFAULT_LEAVE_POLICY);
  assert.equal(baru.memenuhiMasaKerja, false);
  assert.equal(baru.hakTahunanAktif, 0);

  // 2. Pegawai >= 12 bulan berhak penuh 12 hari pada siklus tanggalMasuk
  const lama = computeActiveLeaveCycle('2024-06-15', '2026-12-06', DEFAULT_LEAVE_POLICY);
  assert.equal(lama.memenuhiMasaKerja, true);
  assert.equal(lama.hakTahunanAktif, 12);
  assert.equal(lama.berlakuMulai, '2026-06-15');
  assert.equal(lama.berlakuSampai, '2027-06-14');

  // 3. Siklus tahunKalender
  const kalender = computeActiveLeaveCycle('2024-06-15', '2026-12-06', {
    ...DEFAULT_LEAVE_POLICY,
    siklus: 'tahunKalender',
  });
  assert.equal(kalender.siklusKey, '2026');
  assert.equal(kalender.berlakuMulai, '2026-01-01');
  assert.equal(kalender.berlakuSampai, '2026-12-31');

  // 4. Cek tumpang tindih tanggal cuti
  assert.equal(hasDateRangeOverlap('2026-12-10', '2026-12-12', '2026-12-11', '2026-12-14'), true);
  assert.equal(hasDateRangeOverlap('2026-12-10', '2026-12-12', '2026-12-13', '2026-12-14'), false);

  // 5. hitungPenggantianCuti tanpa tarif config -> nominalRupiah wajib null
  const penggantianNoTarif = hitungPenggantianCuti({
    uid: 'u1',
    nama: 'Budi',
    tglMasuk: '2024-01-01',
    tglBerhenti: '2026-07-01',
    terpakaiSiklusBerjalan: 2,
    policy: DEFAULT_LEAVE_POLICY,
  });
  assert.equal(penggantianNoTarif.memenuhiMasaKerja, true);
  assert.equal(penggantianNoTarif.bulanBerjalanSiklus, 6);
  assert.equal(penggantianNoTarif.hakProporsionalHari, 6);
  assert.equal(penggantianNoTarif.sisaPenggantianHari, 4);
  assert.equal(penggantianNoTarif.nominalRupiah, null);

  // 6. hitungPenggantianCuti dengan tarif config terisi -> menghitung rupiah
  const penggantianWithTarif = hitungPenggantianCuti({
    uid: 'u1',
    nama: 'Budi',
    tglMasuk: '2024-01-01',
    tglBerhenti: '2026-07-01',
    terpakaiSiklusBerjalan: 2,
    policy: { ...DEFAULT_LEAVE_POLICY, nominalPenggantianPerHari: 150000 },
  });
  assert.equal(penggantianWithTarif.nominalRupiah, 600000);

  console.log('SEMUA UJI KALKULATOR CUTI & PENGGANTIAN LULUS (6/6).');
}

runLeaveCalculatorTests();
