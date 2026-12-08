import assert from 'node:assert/strict';
import {
  DEFAULT_JAM_KERJA,
  DEFAULT_WEEKLY_SCHEDULE,
  type EmployeeScheduleExceptionDoc,
  type JamKerjaConfig,
} from '../types';
import { DEFAULT_PAY_COMPONENTS, type PayComponentsConfig } from '../types/kepegawaian';
import { calculateOvertimeDurationAndPay } from './overtimeCalculator';
import { aggregateMonthlyAttendanceStats } from './payrollCalculator';
import {
  buildWeeklyScheduleFromJamKerja,
  getEffectiveOvertimePolicyForDate,
  getEffectiveWorkScheduleForDate,
  summarizeWeeklyScheduleLabel,
} from './scheduleResolver';
import { hitungHariKerja } from './workdays';

// 1. Kompatibilitas mundur dengan JamKerjaConfig lama tanpa jadwalHarian
{
  const legacyOnly: JamKerjaConfig = {
    id: 'JAM-001',
    nama: 'Jadwal Lama',
    jamMasuk: '07:30',
    jamPulang: '16:30',
    toleransiMenit: 10,
    hariKerja: 'Senin - Jumat',
    aktif: true,
    updatedBy: 'sys',
  };
  const weekly = buildWeeklyScheduleFromJamKerja(legacyOnly);
  assert.equal(weekly.senin.aktif, true);
  assert.equal(weekly.senin.jamMasuk, '07:30');
  assert.equal(weekly.sabtu.aktif, false);
  assert.equal(weekly.minggu.aktif, false);
  assert.equal(summarizeWeeklyScheduleLabel(weekly), 'Senin - Jumat');

  const resSabtu = getEffectiveWorkScheduleForDate({
    uid: 'u1',
    isoDate: '2026-12-12', // Sabtu
    jamKerja: legacyOnly,
  });
  assert.equal(resSabtu.aktif, false);
  assert.equal(resSabtu.source, 'default');
}

// 2. Urutan Prioritas Jadwal Kerja: Jadwal Khusus Pegawai -> Jadwal Harian Standar -> Default
{
  const jamKerjaPerHari: JamKerjaConfig = {
    ...DEFAULT_JAM_KERJA,
    jadwalHarian: {
      ...DEFAULT_WEEKLY_SCHEDULE,
      sabtu: { aktif: true, jamMasuk: '08:30', jamPulang: '13:00', toleransiMenit: 5 },
      minggu: { aktif: false, jamMasuk: '08:00', jamPulang: '12:00', toleransiMenit: 0 },
    },
  };

  const exceptions: EmployeeScheduleExceptionDoc[] = [
    {
      id: 'EX_RENTANG',
      uid: 'u1',
      nama: 'Budi',
      nip: 'KSA-01',
      judul: 'Shift Ramadan Lapangan',
      tanggalMulai: '2026-12-01',
      tanggalSelesai: '2026-12-20',
      statusHari: 'kerja',
      jamMasuk: '09:00',
      jamPulang: '16:00',
      toleransiMenit: 20,
      aktif: true,
      updatedBy: 'adm',
    },
    {
      id: 'EX_TANGGAL_TUNGGAL',
      uid: 'u1',
      nama: 'Budi',
      nip: 'KSA-01',
      judul: 'Libur Pengganti Khusus',
      tanggalMulai: '2026-12-12', // Sabtu
      tanggalSelesai: '2026-12-12',
      statusHari: 'libur',
      aktif: true,
      updatedBy: 'adm',
    },
  ];

  // Pegawai lain (u2) pada Sabtu 2026-12-12 ikut Jadwal Harian Standar (08:30-13:00)
  const u2Sabtu = getEffectiveWorkScheduleForDate({
    uid: 'u2',
    isoDate: '2026-12-12',
    jamKerja: jamKerjaPerHari,
    exceptions,
  });
  assert.equal(u2Sabtu.aktif, true);
  assert.equal(u2Sabtu.jamMasuk, '08:30');
  assert.equal(u2Sabtu.jamPulang, '13:00');
  assert.equal(u2Sabtu.source, 'harian_standar');

  // Pegawai u1 pada Senin 2026-12-07 ikut Jadwal Khusus Rentang (09:00-16:00)
  const u1Senin = getEffectiveWorkScheduleForDate({
    uid: 'u1',
    isoDate: '2026-12-07',
    jamKerja: jamKerjaPerHari,
    exceptions,
  });
  assert.equal(u1Senin.aktif, true);
  assert.equal(u1Senin.jamMasuk, '09:00');
  assert.equal(u1Senin.source, 'khusus_pegawai');

  // Pegawai u1 pada Sabtu 2026-12-12 mendapat pengecualian paling sempit (Libur)
  const u1Sabtu = getEffectiveWorkScheduleForDate({
    uid: 'u1',
    isoDate: '2026-12-12',
    jamKerja: jamKerjaPerHari,
    exceptions,
  });
  assert.equal(u1Sabtu.aktif, false);
  assert.equal(u1Sabtu.source, 'khusus_pegawai');
  assert.equal(u1Sabtu.exception?.id, 'EX_TANGGAL_TUNGGAL');
}

