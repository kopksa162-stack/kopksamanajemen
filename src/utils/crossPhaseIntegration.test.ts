import assert from 'node:assert/strict';
import {
  DEFAULT_APPROVAL_CONFIG,
  DEFAULT_LEAVE_POLICY,
  DEFAULT_PAY_COMPONENTS,
  type ApprovalRequestDoc,
  type DelegationDoc,
} from '../types/kepegawaian';
import {
  applySlotDecision,
  canUserActOnSlot,
  createInitialSlotData,
  resolveRoute,
} from './approvalEngine';
import { computeActiveLeaveCycle } from './leaveCalculator';
import {
  buildCorrectionTypes,
  computeCorrectionStatusKedisiplinan,
} from './missedAttendance';
import {
  calculateOvertimeDurationAndPay,
  summarizeOvertimeForPeriod,
} from './overtimeCalculator';
import {
  aggregateMonthlyAttendanceStats,
  calculatePaySlipTotals,
  summarizePayrollRun,
} from './payrollCalculator';
import { canUserReadSk, evaluateSkValidity, isGoogleDriveUrl } from './skUtils';
import { hitungHariKerja } from './workdays';

// Skenario Lintas Fase:
// Pegawai "Made" (tglMasuk 2024-01-10) mengajukan Cuti, Lupa Absen, Lembur di bulan Desember 2026,
// menerima SK sensitif, lalu seluruh data masuk ke Slip Gaji periode 2026-12 yang disetujui berjenjang.

const holidaysSet = new Set(['2026-12-25']); // Natal

// 1. Fase 1 + 2 + 3: Hitung siklus cuti, hari kerja (mengecualikan hari libur), dan persetujuan 2 slot berbeda
const cycle = computeActiveLeaveCycle('2024-01-10', '2026-12-10', DEFAULT_LEAVE_POLICY);
assert.equal(cycle.memenuhiMasaKerja, true);
assert.equal(cycle.hakTahunanAktif, 12);

const workdaysCuti = hitungHariKerja({
  tglMulai: '2026-12-24',
  tglSelesai: '2026-12-26',
  hariKerjaStr: 'Senin - Sabtu',
  holidaysSet,
});
// 24 Des (Kamis) & 26 Des (Sabtu) = 2 hari kerja; 25 Des libur dilewati
assert.equal(workdaysCuti.jumlahHariKerja, 2);
assert.equal(workdaysCuti.jumlahHariLiburTerlewati, 1);

const cutiRoute = resolveRoute('cuti', { jabatanKode: 'pegawai' }, DEFAULT_APPROVAL_CONFIG);
const cutiSlots = createInitialSlotData(cutiRoute);
let cutiReq: ApprovalRequestDoc = {
  id: 'REQ_CUTI_INT',
  jenis: 'cuti',
  modulRefId: 'LV_INT_1',
  judul: 'Cuti Tahunan Made',
  ringkasan: '2 hari kerja',
  pengajuUid: 'u_made',
  pengajuNama: 'I Made KSA',
  pengajuJabatan: 'pegawai',
  status: 'menunggu',
  modePengganti: cutiRoute.modePengganti,
  slotNames: cutiSlots.slotNames,
  requiredSlots: cutiSlots.requiredSlots,
  approvedByUids: [],
  slotData: cutiSlots.slotData,
};

// Ketua setuju
const step1Cuti = applySlotDecision({
  req: cutiReq,
  slotName: 'KETUA',
  aksi: 'setujui',
  catatan: 'Disetujui Ketua',
  actor: { uid: 'u_ketua', nama: 'Ketua KSA', jabatanKode: 'ketua', aktif: true },
});
assert.equal(step1Cuti.nextStatus, 'menunggu');

// Ketua yang sama dilarang mengisi slot SEKRETARIS (aturan 2 orang berbeda)
cutiReq = {
  ...cutiReq,
  slotData: step1Cuti.nextSlotData,
  approvedByUids: step1Cuti.nextApprovedByUids,
  status: step1Cuti.nextStatus,
};
const samePersonCheck = canUserActOnSlot(cutiReq, 'SEKRETARIS', {
  uid: 'u_ketua',
  nama: 'Ketua KSA',
  jabatanKode: 'ketua',
  aktif: true,
});
assert.equal(samePersonCheck.allowed, false);

