import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { SK_STORAGE_MODE } from '../config/envConfig';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { BLUEPRINT_LIMITS, sanitizeStr, type UserProfile } from '../types';
import type { SkDocumentDoc, SkStatus, SkTypeItem } from '../types/kepegawaian';
import { canUserManageSk, validateSkInput } from '../utils/skUtils';
import { createInAppNotification } from './kepegawaianService';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

async function logSkAudit(
  aktor: UserProfile,
  aksi: string,
  target: string,
  detail: string
): Promise<void> {
  const logId = genId('SKL');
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

/**
 * Mengambil daftar Berkas SK yang boleh dilihat oleh pengguna saat ini sesuai Firestore Rules.
 */
export async function fetchAccessibleSkDocuments(
  actor: UserProfile,
  maxRows = 150
): Promise<SkDocumentDoc[]> {
  const isKetua = actor.role === 'Pengurus' && (actor.jabatanKode || '') === 'ketua';
  try {
    if (actor.role === 'Admin' || actor.role === 'Pengawas' || isKetua) {
      const snap = await getDocs(query(collection(db, 'skDocuments'), limit(maxRows)));
      return snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SkDocumentDoc, 'id'>) }))
        .sort((a, b) => {
          const cmp = b.tanggalTerbit.localeCompare(a.tanggalTerbit);
          return cmp !== 0 ? cmp : b.nomorSk.localeCompare(a.nomorSk);
        });
    }

    if (actor.role === 'Pengurus') {
      const [ownSnap, nonSensSnap] = await Promise.all([
        getDocs(query(collection(db, 'skDocuments'), where('targetUid', '==', actor.uid), limit(80))),
        getDocs(query(collection(db, 'skDocuments'), where('sensitif', '==', false), limit(maxRows))),
      ]);
      const merged = new Map<string, SkDocumentDoc>();
      for (const d of ownSnap.docs) {
        merged.set(d.id, { id: d.id, ...(d.data() as Omit<SkDocumentDoc, 'id'>) });
      }
      for (const d of nonSensSnap.docs) {
        merged.set(d.id, { id: d.id, ...(d.data() as Omit<SkDocumentDoc, 'id'>) });
      }
      return Array.from(merged.values()).sort((a, b) => {
        const cmp = b.tanggalTerbit.localeCompare(a.tanggalTerbit);
        return cmp !== 0 ? cmp : b.nomorSk.localeCompare(a.nomorSk);
      });
    }

    const ownSnap = await getDocs(
      query(collection(db, 'skDocuments'), where('targetUid', '==', actor.uid), limit(80))
    );
    return ownSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SkDocumentDoc, 'id'>) }))
      .sort((a, b) => {
        const cmp = b.tanggalTerbit.localeCompare(a.tanggalTerbit);
        return cmp !== 0 ? cmp : b.nomorSk.localeCompare(a.nomorSk);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'skDocuments');
  }
}