// 3. Pengaturan Jam Lembur Fleksibel per hari & pengecualian pegawai
{
  const payCfg: PayComponentsConfig = {
    ...DEFAULT_PAY_COMPONENTS,
    tarifLemburPerJam: 25000,
    tarifLemburLiburPerJam: 40000,
    maksJamLemburHariKerja: 4,
    maksJamLemburHariLibur: 8,
    aturanLemburPerHari: {
      senin: {
        aktif: true,
        sebagaiHariLibur: false,
        jamMulaiHitung: '17:30',
        maksJamHarian: 3,
      },
      minggu: {
        aktif: true,
        sebagaiHariLibur: true,
        maksJamHarian: 6,
      },
    },
  };

  // Senin sebelum 17:30 ditolak aturan Senin
  const terlaluAwal = calculateOvertimeDurationAndPay({
    uid: 'u2',
    tanggal: '2026-12-07',
    jamMulai: '17:00',
    jamSelesai: '19:00',
    payConfig: payCfg,
  });
  assert.equal(terlaluAwal.valid, false);

  // Senin melebihi 3 jam ditolak aturan Senin
  const melebihiMaks = calculateOvertimeDurationAndPay({
    uid: 'u2',
    tanggal: '2026-12-07',
    jamMulai: '17:30',
    jamSelesai: '21:30',
    payConfig: payCfg,
  });
  assert.equal(melebihiMaks.valid, false);

  // Minggu tarif hari libur 40.000/jam
  const lemburMinggu = calculateOvertimeDurationAndPay({
    uid: 'u2',
    tanggal: '2026-12-13',
    jamMulai: '09:00',
    jamSelesai: '13:00',
    payConfig: payCfg,
  });
  assert.equal(lemburMinggu.valid, true);
  assert.equal(lemburMinggu.kategoriHari, 'hari_libur');
  assert.equal(lemburMinggu.tarifPerJam, 40000);
  assert.equal(lemburMinggu.estimasiUpah, 160000);

  // Pengecualian pegawai menimpa batas mulai, batas jam, & tarif lembur
  const exceptions: EmployeeScheduleExceptionDoc[] = [
    {
      id: 'EX_OT',
      uid: 'u1',
      nama: 'Budi',
      nip: 'KSA-01',
      judul: 'Tim Tutup Buku Akhir Tahun',
      tanggalMulai: '2026-12-07',
      tanggalSelesai: '2026-12-07',
      statusHari: 'kerja',
      lemburDiizinkan: true,
      jamMulaiLembur: '16:00',
      maksJamLemburHarian: 5,
      tarifLemburKhusus: 50000,
      aktif: true,
      updatedBy: 'adm',
    },
  ];
  const ovRes = calculateOvertimeDurationAndPay({
    uid: 'u1',
    tanggal: '2026-12-07',
    jamMulai: '16:30',
    jamSelesai: '20:30',
    payConfig: payCfg,
    employeeExceptions: exceptions,
  });
  assert.equal(ovRes.valid, true);
  assert.equal(ovRes.durasiJam, 4);
  assert.equal(ovRes.tarifPerJam, 50000);
  assert.equal(ovRes.estimasiUpah, 200000);

  const blockedEx: EmployeeScheduleExceptionDoc[] = [
    {
      ...exceptions[0],
      id: 'EX_BLOCK',
      lemburDiizinkan: false,
    },
  ];
  const blockedPolicy = getEffectiveOvertimePolicyForDate({
    uid: 'u1',
    isoDate: '2026-12-07',
    payConfig: payCfg,
    exceptions: blockedEx,
  });
  assert.equal(blockedPolicy.diizinkan, false);
}

