import assert from 'node:assert/strict';
import {
  formatTanggalDdMmmmYyyy,
  hitungHariKerja,
  hitungMasaKerjaBulan,
  parseHariKerjaIndices,
} from './workdays.ts';

// 1. Format tanggal dd MMMM yyyy
assert.equal(formatTanggalDdMmmmYyyy('2026-12-06'), '06 Desember 2026');
assert.equal(formatTanggalDdMmmmYyyy('2026-01-15'), '15 Januari 2026');

// 2. Parse hari kerja Senin - Sabtu vs Senin - Jumat
const senSab = parseHariKerjaIndices('Senin - Sabtu');
assert.equal(senSab.has(0), false); // Minggu libur
assert.equal(senSab.has(6), true); // Sabtu kerja

const senJum = parseHariKerjaIndices('Senin - Jumat');
assert.equal(senJum.has(6), false); // Sabtu libur
assert.equal(senJum.has(5), true); // Jumat kerja

// 3. Hitung hari kerja 1 minggu penuh (Senin 2026-12-07 s/d Minggu 2026-12-13)
const seminggu = hitungHariKerja({
  tglMulai: '2026-12-07',
  tglSelesai: '2026-12-13',
  hariKerjaStr: 'Senin - Sabtu',
});
assert.equal(seminggu.valid, true);
assert.equal(seminggu.jumlahHariKerja, 6);

// 4. Potong hari libur / adat Bali di tengah rentang
const denganLibur = hitungHariKerja({
  tglMulai: '2026-12-07',
  tglSelesai: '2026-12-12',
  hariKerjaStr: 'Senin - Sabtu',
  holidaysSet: new Set(['2026-12-09']),
});
assert.equal(denganLibur.valid, true);
assert.equal(denganLibur.jumlahHariKerja, 5);
assert.equal(denganLibur.jumlahHariLiburTerlewati, 1);

// 5. Cuti setengah hari (0.5)
const setengah = hitungHariKerja({
  tglMulai: '2026-12-07',
  tglSelesai: '2026-12-07',
  hariKerjaStr: 'Senin - Sabtu',
  setengahHari: true,
});
assert.equal(setengah.valid, true);
assert.equal(setengah.jumlahHariKerja, 0.5);

// 6. Cuti setengah hari di hari Minggu harus ditolak
const setengahMinggu = hitungHariKerja({
  tglMulai: '2026-12-06',
  tglSelesai: '2026-12-06',
  hariKerjaStr: 'Senin - Sabtu',
  setengahHari: true,
});
assert.equal(setengahMinggu.valid, false);
assert.equal(setengahMinggu.jumlahHariKerja, 0);

// 7. Rentang terbalik harus ditolak
const terbalik = hitungHariKerja({
  tglMulai: '2026-12-10',
  tglSelesai: '2026-12-07',
});
assert.equal(terbalik.valid, false);

// 8. Masa kerja bulan
assert.equal(hitungMasaKerjaBulan('2025-12-06', '2026-12-06'), 12);
assert.equal(hitungMasaKerjaBulan('2025-12-07', '2026-12-06'), 11);

console.log('SEMUA UJI UTILITAS HARI KERJA LULUS (8/8).');
