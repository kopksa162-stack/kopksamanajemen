import assert from 'node:assert/strict';
import {
  aggregateAttendanceStatsForRange,
  aggregateMonthlyAttendanceStats,
  calculatePaySlipTotals,
  formatPeriodeBulanLabel,
  formatPeriodeTanggalLabel,
  summarizeOvertimeSplitForRange,
  summarizePayrollRun,
} from './payrollCalculator';
import { summarizeOvertimeForPeriod } from './overtimeCalculator';
import type { JamKerjaConfig } from '../types';

// 1. Format label periode bulan & tanggal Bahasa Indonesia
assert.equal(formatPeriodeBulanLabel('2026-12'), 'Desember 2026');
assert.equal(formatPeriodeBulanLabel('2026-01'), 'Januari 2026');
assert.equal(
  formatPeriodeTanggalLabel('2026-11-26', '2026-12-25'),
  '26 November 2026 – 25 Desember 2026'
);

// 2. Hitung pendapatan, lembur, potongan, dan gaji bersih
const calcOk = calculatePaySlipTotals({
  gajiPokok: 3500000,
  komponenPendapatan: [
    { kode: 'TUNJ_JABATAN', nama: 'Tunjangan Jabatan', nominal: 500000 },
    { kode: 'TUNJ_TRANSPORT', nama: 'Transport', nominal: 300000 },
  ],
  komponenPotongan: [
    { kode: 'POT_BPJS', nama: 'Potongan BPJS', nominal: 120000 },
    { kode: 'POT_KOPERASI', nama: 'Potongan Koperasi', nominal: 250000 },
  ],
  upahLembur: 150000,
});
assert.equal(calcOk.valid, true);
assert.equal(calcOk.totalPendapatan, 4450000);
assert.equal(calcOk.totalPotongan, 370000);
assert.equal(calcOk.gajiBersih, 4080000);
assert.equal(calcOk.defisitPotongan, 0);

// 3. Potongan melebihi pendapatan tetap menjaga gajiBersih >= 0 dan mencatat defisit
const calcDefisit = calculatePaySlipTotals({
  gajiPokok: 1000000,
  komponenPendapatan: [],
  komponenPotongan: [{ kode: 'POT_PINJAMAN', nama: 'Pinjaman', nominal: 1300000 }],
  upahLembur: 0,
});
assert.equal(calcDefisit.valid, true);
assert.equal(calcDefisit.gajiBersih, 0);
assert.equal(calcDefisit.defisitPotongan, 300000);

// 4. Nilai negatif ditolak validasi
const calcNeg = calculatePaySlipTotals({
  gajiPokok: -100,
  komponenPendapatan: [],
  komponenPotongan: [],
  upahLembur: 0,
});
assert.equal(calcNeg.valid, false);

// 5. Integrasi agregasi absensi, lupa absen, cuti, dan lembur disetujui pada periode 2026-12
const otSummary = summarizeOvertimeForPeriod(
  [
    { uid: 'u1', periodeBulan: '2026-12', durasiJam: 2.5, estimasiUpah: 50000, status: 'disetujui' },
    { uid: 'u1', periodeBulan: '2026-12', durasiJam: 1.5, estimasiUpah: 30000, status: 'disetujui' },
    { uid: 'u1', periodeBulan: '2026-12', durasiJam: 3, estimasiUpah: 60000, status: 'menunggu' },
  ],
  'u1',
  '2026-12'
);
assert.equal(otSummary.totalJamDisetujui, 4);
assert.equal(otSummary.totalUpahDisetujui, 80000);

const stats = aggregateMonthlyAttendanceStats({
  uid: 'u1',
  periodeBulan: '2026-12',
  absensiRecords: [
    { uid: 'u1', dayKey: '20261201', type: 'masuk', statusKedisiplinan: 'Tepat Waktu', sumber: 'selfie' },
    { uid: 'u1', dayKey: '20261201', type: 'pulang', statusKedisiplinan: 'Selesai Tugas', sumber: 'selfie' },
    { uid: 'u1', dayKey: '20261202', type: 'masuk', statusKedisiplinan: 'Terlambat (18 mnt)', sumber: 'lupa_absen' },
    { uid: 'u1', dayKey: '20261130', type: 'masuk', statusKedisiplinan: 'Tepat Waktu', sumber: 'selfie' }, // bulan lain
  ],
  approvedLeaves: [
    { uid: 'u1', status: 'disetujui', tglMulai: '2026-12-10', tglSelesai: '2026-12-10', durasiHari: 0.5, setengahHari: true },
    { uid: 'u1', status: 'menunggu', tglMulai: '2026-12-15', tglSelesai: '2026-12-16', durasiHari: 2 },
  ],
});
assert.equal(stats.totalHadir, 2);
assert.equal(stats.totalTerlambat, 1);
assert.equal(stats.totalMenitTerlambat, 18);
assert.equal(stats.totalLupaAbsen, 1);
assert.equal(stats.totalCuti, 0.5);

