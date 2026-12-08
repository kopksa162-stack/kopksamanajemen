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
  type JamKerjaConfig,
  type UserProfile,
} from '../types';
import {
  DEFAULT_APPROVAL_CONFIG,
  DEFAULT_LEAVE_POLICY,
  DEFAULT_LEAVE_TYPES,
  type ApprovalConfig,
  type LeaveBalanceDoc,
  type LeaveDoc,
  type LeavePolicyConfig,
  type LeaveTypeDoc,
} from '../types/kepegawaian';
import { createInitialSlotData, resolveRoute } from '../utils/approvalEngine';
import { computeActiveLeaveCycle, hasDateRangeOverlap } from '../utils/leaveCalculator';
import { hitungHariKerja } from '../utils/workdays';
import { createInAppNotification, readConfigDoc } from './kepegawaianService';
import { fetchMyScheduleExceptions } from './firestoreService';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

async function logLeaveAudit(
  aktor: UserProfile,
  aksi: string,
  target: string,
  detail: string
): Promise<void> {
  const logId = genId('CUTI');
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

export async function fetchLeaveTypes(): Promise<LeaveTypeDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, 'leaveTypes'), limit(50)));
    if (snap.empty) {
      return DEFAULT_LEAVE_TYPES.map((t) => ({ ...t, updatedBy: 'system' }));
    }
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaveTypeDoc, 'id'>) }))
      .sort((a, b) => a.nama.localeCompare(b.nama));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'leaveTypes');
  }
}

export async function seedDefaultLeaveTypesOnce(admin: UserProfile): Promise<number> {
  if (admin.role !== 'Admin') {
    throw new Error('Hanya Admin yang dapat menginisialisasi jenis cuti default.');
  }
  let created = 0;
  for (const item of DEFAULT_LEAVE_TYPES) {
    const ref = doc(db, 'leaveTypes', item.id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        kode: item.kode,
        nama: item.nama,
        jatah: item.jatah,
        memotongSaldo: item.memotongSaldo,
        perluLampiran: item.perluLampiran,
        aktif: item.aktif,
        updatedBy: admin.uid,
        updatedAt: serverTimestamp(),
      });
      created++;
    }
  }
  if (created > 0) {
    await logLeaveAudit(admin, 'SEED_LEAVE_TYPES', 'leaveTypes/*', `Inisialisasi ${created} jenis cuti default.`);
  }
  return created;
}

export async function saveLeaveType(
  admin: UserProfile,
  item: {
    id?: string;
    kode: string;
    nama: string;
    jatah: number;
    memotongSaldo: boolean;
    perluLampiran: boolean;
    aktif: boolean;
  }
): Promise<void> {
  if (admin.role !== 'Admin') throw new Error('Khusus Admin.');
  const cleanKode = item.kode.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const cleanNama = sanitizeStr(item.nama, 80);
  if (cleanKode.length < 2 || cleanNama.length < 2) {
    throw new Error('Kode dan nama jenis cuti minimal 2 karakter.');
  }
  const docId = item.id || `LT_${cleanKode.toUpperCase()}`;
  try {
    await setDoc(doc(db, 'leaveTypes', docId), {
      kode: cleanKode,
      nama: cleanNama,
      jatah: Math.max(0, Math.min(365, Math.round(item.jatah))),
      memotongSaldo: Boolean(item.memotongSaldo),
      perluLampiran: Boolean(item.perluLampiran),
      aktif: Boolean(item.aktif),
      updatedBy: admin.uid,
      updatedAt: serverTimestamp(),
    });
    await logLeaveAudit(admin, 'SIMPAN_JENIS_CUTI', docId, `${cleanNama} (potongSaldo=${item.memotongSaldo})`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `leaveTypes/${docId}`);
  }
}

/**
 * Memastikan dokumen leaveBalances/{uid}_{siklusKey} tersedia untuk siklus berjalan.
 */
export async function ensureActiveLeaveBalance(
  actor: UserProfile,
  targetUser: UserProfile,
  policy: LeavePolicyConfig,
  options?: { readOnly?: boolean }
): Promise<LeaveBalanceDoc> {
  const todayIso = getIsoDateWita();
  const cycle = computeActiveLeaveCycle(targetUser.tglMasuk, todayIso, policy);
  const balanceId = `${targetUser.uid}_${cycle.siklusKey}`;
  const ref = doc(db, 'leaveBalances', balanceId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return { id: snap.id, ...(snap.data() as Omit<LeaveBalanceDoc, 'id'>) };
    }

    const payload = {
      uid: targetUser.uid,
      nama: sanitizeStr(targetUser.nama, 100, 'Pegawai KSA'),
      siklusKey: cycle.siklusKey,
      hak: cycle.hakTahunanAktif,
      bawaan: 0,
      terpakai: 0,
      pending: 0,
      sisa: cycle.hakTahunanAktif,
      berlakuMulai: cycle.berlakuMulai,
      berlakuSampai: cycle.berlakuSampai,
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    };
    if (options?.readOnly) {
      return { id: balanceId, ...payload } as unknown as LeaveBalanceDoc;
    }
    await setDoc(ref, payload);
    return { id: balanceId, ...payload } as unknown as LeaveBalanceDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `leaveBalances/${balanceId}`);
  }
}

