import {
  collection,
  doc,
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
  sanitizeStr,
  type CombinedUserRow,
  type JamKerjaConfig,
  type UserProfile,
} from '../types';
import {
  DEFAULT_APPROVAL_CONFIG,
  DEFAULT_PAY_COMPONENTS,
  type ApprovalConfig,
  type OvertimeDoc,
  type PayComponentsConfig,
} from '../types/kepegawaian';
import { createInitialSlotData, resolveRoute } from '../utils/approvalEngine';
import {
  calculateOvertimeDurationAndPay,
  hasOvertimeTimeOverlap,
} from '../utils/overtimeCalculator';
import { createInAppNotification, fetchHolidays, readConfigDoc } from './kepegawaianService';
import { fetchMyScheduleExceptions } from './firestoreService';
import { fetchMyLeaves } from './leaveService';
import { fetchMyEmployeeSalary } from './payrollService';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

async function logOvertimeAudit(
  aktor: UserProfile,
  aksi: string,
  target: string,
  detail: string
): Promise<void> {
  const logId = genId('LMB');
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

export async function fetchMyOvertimes(uid: string, maxRows = 60): Promise<OvertimeDoc[]> {
  try {
    const q = query(
      collection(db, 'overtimeRequests'),
      where('uid', '==', uid),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<OvertimeDoc, 'id'>) }))
      .sort((a, b) => {
        const cmpDate = b.tanggal.localeCompare(a.tanggal);
        if (cmpDate !== 0) return cmpDate;
        return b.jamMulai.localeCompare(a.jamMulai);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'overtimeRequests');
  }
}

export async function fetchAllOvertimes(maxRows = 200): Promise<OvertimeDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, 'overtimeRequests'), limit(maxRows)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<OvertimeDoc, 'id'>) }))
      .sort((a, b) => {
        const cmpDate = b.tanggal.localeCompare(a.tanggal);
        if (cmpDate !== 0) return cmpDate;
        return b.jamMulai.localeCompare(a.jamMulai);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'overtimeRequests');
  }
}

/**
 * Mengajukan lembur baru secara atomik:
 * - Memvalidasi jam mulai/selesai (0,5..12 jam), anti-tumpang-tindih, dan bentrok cuti penuh.
 * - Menghitung durasi, kategori hari (kerja/libur), tarif/jam & estimasi upah dari config/payComponents.
 * - Membuat dokumen approval_requests (rute BENDAHARA + KETUA, Mode B ketat) dan overtimeRequests.
 */