// 6. Agregasi rentang tanggal dengan hitung menit terlambat & mangkir sesuai jadwal + libur + jadwal khusus
const jamKerjaSample: Partial<JamKerjaConfig> = {
  jamMasuk: '08:00',
  jamPulang: '17:00',
  toleransiMenit: 15,
  hariKerja: 'Senin - Jumat',
};
// Rentang Senin 2026-12-07 s/d Jumat 2026-12-11 (5 hari kerja)
// 2026-12-07: masuk 08:25 (batas 08:15 -> telat 10 menit)
// 2026-12-08: hari libur nasional
// 2026-12-09: cuti disetujui sehari penuh
// 2026-12-10: masuk 08:10 (tepat waktu)
// 2026-12-11: tidak hadir & tidak cuti -> 1 hari mangkir
const rangeStats = aggregateAttendanceStatsForRange({
  uid: 'u1',
  periodeMulai: '2026-12-07',
  periodeSelesai: '2026-12-11',
  todayIso: '2026-12-12',
  tglMasuk: '2025-01-01',
  jamKerja: jamKerjaSample,
  holidaysSet: new Set(['2026-12-08']),
  absensiRecords: [
    { uid: 'u1', dayKey: '20261207', type: 'masuk', waktuWita: '2026-12-07 08:25:00', statusKedisiplinan: 'Terlambat', sumber: 'selfie' },
    { uid: 'u1', dayKey: '20261210', type: 'masuk', waktuWita: '2026-12-10 08:10:00', statusKedisiplinan: 'Tepat Waktu', sumber: 'selfie' },
  ],
  approvedLeaves: [
    { uid: 'u1', status: 'disetujui', tglMulai: '2026-12-09', tglSelesai: '2026-12-09', durasiHari: 1, setengahHari: false },
  ],
});
assert.equal(rangeStats.totalHadir, 2);
assert.equal(rangeStats.totalTerlambat, 1);
assert.equal(rangeStats.totalMenitTerlambat, 10);
assert.equal(rangeStats.totalCuti, 1);
assert.equal(rangeStats.totalMangkir, 1);

// 7. Pemisahan lembur hari kerja vs hari libur & prioritas tarif SK pegawai
const splitOt = summarizeOvertimeSplitForRange({
  overtimes: [
    { uid: 'u1', tanggal: '2026-12-07', durasiJam: 2, kategoriHari: 'hari_kerja', tarifPerJam: 20000, estimasiUpah: 40000, status: 'disetujui' },
    { uid: 'u1', tanggal: '2026-12-08', durasiJam: 3, kategoriHari: 'hari_libur', tarifPerJam: 25000, estimasiUpah: 75000, status: 'disetujui' },
    { uid: 'u1', tanggal: '2026-12-09', durasiJam: 4, kategoriHari: 'hari_kerja', tarifPerJam: 20000, estimasiUpah: 80000, status: 'menunggu' },
  ],
  uid: 'u1',
  periodeMulai: '2026-12-01',
  periodeSelesai: '2026-12-31',
  skTarifHariKerja: 30000,
  skTarifHariLibur: 45000,
});
assert.equal(splitOt.jamLemburKerja, 2);
assert.equal(splitOt.upahLemburKerja, 60000);
assert.equal(splitOt.jamLemburLibur, 3);
assert.equal(splitOt.upahLemburLibur, 135000);
assert.equal(splitOt.totalJamDisetujui, 5);
assert.equal(splitOt.totalUpahDisetujui, 195000);

// 8. Ringkasan batch payroll
const runTotals = summarizePayrollRun([
  { totalPendapatan: 4450000, totalPotongan: 370000, gajiBersih: 4080000 },
  { totalPendapatan: 3200000, totalPotongan: 200000, gajiBersih: 3000000 },
]);
assert.equal(runTotals.jumlahPegawai, 2);
assert.equal(runTotals.totalPendapatan, 7650000);
assert.equal(runTotals.totalPotongan, 570000);
assert.equal(runTotals.totalGajiBersih, 7080000);

console.log('SEMUA UNIT TEST PAYROLL CALCULATOR LULUS (8/8)');
