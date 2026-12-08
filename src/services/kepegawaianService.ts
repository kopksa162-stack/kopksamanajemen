import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BLUEPRINT_LIMITS,
  getIsoDateWita,
  sanitizeStr,
  type UserProfile,
} from '../types';
import {
  DEFAULT_APPROVAL_CONFIG,
  DEFAULT_FEATURES_CONFIG,
  DEFAULT_JABATAN_LIST,
  DEFAULT_LEAVE_POLICY,
  DEFAULT_PAY_COMPONENTS,
  DEFAULT_SK_TYPES,
  inferJabatanKodeFromRole,
  inferStatusKepegawaianFromRole,
  type ApprovalConfig,
  type FeatureFlagsConfig,
  type HolidayItem,
  type HolidayJenis,
  type JabatanItem,
  type LeavePolicyConfig,
  type MigrationBackupBundle,
  type MigrationBackupItem,
  type MigrationDryRunItem,
  type NotificationItem,
  type PayComponentsConfig,
  type SkTypeItem,
} from '../types/kepegawaian';

export type ConfigDocId =
  | 'features'
  | 'jabatan'
  | 'approval'
  | 'leavePolicy'
  | 'payComponents'
  | 'skTypes';

function genId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

async function logKepegawaianAudit(
  aktor: UserProfile,
  aksi: string,
  target: string,
  detail: string
): Promise<void> {
  const logId = genId('KEP');
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      aktorUid: aktor.uid,
      aktorNama: sanitizeStr(aktor.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Admin'),
      aksi: sanitizeStr(aksi, 80),
      target: sanitizeStr(target, 100),
      detail: sanitizeStr(detail, BLUEPRINT_LIMITS.AUDIT_DETAIL_MAX),
      timestamp: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${logId}`);
  }
}

export async function readConfigDoc<T>(configId: ConfigDocId, fallback: T): Promise<T> {
  try {
    const snap = await getDoc(doc(db, 'config', configId));
    if (!snap.exists()) return fallback;
    const raw = snap.data() as { payloadJson?: string };
    if (!raw.payloadJson) return fallback;
    return JSON.parse(raw.payloadJson) as T;
  } catch (error) {
    // Jika belum dibuat oleh Admin, kembalikan fallback default agar aplikasi tetap berjalan mulus
    const msg = error instanceof Error ? error.message : '';
    if (msg.toLowerCase().includes('permission')) {
      handleFirestoreError(error, OperationType.GET, `config/${configId}`);
    }
    return fallback;
  }
}

export async function saveConfigDoc<T>(
  admin: UserProfile,
  configId: ConfigDocId,
  value: T
): Promise<T> {
  const payloadJson = JSON.stringify(value);
  if (payloadJson.length > 30000) {
    throw new Error(`Ukuran konfigurasi ${configId} melebihi batas 30KB.`);
  }

  try {
    await setDoc(doc(db, 'config', configId), {
      configId,
      payloadJson,
      updatedBy: admin.uid,
      updatedAt: serverTimestamp(),
    });
    await logKepegawaianAudit(
      admin,
      'UPDATE_CONFIG',
      `config/${configId}`,
      `Konfigurasi ${configId} diperbarui oleh ${admin.nama}`
    );
    return value;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `config/${configId}`);
  }
}

export async function fetchPhase1Configs(): Promise<{
  features: FeatureFlagsConfig;
  jabatan: JabatanItem[];
  approval: ApprovalConfig;
  leavePolicy: LeavePolicyConfig;
  payComponents: PayComponentsConfig;
  skTypes: SkTypeItem[];
}> {
  const [features, jabatan, approval, leavePolicy, payComponents, skTypes] = await Promise.all([
    readConfigDoc<FeatureFlagsConfig>('features', DEFAULT_FEATURES_CONFIG),
    readConfigDoc<JabatanItem[]>('jabatan', DEFAULT_JABATAN_LIST),
    readConfigDoc<ApprovalConfig>('approval', DEFAULT_APPROVAL_CONFIG),
    readConfigDoc<LeavePolicyConfig>('leavePolicy', DEFAULT_LEAVE_POLICY),
    readConfigDoc<PayComponentsConfig>('payComponents', DEFAULT_PAY_COMPONENTS),
    readConfigDoc<SkTypeItem[]>('skTypes', DEFAULT_SK_TYPES),
  ]);
  return { features, jabatan, approval, leavePolicy, payComponents, skTypes };
}

/**
 * Inisialisasi idempoten seluruh dokumen config/* default (hanya menulis dokumen yang belum ada).
 */
export async function seedAllDefaultConfigsOnce(admin: UserProfile): Promise<number> {
  const entries: { id: ConfigDocId; value: unknown }[] = [
    { id: 'features', value: DEFAULT_FEATURES_CONFIG },
    { id: 'jabatan', value: DEFAULT_JABATAN_LIST },
    { id: 'approval', value: DEFAULT_APPROVAL_CONFIG },
    { id: 'leavePolicy', value: DEFAULT_LEAVE_POLICY },
    { id: 'payComponents', value: DEFAULT_PAY_COMPONENTS },
    { id: 'skTypes', value: DEFAULT_SK_TYPES },
  ];

  let createdCount = 0;
  for (const item of entries) {
    const ref = doc(db, 'config', item.id);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          configId: item.id,
          payloadJson: JSON.stringify(item.value),
          updatedBy: admin.uid,
          updatedAt: serverTimestamp(),
        });
        createdCount++;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `config/${item.id}`);
    }
  }

  if (createdCount > 0) {
    await logKepegawaianAudit(
      admin,
      'SEED_CONFIG_FASE1',
      'config/*',
      `Berhasil menginisialisasi ${createdCount} dokumen konfigurasi kepegawaian default.`
    );
  }
  return createdCount;
}

// ============================================================================
// SKRIP MIGRASI IDEMPOTEN USERS (DRY-RUN, BACKUP JSON, EKSEKUSI, ROLLBACK)
// ============================================================================

export async function previewUsersMigrationDryRun(): Promise<{
  plan: MigrationDryRunItem[];
  backup: MigrationBackupBundle;
}> {
  const todayIso = getIsoDateWita();
  let docsList: UserProfile[] = [];

  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(200)));
    docsList = snap.docs.map((d) => d.data() as UserProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }

  const plan: MigrationDryRunItem[] = [];
  const backupItems: MigrationBackupItem[] = [];

  for (const u of docsList) {
    const proposedJabatanKode = u.jabatanKode || inferJabatanKodeFromRole(u.role, u.jabatan);
    const proposedStatus = u.statusKepegawaian || inferStatusKepegawaianFromRole(u.role);
    const proposedTglMasuk = u.tglMasuk || todayIso;
    const proposedUnit = u.unit || 'Kantor Pusat';

    const needsUpdate =
      !u.jabatanKode || !u.statusKepegawaian || !u.tglMasuk || u.unit === undefined;

    plan.push({
      uid: u.uid,
      nama: u.nama,
      role: u.role,
      currentJabatan: u.jabatan,
      currentJabatanKode: u.jabatanKode,
      proposedJabatanKode,
      proposedStatusKepegawaian: proposedStatus,
      proposedTglMasuk,
      proposedUnit,
      needsUpdate,
    });

    backupItems.push({
      uid: u.uid,
      hadJabatanKode: u.jabatanKode !== undefined,
      jabatanKode: u.jabatanKode,
      hadTglMasuk: u.tglMasuk !== undefined,
      tglMasuk: u.tglMasuk,
      hadStatusKepegawaian: u.statusKepegawaian !== undefined,
      statusKepegawaian: u.statusKepegawaian,
      hadUnit: u.unit !== undefined,
      unit: u.unit,
    });
  }

  return {
    plan,
    backup: {
      exportedAt: new Date().toISOString(),
      exportedBy: 'admin_dry_run',
      items: backupItems,
    },
  };
}

export async function executeUsersMigration(
  admin: UserProfile,
  plan: MigrationDryRunItem[]
): Promise<number> {
  const targets = plan.filter((p) => p.needsUpdate);
  if (targets.length === 0) return 0;

  const batch = writeBatch(db);
  for (const item of targets) {
    const ref = doc(db, 'users', item.uid);
    batch.update(ref, {
      jabatanKode: item.proposedJabatanKode,
      statusKepegawaian: item.proposedStatusKepegawaian,
      tglMasuk: item.proposedTglMasuk,
      unit: sanitizeStr(item.proposedUnit, 80, 'Kantor Pusat'),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    await logKepegawaianAudit(
      admin,
      'MIGRASI_USERS_FASE1',
      'users/*',
      `Menambahkan field kepegawaian (jabatanKode, statusKepegawaian, tglMasuk, unit) pada ${targets.length} akun.`
    );
    return targets.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'users/*');
  }
}

export async function rollbackUsersMigration(
  admin: UserProfile,
  backup: MigrationBackupBundle
): Promise<number> {
  if (!backup.items || backup.items.length === 0) return 0;

  const batch = writeBatch(db);
  for (const item of backup.items) {
    const ref = doc(db, 'users', item.uid);
    const revertData: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
      jabatanKode: item.hadJabatanKode ? item.jabatanKode : deleteField(),
      tglMasuk: item.hadTglMasuk ? item.tglMasuk : deleteField(),
      statusKepegawaian: item.hadStatusKepegawaian ? item.statusKepegawaian : deleteField(),
      unit: item.hadUnit ? item.unit : deleteField(),
    };
    batch.update(ref, revertData);
  }

  try {
    await batch.commit();
    await logKepegawaianAudit(
      admin,
      'ROLLBACK_MIGRASI_USERS',
      'users/*',
      `Rollback field kepegawaian pada ${backup.items.length} akun dari berkas cadangan (${backup.exportedAt}).`
    );
    return backup.items.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'users/*');
  }
}

// ============================================================================
// HARI LIBUR (HOLIDAYS) CRUD & IMPOR CSV
// ============================================================================

export async function fetchHolidays(tahun?: number): Promise<HolidayItem[]> {
  try {
    const q = tahun
      ? query(collection(db, 'holidays'), where('tahun', '==', tahun), limit(200))
      : query(collection(db, 'holidays'), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<HolidayItem, 'id'>) }))
      .sort((a, b) => a.tanggal.localeCompare(b.tanggal));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'holidays');
  }
}

export async function saveHoliday(
  admin: UserProfile,
  input: { tanggal: string; nama: string; jenis: HolidayJenis }
): Promise<HolidayItem> {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.tanggal)) {
    throw new Error('Format tanggal libur wajib YYYY-MM-DD.');
  }
  const tahun = parseInt(input.tanggal.slice(0, 4), 10);
  const holidayId = `HOL_${input.tanggal.replace(/-/g, '')}`;
  const cleanNama = sanitizeStr(input.nama, 120);
  if (cleanNama.length < 2) {
    throw new Error('Nama hari libur minimal 2 karakter.');
  }

  const payload = {
    tanggal: input.tanggal,
    nama: cleanNama,
    jenis: input.jenis,
    tahun,
    createdBy: admin.uid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'holidays', holidayId), payload);
    await logKepegawaianAudit(admin, 'SIMPAN_HARI_LIBUR', holidayId, `${input.tanggal}: ${cleanNama} (${input.jenis})`);
    return {
      id: holidayId,
      tanggal: payload.tanggal,
      nama: payload.nama,
      jenis: payload.jenis,
      tahun: payload.tahun,
      createdBy: admin.uid,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `holidays/${holidayId}`);
  }
}

export async function deleteHoliday(admin: UserProfile, holidayId: string, label: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'holidays', holidayId));
    await logKepegawaianAudit(admin, 'HAPUS_HARI_LIBUR', holidayId, `Hapus hari libur ${label}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `holidays/${holidayId}`);
  }
}

