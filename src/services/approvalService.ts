import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  APP_VERSION,
  BLUEPRINT_LIMITS,
  DEFAULT_JAM_KERJA,
  DEFAULT_OFFICE,
  getIsoDateWita,
  sanitizeId,
  sanitizeStr,
  type CombinedUserRow,
  type EmployeeScheduleExceptionDoc,
  type JamKerjaConfig,
  type LokasiKantor,
  type PresensiType,
  type UserProfile,
} from '../types';
import {
  DEFAULT_APPROVAL_CONFIG,
  type ApprovalConfig,
  type ApprovalModuleJenis,
  type ApprovalRequestDoc,
  type ApprovalSlotName,
  type DelegationDoc,
  type LeaveBalanceDoc,
  type LeaveDoc,
  type MissedAttendanceDoc,
  type OvertimeDoc,
  type PayrollRunDoc,
  type PaySlipDoc,
  type SlotStateEntry,
} from '../types/kepegawaian';
import {
  applySlotDecision,
  canUserActOnSlot,
  createInitialSlotData,
  resetApprovalsOnContentEdit,
  resolveRoute,
} from '../utils/approvalEngine';
import {
  buildCorrectionTypes,
  computeCorrectionStatusKedisiplinan,
} from '../utils/missedAttendance';
import { getEffectiveWorkScheduleForDate } from '../utils/scheduleResolver';
import { fetchMyScheduleExceptions } from './firestoreService';
import { createInAppNotification, fetchHolidays, readConfigDoc } from './kepegawaianService';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

