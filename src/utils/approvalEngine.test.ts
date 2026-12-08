import assert from 'node:assert/strict';
import {
  DEFAULT_APPROVAL_CONFIG,
  type ApprovalRequestDoc,
  type DelegationDoc,
} from '../types/kepegawaian';
import {
  applySlotDecision,
  canUserActOnSlot,
  createInitialSlotData,
  evaluateEscalationStatus,
  resetApprovalsOnContentEdit,
  resolveRoute,
} from './approvalEngine';

function buildRequest(
  jenis: 'cuti' | 'lupaAbsen' | 'lembur' | 'slipGaji',
  pengajuUid: string,
  pengajuJabatan: string,
  modeOverride?: 'A' | 'B'
): ApprovalRequestDoc {
  const route = resolveRoute(jenis, { jabatanKode: pengajuJabatan }, DEFAULT_APPROVAL_CONFIG);
  const init = createInitialSlotData(route);
  return {
    id: `REQ_TEST_${jenis}`,
    jenis,
    modulRefId: 'TEST_001',
    judul: `Uji ${jenis} oleh ${pengajuJabatan}`,
    ringkasan: 'Pengujian unit engine persetujuan generik KSA',
    pengajuUid,
    pengajuNama: `Pengaju (${pengajuJabatan})`,
    pengajuJabatan,
    status: 'menunggu',
    modePengganti: modeOverride ?? route.modePengganti,
    slotNames: init.slotNames,
    requiredSlots: init.requiredSlots,
    approvedByUids: [],
    slotData: init.slotData,
  };
}

