import assert from 'node:assert/strict';
import {
  calculateAnnualAttendanceRateForYear,
  calculateServiceMonths,
  calculateShuDistribution,
  calculateThrForEmployee,
} from './thrShuCalculator';

// 1. Hitung masa kerja bulan
const svc1 = calculateServiceMonths('2025-06-15', '2026-12-15');
assert.equal(svc1.valid, true);
assert.equal(svc1.totalBulan, 18);

const svc2 = calculateServiceMonths('2026-11-25', '2026-12-10');
assert.equal(svc2.valid, true);
assert.equal(svc2.totalBulan, 0);

// 2. THR penuh (>= 12 bulan)
const thrFull = calculateThrForEmployee({
  gajiPokok: 4000000,
  tunjanganTetap: [{ kode: 'TJ', nama: 'Jabatan', nominal: 800000 }],
  includeTunjanganTetap: true,
  tglMasuk: '2024-01-10',
  tanggalCutOff: '2026-03-20',
});
assert.equal(thrFull.statusKelayakan, 'penuh');
assert.equal(thrFull.rasioThr, 1);
assert.equal(thrFull.nominalThr, 4800000);

// 3. THR proporsional (6 bulan -> 6/12)
const thrProp = calculateThrForEmployee({
  gajiPokok: 3600000,
  tunjanganTetap: [{ kode: 'TT', nama: 'Transport', nominal: 600000 }],
  includeTunjanganTetap: true,
  tglMasuk: '2025-09-10',
  tanggalCutOff: '2026-03-20',
});
assert.equal(thrProp.statusKelayakan, 'proporsional');
assert.equal(thrProp.masaKerjaBulan, 6);
assert.equal(thrProp.nominalThr, 2100000);

// 4. THR belum layak (< 1 bulan)
const thrZero = calculateThrForEmployee({
  gajiPokok: 3000000,
  tglMasuk: '2026-03-01',
  tanggalCutOff: '2026-03-20',
});
assert.equal(thrZero.statusKelayakan, 'belum_layak');
assert.equal(thrZero.nominalThr, 0);

// 5. Tingkat kehadiran tahunan untuk bobot SHU
const attRate = calculateAnnualAttendanceRateForYear({
  uid: 'u1',
  tahunBuku: 2026,
  todayIso: '2026-01-09', // Senin 5 Jan..Jumat 9 Jan (5 hari kerja di jamKerja Senin-Jumat)
  tglMasuk: '2026-01-05',
  jamKerja: { hariKerja: 'Senin - Jumat' },
  absensiRecords: [
    { uid: 'u1', dayKey: '20260105', type: 'masuk' },
    { uid: 'u1', dayKey: '20260106', type: 'masuk' },
    { uid: 'u1', dayKey: '20260107', type: 'masuk' },
    { uid: 'u1', dayKey: '20260108', type: 'masuk' },
  ],
  approvedLeaves: [],
});
assert.equal(attRate.hariKerjaEfektif, 5);
assert.equal(attRate.hariHadir, 4);
assert.equal(attRate.persenKehadiran, 80);

// 6. Distribusi SHU total tepat 100% sesuai pool dana pegawai
const shuRes = calculateShuDistribution({
  tahunBuku: 2026,
  totalDanaShuPegawai: 30000000,
  bobotMasaKerjaPersen: 35,
  bobotJabatanPersen: 35,
  bobotKehadiranPersen: 30,
  employees: [
    {
      uid: 'u1',
      nama: 'Ketua',
      nip: '001',
      role: 'Pengurus',
      jabatan: 'Ketua Pengurus',
      jabatanKode: 'ketua',
      tglMasuk: '2021-01-01',
      tingkatKehadiran: 0.98,
      hariHadir: 245,
      hariKerjaEfektif: 250,
    },
    {
      uid: 'u2',
      nama: 'Staf A',
      nip: '002',
      role: 'Pegawai',
      jabatan: 'Pegawai',
      jabatanKode: 'pegawai',
      tglMasuk: '2024-01-01',
      tingkatKehadiran: 0.9,
      hariHadir: 225,
      hariKerjaEfektif: 250,
    },
    {
      uid: 'u3',
      nama: 'Staf B',
      nip: '003',
      role: 'Pegawai',
      jabatan: 'Pegawai',
      jabatanKode: 'pegawai',
      tglMasuk: '2025-07-01',
      tingkatKehadiran: 0.85,
      hariHadir: 212,
      hariKerjaEfektif: 250,
    },
  ],
});
assert.equal(shuRes.valid, true);
assert.equal(shuRes.rows.length, 3);
const totalAllocated = shuRes.rows.reduce((a, r) => a + r.nominalShu, 0);
assert.equal(totalAllocated, 30000000);
assert.ok(shuRes.rows[0].nominalShu > shuRes.rows[1].nominalShu);
assert.ok(shuRes.rows[1].nominalShu > shuRes.rows[2].nominalShu);

console.log('SEMUA UNIT TEST THR & SHU CALCULATOR LULUS (6/6)');