// Sekretaris 1 setuju -> final disetujui
const step2Cuti = applySlotDecision({
  req: cutiReq,
  slotName: 'SEKRETARIS',
  aksi: 'setujui',
  catatan: 'Disetujui Sekretaris',
  actor: { uid: 'u_sek1', nama: 'Sekretaris 1', jabatanKode: 'sekretaris_1', aktif: true },
});
assert.equal(step2Cuti.nextStatus, 'disetujui');

// 2. Fase 4: Koreksi Lupa Absen menghasilkan tipe & status kedisiplinan <= 50 karakter
const corrTypes = buildCorrectionTypes('masuk');
assert.deepEqual(corrTypes, ['masuk']);
const corrStatus = computeCorrectionStatusKedisiplinan('masuk', '08:25', {
  jamMasuk: '08:00',
  jamPulang: '17:00',
  toleransiMenit: 15,
});
assert.equal(corrStatus, 'Lupa Absen (Terlambat 25m)');
assert.ok(corrStatus.length <= 50);

// 3. Fase 5: Lembur pada hari libur nasional + Mode B Ketat (wajib delegasi untuk pengganti)
const otCalc = calculateOvertimeDurationAndPay({
  tanggal: '2026-12-25',
  jamMulai: '09:00',
  jamSelesai: '12:00',
  hariKerjaStr: 'Senin - Sabtu',
  holidaysSet,
  payConfig: DEFAULT_PAY_COMPONENTS,
});
assert.equal(otCalc.valid, true);
assert.equal(otCalc.kategoriHari, 'hari_libur');
assert.equal(otCalc.durasiJam, 3);
assert.equal(otCalc.estimasiUpah, 60000);

const lemburRoute = resolveRoute('lembur', { jabatanKode: 'pegawai' }, DEFAULT_APPROVAL_CONFIG);
const lemburSlots = createInitialSlotData(lemburRoute);
const lemburReq: ApprovalRequestDoc = {
  id: 'REQ_OT_INT',
  jenis: 'lembur',
  modulRefId: 'OT_INT_1',
  judul: 'Lembur Tutup Tahun',
  ringkasan: '3 jam',
  pengajuUid: 'u_made',
  pengajuNama: 'I Made KSA',
  pengajuJabatan: 'pegawai',
  status: 'menunggu',
  modePengganti: lemburRoute.modePengganti, // Mode B
  slotNames: lemburSlots.slotNames,
  requiredSlots: lemburSlots.requiredSlots,
  approvedByUids: [],
  slotData: lemburSlots.slotData,
};

// Wakil Ketua (pengganti KETUA) tanpa delegasi aktif ditolak di Mode B
const noDelegCheck = canUserActOnSlot(
  lemburReq,
  'KETUA',
  { uid: 'u_waketua', nama: 'Wakil Ketua', jabatanKode: 'wakil_ketua', aktif: true },
  [],
  '2026-12-25'
);
assert.equal(noDelegCheck.allowed, false);

// Dengan delegasi aktif dari Ketua -> Wakil Ketua diizinkan
const activeDeleg: DelegationDoc[] = [
  {
    id: 'DEL_1',
    slot: 'KETUA',
    dariUid: 'u_ketua',
    dariNama: 'Ketua',
    dariJabatan: 'ketua',
    keUid: 'u_waketua',
    keNama: 'Wakil Ketua',
    keJabatan: 'wakil_ketua',
    mulai: '2026-12-20',
    selesai: '2026-12-31',
    alasan: 'Dinas luar kota',
    aktif: true,
    dibuatOlehUid: 'u_ketua',
    dibuatOlehNama: 'Ketua',
  },
];
const withDelegCheck = canUserActOnSlot(
  lemburReq,
  'KETUA',
  { uid: 'u_waketua', nama: 'Wakil Ketua', jabatanKode: 'wakil_ketua', aktif: true },
  activeDeleg,
  '2026-12-25'
);
assert.equal(withDelegCheck.allowed, true);
assert.equal(withDelegCheck.sebagaiPengganti, true);

