import assert from 'node:assert/strict';
import { DEFAULT_PAY_COMPONENTS } from '../types/kepegawaian';
import {
  calculateOvertimeDurationAndPay,
  hasOvertimeTimeOverlap,
  summarizeOvertimeForPeriod,
} from './overtimeCalculator';

// 1. Tolak durasi kurang dari 30 menit atau jam selesai <= jam mulai
{
  const shortRes = calculateOvertimeDurationAndPay({
    tanggal: '2026-12-07',
    jamMulai: '17:00',
    jamSelesai: '17:20',
  });
  assert.equal(shortRes.valid, false);

  const reversedRes = calculateOvertimeDurationAndPay({
    tanggal: '2026-12-07',
    jamMulai: '19:00',
    jamSelesai: '17:00',
  });
  assert.equal(reversedRes.valid, false);
}

// 2. Hitung lembur hari kerja dengan tarif datar default (Rp 20.000/jam)
{
  const res = calculateOvertimeDurationAndPay({
    tanggal: '2026-12-07', // Senin
    jamMulai: '17:00',
    jamSelesai: '19:30',
    hariKerjaStr: 'Senin - Sabtu',
    holidaysSet: new Set<string>(),
    payConfig: DEFAULT_PAY_COMPONENTS,
  });
  assert.equal(res.valid, true);
  assert.equal(res.durasiJam, 2.5);
  assert.equal(res.kategoriHari, 'hari_kerja');
  assert.equal(res.tarifPerJam, 20000);
  assert.equal(res.estimasiUpah, 50000);
}

// 3. Deteksi kategori hari_libur (Minggu atau tanggal merah)
{
  const res = calculateOvertimeDurationAndPay({
    tanggal: '2026-12-25', // Natal di holidaysSet
    jamMulai: '09:00',
    jamSelesai: '13:00',
    hariKerjaStr: 'Senin - Sabtu',
    holidaysSet: new Set(['2026-12-25']),
    payConfig: DEFAULT_PAY_COMPONENTS,
  });
  assert.equal(res.valid, true);
  assert.equal(res.kategoriHari, 'hari_libur');
  assert.equal(res.durasiJam, 4);
  assert.equal(res.estimasiUpah, 80000);
}

// 4. Rumus proporsional jika diaktifkan Admin
{
  const res = calculateOvertimeDurationAndPay({
    tanggal: '2026-12-07',
    jamMulai: '17:00',
    jamSelesai: '19:00',
    payConfig: {
      ...DEFAULT_PAY_COMPONENTS,
      gunakanRumusProporsional: true,
      pembagiJamBulan: 173,
      pengaliLembur: 1.5,
    },
    gajiPokokDasar: 3460000,
  });
  // (3.460.000 / 173) * 1.5 = 20.000 * 1.5 = 30.000 / jam -> 2 jam = 60.000
  assert.equal(res.valid, true);
  assert.equal(res.tarifPerJam, 30000);
  assert.equal(res.estimasiUpah, 60000);
}

// 5. Deteksi tumpang tindih jam lembur di tanggal sama
{
  const overlap = hasOvertimeTimeOverlap(
    [{ tanggal: '2026-12-07', jamMulai: '17:00', jamSelesai: '19:00', status: 'disetujui' }],
    '2026-12-07',
    '18:30',
    '20:00'
  );
  assert.ok(overlap);

  const ok = hasOvertimeTimeOverlap(
    [{ tanggal: '2026-12-07', jamMulai: '17:00', jamSelesai: '19:00', status: 'disetujui' }],
    '2026-12-07',
    '19:00',
    '21:00'
  );
  assert.equal(ok, undefined);
}

// 6. Rekap lembur bulanan
{
  const summary = summarizeOvertimeForPeriod(
    [
      { uid: 'u1', periodeBulan: '2026-12', durasiJam: 2.5, estimasiUpah: 50000, status: 'disetujui' },
      { uid: 'u1', periodeBulan: '2026-12', durasiJam: 1.5, estimasiUpah: 30000, status: 'disetujui' },
      { uid: 'u1', periodeBulan: '2026-12', durasiJam: 3, estimasiUpah: 60000, status: 'menunggu' },
      { uid: 'u1', periodeBulan: '2026-12', durasiJam: 2, estimasiUpah: 40000, status: 'ditolak' },
    ],
    'u1',
    '2026-12'
  );
  assert.equal(summary.totalJamDisetujui, 4);
  assert.equal(summary.totalUpahDisetujui, 80000);
  assert.equal(summary.jumlahDisetujui, 2);
  assert.equal(summary.jumlahMenunggu, 1);
}

console.log('SEMUA UJI MODUL LEMBUR LULUS (6/6).');
