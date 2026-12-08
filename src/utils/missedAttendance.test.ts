import assert from 'node:assert/strict';
import {
  buildCorrectionTypes,
  computeCorrectionStatusKedisiplinan,
  countMissedAttendanceInMonth,
  findConflictingMissedRequest,
  validateMissedAttendanceInput,
} from './missedAttendance';

// 1. Tolak tanggal masa depan
{
  const res = validateMissedAttendanceInput({
    tanggal: '2026-12-10',
    todayIso: '2026-12-07',
    jenis: 'masuk',
    jamMasukDiajukan: '08:00',
    alasan: 'Lupa tekan tombol check-in saat tiba di kantor.',
  });
  assert.equal(res.valid, false);
}

// 2. Tolak tanggal melewati batas 30 hari
{
  const res = validateMissedAttendanceInput({
    tanggal: '2026-10-01',
    todayIso: '2026-12-07',
    jenis: 'pulang',
    jamPulangDiajukan: '17:00',
    alasan: 'Lupa check-out karena langsung tugas ke lapangan.',
  });
  assert.equal(res.valid, false);
}

// 3. Tolak jam pulang <= jam masuk pada jenis 'keduanya'
{
  const res = validateMissedAttendanceInput({
    tanggal: '2026-12-06',
    todayIso: '2026-12-07',
    jenis: 'keduanya',
    jamMasukDiajukan: '17:00',
    jamPulangDiajukan: '08:00',
    alasan: 'HP mati seharian saat jam operasional koperasi.',
  });
  assert.equal(res.valid, false);
}

// 4. Terima input valid 'keduanya'
{
  const res = validateMissedAttendanceInput({
    tanggal: '2026-12-06',
    todayIso: '2026-12-07',
    jenis: 'keduanya',
    jamMasukDiajukan: '08:05',
    jamPulangDiajukan: '17:00',
    alasan: 'Perangkat bermasalah saat tiba dan pulang dari kantor.',
    buktiPendukungUrl: 'https://drive.google.com/file/d/contoh',
  });
  assert.equal(res.valid, true);
  assert.deepEqual(buildCorrectionTypes('keduanya'), ['masuk', 'pulang']);
}

// 5. Deteksi konflik tanggal & jenis
{
  const conflict = findConflictingMissedRequest(
    [
      { tanggal: '2026-12-05', jenis: 'masuk', status: 'disetujui' },
      { tanggal: '2026-12-04', jenis: 'pulang', status: 'ditolak' },
    ],
    '2026-12-05',
    'keduanya'
  );
  assert.ok(conflict);

  const noConflict = findConflictingMissedRequest(
    [{ tanggal: '2026-12-05', jenis: 'masuk', status: 'disetujui' }],
    '2026-12-05',
    'pulang'
  );
  assert.equal(noConflict, undefined);
}

// 6. Hitung frekuensi bulanan & status kedisiplinan
{
  const count = countMissedAttendanceInMonth(
    [
      { uid: 'u1', tanggal: '2026-12-01', status: 'disetujui' },
      { uid: 'u1', tanggal: '2026-12-03', status: 'menunggu' },
      { uid: 'u1', tanggal: '2026-12-04', status: 'ditolak' },
      { uid: 'u1', tanggal: '2026-11-28', status: 'disetujui' },
    ],
    'u1',
    '2026-12'
  );
  assert.equal(count, 2);

  const stMasuk = computeCorrectionStatusKedisiplinan('masuk', '08:25', {
    jamMasuk: '08:00',
    jamPulang: '17:00',
    toleransiMenit: 15,
  });
  assert.equal(stMasuk, 'Lupa Absen (Terlambat 25m)');
}

console.log('SEMUA UJI MODUL LUPA ABSEN LULUS (6/6).');