export async function importHolidaysFromCsv(
  admin: UserProfile,
  csvText: string
): Promise<number> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error('Teks CSV kosong.');
  }

  const parsed: { id: string; tanggal: string; nama: string; jenis: HolidayJenis; tahun: number }[] = [];
  for (const line of lines) {
    // Lewati baris header jika ada
    if (line.toLowerCase().startsWith('tanggal')) continue;
    const cols = line.split(/[;,]/).map((c) => c.trim());
    const tanggal = cols[0] || '';
    const nama = sanitizeStr(cols[1], 120);
    const rawJenis = (cols[2] || 'nasional').toLowerCase();
    const jenis: HolidayJenis =
      rawJenis === 'cuti_bersama' || rawJenis === 'adat_bali' ? rawJenis : 'nasional';

    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(tanggal) || nama.length < 2) {
      throw new Error(`Format baris CSV tidak valid: "${line}". Format benar: YYYY-MM-DD,Nama Libur,nasional|cuti_bersama|adat_bali`);
    }
    parsed.push({
      id: `HOL_${tanggal.replace(/-/g, '')}`,
      tanggal,
      nama,
      jenis,
      tahun: parseInt(tanggal.slice(0, 4), 10),
    });
  }

  if (parsed.length === 0) {
    throw new Error('Tidak ada baris libur valid untuk diimpor.');
  }
  if (parsed.length > 100) {
    throw new Error('Maksimal 100 hari libur per sekali impor CSV.');
  }

  const batch = writeBatch(db);
  for (const item of parsed) {
    batch.set(doc(db, 'holidays', item.id), {
      tanggal: item.tanggal,
      nama: item.nama,
      jenis: item.jenis,
      tahun: item.tahun,
      createdBy: admin.uid,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    await logKepegawaianAudit(
      admin,
      'IMPOR_HARI_LIBUR_CSV',
      'holidays/*',
      `Impor ${parsed.length} hari libur dari CSV.`
    );
    return parsed.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'holidays/*');
  }
}