function runApprovalEngineTests(): void {
  // 1. Cuti oleh Pegawai -> KETUA + SEKRETARIS
  const rCutiPegawai = resolveRoute('cuti', { jabatanKode: 'pegawai' }, DEFAULT_APPROVAL_CONFIG);
  assert.deepEqual(
    rCutiPegawai.slots.map((s) => s.slot),
    ['KETUA', 'SEKRETARIS']
  );
  assert.equal(rCutiPegawai.slots[0].pemegangUtamaJabatan, 'ketua');
  assert.equal(rCutiPegawai.slots[0].penggantiJabatan, 'wakil_ketua');

  // 2. Cuti oleh Anggota Pengurus & Bendahara -> KETUA + SEKRETARIS
  assert.deepEqual(
    resolveRoute('cuti', { jabatanKode: 'anggota_pengurus' }, DEFAULT_APPROVAL_CONFIG).requiredSlots,
    ['KETUA', 'SEKRETARIS']
  );
  assert.deepEqual(
    resolveRoute('cuti', { jabatanKode: 'bendahara' }, DEFAULT_APPROVAL_CONFIG).requiredSlots,
    ['KETUA', 'SEKRETARIS']
  );

  // 3. Cuti oleh Ketua -> KETUA diisi wakil_ketua, SEKRETARIS, + MENGETAHUI ketua_pengawas
  const rCutiKetua = resolveRoute('cuti', { jabatanKode: 'ketua' }, DEFAULT_APPROVAL_CONFIG);
  assert.deepEqual(
    rCutiKetua.slots.map((s) => s.slot),
    ['KETUA', 'SEKRETARIS', 'MENGETAHUI']
  );
  assert.equal(rCutiKetua.slots[0].pemegangUtamaJabatan, 'wakil_ketua');
  assert.equal(rCutiKetua.slots[0].hanyaPengganti, true);
  assert.equal(rCutiKetua.slots[2].tipe, 'mengetahui');
  assert.deepEqual(rCutiKetua.requiredSlots, ['KETUA', 'SEKRETARIS']);

  // 4. Cuti oleh Wakil Ketua -> KETUA hanya ketua (wakil_ketua tidak boleh jadi pengganti dirinya)
  const rCutiWakil = resolveRoute('cuti', { jabatanKode: 'wakil_ketua' }, DEFAULT_APPROVAL_CONFIG);
  assert.equal(rCutiWakil.slots[0].pemegangUtamaJabatan, 'ketua');
  assert.equal(rCutiWakil.slots[0].penggantiJabatan, null);

  // 5. Cuti oleh Sekretaris 1 -> KETUA + SEKRETARIS hanya sekretaris_2
  const rCutiSek1 = resolveRoute('cuti', { jabatanKode: 'sekretaris_1' }, DEFAULT_APPROVAL_CONFIG);
  assert.equal(rCutiSek1.slots[1].pemegangUtamaJabatan, 'sekretaris_2');
  assert.equal(rCutiSek1.slots[1].hanyaPengganti, true);

  // 6. Cuti oleh Sekretaris 2 -> KETUA + SEKRETARIS hanya sekretaris_1
  const rCutiSek2 = resolveRoute('cuti', { jabatanKode: 'sekretaris_2' }, DEFAULT_APPROVAL_CONFIG);
  assert.equal(rCutiSek2.slots[1].pemegangUtamaJabatan, 'sekretaris_1');
  assert.equal(rCutiSek2.slots[1].penggantiJabatan, null);

  // 7. Lembur oleh Pegawai -> BENDAHARA + KETUA (Mode B)
  const rLemburPeg = resolveRoute('lembur', { jabatanKode: 'pegawai' }, DEFAULT_APPROVAL_CONFIG);
  assert.deepEqual(rLemburPeg.requiredSlots, ['BENDAHARA', 'KETUA']);
  assert.equal(rLemburPeg.modePengganti, 'B');

  // 8. Lembur oleh Bendahara -> BENDAHARA diisi sekretaris_1 + KETUA
  const rLemburBend = resolveRoute('lembur', { jabatanKode: 'bendahara' }, DEFAULT_APPROVAL_CONFIG);
  assert.equal(rLemburBend.slots[0].pemegangUtamaJabatan, 'sekretaris_1');
  assert.equal(rLemburBend.slots[0].hanyaPengganti, true);
  assert.equal(rLemburBend.slots[1].pemegangUtamaJabatan, 'ketua');

  // 9. Lembur oleh Ketua -> BENDAHARA + KETUA diisi wakil_ketua
  const rLemburKetua = resolveRoute('lembur', { jabatanKode: 'ketua' }, DEFAULT_APPROVAL_CONFIG);
  assert.equal(rLemburKetua.slots[0].pemegangUtamaJabatan, 'bendahara');
  assert.equal(rLemburKetua.slots[1].pemegangUtamaJabatan, 'wakil_ketua');

  // 10. Lembur oleh Sekretaris 1 -> BENDAHARA tidak boleh diganti sekretaris_1 sendiri
  const rLemburSek1 = resolveRoute('lembur', { jabatanKode: 'sekretaris_1' }, DEFAULT_APPROVAL_CONFIG);
  assert.equal(rLemburSek1.slots[0].pemegangUtamaJabatan, 'bendahara');
  assert.equal(rLemburSek1.slots[0].penggantiJabatan, null);

  // 11. Lupa absen -> SEKRETARIS (dan kasus tepi sekretaris_1 <-> sekretaris_2)
  assert.deepEqual(
    resolveRoute('lupaAbsen', { jabatanKode: 'pegawai' }, DEFAULT_APPROVAL_CONFIG).requiredSlots,
    ['SEKRETARIS']
  );
  const rLupaSek1 = resolveRoute('lupaAbsen', { jabatanKode: 'sekretaris_1' }, DEFAULT_APPROVAL_CONFIG);
  assert.equal(rLupaSek1.slots[0].pemegangUtamaJabatan, 'sekretaris_2');
  const rLupaSek2 = resolveRoute('lupaAbsen', { jabatanKode: 'sekretaris_2' }, DEFAULT_APPROVAL_CONFIG);
  assert.equal(rLupaSek2.slots[0].pemegangUtamaJabatan, 'sekretaris_1');
  assert.equal(rLupaSek2.slots[0].penggantiJabatan, null);

  // 12. Anti-self-approval
  const cutiReq = buildRequest('cuti', 'uid-ketua', 'ketua');
  const selfCheck = canUserActOnSlot(
    cutiReq,
    'KETUA',
    { uid: 'uid-ketua', nama: 'Ketua', jabatanKode: 'wakil_ketua' },
    [],
    '2026-12-07'
  );
  assert.equal(selfCheck.allowed, false);

  // 13. Wajib dua orang berbeda untuk 2 slot
  const cutiPegawaiReq = buildRequest('cuti', 'uid-pegawai', 'pegawai', 'A');
  const step1 = applySlotDecision({
    req: cutiPegawaiReq,
    slotName: 'KETUA',
    aksi: 'setujui',
    catatan: 'Disetujui Ketua',
    actor: { uid: 'uid-orang-1', nama: 'Ketua A', jabatanKode: 'ketua' },
    todayIso: '2026-12-07',
  });
  assert.equal(step1.nextStatus, 'menunggu');
  const reqSetelahStep1: ApprovalRequestDoc = {
    ...cutiPegawaiReq,
    slotData: step1.nextSlotData,
    approvedByUids: step1.nextApprovedByUids,
    status: step1.nextStatus,
  };
  assert.throws(() => {
    applySlotDecision({
      req: reqSetelahStep1,
      slotName: 'SEKRETARIS',
      aksi: 'setujui',
      catatan: 'Coba rangkap',
      actor: { uid: 'uid-orang-1', nama: 'Ketua A', jabatanKode: 'sekretaris_1' },
      todayIso: '2026-12-07',
    });
  }, /wajib disetujui orang berbeda/);

  // 14. Penolakan wajib alasan & langsung membuat status 'ditolak'
  assert.throws(() => {
    applySlotDecision({
      req: reqSetelahStep1,
      slotName: 'SEKRETARIS',
      aksi: 'tolak',
      catatan: 'no',
      actor: { uid: 'uid-sek-1', nama: 'Sekretaris', jabatanKode: 'sekretaris_1' },
      todayIso: '2026-12-07',
    });
  }, /alasan minimal 3 karakter/);

  const rejectStep = applySlotDecision({
    req: reqSetelahStep1,
    slotName: 'SEKRETARIS',
    aksi: 'tolak',
    catatan: 'Jadwal rapat padat di tanggal tersebut',
    actor: { uid: 'uid-sek-1', nama: 'Sekretaris', jabatanKode: 'sekretaris_1' },
    todayIso: '2026-12-07',
  });
  assert.equal(rejectStep.nextStatus, 'ditolak');

  // 15. Edit isi setelah persetujuan sebagian mereset seluruh slot ke menunggu
  const resetRes = resetApprovalsOnContentEdit(reqSetelahStep1);
  assert.equal(resetRes.nextApprovedByUids.length, 0);
  assert.equal(resetRes.nextSlotData.KETUA?.status, 'menunggu');

  // 16. Mode B (ketat) menolak pengganti tanpa delegasi dan menerima bila ada delegasi aktif
  const lemburReq = buildRequest('lembur', 'uid-pegawai', 'pegawai', 'B');
  const modeBNoDel = canUserActOnSlot(
    lemburReq,
    'KETUA',
    { uid: 'uid-wakil', nama: 'Wakil Ketua', jabatanKode: 'wakil_ketua' },
    [],
    '2026-12-07'
  );
  assert.equal(modeBNoDel.allowed, false);

  const activeDelegation: DelegationDoc = {
    id: 'DEL_001',
    slot: 'KETUA',
    dariUid: 'uid-ketua',
    dariNama: 'Ketua',
    dariJabatan: 'ketua',
    keUid: 'uid-wakil',
    keNama: 'Wakil Ketua',
    keJabatan: 'wakil_ketua',
    mulai: '2026-12-05',
    selesai: '2026-12-10',
    alasan: 'Ketua dinas luar daerah',
    aktif: true,
    dibuatOlehUid: 'uid-ketua',
    dibuatOlehNama: 'Ketua',
  };
  const modeBWithDel = canUserActOnSlot(
    lemburReq,
    'KETUA',
    { uid: 'uid-wakil', nama: 'Wakil Ketua', jabatanKode: 'wakil_ketua' },
    [activeDelegation],
    '2026-12-07'
  );
  assert.equal(modeBWithDel.allowed, true);
  assert.equal(modeBWithDel.sebagaiPengganti, true);
  assert.equal(modeBWithDel.delegationId, 'DEL_001');

  // 17. MENGETAHUI tidak menyetujui & tidak menghalangi status disetujui saat requiredSlots lengkap
  const cutiKetuaReq = buildRequest('cuti', 'uid-ketua', 'ketua', 'A');
  const s1 = applySlotDecision({
    req: cutiKetuaReq,
    slotName: 'KETUA',
    aksi: 'setujui',
    catatan: 'Disetujui Wakil Ketua',
    actor: { uid: 'uid-wakil', nama: 'Wakil Ketua', jabatanKode: 'wakil_ketua' },
    todayIso: '2026-12-07',
  });
  const s2 = applySlotDecision({
    req: { ...cutiKetuaReq, slotData: s1.nextSlotData, approvedByUids: s1.nextApprovedByUids },
    slotName: 'SEKRETARIS',
    aksi: 'setujui',
    catatan: 'Disetujui Sekretaris',
    actor: { uid: 'uid-sek1', nama: 'Sekretaris 1', jabatanKode: 'sekretaris_1' },
    todayIso: '2026-12-07',
  });
  assert.equal(s2.nextStatus, 'disetujui');

  // 18. Eskalasi tidak auto-approve, hanya penanda pengingat setelah >= 3 hari kerja
  const esc = evaluateEscalationStatus({
    createdIsoDate: '2026-12-01',
    todayIsoDate: '2026-12-05',
    batasHariKerja: 3,
    hariKerjaStr: 'Senin - Sabtu',
    status: 'menunggu',
  });
  assert.equal(esc.perluEskalasi, true);
  assert.ok(esc.lamaHariKerja >= 3);

  console.log('SEMUA UJI ENGINE PERSETUJUAN GENERIK LULUS (18/18).');
}

runApprovalEngineTests();