async function logApprovalAudit(
  aktor: UserProfile,
  aksi: string,
  target: string,
  detail: string
): Promise<void> {
  const logId = genId('APR');
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      aktorUid: aktor.uid,
      aktorNama: sanitizeStr(aktor.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Pengguna KSA'),
      aksi: sanitizeStr(aksi, 80),
      target: sanitizeStr(target, 100),
      detail: sanitizeStr(detail, BLUEPRINT_LIMITS.AUDIT_DETAIL_MAX),
      timestamp: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${logId}`);
  }
}

export async function fetchApprovalRequests(
  actor: UserProfile,
  maxRows = 120
): Promise<ApprovalRequestDoc[]> {
  try {
    const isReviewer =
      actor.role === 'Admin' || actor.role === 'Pengawas' || actor.role === 'Pengurus';
    const q = isReviewer
      ? query(collection(db, 'approval_requests'), orderBy('createdAt', 'desc'), limit(maxRows))
      : query(
          collection(db, 'approval_requests'),
          where('pengajuUid', '==', actor.uid),
          limit(maxRows)
        );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ApprovalRequestDoc, 'id'>) }))
      .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'approval_requests');
  }
}

export async function fetchDelegations(
  actor: UserProfile,
  maxRows = 100
): Promise<DelegationDoc[]> {
  try {
    const canSeeAll =
      actor.role === 'Admin' || actor.role === 'Pengawas' || actor.role === 'Pengurus';
    const q = canSeeAll
      ? query(collection(db, 'delegations'), limit(maxRows))
      : query(collection(db, 'delegations'), where('keUid', '==', actor.uid), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<DelegationDoc, 'id'>) }))
      .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'delegations');
  }
}

export async function fetchUsersForDelegation(actor: UserProfile): Promise<UserProfile[]> {
  try {
    const isAdminUser = actor.role === 'Admin';
    const isKetua = actor.role === 'Pengurus' && (actor.jabatanKode || '') === 'ketua';
    if (!isAdminUser && !isKetua) return [];

    const q = isAdminUser
      ? query(collection(db, 'users'), limit(200))
      : query(
          collection(db, 'users'),
          where('role', 'in', ['Pegawai', 'Pengurus']),
          limit(200)
        );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as UserProfile)
      .filter((u) => u.aktif)
      .sort((a, b) => a.nama.localeCompare(b.nama));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function createDelegation(
  actor: UserProfile,
  payload: {
    slot: ApprovalSlotName;
    dariUser: { uid: string; nama: string; jabatanKode: string };
    keUser: { uid: string; nama: string; jabatanKode: string };
    mulai: string;
    selesai: string;
    alasan: string;
  }
): Promise<DelegationDoc> {
  const actorJabatan = actor.jabatanKode || 'pegawai';
  if (actor.role !== 'Admin' && !(actor.role === 'Pengurus' && actorJabatan === 'ketua')) {
    throw new Error('Hanya Ketua Pengurus atau Admin yang dapat membuat delegasi wewenang.');
  }
  if (payload.dariUser.uid === payload.keUser.uid) {
    throw new Error('Pemberi dan penerima delegasi harus orang yang berbeda.');
  }
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(payload.mulai) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(payload.selesai)) {
    throw new Error('Format tanggal mulai/selesai delegasi wajib YYYY-MM-DD.');
  }
  if (payload.mulai > payload.selesai) {
    throw new Error('Tanggal mulai delegasi tidak boleh melewati tanggal selesai.');
  }
  const cleanAlasan = sanitizeStr(payload.alasan, 250);
  if (cleanAlasan.length < 3) {
    throw new Error('Alasan delegasi wajib diisi minimal 3 karakter.');
  }

  const delId = genId('DEL');
  const docPayload = {
    slot: payload.slot,
    dariUid: payload.dariUser.uid,
    dariNama: sanitizeStr(payload.dariUser.nama, 100, 'Pejabat'),
    dariJabatan: payload.dariUser.jabatanKode || 'ketua',
    keUid: payload.keUser.uid,
    keNama: sanitizeStr(payload.keUser.nama, 100, 'Pengganti'),
    keJabatan: payload.keUser.jabatanKode || 'wakil_ketua',
    mulai: payload.mulai,
    selesai: payload.selesai,
    alasan: cleanAlasan,
    aktif: true,
    dibuatOlehUid: actor.uid,
    dibuatOlehNama: sanitizeStr(actor.nama, 100, 'Admin'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'delegations', delId), docPayload);
    await logApprovalAudit(
      actor,
      'BUAT_DELEGASI',
      delId,
      `Delegasi slot ${payload.slot} dari ${docPayload.dariNama} ke ${docPayload.keNama} (${payload.mulai} s.d. ${payload.selesai})`
    );
    await createInAppNotification(actor.uid, {
      targetUid: payload.keUser.uid,
      judul: `Delegasi Slot ${payload.slot}`,
      pesan: `Anda ditunjuk sebagai penerima delegasi slot ${payload.slot} (${payload.mulai} s.d. ${payload.selesai}): ${cleanAlasan}`,
      modul: 'persetujuan',
      tautanTab: 'persetujuan',
    });
    return { id: delId, ...docPayload } as unknown as DelegationDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `delegations/${delId}`);
  }
}

export async function deactivateDelegation(
  actor: UserProfile,
  delegation: DelegationDoc
): Promise<void> {
  const actorJabatan = actor.jabatanKode || 'pegawai';
  if (actor.role !== 'Admin' && !(actor.role === 'Pengurus' && actorJabatan === 'ketua')) {
    throw new Error('Hanya Ketua Pengurus atau Admin yang dapat menonaktifkan delegasi.');
  }
  try {
    await updateDoc(doc(db, 'delegations', delegation.id), {
      aktif: false,
      updatedAt: serverTimestamp(),
    });
    await logApprovalAudit(
      actor,
      'NONAKTIFKAN_DELEGASI',
      delegation.id,
      `Delegasi slot ${delegation.slot} untuk ${delegation.keNama} dinonaktifkan.`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `delegations/${delegation.id}`);
  }
}

/**
 * Membuat dokumen pengajuan di engine persetujuan generik berdasarkan config/approval Firestore.
 */
export async function createGenericApprovalRequest(
  pengaju: UserProfile,
  params: {
    jenis: ApprovalModuleJenis;
    modulRefId: string;
    judul: string;
    ringkasan: string;
  },
  knownUsers: CombinedUserRow[] = []
): Promise<ApprovalRequestDoc> {
  const cleanJudul = sanitizeStr(params.judul, 140);
  const cleanRingkasan = sanitizeStr(params.ringkasan, 400);
  if (cleanJudul.length < 3 || cleanRingkasan.length < 3) {
    throw new Error('Judul dan ringkasan pengajuan minimal 3 karakter.');
  }

  const approvalCfg = await readConfigDoc<ApprovalConfig>('approval', DEFAULT_APPROVAL_CONFIG);
  const pengajuJabatan = pengaju.jabatanKode || 'pegawai';
  const route = resolveRoute(params.jenis, { jabatanKode: pengajuJabatan }, approvalCfg);
  const { slotNames, requiredSlots, slotData } = createInitialSlotData(route);

  const reqId = genId('REQ');
  const payload = {
    jenis: params.jenis,
    modulRefId: sanitizeId(params.modulRefId, reqId),
    judul: cleanJudul,
    ringkasan: cleanRingkasan,
    pengajuUid: pengaju.uid,
    pengajuNama: sanitizeStr(pengaju.nama, 100, 'Pegawai KSA'),
    pengajuJabatan,
    status: 'menunggu' as const,
    modePengganti: route.modePengganti,
    slotNames,
    requiredSlots,
    approvedByUids: [] as string[],
    slotData,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'approval_requests', reqId), payload);
    await logApprovalAudit(
      pengaju,
      'AJUKAN_PERSETUJUAN',
      reqId,
      `[${params.jenis}] ${cleanJudul} (slot: ${slotNames.join(', ')})`
    );

    // Kirim notifikasi ke pemegang utama slot persetujuan bila daftar user tersedia
    const targetJabatans = new Set(
      route.slots.map((s) => s.pemegangUtamaJabatan)
    );
    const recipients = knownUsers.filter(
      (u) => u.aktif && u.uid !== pengaju.uid && u.jabatanKode && targetJabatans.has(u.jabatanKode)
    );
    await Promise.allSettled(
      recipients.slice(0, 6).map((r) =>
        createInAppNotification(pengaju.uid, {
          targetUid: r.uid,
          judul: `Persetujuan Baru (${params.jenis})`,
          pesan: `${pengaju.nama} mengajukan: ${cleanJudul}`,
          modul: 'persetujuan',
          tautanTab: 'persetujuan',
        })
      )
    );

    return { id: reqId, ...payload } as unknown as ApprovalRequestDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `approval_requests/${reqId}`);
  }
}

/**
 * Memproses aksi Setujui / Tolak / Tandai Dibaca dalam transaksi atomik Firestore.
 */
export async function processApprovalSlotDecision(
  actor: UserProfile,
  requestId: string,
  slotName: ApprovalSlotName,
  aksi: 'setujui' | 'tolak' | 'dibaca',
  catatan: string,
  delegations: DelegationDoc[]
): Promise<ApprovalRequestDoc> {
  const reqRef = doc(db, 'approval_requests', requestId);
  const todayIso = getIsoDateWita();
  const waktuIso = new Date().toISOString();

  let updatedSnapshotData: ApprovalRequestDoc | null = null;
  let sebagaiPenggantiFlag = false;
  let cutiSettlementLog: string | null = null;
  let lupaAbsenSettlementLog: string | null = null;
  let lemburSettlementLog: string | null = null;
  let payrollSettlementLog: string | null = null;
  let publishedSlipRecipients: { uid: string; nama: string; periodeBulan: string }[] = [];

  // Pre-fetch jadwal khusus pengaju & hari libur jika pengajuan berjenis lupaAbsen (query tidak boleh di dalam transaksi)
  let preloadedUserExceptions: EmployeeScheduleExceptionDoc[] = [];
  let preloadedHolidaysSet: Set<string> = new Set();
  if (aksi === 'setujui') {
    try {
      const preSnap = await getDoc(reqRef);
      const preData = preSnap.exists() ? (preSnap.data() as Partial<ApprovalRequestDoc>) : null;
      if (preData?.jenis === 'lupaAbsen' && preData.pengajuUid) {
        const [exList, holList] = await Promise.all([
          fetchMyScheduleExceptions(preData.pengajuUid).catch(() => []),
          fetchHolidays().catch(() => []),
        ]);
        preloadedUserExceptions = exList;
        preloadedHolidaysSet = new Set(holList.map((h) => h.tanggal));
      }
    } catch {
      // fallback aman ke jadwal standar bila pre-fetch gagal
    }
  }

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(reqRef);
      if (!snap.exists()) {
        throw new Error('Dokumen pengajuan tidak ditemukan.');
      }
      const currentReq = { id: snap.id, ...(snap.data() as Omit<ApprovalRequestDoc, 'id'>) };

      const decision = applySlotDecision({
        req: currentReq,
        slotName,
        aksi,
        catatan,
        actor: {
          uid: actor.uid,
          nama: actor.nama,
          jabatanKode: actor.jabatanKode || 'pegawai',
          aktif: actor.aktif,
        },
        delegations,
        todayIso,
        waktuIso,
      });

      sebagaiPenggantiFlag = decision.auth.sebagaiPengganti;

      // Baca dokumen cuti & saldo sebelum menulis agar sesuai aturan urutan read-before-write transaksi Firestore
      let leaveRef: ReturnType<typeof doc> | null = null;
      let leaveData: LeaveDoc | null = null;
      let balRef: ReturnType<typeof doc> | null = null;
      let balData: LeaveBalanceDoc | null = null;

      if (
        currentReq.jenis === 'cuti' &&
        (decision.nextStatus === 'disetujui' || decision.nextStatus === 'ditolak') &&
        currentReq.modulRefId &&
        !currentReq.modulRefId.startsWith('SIM_') &&
        !currentReq.modulRefId.startsWith('TEST_')
      ) {
        leaveRef = doc(db, 'leaves', currentReq.modulRefId);
        const lSnap = await tx.get(leaveRef);
        if (lSnap.exists()) {
          leaveData = lSnap.data() as LeaveDoc;
          if (leaveData.memotongSaldo && leaveData.saldoBalanceId) {
            balRef = doc(db, 'leaveBalances', leaveData.saldoBalanceId);
            const bSnap = await tx.get(balRef);
            if (bSnap.exists()) {
              balData = bSnap.data() as LeaveBalanceDoc;
            }
          }
        }
      }

      // Baca dokumen lupa absen, konfigurasi jam/lokasi, & presensi existing sebelum menulis
      let missedRef: ReturnType<typeof doc> | null = null;
      let missedData: MissedAttendanceDoc | null = null;
      let lokasiData: LokasiKantor = { ...DEFAULT_OFFICE };
      let jamKerjaData: JamKerjaConfig = { ...DEFAULT_JAM_KERJA };
      const pendingAbsensiWrites: {
        absRef: ReturnType<typeof doc>;
        type: PresensiType;
        alreadyExists: boolean;
      }[] = [];

      if (
        currentReq.jenis === 'lupaAbsen' &&
        (decision.nextStatus === 'disetujui' || decision.nextStatus === 'ditolak') &&
        currentReq.modulRefId &&
        !currentReq.modulRefId.startsWith('SIM_') &&
        !currentReq.modulRefId.startsWith('TEST_')
      ) {
        missedRef = doc(db, 'missedAttendanceRequests', currentReq.modulRefId);
        const mSnap = await tx.get(missedRef);
        if (mSnap.exists()) {
          missedData = { id: mSnap.id, ...(mSnap.data() as Omit<MissedAttendanceDoc, 'id'>) };
          if (decision.nextStatus === 'disetujui' && missedData.status === 'menunggu') {
            const [lokSnap, jamSnap] = await Promise.all([
              tx.get(doc(db, 'lokasi', 'LOK-001')),
              tx.get(doc(db, 'jam_kerja', 'JAM-001')),
            ]);
            if (lokSnap.exists()) {
              lokasiData = { id: lokSnap.id, ...(lokSnap.data() as Omit<LokasiKantor, 'id'>) };
            }
            if (jamSnap.exists()) {
              jamKerjaData = { id: jamSnap.id, ...(jamSnap.data() as Omit<JamKerjaConfig, 'id'>) };
            }

            const typesToCreate = buildCorrectionTypes(missedData.jenis);
            for (const pType of typesToCreate) {
              const absId = `${missedData.uid}_${missedData.dayKey}_${pType}`;
              const absRef = doc(db, 'absensi', absId);
              const existingAbs = await tx.get(absRef);
              pendingAbsensiWrites.push({
                absRef,
                type: pType,
                alreadyExists: existingAbs.exists(),
              });
            }
          }
        }
      }

      // Baca dokumen lembur sebelum menulis
      let overtimeRef: ReturnType<typeof doc> | null = null;
      let overtimeData: OvertimeDoc | null = null;
      if (
        currentReq.jenis === 'lembur' &&
        (decision.nextStatus === 'disetujui' || decision.nextStatus === 'ditolak') &&
        currentReq.modulRefId &&
        !currentReq.modulRefId.startsWith('SIM_') &&
        !currentReq.modulRefId.startsWith('TEST_')
      ) {
        overtimeRef = doc(db, 'overtimeRequests', currentReq.modulRefId);
        const oSnap = await tx.get(overtimeRef);
        if (oSnap.exists()) {
          overtimeData = { id: oSnap.id, ...(oSnap.data() as Omit<OvertimeDoc, 'id'>) };
        }
      }

      // Baca dokumen batch payroll & seluruh slip terkait sebelum menulis
      let payrollRunRef: ReturnType<typeof doc> | null = null;
      let payrollRunData: PayrollRunDoc | null = null;
      const paySlipTargets: { ref: ReturnType<typeof doc>; data: PaySlipDoc }[] = [];
      if (
        currentReq.jenis === 'slipGaji' &&
        (decision.nextStatus === 'disetujui' || decision.nextStatus === 'ditolak') &&
        currentReq.modulRefId &&
        !currentReq.modulRefId.startsWith('SIM_') &&
        !currentReq.modulRefId.startsWith('TEST_')
      ) {
        payrollRunRef = doc(db, 'payrollRuns', currentReq.modulRefId);
        const prSnap = await tx.get(payrollRunRef);
        if (prSnap.exists()) {
          payrollRunData = { id: prSnap.id, ...(prSnap.data() as Omit<PayrollRunDoc, 'id'>) };
          if (payrollRunData.status === 'menunggu') {
            for (const slipId of payrollRunData.slipIds) {
              const sRef = doc(db, 'paySlips', slipId);
              const sSnap = await tx.get(sRef);
              if (sSnap.exists()) {
                paySlipTargets.push({
                  ref: sRef,
                  data: { id: sSnap.id, ...(sSnap.data() as Omit<PaySlipDoc, 'id'>) },
                });
              }
            }
          }
        }
      }

      const updateFields: Record<string, unknown> = {
        slotData: sanitizeSlotDataMap(decision.nextSlotData),
        approvedByUids: decision.nextApprovedByUids,
        status: decision.nextStatus,
        lastActionSlot: slotName,
        updatedAt: serverTimestamp(),
      };
      if (decision.auth.delegationId) {
        updateFields.lastActionDelegationId = decision.auth.delegationId;
      }

      tx.update(reqRef, updateFields);

      if (leaveRef && leaveData && leaveData.status === 'menunggu') {
        tx.update(leaveRef, {
          status: decision.nextStatus,
          updatedAt: serverTimestamp(),
        });

        if (balRef && balData) {
          const nextPending = Math.max(0, balData.pending - leaveData.durasiHari);
          const nextTerpakai =
            decision.nextStatus === 'disetujui'
              ? balData.terpakai + leaveData.durasiHari
              : balData.terpakai;
          const nextSisa = balData.hak + balData.bawaan - nextTerpakai - nextPending;
          tx.update(balRef, {
            pending: nextPending,
            terpakai: nextTerpakai,
            sisa: nextSisa,
            updatedBy: actor.uid,
            updatedAt: serverTimestamp(),
          });
          cutiSettlementLog = `Mutasi saldo ${leaveData.nama} (${leaveData.durasiHari} hk -> ${decision.nextStatus}): pending=${nextPending}, terpakai=${nextTerpakai}, sisa=${nextSisa}`;
        }
      }

      if (missedRef && missedData && missedData.status === 'menunggu') {
        tx.update(missedRef, {
          status: decision.nextStatus,
          updatedAt: serverTimestamp(),
        });

        if (decision.nextStatus === 'disetujui') {
          const effectiveSchedule = getEffectiveWorkScheduleForDate({
            uid: missedData.uid,
            isoDate: missedData.tanggal,
            jamKerja: jamKerjaData,
            holidaysSet: preloadedHolidaysSet,
            exceptions: preloadedUserExceptions,
          });
          const createdTypes: string[] = [];
          for (const item of pendingAbsensiWrites) {
            if (item.alreadyExists) continue;
            const hm =
              item.type === 'masuk'
                ? missedData.jamMasukDiajukan || effectiveSchedule.jamMasuk
                : missedData.jamPulangDiajukan || effectiveSchedule.jamPulang;
            const statusKedisiplinan = computeCorrectionStatusKedisiplinan(
              item.type,
              hm,
              effectiveSchedule
            );
            tx.set(item.absRef, {
              uid: missedData.uid,
              nama: sanitizeStr(missedData.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Pegawai KSA'),
              nip: sanitizeStr(missedData.nip, BLUEPRINT_LIMITS.NIP_MAX, '-'),
              role: missedData.role === 'Pengurus' ? 'Pengurus' : 'Pegawai',
              dayKey: missedData.dayKey,
              timestampServer: serverTimestamp(),
              waktuWita: `${missedData.tanggal} ${hm}:00`,
              lokasiId: sanitizeId(lokasiData.id, 'LOK-001'),
              type: item.type,
              lat: Number(lokasiData.lat.toFixed(7)),
              lng: Number(lokasiData.lng.toFixed(7)),
              accuracy: 0,
              jarakMeter: 0,
              dalamRadius: true,
              statusKedisiplinan,
              deviceModel: 'Koreksi Lupa Absen',
              androidVersion: 'Disetujui Pejabat',
              appVersion: APP_VERSION,
              mockDetected: false,
              devOptions: false,
              hasPhoto: false,
              sumber: 'lupa_absen',
              lupaAbsenId: missedRef.id,
              disetujuiOlehUid: actor.uid,
            });
            createdTypes.push(`${item.type} (${hm})`);
          }
          lupaAbsenSettlementLog = `Koreksi presensi ${missedData.nama} tgl ${missedData.tanggal} otomatis tercatat: ${createdTypes.join(', ') || 'sudah ada'}`;
        }
      }

      if (overtimeRef && overtimeData && overtimeData.status === 'menunggu') {
        tx.update(overtimeRef, {
          status: decision.nextStatus,
          updatedAt: serverTimestamp(),
        });
        lemburSettlementLog = `Pengajuan lembur ${overtimeData.nama} tgl ${overtimeData.tanggal} (${overtimeData.durasiJam} jam, estimasi Rp ${overtimeData.estimasiUpah.toLocaleString('id-ID')}) -> ${decision.nextStatus}.`;
      }

      if (payrollRunRef && payrollRunData && payrollRunData.status === 'menunggu') {
        const isFinalLock = decision.nextStatus === 'disetujui';
        const runUpdatePayload: Record<string, unknown> = {
          status: decision.nextStatus,
          updatedAt: serverTimestamp(),
        };
        if (isFinalLock) {
          runUpdatePayload.isLocked = true;
          runUpdatePayload.lockedAt = serverTimestamp();
          runUpdatePayload.lockedByUid = actor.uid;
          runUpdatePayload.lockedByNama = sanitizeStr(actor.nama, 100, 'Pejabat KSA');
        }
        tx.update(payrollRunRef, runUpdatePayload);
        const nextSlipStatus = isFinalLock ? 'terbit' : 'ditolak';
        let updatedSlipCount = 0;
        const recipientsTmp: { uid: string; nama: string; periodeBulan: string }[] = [];
        for (const item of paySlipTargets) {
          if (item.data.status === 'menunggu') {
            const slipUpdatePayload: Record<string, unknown> = {
              status: nextSlipStatus,
              updatedAt: serverTimestamp(),
            };
            if (isFinalLock) {
              slipUpdatePayload.isLocked = true;
              slipUpdatePayload.lockedAt = serverTimestamp();
            }
            tx.update(item.ref, slipUpdatePayload);
            updatedSlipCount++;
            if (nextSlipStatus === 'terbit') {
              recipientsTmp.push({
                uid: item.data.uid,
                nama: item.data.nama,
                periodeBulan: item.data.periodeBulan,
              });
            }
          }
        }
        publishedSlipRecipients = recipientsTmp;
        payrollSettlementLog = `Batch slip gaji "${payrollRunData.judul}" (${payrollRunData.periodeBulan}) -> ${decision.nextStatus} (${updatedSlipCount} slip menjadi ${nextSlipStatus}${isFinalLock ? ', terkunci permanen' : ''}).`;
      }

      updatedSnapshotData = {
        ...currentReq,
        slotData: decision.nextSlotData,
        approvedByUids: decision.nextApprovedByUids,
        status: decision.nextStatus,
        lastActionSlot: slotName,
        lastActionDelegationId: decision.auth.delegationId,
      };
    });
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `approval_requests/${requestId}`);
  }

  if (!updatedSnapshotData) {
    throw new Error('Gagal memperbarui status pengajuan.');
  }

  const finalDoc: ApprovalRequestDoc = updatedSnapshotData;
  const labelAksi =
    aksi === 'setujui' ? 'SETUJUI_SLOT' : aksi === 'tolak' ? 'TOLAK_SLOT' : 'MENGETAHUI_DIBACA';

  await logApprovalAudit(
    actor,
    labelAksi,
    requestId,
    `Slot ${slotName} (${sebagaiPenggantiFlag ? 'sebagai pengganti' : 'pemegang utama'}) -> status dokumen: ${finalDoc.status}. Catatan: ${catatan || '-'}`
  );

  if (cutiSettlementLog) {
    await logApprovalAudit(actor, 'MUTASI_SALDO_CUTI', finalDoc.modulRefId, cutiSettlementLog);
  }
  if (lupaAbsenSettlementLog) {
    await logApprovalAudit(
      actor,
      'CATAT_KOREKSI_LUPA_ABSEN',
      finalDoc.modulRefId,
      lupaAbsenSettlementLog
    );
  }
  if (lemburSettlementLog) {
    await logApprovalAudit(
      actor,
      'STATUS_LEMBUR_FINAL',
      finalDoc.modulRefId,
      lemburSettlementLog
    );
  }
  if (payrollSettlementLog) {
    await logApprovalAudit(
      actor,
      'STATUS_PAYROLL_FINAL',
      finalDoc.modulRefId,
      payrollSettlementLog
    );
  }
  if (publishedSlipRecipients.length > 0) {
    await Promise.allSettled(
      publishedSlipRecipients.slice(0, 30).map((rec) =>
        createInAppNotification(actor.uid, {
          targetUid: rec.uid,
          judul: `Slip Gaji Terbit (${rec.periodeBulan})`,
          pesan: `Slip gaji periode ${rec.periodeBulan} telah disetujui dan diterbitkan. Anda dapat melihat serta mengunduh PDF di tab Slip Gaji.`,
          modul: 'slipGaji',
          tautanTab: 'slipGaji',
        })
      )
    );
  }

  await createInAppNotification(actor.uid, {
    targetUid: finalDoc.pengajuUid,
    judul: `Pembaruan Pengajuan (${finalDoc.jenis})`,
    pesan: `${actor.nama} (${slotName}) menandai "${aksi}" pada "${finalDoc.judul}". Status kini: ${finalDoc.status}.`,
    modul: 'persetujuan',
    tautanTab: 'persetujuan',
  });

  return finalDoc;
}

/**
 * Mengubah isi pengajuan yang masih 'menunggu' dan otomatis mereset semua persetujuan sebagian.
 */
export async function editApprovalRequestContent(
  pengaju: UserProfile,
  req: ApprovalRequestDoc,
  updates: { judul: string; ringkasan: string }
): Promise<ApprovalRequestDoc> {
  if (req.pengajuUid !== pengaju.uid) {
    throw new Error('Hanya pengaju asli yang dapat mengubah isi pengajuan ini.');
  }
  const cleanJudul = sanitizeStr(updates.judul, 140);
  const cleanRingkasan = sanitizeStr(updates.ringkasan, 400);
  if (cleanJudul.length < 3 || cleanRingkasan.length < 3) {
    throw new Error('Judul dan ringkasan minimal 3 karakter.');
  }

  const reset = resetApprovalsOnContentEdit(req);
  const sanitizedSlots = sanitizeSlotDataMap(reset.nextSlotData);

  try {
    await updateDoc(doc(db, 'approval_requests', req.id), {
      judul: cleanJudul,
      ringkasan: cleanRingkasan,
      slotData: sanitizedSlots,
      approvedByUids: [],
      updatedAt: serverTimestamp(),
    });
    await logApprovalAudit(
      pengaju,
      'UBAH_ISI_PENGAJUAN_RESET',
      req.id,
      `Isi pengajuan diubah oleh pengaju; seluruh persetujuan parsial diulang ke menunggu.`
    );
    return {
      ...req,
      judul: cleanJudul,
      ringkasan: cleanRingkasan,
      slotData: reset.nextSlotData,
      approvedByUids: [],
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `approval_requests/${req.id}`);
  }
}

export async function cancelApprovalRequestByOwner(
  pengaju: UserProfile,
  req: ApprovalRequestDoc
): Promise<void> {
  if (req.pengajuUid !== pengaju.uid) {
    throw new Error('Hanya pengaju yang dapat membatalkan pengajuan ini.');
  }
  if (req.status !== 'menunggu') {
    throw new Error(`Pengajuan berstatus "${req.status}" tidak bisa dibatalkan langsung oleh pengaju.`);
  }
  try {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, 'approval_requests', req.id);
      let leaveRef: ReturnType<typeof doc> | null = null;
      let leaveData: LeaveDoc | null = null;
      let balRef: ReturnType<typeof doc> | null = null;
      let balData: LeaveBalanceDoc | null = null;
      let missedRef: ReturnType<typeof doc> | null = null;
      let missedData: MissedAttendanceDoc | null = null;
      let overtimeRef: ReturnType<typeof doc> | null = null;
      let overtimeData: OvertimeDoc | null = null;
      let payrollRunRef: ReturnType<typeof doc> | null = null;
      let payrollRunData: PayrollRunDoc | null = null;
      const paySlipTargets: { ref: ReturnType<typeof doc>; data: PaySlipDoc }[] = [];

      if (
        req.jenis === 'cuti' &&
        req.modulRefId &&
        !req.modulRefId.startsWith('SIM_') &&
        !req.modulRefId.startsWith('TEST_')
      ) {
        leaveRef = doc(db, 'leaves', req.modulRefId);
        const lSnap = await tx.get(leaveRef);
        if (lSnap.exists()) {
          leaveData = lSnap.data() as LeaveDoc;
          if (leaveData.memotongSaldo && leaveData.saldoBalanceId) {
            balRef = doc(db, 'leaveBalances', leaveData.saldoBalanceId);
            const bSnap = await tx.get(balRef);
            if (bSnap.exists()) balData = bSnap.data() as LeaveBalanceDoc;
          }
        }
      } else if (
        req.jenis === 'lupaAbsen' &&
        req.modulRefId &&
        !req.modulRefId.startsWith('SIM_') &&
        !req.modulRefId.startsWith('TEST_')
      ) {
        missedRef = doc(db, 'missedAttendanceRequests', req.modulRefId);
        const mSnap = await tx.get(missedRef);
        if (mSnap.exists()) missedData = mSnap.data() as MissedAttendanceDoc;
      } else if (
        req.jenis === 'lembur' &&
        req.modulRefId &&
        !req.modulRefId.startsWith('SIM_') &&
        !req.modulRefId.startsWith('TEST_')
      ) {
        overtimeRef = doc(db, 'overtimeRequests', req.modulRefId);
        const oSnap = await tx.get(overtimeRef);
        if (oSnap.exists()) overtimeData = oSnap.data() as OvertimeDoc;
      } else if (
        req.jenis === 'slipGaji' &&
        req.modulRefId &&
        !req.modulRefId.startsWith('SIM_') &&
        !req.modulRefId.startsWith('TEST_')
      ) {
        payrollRunRef = doc(db, 'payrollRuns', req.modulRefId);
        const prSnap = await tx.get(payrollRunRef);
        if (prSnap.exists()) {
          payrollRunData = { id: prSnap.id, ...(prSnap.data() as Omit<PayrollRunDoc, 'id'>) };
          for (const slipId of payrollRunData.slipIds) {
            const sRef = doc(db, 'paySlips', slipId);
            const sSnap = await tx.get(sRef);
            if (sSnap.exists()) {
              paySlipTargets.push({ ref: sRef, data: sSnap.data() as PaySlipDoc });
            }
          }
        }
      }

      tx.update(reqRef, {
        status: 'dibatalkan',
        updatedAt: serverTimestamp(),
      });

      if (leaveRef && leaveData && leaveData.status === 'menunggu') {
        tx.update(leaveRef, {
          status: 'dibatalkan',
          catatanPembatalan: 'Dibatalkan melalui kotak persetujuan',
          updatedAt: serverTimestamp(),
        });
        if (balRef && balData) {
          const nextPending = Math.max(0, balData.pending - leaveData.durasiHari);
          const nextSisa = balData.hak + balData.bawaan - balData.terpakai - nextPending;
          tx.update(balRef, {
            pending: nextPending,
            sisa: nextSisa,
            updatedBy: pengaju.uid,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (missedRef && missedData && missedData.status === 'menunggu') {
        tx.update(missedRef, {
          status: 'dibatalkan',
          catatanPembatalan: 'Dibatalkan melalui kotak persetujuan',
          updatedAt: serverTimestamp(),
        });
      }

      if (overtimeRef && overtimeData && overtimeData.status === 'menunggu') {
        tx.update(overtimeRef, {
          status: 'dibatalkan',
          catatanPembatalan: 'Dibatalkan melalui kotak persetujuan',
          updatedAt: serverTimestamp(),
        });
      }

      if (payrollRunRef && payrollRunData && payrollRunData.status === 'menunggu') {
        tx.update(payrollRunRef, {
          status: 'dibatalkan',
          catatanPembatalan: 'Dibatalkan melalui kotak persetujuan',
          updatedAt: serverTimestamp(),
        });
        for (const item of paySlipTargets) {
          if (item.data.status === 'menunggu') {
            tx.update(item.ref, {
              status: 'dibatalkan',
              catatan: 'Dibatalkan melalui kotak persetujuan',
              updatedAt: serverTimestamp(),
            });
          }
        }
      }
    });
    await logApprovalAudit(pengaju, 'BATALKAN_PENGAJUAN', req.id, `Pengajuan "${req.judul}" dibatalkan pengaju.`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `approval_requests/${req.id}`);
  }
}

export async function reviseOrCancelByAdmin(
  admin: UserProfile,
  req: ApprovalRequestDoc,
  targetStatus: 'dibatalkan' | 'menunggu',
  alasanRevisi: string
): Promise<void> {
  if (admin.role !== 'Admin') {
    throw new Error('Prosedur revisi/pembatalan tercatat hanya boleh dilakukan oleh Admin.');
  }
  const cleanAlasan = sanitizeStr(alasanRevisi, 200);
  if (cleanAlasan.length < 3) {
    throw new Error('Alasan revisi/pembatalan wajib diisi.');
  }

  const resetSlots = resetApprovalsOnContentEdit({ ...req, status: 'menunggu' }).nextSlotData;
  const nextRingkasan = sanitizeStr(`${req.ringkasan} [Revisi Admin: ${cleanAlasan}]`, 400);

  try {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, 'approval_requests', req.id);
      let leaveRef: ReturnType<typeof doc> | null = null;
      let leaveData: LeaveDoc | null = null;
      let balRef: ReturnType<typeof doc> | null = null;
      let balData: LeaveBalanceDoc | null = null;
      let missedRef: ReturnType<typeof doc> | null = null;
      let missedData: MissedAttendanceDoc | null = null;
      let overtimeRef: ReturnType<typeof doc> | null = null;
      let overtimeData: OvertimeDoc | null = null;
      let payrollRunRef: ReturnType<typeof doc> | null = null;
      let payrollRunData: PayrollRunDoc | null = null;
      const paySlipTargets: { ref: ReturnType<typeof doc>; data: PaySlipDoc }[] = [];

      if (
        req.jenis === 'cuti' &&
        req.modulRefId &&
        !req.modulRefId.startsWith('SIM_') &&
        !req.modulRefId.startsWith('TEST_')
      ) {
        leaveRef = doc(db, 'leaves', req.modulRefId);
        const lSnap = await tx.get(leaveRef);
        if (lSnap.exists()) {
          leaveData = lSnap.data() as LeaveDoc;
          if (leaveData.memotongSaldo && leaveData.saldoBalanceId) {
            balRef = doc(db, 'leaveBalances', leaveData.saldoBalanceId);
            const bSnap = await tx.get(balRef);
            if (bSnap.exists()) balData = bSnap.data() as LeaveBalanceDoc;
          }
        }
      } else if (
        req.jenis === 'lupaAbsen' &&
        req.modulRefId &&
        !req.modulRefId.startsWith('SIM_') &&
        !req.modulRefId.startsWith('TEST_')
      ) {
        missedRef = doc(db, 'missedAttendanceRequests', req.modulRefId);
        const mSnap = await tx.get(missedRef);
        if (mSnap.exists()) missedData = mSnap.data() as MissedAttendanceDoc;
      } else if (
        req.jenis === 'lembur' &&
        req.modulRefId &&
        !req.modulRefId.startsWith('SIM_') &&
        !req.modulRefId.startsWith('TEST_')
      ) {
        overtimeRef = doc(db, 'overtimeRequests', req.modulRefId);
        const oSnap = await tx.get(overtimeRef);
        if (oSnap.exists()) overtimeData = oSnap.data() as OvertimeDoc;
      } else if (
        req.jenis === 'slipGaji' &&
        req.modulRefId &&
        !req.modulRefId.startsWith('SIM_') &&
        !req.modulRefId.startsWith('TEST_')
      ) {
        payrollRunRef = doc(db, 'payrollRuns', req.modulRefId);
        const prSnap = await tx.get(payrollRunRef);
        if (prSnap.exists()) {
          payrollRunData = { id: prSnap.id, ...(prSnap.data() as Omit<PayrollRunDoc, 'id'>) };
          for (const slipId of payrollRunData.slipIds) {
            const sRef = doc(db, 'paySlips', slipId);
            const sSnap = await tx.get(sRef);
            if (sSnap.exists()) {
              paySlipTargets.push({ ref: sRef, data: sSnap.data() as PaySlipDoc });
            }
          }
        }
      }

      tx.update(reqRef, {
        status: targetStatus,
        ringkasan: nextRingkasan,
        slotData: sanitizeSlotDataMap(resetSlots),
        approvedByUids: [],
        updatedAt: serverTimestamp(),
      });

      if (leaveRef && leaveData) {
        tx.update(leaveRef, {
          status: targetStatus,
          catatanPembatalan: `Revisi Admin: ${cleanAlasan}`,
          updatedAt: serverTimestamp(),
        });

        if (balRef && balData) {
          let nextPending = balData.pending;
          let nextTerpakai = balData.terpakai;
          if (targetStatus === 'dibatalkan') {
            if (leaveData.status === 'menunggu') {
              nextPending = Math.max(0, balData.pending - leaveData.durasiHari);
            } else if (leaveData.status === 'disetujui') {
              nextTerpakai = Math.max(0, balData.terpakai - leaveData.durasiHari);
            }
          } else if (targetStatus === 'menunggu' && leaveData.status === 'disetujui') {
            nextTerpakai = Math.max(0, balData.terpakai - leaveData.durasiHari);
            nextPending = balData.pending + leaveData.durasiHari;
          } else if (targetStatus === 'menunggu' && (leaveData.status === 'ditolak' || leaveData.status === 'dibatalkan')) {
            nextPending = balData.pending + leaveData.durasiHari;
          }
          const nextSisa = balData.hak + balData.bawaan - nextTerpakai - nextPending;
          tx.update(balRef, {
            pending: nextPending,
            terpakai: nextTerpakai,
            sisa: nextSisa,
            updatedBy: admin.uid,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (missedRef && missedData) {
        tx.update(missedRef, {
          status: targetStatus,
          catatanPembatalan: `Revisi Admin: ${cleanAlasan}`,
          updatedAt: serverTimestamp(),
        });
      }

      if (overtimeRef && overtimeData) {
        tx.update(overtimeRef, {
          status: targetStatus,
          catatanPembatalan: `Revisi Admin: ${cleanAlasan}`,
          updatedAt: serverTimestamp(),
        });
      }

      if (payrollRunRef && payrollRunData) {
        tx.update(payrollRunRef, {
          status: targetStatus,
          catatanPembatalan: `Revisi Admin: ${cleanAlasan}`,
          updatedAt: serverTimestamp(),
        });
        for (const item of paySlipTargets) {
          tx.update(item.ref, {
            status: targetStatus,
            catatan: sanitizeStr(`Revisi Admin: ${cleanAlasan}`, 250),
            updatedAt: serverTimestamp(),
          });
        }
      }
    });

    await logApprovalAudit(
      admin,
      'REVISI_ADMIN_PENGAJUAN',
      req.id,
      `Admin mengubah status pengajuan menjadi "${targetStatus}". Alasan: ${cleanAlasan}`
    );
    await createInAppNotification(admin.uid, {
      targetUid: req.pengajuUid,
      judul: `Revisi/Pembatalan Pengajuan (${req.jenis})`,
      pesan: `Admin menandai pengajuan "${req.judul}" sebagai ${targetStatus}. Catatan: ${cleanAlasan}`,
      modul: 'persetujuan',
      tautanTab: 'persetujuan',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `approval_requests/${req.id}`);
  }
}

export async function sendEscalationReminder(
  actor: UserProfile,
  req: ApprovalRequestDoc,
  knownUsers: CombinedUserRow[]
): Promise<number> {
  const pendingSlots = req.slotNames.filter((s) => req.slotData[s]?.status === 'menunggu');
  const targetJabatans = new Set<string>();
  for (const sName of pendingSlots) {
    const slot = req.slotData[sName];
    if (!slot) continue;
    targetJabatans.add(slot.pemegangUtamaJabatan);
    if (slot.penggantiJabatan) targetJabatans.add(slot.penggantiJabatan);
  }

  const recipients = knownUsers.filter(
    (u) => u.aktif && u.uid !== req.pengajuUid && u.jabatanKode && targetJabatans.has(u.jabatanKode)
  );

  await Promise.allSettled(
    recipients.slice(0, 6).map((r) =>
      createInAppNotification(actor.uid, {
        targetUid: r.uid,
        judul: `Pengingat Eskalasi (${req.jenis})`,
        pesan: `Pengajuan "${req.judul}" oleh ${req.pengajuNama} menunggu persetujuan melewati batas waktu.`,
        modul: 'persetujuan',
        tautanTab: 'persetujuan',
      })
    )
  );

  await logApprovalAudit(
    actor,
    'KIRIM_PENGINGAT_ESKALASI',
    req.id,
    `Mengirim pengingat eskalasi ke ${recipients.length} pejabat/pengganti (tanpa auto-approve).`
  );

  return recipients.length;
}

export function countPendingApprovalsForUser(
  requests: ApprovalRequestDoc[],
  actor: UserProfile,
  delegations: DelegationDoc[]
): number {
  const todayIso = getIsoDateWita();
  const actorInfo = {
    uid: actor.uid,
    nama: actor.nama,
    jabatanKode: actor.jabatanKode || 'pegawai',
    aktif: actor.aktif,
  };

  let total = 0;
  for (const req of requests) {
    const canActAnySlot = req.slotNames.some((slotName) =>
      canUserActOnSlot(req, slotName, actorInfo, delegations, todayIso).allowed
    );
    if (canActAnySlot) total++;
  }
  return total;
}

function sanitizeSlotDataMap(
  slotData: Partial<Record<ApprovalSlotName, SlotStateEntry>>
): Record<string, Record<string, unknown>> {
  const clean: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(slotData)) {
    if (!v) continue;
    const entry: Record<string, unknown> = {
      slot: v.slot,
      tipe: v.tipe,
      pemegangUtamaJabatan: v.pemegangUtamaJabatan,
      penggantiJabatan: v.penggantiJabatan || '',
      hanyaPengganti: Boolean(v.hanyaPengganti),
      status: v.status,
    };
    if (v.approverUid) entry.approverUid = v.approverUid;
    if (v.approverNama) entry.approverNama = sanitizeStr(v.approverNama, 100);
    if (v.approverJabatan) entry.approverJabatan = v.approverJabatan;
    if (v.sebagaiPengganti !== undefined) entry.sebagaiPengganti = Boolean(v.sebagaiPengganti);
    if (v.delegationId) entry.delegationId = v.delegationId;
    if (v.catatan !== undefined) entry.catatan = sanitizeStr(v.catatan, 300);
    if (v.waktuIso) entry.waktuIso = v.waktuIso;
    clean[k] = entry;
  }
  return clean;
}