// 4. Fase 6: SK Sensitif hanya terbaca penerima, Ketua, Pengawas, Admin (bukan Sekretaris 1)
const skSample = { targetUid: 'u_made', sensitif: true, status: 'berlaku' as const, tanggalBerakhir: '2026-12-31' };
assert.equal(canUserReadSk(skSample, { uid: 'u_made', role: 'Pegawai', jabatanKode: 'pegawai', aktif: true }), true);
assert.equal(canUserReadSk(skSample, { uid: 'u_sek1', role: 'Pengurus', jabatanKode: 'sekretaris_1', aktif: true }), false);
assert.equal(canUserReadSk(skSample, { uid: 'u_ketua', role: 'Pengurus', jabatanKode: 'ketua', aktif: true }), true);
assert.equal(canUserReadSk(skSample, { uid: 'u_pengawas', role: 'Pengawas', jabatanKode: 'ketua_pengawas', aktif: true }), true);
assert.equal(evaluateSkValidity(skSample, '2026-12-15').effectiveStatus, 'segera_berakhir');
assert.equal(isGoogleDriveUrl('https://drive.google.com/file/d/abc123/view'), true);

// 5. Fase 7: Integrasi Cuti + Lupa Absen + Lembur masuk ke kalkulasi Slip Gaji & Batch Approval
const otSummary = summarizeOvertimeForPeriod(
  [{ uid: 'u_made', periodeBulan: '2026-12', durasiJam: otCalc.durasiJam, estimasiUpah: otCalc.estimasiUpah, status: 'disetujui' }],
  'u_made',
  '2026-12'
);
const attStats = aggregateMonthlyAttendanceStats({
  uid: 'u_made',
  periodeBulan: '2026-12',
  absensiRecords: [
    { uid: 'u_made', dayKey: '20261201', type: 'masuk', statusKedisiplinan: 'Tepat Waktu', sumber: 'selfie' },
    { uid: 'u_made', dayKey: '20261202', type: 'masuk', statusKedisiplinan: corrStatus, sumber: 'lupa_absen' },
  ],
  approvedLeaves: [
    { uid: 'u_made', status: 'disetujui', tglMulai: '2026-12-24', tglSelesai: '2026-12-26', durasiHari: workdaysCuti.jumlahHariKerja },
  ],
});
assert.equal(attStats.totalHadir, 2);
assert.equal(attStats.totalLupaAbsen, 1);
assert.equal(attStats.totalCuti, 2);

const slipCalc = calculatePaySlipTotals({
  gajiPokok: 4000000,
  komponenPendapatan: [{ kode: 'TUNJ_JABATAN', nama: 'Tunjangan Jabatan', nominal: 500000 }],
  komponenPotongan: [{ kode: 'POT_BPJS', nama: 'BPJS', nominal: 150000 }],
  upahLembur: otSummary.totalUpahDisetujui,
});
assert.equal(slipCalc.valid, true);
assert.equal(slipCalc.totalPendapatan, 4560000);
assert.equal(slipCalc.gajiBersih, 4410000);

const runSummary = summarizePayrollRun([slipCalc]);
assert.equal(runSummary.totalGajiBersih, 4410000);

// Rute Slip Gaji diajukan Bendahara -> hanya butuh KETUA (persetujuan) + MENGETAHUI (ketua_pengawas)
const payrollRouteBendahara = resolveRoute('slipGaji', { jabatanKode: 'bendahara' }, DEFAULT_APPROVAL_CONFIG);
assert.deepEqual(payrollRouteBendahara.requiredSlots, ['KETUA']);
assert.equal(payrollRouteBendahara.slots.some((s) => s.slot === 'MENGETAHUI'), true);

console.log('SEMUA UJI INTEGRASI LINTAS FASE (FASE 1-7 + BRIDGE) LULUS (5/5 SKENARIO)');