// ============================================================================
// NOTIFIKASI DALAM APLIKASI (INBOX DASAR)
// ============================================================================

export async function fetchMyNotifications(uid: string, maxRows = 30): Promise<NotificationItem[]> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('targetUid', '==', uid),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) }))
      .sort((a, b) => {
        const aSec = a.createdAt?.seconds ?? 0;
        const bSec = b.createdAt?.seconds ?? 0;
        return bSec - aSec;
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'notifications');
  }
}

export async function markNotificationRead(notifId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notifId), {
      dibaca: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notifId}`);
  }
}

export async function createInAppNotification(
  senderUid: string,
  payload: {
    targetUid: string;
    judul: string;
    pesan: string;
    modul: string;
    tautanTab?: string;
  }
): Promise<void> {
  const notifId = genId('NTF');
  try {
    const data: Record<string, unknown> = {
      targetUid: payload.targetUid,
      judul: sanitizeStr(payload.judul, 120, 'Notifikasi KSA'),
      pesan: sanitizeStr(payload.pesan, 350, '-'),
      modul: sanitizeStr(payload.modul, 40, 'sistem'),
      dibaca: false,
      createdBy: senderUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (payload.tautanTab) {
      data.tautanTab = sanitizeStr(payload.tautanTab, 40);
    }
    await setDoc(doc(db, 'notifications', notifId), data);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${notifId}`);
  }
}