// 4. Penarikan Slip Gaji bulanan & Cuti menghormati Jadwal Khusus -> Jadwal Harian
{
  const jamKerjaPerHari: JamKerjaConfig = {
    ...DEFAULT_JAM_KERJA,
    jadwalHarian: {
      ...DEFAULT_WEEKLY_SCHEDULE,
      senin: { aktif: true, jamMasuk: '08:00', jamPulang: '17:00', toleransiMenit: 10 },
      sabtu: { aktif: false, jamMasuk: '08:00', jamPulang: '17:00', toleransiMenit: 10 },
    },
  };
  const exceptions: EmployeeScheduleExceptionDoc[] = [
    {
      id: 'EX_PAGI_KHUSUS',
      uid: 'u1',
      nama: 'Budi',
      nip: 'KSA-01',
      judul: 'Shift Siang Dinas',
      tanggalMulai: '2026-12-07',
      tanggalSelesai: '2026-12-07',
      statusHari: 'kerja',
      jamMasuk: '09:00',
      jamPulang: '17:00',
      toleransiMenit: 15,
      aktif: true,
      updatedBy: 'adm',
    },
  ];

  // Cek cuti 2026-12-07..2026-12-12: tanpa Sabtu aktif menjadi 5 hari kerja
  const cutiCalc = hitungHariKerja({
    tglMulai: '2026-12-07',
    tglSelesai: '2026-12-12',
    uid: 'u2',
    jamKerja: jamKerjaPerHari,
  });
  assert.equal(cutiCalc.valid, true);
  assert.equal(cutiCalc.jumlahHariKerja, 5);

  // Cek payroll: check-in 08:30 pada 2026-12-07 TIDAK terlambat untuk u1 (karena jadwal khusus masuk 09:00),
  // sedangkan check-in 08:25 pada 2026-12-08 (Selasa standar 08:00 + 15 mnt) terhitung terlambat.
  const stats = aggregateMonthlyAttendanceStats({
    uid: 'u1',
    periodeBulan: '2026-12',
    absensiRecords: [
      {
        uid: 'u1',
        dayKey: '20261207',
        type: 'masuk',
        statusKedisiplinan: 'Terlambat (30 mnt)',
        waktuWita: '2026-12-07 08:30:00',
        sumber: 'selfie',
      },
      {
        uid: 'u1',
        dayKey: '20261208',
        type: 'masuk',
        statusKedisiplinan: 'Tepat Waktu',
        waktuWita: '2026-12-08 08:25:00',
        sumber: 'selfie',
      },
    ],
    approvedLeaves: [],
    jamKerja: jamKerjaPerHari,
    employeeExceptions: exceptions,
  });
  assert.equal(stats.totalHadir, 2);
  assert.equal(stats.totalTerlambat, 1);
}

console.log('SEMUA UJI SCHEDULE RESOLVER PRIORITAS LULUS (4/4).');