export async function fetchAllLeaveBalances(maxRows = 120): Promise<LeaveBalanceDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, 'leaveBalances'), limit(maxRows)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaveBalanceDoc, 'id'>) }))
      .sort((a, b) => a.nama.localeCompare(b.nama));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'leaveBalances');
  }
}

export async function adminAdjustLeaveBalance(
  admin: UserProfile,
  balance: LeaveBalanceDoc,
  updates: { hak: number; bawaan: number; terpakai: number }
): Promise<void> {
  if (admin.role !== 'Admin') throw new Error('Khusus Admin.');
  const hak = Math.max(0, Math.min(60, Number(updates.hak) || 0));
  const bawaan = Math.max(0, Math.min(30, Number(updates.bawaan) || 0));
  const terpakai = Math.max(0, Math.min(90, Number(updates.terpakai) || 0));
  const sisa = hak + bawaan - terpakai - balance.pending;
  if (sisa < 0) {
    throw new Error('Total sisa cuti tidak boleh bernilai negatif.');
  }
  try {
    await setDoc(
      doc(db, 'leaveBalances', balance.id),
      {
        hak,
        bawaan,
        terpakai,
        sisa,
        updatedBy: admin.uid,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await logLeaveAudit(
      admin,
      'SESUAIKAN_SALDO_CUTI',
      balance.id,
      `Saldo ${balance.nama} (${balance.siklusKey}): hak=${hak}, bawaan=${bawaan}, terpakai=${terpakai}, sisa=${sisa}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `leaveBalances/${balance.id}`);
  }
}

export async function fetchMyLeaves(uid: string, maxRows = 60): Promise<LeaveDoc[]> {
  try {
    const q = query(collection(db, 'leaves'), where('uid', '==', uid), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaveDoc, 'id'>) }))
      .sort((a, b) => b.tglMulai.localeCompare(a.tglMulai));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'leaves');
  }
}

export async function fetchLeavesForMonitoring(maxRows = 200): Promise<LeaveDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, 'leaves'), limit(maxRows)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaveDoc, 'id'>) }))
      .sort((a, b) => b.tglMulai.localeCompare(a.tglMulai));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'leaves');
  }
}

/**
 * Mengajukan cuti baru dengan validasi masa kerja, hari kerja, anti-tumpang tindih, dan transaksi saldo atomik.
 */
export async function submitLeaveRequestAtomic(params: {
  pengaju: UserProfile;
  leaveType: LeaveTypeDoc;
  tglMulai: string;
  tglSelesai: string;
  setengahHari: boolean;
  sesiSetengahHari?: 'pagi' | 'siang';
  alasan: string;
  lampiranUrl?: string;
  jamKerja: JamKerjaConfig;
  holidaysSet: Set<string>;
  policy?: LeavePolicyConfig;
  knownReviewers?: CombinedUserRow[];
}): Promise<LeaveDoc> {
  const { pengaju, leaveType, tglMulai, tglSelesai, setengahHari, sesiSetengahHari, alasan, lampiranUrl } = params;

  if (pengaju.role !== 'Pegawai' && pengaju.role !== 'Pengurus') {
    throw new Error('Role Admin/Pengawas tidak mengajukan cuti melalui modul pegawai.');
  }

  const [policy, approvalCfg, myScheduleExceptions] = await Promise.all([
    params.policy ? Promise.resolve(params.policy) : readConfigDoc<LeavePolicyConfig>('leavePolicy', DEFAULT_LEAVE_POLICY),
    readConfigDoc<ApprovalConfig>('approval', DEFAULT_APPROVAL_CONFIG),
    fetchMyScheduleExceptions(pengaju.uid).catch(() => []),
  ]);
  const todayIso = getIsoDateWita();

  if (setengahHari && !policy.izinkanSetengahHari) {
    throw new Error('Kebijakan koperasi saat ini tidak mengizinkan cuti setengah hari.');
  }

  const calc = hitungHariKerja({
    tglMulai,
    tglSelesai,
    hariKerjaStr: params.jamKerja.hariKerja,
    holidaysSet: params.holidaysSet,
    setengahHari,
    uid: pengaju.uid,
    jamKerja: params.jamKerja,
    employeeExceptions: myScheduleExceptions,
  });

  if (!calc.valid || calc.jumlahHariKerja <= 0) {
    throw new Error(calc.error || 'Rentang tanggal tidak mengandung hari kerja aktif.');
  }

  const cleanAlasan = sanitizeStr(alasan, 350);
  if (cleanAlasan.length < 3) {
    throw new Error('Alasan pengajuan cuti wajib diisi minimal 3 karakter.');
  }

  const cleanLampiran = (lampiranUrl || '').trim();
  if (cleanLampiran && !/^https?:\/\//i.test(cleanLampiran)) {
    throw new Error('Tautan lampiran wajib diawali https:// atau http://');
  }
  if (leaveType.perluLampiran && !cleanLampiran) {
    throw new Error(`Jenis "${leaveType.nama}" memerlukan tautan lampiran pendukung (mis. link Google Drive surat dokter).`);
  }

  // Cek masa kerja minimal jika cuti memotong saldo tahunan
  const cycle = computeActiveLeaveCycle(pengaju.tglMasuk, todayIso, policy);
  if (leaveType.memotongSaldo && !cycle.memenuhiMasaKerja) {
    throw new Error(
      `Hak ${leaveType.nama} baru aktif setelah ${policy.masaKerjaMinimalBulan} bulan bekerja terus-menerus (masa kerja Anda: ${cycle.masaKerjaBulan} bulan). Anda tetap dapat mengajukan Cuti Sakit atau Izin Alasan Penting.`
    );
  }

  // Cek tumpang tindih dengan cuti milik pengaju sendiri yang masih menunggu / disetujui
  const myExisting = await fetchMyLeaves(pengaju.uid, 80);
  const conflict = myExisting.find(
    (l) =>
      (l.status === 'menunggu' || l.status === 'disetujui') &&
      hasDateRangeOverlap(tglMulai, tglSelesai, l.tglMulai, l.tglSelesai)
  );
  if (conflict) {
    throw new Error(
      `Tanggal cuti bertabrakan dengan pengajuan "${conflict.jenisNama}" (${conflict.tglMulai} s.d. ${conflict.tglSelesai}, status: ${conflict.status}).`
    );
  }

  // Pastikan dokumen saldo siklus tersedia bila memotong saldo
  let balanceId: string | undefined;
  if (leaveType.memotongSaldo) {
    const bal = await ensureActiveLeaveBalance(pengaju, pengaju, policy);
    balanceId = bal.id;
  }

  const leaveId = genId('CUTI');
  const reqId = genId('REQ');
  const route = resolveRoute(
    'cuti',
    { jabatanKode: pengaju.jabatanKode || 'pegawai' },
    approvalCfg
  );
  const { slotNames, requiredSlots, slotData } = createInitialSlotData(route);

  const leavePayload: Record<string, unknown> = {
    uid: pengaju.uid,
    nama: sanitizeStr(pengaju.nama, 100, 'Pegawai KSA'),
    nip: sanitizeStr(pengaju.nip, 40, '-'),
    role: pengaju.role,
    jabatanKode: pengaju.jabatanKode || 'pegawai',
    jenisKode: leaveType.kode,
    jenisNama: leaveType.nama,
    memotongSaldo: leaveType.memotongSaldo,
    tglMulai,
    tglSelesai,
    setengahHari,
    durasiHari: calc.jumlahHariKerja,
    alasan: cleanAlasan,
    approvalRequestId: reqId,
    status: 'menunggu',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (setengahHari && sesiSetengahHari) {
    leavePayload.sesiSetengahHari = sesiSetengahHari;
  }
  if (cleanLampiran) {
    leavePayload.lampiranUrl = sanitizeStr(cleanLampiran, 300);
  }
  if (balanceId) {
    leavePayload.saldoBalanceId = balanceId;
  }

  const approvalPayload = {
    jenis: 'cuti',
    modulRefId: leaveId,
    judul: sanitizeStr(
      `${leaveType.nama} (${calc.jumlahHariKerja} hari): ${pengaju.nama}`,
      140
    ),
    ringkasan: sanitizeStr(
      `Tanggal ${tglMulai} s.d. ${tglSelesai} (${calc.jumlahHariKerja} hk${setengahHari ? ' setengah hari' : ''}). Alasan: ${cleanAlasan}`,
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
      if (leaveType.memotongSaldo && balanceId) {
        const balRef = doc(db, 'leaveBalances', balanceId);
        const balSnap = await tx.get(balRef);
        if (!balSnap.exists()) {
          throw new Error('Dokumen saldo cuti siklus berjalan belum ditemukan.');
        }
        const bal = balSnap.data() as LeaveBalanceDoc;
        if (bal.sisa < calc.jumlahHariKerja) {
          throw new Error(
            `Sisa saldo cuti tidak mencukupi (tersedia ${bal.sisa} hari, dibutuhkan ${calc.jumlahHariKerja} hari).`
          );
        }
        const nextPending = bal.pending + calc.jumlahHariKerja;
        const nextSisa = bal.hak + bal.bawaan - bal.terpakai - nextPending;
        tx.update(balRef, {
          pending: nextPending,
          sisa: nextSisa,
          updatedBy: pengaju.uid,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'approval_requests', reqId), approvalPayload);
      tx.set(doc(db, 'leaves', leaveId), leavePayload);
    });
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `leaves/${leaveId}`);
  }

  await logLeaveAudit(
    pengaju,
    'AJUKAN_CUTI',
    leaveId,
    `${leaveType.nama} ${tglMulai}..${tglSelesai} (${calc.jumlahHariKerja} hk). Potong saldo=${leaveType.memotongSaldo}`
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
          judul: `Pengajuan ${leaveType.nama}`,
          pesan: `${pengaju.nama} mengajukan ${leaveType.nama} (${calc.jumlahHariKerja} hk) tanggal ${tglMulai} s.d. ${tglSelesai}.`,
          modul: 'cuti',
          tautanTab: 'persetujuan',
        })
      )
    );
  }

  return { id: leaveId, ...leavePayload } as unknown as LeaveDoc;
}

/**
 * Pembatalan cuti oleh pengaju hanya sebelum tanggal mulai; saldo otomatis dikembalikan atomik.
 */
export async function cancelLeaveByOwnerAtomic(
  pengaju: UserProfile,
  leave: LeaveDoc
): Promise<void> {
  if (leave.uid !== pengaju.uid) {
    throw new Error('Hanya pemilik pengajuan yang dapat membatalkan cuti ini.');
  }
  const todayIso = getIsoDateWita();
  if (leave.tglMulai <= todayIso) {
    throw new Error(
      'Pembatalan oleh pengaju hanya dapat dilakukan sebelum tanggal mulai cuti.'
    );
  }
  if (leave.status !== 'menunggu' && leave.status !== 'disetujui') {
    throw new Error(`Pengajuan cuti berstatus "${leave.status}" tidak dapat dibatalkan.`);
  }

  try {
    await runTransaction(db, async (tx) => {
      const leaveRef = doc(db, 'leaves', leave.id);
      const leaveSnap = await tx.get(leaveRef);
      if (!leaveSnap.exists()) throw new Error('Data cuti tidak ditemukan.');
      const freshLeave = leaveSnap.data() as LeaveDoc;

      const reqRef = doc(db, 'approval_requests', freshLeave.approvalRequestId);
      const reqSnap = await tx.get(reqRef);

      let balData: LeaveBalanceDoc | null = null;
      const balRef =
        freshLeave.memotongSaldo && freshLeave.saldoBalanceId
          ? doc(db, 'leaveBalances', freshLeave.saldoBalanceId)
          : null;
      if (balRef) {
        const bSnap = await tx.get(balRef);
        if (bSnap.exists()) balData = bSnap.data() as LeaveBalanceDoc;
      }

      tx.update(leaveRef, {
        status: 'dibatalkan',
        catatanPembatalan: 'Dibatalkan pengaju sebelum tanggal mulai',
        updatedAt: serverTimestamp(),
      });

      if (reqSnap.exists() && reqSnap.data()?.status === 'menunggu') {
        tx.update(reqRef, {
          status: 'dibatalkan',
          updatedAt: serverTimestamp(),
        });
      }

      if (balRef && balData) {
        const nextPending =
          freshLeave.status === 'menunggu'
            ? Math.max(0, balData.pending - freshLeave.durasiHari)
            : balData.pending;
        const nextTerpakai =
          freshLeave.status === 'disetujui'
            ? Math.max(0, balData.terpakai - freshLeave.durasiHari)
            : balData.terpakai;
        const nextSisa = balData.hak + balData.bawaan - nextTerpakai - nextPending;
        tx.update(balRef, {
          pending: nextPending,
          terpakai: nextTerpakai,
          sisa: nextSisa,
          updatedBy: pengaju.uid,
          updatedAt: serverTimestamp(),
        });
      }
    });

    await logLeaveAudit(
      pengaju,
      'BATALKAN_CUTI',
      leave.id,
      `Cuti ${leave.jenisNama} (${leave.tglMulai}..${leave.tglSelesai}) dibatalkan sebelum tanggal mulai; saldo dikembalikan.`
    );
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `leaves/${leave.id}`);
  }
}
