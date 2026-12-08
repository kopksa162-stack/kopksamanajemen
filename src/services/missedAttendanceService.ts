import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BLUEPRINT_LIMITS,
  getIsoDateWita,
  sanitizeStr,
  type CombinedUserRow,
  type UserProfile,
} from '../types';
import {
  DEFAULT_APPROVAL_CONFIG,
  type ApprovalConfig,
  type MissedAttendanceDoc,
  type MissedAttendanceJenis,
} from '../types/kepegawaian';
import { createInitialSlotData, resolveRoute } from '../utils/approvalEngine';
import {
  buildCorrectionTypes,
  findConflictingMissedRequest,
  isoDateToDayKey,
  validateMissedAttendanceInput,
} from '../utils/missedAttendance';
import { createInAppNotification, readConfigDoc } from './kepegawaianService';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

async function logMissedAttendanceAudit(
  aktor: UserProfile,
  aksi: string,
  target: string,
  detail: string
): Promise<void> {
  const logId = genId('LUPA');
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

export async function fetchMyMissedAttendances(
  uid: string,
  maxRows = 60
): Promise<MissedAttendanceDoc[]> {
  try {
    const q = query(
      collection(db, 'missedAttendanceRequests'),
      where('uid', '==', uid),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<MissedAttendanceDoc, 'id'>) }))
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'missedAttendanceRequests');
  }
}

export async function fetchAllMissedAttendances(
  maxRows = 150
): Promise<MissedAttendanceDoc[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'missedAttendanceRequests'), limit(maxRows))
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<MissedAttendanceDoc, 'id'>) }))
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'missedAttendanceRequests');
  }
}

/**
 * Mengajukan koreksi Lupa Absen dengan validasi tanggal/jam, anti-duplikasi absensi,
 * rute otomatis ke Sekretaris (pengganti Sekretaris 2), dan transaksi atomik.
 */