export async function submitOvertimeRequestAtomic(params: {
  pengaju: UserProfile;
  tanggal: string;
  jamMulai: string;
  jamSelesai: string;
  pekerjaan: string;
  buktiPendukungUrl?: string;
  jamKerja: JamKerjaConfig;
  holidaysSet?: Set<string>;
  gajiPokokDasar?: number;
  knownReviewers?: CombinedUserRow[];
}): Promise<OvertimeDoc> {
  const { pengaju, tanggal, jamMulai, jamSelesai, pekerjaan, buktiPendukungUrl, jamKerja } = params;

  if (pengaju.role !== 'Pegawai' && pengaju.role !== 'Pengurus') {
    throw new Error('Role Admin/Pengawas tidak mengajukan lembur.');
  }

  const cleanPekerjaan = sanitizeStr(pekerjaan, 350);
  if (cleanPekerjaan.length < 5) {
    throw new Error('Uraian pekerjaan lembur wajib diisi minimal 5 karakter.');
  }

  const cleanUrl = (buktiPendukungUrl || '').trim();
  if (cleanUrl && !/^https?:\/\/\S+$/i.test(cleanUrl)) {
    throw new Error('Tautan bukti pendukung harus diawali http:// atau https://.');
  }

  const [payConfig, approvalCfg, myExisting, myLeaves, holidays, myScheduleExceptions, mySalary] =
    await Promise.all([
      readConfigDoc<PayComponentsConfig>('payComponents', DEFAULT_PAY_COMPONENTS),
      readConfigDoc<ApprovalConfig>('approval', DEFAULT_APPROVAL_CONFIG),
      fetchMyOvertimes(pengaju.uid, 80),
      fetchMyLeaves(pengaju.uid, 50).catch(() => []),
      params.holidaysSet ? Promise.resolve(null) : fetchHolidays().catch(() => []),
      fetchMyScheduleExceptions(pengaju.uid).catch(() => []),
      fetchMyEmployeeSalary(pengaju.uid),
    ]);

  const holidaysSet =
    params.holidaysSet ?? new Set((holidays ?? []).map((h) => h.tanggal));

  // Cek bentrok cuti penuh yang sudah disetujui pada tanggal lembur (kecuali penugasan/dinas luar)
  const blockingLeave = myLeaves.find(
    (lv) =>
      lv.status === 'disetujui' &&
      lv.jenisKode !== 'dinas_luar' &&
      !lv.setengahHari &&
      lv.tglMulai <= tanggal &&
      lv.tglSelesai >= tanggal
  );
  if (blockingLeave) {
    throw new Error(
      `Anda memiliki ${blockingLeave.jenisNama} yang telah disetujui pada tanggal ${tanggal}.`
    );
  }

  const effectiveGajiPokok = params.gajiPokokDasar ?? mySalary?.gajiPokok;
  const calc = calculateOvertimeDurationAndPay({
    tanggal,
    jamMulai,
    jamSelesai,
    hariKerjaStr: jamKerja.hariKerja,
    holidaysSet,
    payConfig,
    gajiPokokDasar: effectiveGajiPokok,
    uid: pengaju.uid,
    jamKerja,
    employeeExceptions: myScheduleExceptions,
  });

  if (!calc.valid) {
    throw new Error(calc.error || 'Perhitungan durasi dan tarif lembur tidak valid.');
  }

  const isSkEffective =
    Boolean(mySalary) && (!mySalary?.tanggalEfektif || mySalary.tanggalEfektif <= tanggal);
  const skRate = isSkEffective
    ? calc.kategoriHari === 'hari_libur'
      ? mySalary?.tarifLemburHariLibur
      : mySalary?.tarifLemburHariKerja
    : undefined;
  const finalTarifPerJam = skRate && skRate > 0 ? Math.round(skRate) : calc.tarifPerJam;
  const finalEstimasiUpah = Math.round(calc.durasiJam * finalTarifPerJam);

  const overlap = hasOvertimeTimeOverlap(myExisting, tanggal, jamMulai, jamSelesai);
  if (overlap) {
    throw new Error(
      `Jam lembur ${jamMulai}–${jamSelesai} tumpang tindih dengan pengajuan lembur Anda (${overlap.jamMulai}–${overlap.jamSelesai}, status: ${overlap.status}).`
    );
  }

  const route = resolveRoute(
    'lembur',
    { jabatanKode: pengaju.jabatanKode || 'pegawai' },
    approvalCfg
  );
  const { slotNames, requiredSlots, slotData } = createInitialSlotData(route);

  const overtimeId = genId('LMB');
  const reqId = genId('REQ');
  const periodeBulan = tanggal.slice(0, 7);

  const overtimePayload: Record<string, unknown> = {
    uid: pengaju.uid,
    nama: sanitizeStr(pengaju.nama, 100, 'Pegawai KSA'),
    nip: sanitizeStr(pengaju.nip, 40, '-'),
    role: pengaju.role,
    jabatanKode: pengaju.jabatanKode || 'pegawai',
    tanggal,
    periodeBulan,
    jamMulai,
    jamSelesai,
    durasiJam: calc.durasiJam,
    kategoriHari: calc.kategoriHari,
    tarifPerJam: finalTarifPerJam,
    estimasiUpah: finalEstimasiUpah,
    pekerjaan: cleanPekerjaan,
    approvalRequestId: reqId,
    status: 'menunggu',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (cleanUrl) {
    overtimePayload.buktiPendukungUrl = sanitizeStr(cleanUrl, 300);
  }

  const labelHari = calc.kategoriHari === 'hari_libur' ? 'Hari Libur' : 'Hari Kerja';
  const approvalPayload = {
    jenis: 'lembur',
    modulRefId: overtimeId,
    judul: sanitizeStr(
      `Lembur ${calc.durasiJam} jam (${tanggal}): ${pengaju.nama}`,
      140
    ),
    ringkasan: sanitizeStr(
      `${jamMulai}–${jamSelesai} WITA (${labelHari}) · Estimasi Rp ${finalEstimasiUpah.toLocaleString('id-ID')}. Tugas: ${cleanPekerjaan}`,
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
      tx.set(doc(db, 'overtimeRequests', overtimeId), overtimePayload);
    });
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `overtimeRequests/${overtimeId}`);
  }

  await logOvertimeAudit(
    pengaju,
    'AJUKAN_LEMBUR',
    overtimeId,
    `Mengajukan lembur tgl ${tanggal} (${jamMulai}–${jamSelesai}, ${calc.durasiJam} jam, estimasi Rp ${finalEstimasiUpah.toLocaleString('id-ID')}).`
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
          judul: 'Pengajuan Lembur Baru',
          pesan: `${pengaju.nama} mengajukan lembur ${calc.durasiJam} jam pada ${tanggal} (${jamMulai}–${jamSelesai}).`,
          modul: 'lembur',
          tautanTab: 'persetujuan',
        })
      )
    );
  }

  return { id: overtimeId, ...overtimePayload } as unknown as OvertimeDoc;
}

export async function cancelOvertimeByOwnerAtomic(
  pengaju: UserProfile,
  item: OvertimeDoc
): Promise<void> {
  if (item.uid !== pengaju.uid) {
    throw new Error('Hanya pemilik pengajuan yang dapat membatalkan lembur ini.');
  }
  if (item.status !== 'menunggu') {
    throw new Error(`Pengajuan lembur berstatus "${item.status}" tidak dapat dibatalkan.`);
  }

  try {
    await runTransaction(db, async (tx) => {
      const ovRef = doc(db, 'overtimeRequests', item.id);
      const ovSnap = await tx.get(ovRef);
      if (!ovSnap.exists()) throw new Error('Dokumen pengajuan lembur tidak ditemukan.');

      const reqRef = doc(db, 'approval_requests', item.approvalRequestId);
      const reqSnap = await tx.get(reqRef);

      tx.update(ovRef, {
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

    await logOvertimeAudit(
      pengaju,
      'BATALKAN_LEMBUR',
      item.id,
      `Pengajuan lembur tanggal ${item.tanggal} (${item.jamMulai}–${item.jamSelesai}) dibatalkan pengaju.`
    );
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `overtimeRequests/${item.id}`);
  }
}