export async function fetchTargetUsersForSk(actor: UserProfile): Promise<UserProfile[]> {
  if (!canUserManageSk(actor)) return [];
  try {
    const q =
      actor.role === 'Admin'
        ? query(collection(db, 'users'), limit(200))
        : query(collection(db, 'users'), where('role', 'in', ['Pegawai', 'Pengurus']), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as UserProfile)
      .filter((u) => u.aktif)
      .sort((a, b) => a.nama.localeCompare(b.nama));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function createSkDocument(
  actor: UserProfile,
  params: {
    nomorSk: string;
    judul: string;
    jenisItem: SkTypeItem;
    targetUser: UserProfile;
    tanggalTerbit: string;
    tanggalBerlaku: string;
    tanggalBerakhir?: string;
    sensitif: boolean;
    fileUrl: string;
    ringkasan?: string;
  }
): Promise<SkDocumentDoc> {
  if (!canUserManageSk(actor)) {
    throw new Error('Hanya Admin atau Ketua Pengurus yang dapat menerbitkan Berkas SK.');
  }

  const validation = validateSkInput({
    nomorSk: params.nomorSk,
    judul: params.judul,
    jenisKode: params.jenisItem.kode,
    targetUid: params.targetUser.uid,
    tanggalTerbit: params.tanggalTerbit,
    tanggalBerlaku: params.tanggalBerlaku,
    tanggalBerakhir: params.tanggalBerakhir,
    fileUrl: params.fileUrl,
  });
  if (!validation.valid) {
    throw new Error(validation.error || 'Data Berkas SK belum valid.');
  }

  const skId = genId('SKD');
  const cleanNomor = sanitizeStr(params.nomorSk, 60);
  const cleanJudul = sanitizeStr(params.judul, 140);
  const cleanFileUrl = params.fileUrl.trim().slice(0, 400);
  const cleanRingkasan = sanitizeStr(params.ringkasan, 400);
  const cleanTglBerakhir = (params.tanggalBerakhir || '').trim();

  const payload: Record<string, unknown> = {
    nomorSk: cleanNomor,
    judul: cleanJudul,
    jenisKode: params.jenisItem.kode,
    jenisNama: sanitizeStr(params.jenisItem.nama, 80, 'SK Kepegawaian'),
    targetUid: params.targetUser.uid,
    targetNama: sanitizeStr(params.targetUser.nama, 100, 'Pegawai KSA'),
    targetNip: sanitizeStr(params.targetUser.nip, 40, '-'),
    targetRole: params.targetUser.role,
    targetJabatan: sanitizeStr(params.targetUser.jabatan, 80, 'Staf'),
    tanggalTerbit: params.tanggalTerbit,
    tanggalBerlaku: params.tanggalBerlaku,
    sensitif: Boolean(params.sensitif),
    status: 'berlaku' as SkStatus,
    storageMode: SK_STORAGE_MODE,
    fileUrl: cleanFileUrl,
    diterbitkanOlehUid: actor.uid,
    diterbitkanOlehNama: sanitizeStr(actor.nama, 100, 'Pimpinan KSA'),
    dibacaOlehTarget: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (cleanTglBerakhir) {
    payload.tanggalBerakhir = cleanTglBerakhir;
  }
  if (cleanRingkasan) {
    payload.ringkasan = cleanRingkasan;
  }

  try {
    await setDoc(doc(db, 'skDocuments', skId), payload);
    await logSkAudit(
      actor,
      'TERBITKAN_SK',
      skId,
      `Menerbitkan SK ${cleanNomor} (${params.jenisItem.nama}) untuk ${params.targetUser.nama}${params.sensitif ? ' [SENSITIF]' : ''}.`
    );
    if (params.targetUser.uid !== actor.uid) {
      await createInAppNotification(actor.uid, {
        targetUid: params.targetUser.uid,
        judul: `Berkas SK Baru: ${cleanNomor}`,
        pesan: `${cleanJudul} (${params.jenisItem.nama}) telah diterbitkan untuk Anda. Silakan baca dan konfirmasi penerimaan.`,
        modul: 'sk',
        tautanTab: 'sk',
      });
    }
    return { id: skId, ...payload } as unknown as SkDocumentDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `skDocuments/${skId}`);
  }
}

export async function updateSkDocumentStatus(
  actor: UserProfile,
  sk: SkDocumentDoc,
  updates: {
    status: SkStatus;
    catatanStatus?: string;
    fileUrl?: string;
    tanggalBerakhir?: string;
    sensitif?: boolean;
  }
): Promise<void> {
  if (!canUserManageSk(actor)) {
    throw new Error('Hanya Admin atau Ketua Pengurus yang dapat memperbarui status SK.');
  }

  const nextFileUrl = (updates.fileUrl ?? sk.fileUrl).trim().slice(0, 400);
  if (!/^https?:\/\/\S+$/i.test(nextFileUrl) || nextFileUrl.length < 10) {
    throw new Error('Tautan berkas PDF SK wajib berupa URL http:// atau https://.');
  }

  const updatePayload: Record<string, unknown> = {
    status: updates.status,
    fileUrl: nextFileUrl,
    sensitif: updates.sensitif !== undefined ? Boolean(updates.sensitif) : sk.sensitif,
    updatedAt: serverTimestamp(),
  };

  if (updates.catatanStatus !== undefined) {
    updatePayload.catatanStatus = sanitizeStr(updates.catatanStatus, 250);
  }
  if (updates.tanggalBerakhir && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(updates.tanggalBerakhir)) {
    if (updates.tanggalBerakhir < sk.tanggalBerlaku) {
      throw new Error('Tanggal berakhir tidak boleh sebelum tanggal berlaku.');
    }
    updatePayload.tanggalBerakhir = updates.tanggalBerakhir;
  }

  try {
    await updateDoc(doc(db, 'skDocuments', sk.id), updatePayload);
    await logSkAudit(
      actor,
      updates.status === 'dicabut' ? 'CABUT_SK' : 'PERBARUI_SK',
      sk.id,
      `SK ${sk.nomorSk} diperbarui -> status: ${updates.status}. Catatan: ${updates.catatanStatus || '-'}`
    );
    if (updates.status === 'dicabut' && sk.targetUid !== actor.uid) {
      await createInAppNotification(actor.uid, {
        targetUid: sk.targetUid,
        judul: `Pembaruan Status SK ${sk.nomorSk}`,
        pesan: `Status SK "${sk.judul}" diubah menjadi DICABUT. ${updates.catatanStatus || ''}`.trim(),
        modul: 'sk',
        tautanTab: 'sk',
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `skDocuments/${sk.id}`);
  }
}

export async function markSkReadByTarget(
  actor: UserProfile,
  sk: SkDocumentDoc
): Promise<void> {
  if (actor.uid !== sk.targetUid) {
    throw new Error('Hanya penerima SK bersangkutan yang dapat mengonfirmasi penerimaan SK ini.');
  }
  if (sk.dibacaOlehTarget) return;

  try {
    await updateDoc(doc(db, 'skDocuments', sk.id), {
      dibacaOlehTarget: true,
      dibacaAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logSkAudit(
      actor,
      'KONFIRMASI_BACA_SK',
      sk.id,
      `Penerima (${actor.nama}) menandai SK ${sk.nomorSk} telah dibaca/diterima.`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `skDocuments/${sk.id}`);
  }
}