export async function submitMissedAttendanceAtomic(params: {
  pengaju: UserProfile;
  tanggal: string;
  jenis: MissedAttendanceJenis;
  jamMasukDiajukan?: string;
  jamPulangDiajukan?: string;
  alasan: string;
  buktiPendukungUrl?: string;
  knownReviewers?: CombinedUserRow[];
}): Promise<MissedAttendanceDoc> {
  const { pengaju, tanggal, jenis, jamMasukDiajukan, jamPulangDiajukan, alasan, buktiPendukungUrl } =
    params;

  if (pengaju.role !== 'Pegawai' && pengaju.role !== 'Pengurus') {
    throw new Error('Role Admin/Pengawas tidak mengajukan lupa absen.');
  }

  const todayIso = getIsoDateWita();
  const validation = validateMissedAttendanceInput({
    tanggal,
    todayIso,
    jenis,
    jamMasukDiajukan,
    jamPulangDiajukan,
    alasan,
    buktiPendukungUrl,
  });
  if (!validation.valid) {
    throw new Error(validation.error || 'Data pengajuan lupa absen belum valid.');
  }

  const dayKey = isoDateToDayKey(tanggal);

  // Cek bentrok dengan pengajuan lupa absen milik pengaju sendiri
  const myExisting = await fetchMyMissedAttendances(pengaju.uid, 80);
  const conflict = findConflictingMissedRequest(myExisting, tanggal, jenis);
  if (conflict) {
    throw new Error(
      `Sudah ada pengajuan lupa absen (${conflict.jenis}) pada tanggal ${tanggal} dengan status "${conflict.status}".`
    );
  }

  // Cek apakah presensi asli untuk tipe yang sama sudah tercatat di koleksi absensi
  const targetTypes = buildCorrectionTypes(jenis);
  for (const t of targetTypes) {
    const absSnap = await getDoc(doc(db, 'absensi', `${pengaju.uid}_${dayKey}_${t}`));
    if (absSnap.exists()) {
      throw new Error(
        `Presensi ${t.toUpperCase()} pada tanggal ${tanggal} sudah tercatat di sistem. Anda tidak perlu mengajukan lupa absen untuk tipe tersebut.`
      );
    }
  }

  const approvalCfg = await readConfigDoc<ApprovalConfig>('approval', DEFAULT_APPROVAL_CONFIG);
  const route = resolveRoute(
    'lupaAbsen',
    { jabatanKode: pengaju.jabatanKode || 'pegawai' },
    approvalCfg
  );
  const { slotNames, requiredSlots, slotData } = createInitialSlotData(route);

  const lupaId = genId('LUPA');
  const reqId = genId('REQ');
  const cleanAlasan = sanitizeStr(alasan, 350);
  const cleanUrl = (buktiPendukungUrl || '').trim();

  const missedPayload: Record<string, unknown> = {
    uid: pengaju.uid,
    nama: sanitizeStr(pengaju.nama, 100, 'Pegawai KSA'),
    nip: sanitizeStr(pengaju.nip, 40, '-'),
    role: pengaju.role,
    jabatanKode: pengaju.jabatanKode || 'pegawai',
    tanggal,
    dayKey,
    jenis,
    alasan: cleanAlasan,
    approvalRequestId: reqId,
    status: 'menunggu',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if ((jenis === 'masuk' || jenis === 'keduanya') && jamMasukDiajukan) {
    missedPayload.jamMasukDiajukan = jamMasukDiajukan;
  }
  if ((jenis === 'pulang' || jenis === 'keduanya') && jamPulangDiajukan) {
    missedPayload.jamPulangDiajukan = jamPulangDiajukan;
  }
  if (cleanUrl) {
    missedPayload.buktiPendukungUrl = sanitizeStr(cleanUrl, 300);
  }

  const jamInfo =
    jenis === 'keduanya'
      ? `Masuk ${jamMasukDiajukan}, Pulang ${jamPulangDiajukan} WITA`
      : jenis === 'masuk'
      ? `Masuk ${jamMasukDiajukan} WITA`
      : `Pulang ${jamPulangDiajukan} WITA`;

  const approvalPayload = {
    jenis: 'lupaAbsen',
    modulRefId: lupaId,
    judul: sanitizeStr(`Lupa Absen (${jenis.toUpperCase()}): ${pengaju.nama}`, 140),
    ringkasan: sanitizeStr(
      `Tanggal ${tanggal} · ${jamInfo}. Alasan: ${cleanAlasan}`,
      400
    ),
    pengajuUid: pengaju.uid,
    pengajuNama: sanitizeStr(pengaju.nama, 100, 'Pegawai KSA'),
    pengajuJabatan: pengaju.jabatanKode || 'pegawai',
    status: 'menunggu',
    modePengganti: route.modePengganti,
    slotNames,
    requiredSlots,
    approvedByUids: [] as string[],
    slotData,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await runTransaction(db, async (tx) => {
      tx.set(doc(db, 'approval_requests', reqId), approvalPayload);
      tx.set(doc(db, 'missedAttendanceRequests', lupaId), missedPayload);
    });
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `missedAttendanceRequests/${lupaId}`);
  }

  await logMissedAttendanceAudit(
    pengaju,
    'AJUKAN_LUPA_ABSEN',
    lupaId,
    `Mengajukan lupa absen ${jenis} tanggal ${tanggal} (${jamInfo}).`
  );

  if (params.knownReviewers && params.knownReviewers.length > 0) {
    const targetJabs = new Set(route.slots.map((s) => s.pemegangUtamaJabatan));
    const recips = params.knownReviewers.filter(
      (u) => u.aktif && u.uid !== pengaju.uid && u.jabatanKode && targetJabs.has(u.jabatanKode)
    );
    await Promise.allSettled(
      recips.slice(0, 6).map((r) =>
        createInAppNotification(pengaju.uid, {
          targetUid: r.uid,
          judul: 'Pengajuan Lupa Absen',
          pesan: `${pengaju.nama} mengajukan lupa absen (${jenis}) untuk tanggal ${tanggal}.`,
          modul: 'lupaAbsen',
          tautanTab: 'persetujuan',
        })
      )
    );
  }

  return { id: lupaId, ...missedPayload } as unknown as MissedAttendanceDoc;
}

export async function cancelMissedAttendanceByOwnerAtomic(
  pengaju: UserProfile,
  item: MissedAttendanceDoc
): Promise<void> {
  if (item.uid !== pengaju.uid) {
    throw new Error('Hanya pemilik pengajuan yang dapat membatalkan pengajuan ini.');
  }
  if (item.status !== 'menunggu') {
    throw new Error(`Pengajuan berstatus "${item.status}" tidak dapat dibatalkan.`);
  }

  try {
    await runTransaction(db, async (tx) => {
      const missedRef = doc(db, 'missedAttendanceRequests', item.id);
      const missedSnap = await tx.get(missedRef);
      if (!missedSnap.exists()) throw new Error('Data pengajuan lupa absen tidak ditemukan.');

      const reqRef = doc(db, 'approval_requests', item.approvalRequestId);
      const reqSnap = await tx.get(reqRef);

      tx.update(missedRef, {
        status: 'dibatalkan',
        catatanPembatalan: 'Dibatalkan oleh pengaju sebelum disetujui',
        updatedAt: serverTimestamp(),
      });

      if (reqSnap.exists() && reqSnap.data()?.status === 'menunggu') {
        tx.update(reqRef, {
          status: 'dibatalkan',
          updatedAt: serverTimestamp(),
        });
      }
    });

    await logMissedAttendanceAudit(
      pengaju,
      'BATALKAN_LUPA_ABSEN',
      item.id,
      `Pengajuan lupa absen tanggal ${item.tanggal} (${item.jenis}) dibatalkan oleh pengaju.`
    );
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `missedAttendanceRequests/${item.id}`);
  }
}
