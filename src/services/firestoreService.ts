import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  createUsernameAccountByAdmin,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  isValidRecoveryEmail,
  isValidUsername,
  isValidWhatsAppNumber,
  normalizeUsername,
  normalizeWhatsAppNumber,
} from '../utils/authHelpers';
import {
  APP_VERSION,
  BLUEPRINT_LIMITS,
  DAY_KEYS_INDO,
  DEFAULT_JAM_KERJA,
  DEFAULT_OFFICE,
  DEFAULT_WEEKLY_SCHEDULE,
  ORG_CONFIG,
  sanitizeId,
  sanitizeStr,
  type AbsensiRecord,
  type AuditLog,
  type CombinedUserRow,
  type DayKeyIndo,
  type EmployeeScheduleExceptionDoc,
  type JamKerjaConfig,
  type LokasiKantor,
  type PresensiType,
  type ScheduleExceptionScope,
  type UserInvite,
  type UserPrivateInfo,
  type UserProfile,
  type UserRole,
  type WeeklyScheduleMap,
} from '../types';
import {
  buildWeeklyScheduleFromJamKerja,
  summarizeWeeklyScheduleLabel,
} from '../utils/scheduleResolver';

export interface SessionBundle {
  profile: UserProfile;
  privateInfo: UserPrivateInfo | null;
}

function generateLogId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * Bootstrap atau muat profil kerja & PII user setelah Google Sign-In berhasil.
 * Jika admin utama (kopksa162@gmail.com) login pertama kali, otomatis seed lokasi & jam kerja default.
 */
export async function bootstrapUserSession(firebaseUser: User): Promise<SessionBundle> {
  const uid = firebaseUser.uid;
  const email = (firebaseUser.email || '').trim();
  const isBootstrappedAdmin = email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;

  const userRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users_private', uid);

  let profile: UserProfile | null = null;
  let privateInfo: UserPrivateInfo | null = null;

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      profile = snap.data() as UserProfile;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  try {
    const privSnap = await getDoc(privateRef);
    if (privSnap.exists()) {
      privateInfo = privSnap.data() as UserPrivateInfo;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users_private/${uid}`);
  }

  // Jika belum punya profil di /users/{uid}, buat berdasarkan invite atau bootstrapped admin / pegawai default
  if (!profile) {
    let matchedInvite: UserInvite | null = null;

    if (!isBootstrappedAdmin && email) {
      try {
        const inviteQ = query(
          collection(db, 'user_invites'),
          where('email', '==', email),
          limit(5)
        );
        const inviteSnap = await getDocs(inviteQ);
        const activeInvite = inviteSnap.docs.find((d) => d.data()?.aktif === true);
        if (activeInvite) {
          matchedInvite = {
            id: activeInvite.id,
            ...(activeInvite.data() as Omit<UserInvite, 'id'>),
          };
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'user_invites');
      }
    }

    const defaultNama = sanitizeStr(
      matchedInvite?.nama || firebaseUser.displayName || (isBootstrappedAdmin ? 'Administrator KSA' : 'Pegawai KSA'),
      BLUEPRINT_LIMITS.NAMA_MAX,
      'Pengguna KSA'
    );
    const safeNama = defaultNama.length >= 2 ? defaultNama : 'Pengguna KSA';

    const resolvedRole = isBootstrappedAdmin ? 'Admin' : matchedInvite?.role || 'Pegawai';
    const resolvedJabatan = sanitizeStr(
      matchedInvite?.jabatan || (isBootstrappedAdmin ? 'Administrator Sistem' : 'Staf Koperasi'),
      BLUEPRINT_LIMITS.JABATAN_MAX,
      'Staf'
    );
    const resolvedJabatanKode =
      matchedInvite?.jabatanKode ||
      (isBootstrappedAdmin ? 'admin' : resolvedRole === 'Pengurus' ? 'anggota_pengurus' : resolvedRole === 'Pengawas' ? 'anggota_pengawas_1' : 'pegawai');

    const newProfilePayload: Record<string, unknown> = {
      uid,
      nama: safeNama,
      role: resolvedRole,
      nip: sanitizeStr(
        matchedInvite?.nip || (isBootstrappedAdmin ? 'KSA-ADM-001' : `KSA-${uid.slice(0, 6).toUpperCase()}`),
        BLUEPRINT_LIMITS.NIP_MAX,
        'KSA-001'
      ),
      jabatan: resolvedJabatan,
      jabatanKode: resolvedJabatanKode,
      statusKepegawaian:
        matchedInvite?.statusKepegawaian ||
        (resolvedRole === 'Pengurus' ? 'pengurus' : resolvedRole === 'Pengawas' ? 'pengawas' : 'tetap'),
      unit: sanitizeStr(matchedInvite?.unit || 'Kantor Pusat', 80, 'Kantor Pusat'),
      lokasiId: sanitizeId(matchedInvite?.lokasiId, 'LOK-001'),
      aktif: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (matchedInvite?.tglMasuk && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(matchedInvite.tglMasuk)) {
      newProfilePayload.tglMasuk = matchedInvite.tglMasuk;
    }

    if (matchedInvite?.id) {
      newProfilePayload.inviteId = sanitizeId(matchedInvite.id);
    }

    try {
      await setDoc(userRef, newProfilePayload);
      const created = await getDoc(userRef);
      profile = created.data() as UserProfile;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}`);
    }

    // Jika belum punya users_private, buat sekaligus
    if (!privateInfo && email) {
      const privPayload = {
        uid,
        email: sanitizeStr(email, BLUEPRINT_LIMITS.EMAIL_MAX),
        noHp: sanitizeStr(
          matchedInvite?.noHp || (isBootstrappedAdmin ? ORG_CONFIG.telp : '-'),
          BLUEPRINT_LIMITS.NO_HP_MAX,
          '-'
        ),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(privateRef, privPayload);
        const createdPriv = await getDoc(privateRef);
        privateInfo = createdPriv.data() as UserPrivateInfo;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `users_private/${uid}`);
      }
    }
  } else if (!privateInfo && email) {
    // Sinkronkan users_private jika terlewat
    const privPayload = {
      uid,
      email: sanitizeStr(email, BLUEPRINT_LIMITS.EMAIL_MAX),
      noHp: isBootstrappedAdmin ? ORG_CONFIG.telp : '-',
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(privateRef, privPayload);
      const createdPriv = await getDoc(privateRef);
      privateInfo = createdPriv.data() as UserPrivateInfo;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users_private/${uid}`);
    }
  }

  // One-time seeding oleh Admin untuk dokumen konfigurasi kantor & jam kerja default
  if (isBootstrappedAdmin || profile?.role === 'Admin') {
    await ensureDefaultConfigSeeded(uid);
  }

  return { profile: profile!, privateInfo };
}

async function ensureDefaultConfigSeeded(adminUid: string): Promise<void> {
  const lokRef = doc(db, 'lokasi', 'LOK-001');
  try {
    const lokSnap = await getDoc(lokRef);
    if (!lokSnap.exists()) {
      await setDoc(lokRef, {
        nama: DEFAULT_OFFICE.nama,
        alamat: DEFAULT_OFFICE.alamat,
        lat: DEFAULT_OFFICE.lat,
        lng: DEFAULT_OFFICE.lng,
        radiusMeter: DEFAULT_OFFICE.radiusMeter,
        aktif: true,
        updatedBy: adminUid,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'lokasi/LOK-001');
  }

  const jamRef = doc(db, 'jam_kerja', 'JAM-001');
  try {
    const jamSnap = await getDoc(jamRef);
    if (!jamSnap.exists()) {
      await setDoc(jamRef, {
        nama: DEFAULT_JAM_KERJA.nama,
        jamMasuk: DEFAULT_JAM_KERJA.jamMasuk,
        jamPulang: DEFAULT_JAM_KERJA.jamPulang,
        toleransiMenit: DEFAULT_JAM_KERJA.toleransiMenit,
        hariKerja: DEFAULT_JAM_KERJA.hariKerja,
        jadwalHarian: DEFAULT_WEEKLY_SCHEDULE,
        aktif: true,
        updatedBy: adminUid,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'jam_kerja/JAM-001');
  }
}

export async function fetchAppConfig(): Promise<{
  lokasi: LokasiKantor;
  jamKerja: JamKerjaConfig;
}> {
  let lokasi: LokasiKantor = { ...DEFAULT_OFFICE };
  let jamKerja: JamKerjaConfig = { ...DEFAULT_JAM_KERJA };

  try {
    const lokSnap = await getDoc(doc(db, 'lokasi', 'LOK-001'));
    if (lokSnap.exists()) {
      lokasi = { id: lokSnap.id, ...(lokSnap.data() as Omit<LokasiKantor, 'id'>) };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'lokasi/LOK-001');
  }

  try {
    const jamSnap = await getDoc(doc(db, 'jam_kerja', 'JAM-001'));
    if (jamSnap.exists()) {
      jamKerja = { id: jamSnap.id, ...(jamSnap.data() as Omit<JamKerjaConfig, 'id'>) };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'jam_kerja/JAM-001');
  }

  return { lokasi, jamKerja };
}

export async function fetchTodayStatus(
  uid: string,
  dayKey: string
): Promise<{ masuk: AbsensiRecord | null; pulang: AbsensiRecord | null }> {
  const masukId = `${uid}_${dayKey}_masuk`;
  const pulangId = `${uid}_${dayKey}_pulang`;

  let masuk: AbsensiRecord | null = null;
  let pulang: AbsensiRecord | null = null;

  try {
    const masukSnap = await getDoc(doc(db, 'absensi', masukId));
    if (masukSnap.exists()) {
      masuk = { id: masukSnap.id, ...(masukSnap.data() as Omit<AbsensiRecord, 'id'>) };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `absensi/${masukId}`);
  }

  try {
    const pulangSnap = await getDoc(doc(db, 'absensi', pulangId));
    if (pulangSnap.exists()) {
      pulang = { id: pulangSnap.id, ...(pulangSnap.data() as Omit<AbsensiRecord, 'id'>) };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `absensi/${pulangId}`);
  }

  return { masuk, pulang };
}

export interface SubmitAbsensiParams {
  profile: UserProfile;
  type: PresensiType;
  dayKey: string;
  waktuWita: string;
  lokasiId: string;
  lat: number;
  lng: number;
  accuracy: number;
  jarakMeter: number;
  dalamRadius: boolean;
  statusKedisiplinan: string;
  deviceModel: string;
  androidVersion: string;
  devOptions: boolean;
  mockDetected: boolean;
  fotoDataUrl: string;
}

export async function submitAbsensiAtomic(params: SubmitAbsensiParams): Promise<AbsensiRecord> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Sesi login tidak ditemukan. Silakan masuk kembali.');
  }
  if (params.profile.role !== 'Pegawai' && params.profile.role !== 'Pengurus') {
    throw new Error('Presensi masuk/pulang hanya untuk role Pegawai dan Pengurus.');
  }
  if (params.fotoDataUrl.length < 20 || params.fotoDataUrl.length > BLUEPRINT_LIMITS.FOTO_DATAURL_MAX) {
    throw new Error('Ukuran foto selfie melebihi batas penyimpanan (maks 32KB). Silakan ambil ulang foto.');
  }

  const absensiId = `${params.profile.uid}_${params.dayKey}_${params.type}`;
  const logId = generateLogId('LOG');

  const absensiPayload = {
    uid: params.profile.uid,
    nama: sanitizeStr(params.profile.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Pegawai KSA'),
    nip: sanitizeStr(params.profile.nip, BLUEPRINT_LIMITS.NIP_MAX, '-'),
    role: params.profile.role,
    dayKey: params.dayKey,
    timestampServer: serverTimestamp(),
    waktuWita: sanitizeStr(params.waktuWita, 40),
    lokasiId: sanitizeId(params.lokasiId, 'LOK-001'),
    type: params.type,
    lat: Number(params.lat.toFixed(7)),
    lng: Number(params.lng.toFixed(7)),
    accuracy: Math.min(200, Math.max(0, Math.round(params.accuracy))),
    jarakMeter: Math.max(0, Math.round(params.jarakMeter)),
    dalamRadius: Boolean(params.dalamRadius),
    statusKedisiplinan: sanitizeStr(params.statusKedisiplinan, BLUEPRINT_LIMITS.STATUS_MAX, 'Tepat Waktu'),
    deviceModel: sanitizeStr(params.deviceModel, BLUEPRINT_LIMITS.DEVICE_MODEL_MAX, 'PWA Browser'),
    androidVersion: sanitizeStr(params.androidVersion, BLUEPRINT_LIMITS.ANDROID_VER_MAX, 'Web'),
    appVersion: APP_VERSION,
    mockDetected: Boolean(params.mockDetected),
    devOptions: Boolean(params.devOptions),
    hasPhoto: true,
  };

  const fotoPayload = {
    uid: params.profile.uid,
    role: params.profile.role,
    fotoDataUrl: params.fotoDataUrl,
    createdAt: serverTimestamp(),
  };

  const auditPayload = {
    aktorUid: params.profile.uid,
    aktorNama: sanitizeStr(params.profile.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Pegawai KSA'),
    aksi: params.type === 'masuk' ? 'PRESENSI_MASUK' : 'PRESENSI_PULANG',
    target: absensiId,
    detail: sanitizeStr(
      `Presensi ${params.type.toUpperCase()} (${params.statusKedisiplinan}) jarak ${absensiPayload.jarakMeter}m akurasi ±${absensiPayload.accuracy}m`,
      BLUEPRINT_LIMITS.AUDIT_DETAIL_MAX
    ),
    timestamp: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'absensi', absensiId), absensiPayload);
  batch.set(doc(db, 'absensi_fotos', absensiId), fotoPayload);
  batch.set(doc(db, 'audit_logs', logId), auditPayload);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `absensi/${absensiId}`);
  }

  return {
    id: absensiId,
    uid: absensiPayload.uid,
    nama: absensiPayload.nama,
    nip: absensiPayload.nip,
    role: absensiPayload.role,
    dayKey: absensiPayload.dayKey,
    waktuWita: absensiPayload.waktuWita,
    lokasiId: absensiPayload.lokasiId,
    type: absensiPayload.type,
    lat: absensiPayload.lat,
    lng: absensiPayload.lng,
    accuracy: absensiPayload.accuracy,
    jarakMeter: absensiPayload.jarakMeter,
    dalamRadius: absensiPayload.dalamRadius,
    statusKedisiplinan: absensiPayload.statusKedisiplinan,
    deviceModel: absensiPayload.deviceModel,
    androidVersion: absensiPayload.androidVersion,
    appVersion: absensiPayload.appVersion,
    mockDetected: absensiPayload.mockDetected,
    devOptions: absensiPayload.devOptions,
    hasPhoto: true,
  };
}

export async function fetchMyHistory(uid: string, maxRows = 60): Promise<AbsensiRecord[]> {
  try {
    const q = query(collection(db, 'absensi'), where('uid', '==', uid), limit(maxRows));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AbsensiRecord, 'id'>),
    }));
    items.sort((a, b) => (b.waktuWita || '').localeCompare(a.waktuWita || ''));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'absensi');
  }
}

export async function fetchMonitoringRecords(
  viewerRole: UserRole,
  maxRows = 200
): Promise<AbsensiRecord[]> {
  try {
    const q =
      viewerRole === 'Pengurus'
        ? query(collection(db, 'absensi'), where('role', '==', 'Pegawai'), limit(maxRows))
        : query(collection(db, 'absensi'), orderBy('timestampServer', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AbsensiRecord, 'id'>),
    }));
    items.sort((a, b) => (b.waktuWita || '').localeCompare(a.waktuWita || ''));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'absensi');
  }
}

export async function fetchAbsensiFoto(absensiId: string): Promise<string | null> {
  try {
    const snap = await getDoc(doc(db, 'absensi_fotos', absensiId));
    if (!snap.exists()) return null;
    const data = snap.data() as { fotoDataUrl?: string };
    return data.fotoDataUrl || null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `absensi_fotos/${absensiId}`);
  }
}

export async function fetchAllUsers(viewerRole: UserRole): Promise<CombinedUserRow[]> {
  let profiles: UserProfile[] = [];
  try {
    const q =
      viewerRole === 'Pengurus'
        ? query(collection(db, 'users'), where('role', '==', 'Pegawai'), limit(200))
        : query(collection(db, 'users'), limit(200));
    const snap = await getDocs(q);
    profiles = snap.docs.map((d) => d.data() as UserProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }

  const privateMap = new Map<string, UserPrivateInfo>();
  if (viewerRole === 'Admin') {
    try {
      const privSnap = await getDocs(query(collection(db, 'users_private'), limit(200)));
      for (const d of privSnap.docs) {
        const info = d.data() as UserPrivateInfo;
        privateMap.set(info.uid, info);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'users_private');
    }
  }

  return profiles
    .map((p) => {
      const priv = privateMap.get(p.uid);
      return {
        ...p,
        email: priv?.email,
        noHp: priv?.noHp,
      };
    })
    .sort((a, b) => a.nama.localeCompare(b.nama));
}

export async function fetchUserInvites(): Promise<UserInvite[]> {
  try {
    const snap = await getDocs(query(collection(db, 'user_invites'), limit(200)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<UserInvite, 'id'>) }))
      .sort((a, b) => a.nama.localeCompare(b.nama));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'user_invites');
  }
}

export async function createUserInvite(
  admin: UserProfile,
  payload: {
    email: string;
    nama: string;
    role: UserRole;
    nip: string;
    jabatan: string;
    jabatanKode?: string;
    tglMasuk?: string;
    statusKepegawaian?: 'tetap' | 'kontrak' | 'magang' | 'pengurus' | 'pengawas';
    unit?: string;
    noHp: string;
    lokasiId: string;
  }
): Promise<UserInvite> {
  const normalizedEmail = sanitizeStr(payload.email.toLowerCase(), BLUEPRINT_LIMITS.EMAIL_MAX);
  const inviteId = `INV_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const inviteDoc: Record<string, unknown> = {
    email: normalizedEmail,
    nama: sanitizeStr(payload.nama, BLUEPRINT_LIMITS.NAMA_MAX),
    role: payload.role,
    nip: sanitizeStr(payload.nip, BLUEPRINT_LIMITS.NIP_MAX, '-'),
    jabatan: sanitizeStr(payload.jabatan, BLUEPRINT_LIMITS.JABATAN_MAX, '-'),
    noHp: sanitizeStr(payload.noHp, BLUEPRINT_LIMITS.NO_HP_MAX, '-'),
    lokasiId: sanitizeId(payload.lokasiId, 'LOK-001'),
    aktif: true,
    createdBy: admin.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (payload.jabatanKode && /^[a-z0-9_]+$/.test(payload.jabatanKode)) {
    inviteDoc.jabatanKode = payload.jabatanKode.slice(0, 40);
  }
  if (payload.tglMasuk && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(payload.tglMasuk)) {
    inviteDoc.tglMasuk = payload.tglMasuk;
  }
  if (payload.statusKepegawaian) {
    inviteDoc.statusKepegawaian = payload.statusKepegawaian;
  }
  if (payload.unit) {
    inviteDoc.unit = sanitizeStr(payload.unit, 80, 'Kantor Pusat');
  }

  try {
    await setDoc(doc(db, 'user_invites', inviteId), inviteDoc);
    await writeAuditLog(admin, 'TAMBAH_UNDANGAN_USER', inviteId, `Undangan ${payload.role} untuk ${normalizedEmail}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `user_invites/${inviteId}`);
  }

  return {
    id: inviteId,
    email: inviteDoc.email as string,
    nama: inviteDoc.nama as string,
    role: payload.role,
    nip: inviteDoc.nip as string,
    jabatan: inviteDoc.jabatan as string,
    jabatanKode: payload.jabatanKode,
    tglMasuk: payload.tglMasuk,
    statusKepegawaian: payload.statusKepegawaian,
    unit: payload.unit,
    noHp: inviteDoc.noHp as string,
    lokasiId: inviteDoc.lokasiId as string,
    aktif: true,
    createdBy: admin.uid,
  };
}

export async function deleteUserInvite(admin: UserProfile, inviteId: string, email: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'user_invites', inviteId));
    await writeAuditLog(admin, 'HAPUS_UNDANGAN_USER', inviteId, `Hapus undangan ${email}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `user_invites/${inviteId}`);
  }
}

export async function createUsernameUserByAdmin(
  admin: UserProfile,
  payload: {
    username: string;
    password: string;
    nama: string;
    role: UserRole;
    nip: string;
    jabatan: string;
    jabatanKode?: string;
    tglMasuk?: string;
    statusKepegawaian?: 'tetap' | 'kontrak' | 'magang' | 'pengurus' | 'pengawas';
    unit?: string;
    lokasiId: string;
    recoveryEmail?: string;
    whatsappNumber?: string;
  }
): Promise<CombinedUserRow> {
  const cleanUsername = normalizeUsername(payload.username);
  if (!isValidUsername(cleanUsername)) {
    throw new Error('Username harus 3–30 karakter (huruf kecil, angka, titik, underscore, atau strip).');
  }

  // Cek ketersediaan username lebih dulu sebelum membuat akun di Firebase Auth
  try {
    const existingUsernameSnap = await getDoc(doc(db, 'usernames', cleanUsername));
    if (existingUsernameSnap.exists()) {
      throw new Error(`Username "${cleanUsername}" sudah digunakan pegawai lain.`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('sudah digunakan')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `usernames/${cleanUsername}`);
  }

  const cleanRecovery = (payload.recoveryEmail ?? '').trim().toLowerCase();
  if (cleanRecovery && !isValidRecoveryEmail(cleanRecovery)) {
    throw new Error('Format Email Pemulihan tidak valid.');
  }

  const rawWa = (payload.whatsappNumber ?? '').trim();
  const normalizedWa = rawWa ? normalizeWhatsAppNumber(rawWa) : '';
  if (rawWa && !isValidWhatsAppNumber(normalizedWa)) {
    throw new Error('Nomor WhatsApp harus format Indonesia yang valid (contoh: 0821... atau 628...).');
  }

  const { uid: newUid, internalEmail } = await createUsernameAccountByAdmin(
    cleanUsername,
    payload.password
  );

  const safeNama = sanitizeStr(payload.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Pegawai KSA');
  const safeNip = sanitizeStr(payload.nip, BLUEPRINT_LIMITS.NIP_MAX, `KSA-${newUid.slice(0, 6).toUpperCase()}`);
  const safeJabatan = sanitizeStr(payload.jabatan, BLUEPRINT_LIMITS.JABATAN_MAX, 'Staf Koperasi');
  const safeLokasi = sanitizeId(payload.lokasiId, 'LOK-001');

  const userPayload: Record<string, unknown> = {
    uid: newUid,
    nama: safeNama.length >= 2 ? safeNama : 'Pegawai KSA',
    role: payload.role,
    nip: safeNip,
    jabatan: safeJabatan,
    unit: sanitizeStr(payload.unit || 'Kantor Pusat', 80, 'Kantor Pusat'),
    lokasiId: safeLokasi,
    aktif: true,
    username: cleanUsername,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (payload.jabatanKode && /^[a-z0-9_]+$/.test(payload.jabatanKode)) {
    userPayload.jabatanKode = payload.jabatanKode.slice(0, 40);
  }
  if (payload.tglMasuk && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(payload.tglMasuk)) {
    userPayload.tglMasuk = payload.tglMasuk;
  }
  if (payload.statusKepegawaian) {
    userPayload.statusKepegawaian = payload.statusKepegawaian;
  }
  if (cleanRecovery) {
    userPayload.recoveryEmail = cleanRecovery;
  }
  if (normalizedWa) {
    userPayload.whatsappNumber = normalizedWa;
  }

  const privatePayload = {
    uid: newUid,
    email: internalEmail,
    noHp: normalizedWa || '-',
    updatedAt: serverTimestamp(),
  };

  const usernameMappingPayload = {
    uid: newUid,
    createdBy: admin.uid,
    createdAt: serverTimestamp(),
  };

  const logId = generateLogId('ADM');
  const auditPayload = {
    aktorUid: admin.uid,
    aktorNama: sanitizeStr(admin.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Admin'),
    aksi: 'BUAT_AKUN_USERNAME',
    target: newUid,
    detail: sanitizeStr(
      `Buat akun @${cleanUsername} (${safeNama}, ${payload.role})`,
      BLUEPRINT_LIMITS.AUDIT_DETAIL_MAX
    ),
    timestamp: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'users', newUid), userPayload);
  batch.set(doc(db, 'users_private', newUid), privatePayload);
  batch.set(doc(db, 'usernames', cleanUsername), usernameMappingPayload);
  batch.set(doc(db, 'audit_logs', logId), auditPayload);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${newUid}`);
  }

  return {
    uid: newUid,
    nama: userPayload.nama as string,
    role: payload.role,
    nip: safeNip,
    jabatan: safeJabatan,
    jabatanKode: payload.jabatanKode,
    tglMasuk: payload.tglMasuk,
    statusKepegawaian: payload.statusKepegawaian,
    unit: userPayload.unit as string,
    lokasiId: safeLokasi,
    aktif: true,
    username: cleanUsername,
    recoveryEmail: cleanRecovery || undefined,
    whatsappNumber: normalizedWa || undefined,
    email: internalEmail,
    noHp: normalizedWa || '-',
  };
}

export async function updateUserByAdmin(
  admin: UserProfile,
  targetUid: string,
  updates: {
    nama: string;
    role: UserRole;
    nip: string;
    jabatan: string;
    jabatanKode?: string;
    tglMasuk?: string;
    statusKepegawaian?: 'tetap' | 'kontrak' | 'magang' | 'pengurus' | 'pengawas';
    unit?: string;
    lokasiId: string;
    aktif: boolean;
    noHp?: string;
    email?: string;
    recoveryEmail?: string;
    whatsappNumber?: string;
  }
): Promise<void> {
  try {
    const updatePayload: Record<string, unknown> = {
      nama: sanitizeStr(updates.nama, BLUEPRINT_LIMITS.NAMA_MAX),
      role: updates.role,
      nip: sanitizeStr(updates.nip, BLUEPRINT_LIMITS.NIP_MAX, '-'),
      jabatan: sanitizeStr(updates.jabatan, BLUEPRINT_LIMITS.JABATAN_MAX, '-'),
      lokasiId: sanitizeId(updates.lokasiId, 'LOK-001'),
      aktif: Boolean(updates.aktif),
      updatedAt: serverTimestamp(),
    };

    if (updates.jabatanKode && /^[a-z0-9_]+$/.test(updates.jabatanKode)) {
      updatePayload.jabatanKode = updates.jabatanKode.slice(0, 40);
    }
    if (updates.tglMasuk && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(updates.tglMasuk)) {
      updatePayload.tglMasuk = updates.tglMasuk;
    }
    if (updates.statusKepegawaian) {
      updatePayload.statusKepegawaian = updates.statusKepegawaian;
    }
    if (updates.unit !== undefined) {
      updatePayload.unit = sanitizeStr(updates.unit, 80, 'Kantor Pusat');
    }
    const cleanRecovery = (updates.recoveryEmail ?? '').trim().toLowerCase();
    if (cleanRecovery && isValidRecoveryEmail(cleanRecovery)) {
      updatePayload.recoveryEmail = cleanRecovery;
    }
    const cleanWa = updates.whatsappNumber ? normalizeWhatsAppNumber(updates.whatsappNumber) : '';
    if (cleanWa && isValidWhatsAppNumber(cleanWa)) {
      updatePayload.whatsappNumber = cleanWa;
    }

    await updateDoc(doc(db, 'users', targetUid), updatePayload);

    if (updates.noHp !== undefined && updates.email) {
      await updateDoc(doc(db, 'users_private', targetUid), {
        email: sanitizeStr(updates.email, BLUEPRINT_LIMITS.EMAIL_MAX),
        noHp: sanitizeStr(cleanWa || updates.noHp, BLUEPRINT_LIMITS.NO_HP_MAX, '-'),
        updatedAt: serverTimestamp(),
      });
    }

    await writeAuditLog(
      admin,
      'UPDATE_USER',
      targetUid,
      `Perbarui data ${updates.nama} (${updates.role}/${updates.jabatanKode || '-'}, aktif=${updates.aktif})`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUid}`);
  }
}

export async function updateOwnContactRecovery(
  uid: string,
  payload: { recoveryEmail: string; whatsappNumber: string; nama?: string }
): Promise<{ recoveryEmail: string; whatsappNumber: string }> {
  const cleanEmail = payload.recoveryEmail.trim().toLowerCase();
  if (!isValidRecoveryEmail(cleanEmail)) {
    throw new Error('Masukkan alamat email pemulihan aktif yang valid (bukan @ksa.internal).');
  }
  const normalizedWa = normalizeWhatsAppNumber(payload.whatsappNumber);
  if (!isValidWhatsAppNumber(normalizedWa)) {
    throw new Error('Nomor WhatsApp tidak valid. Gunakan format Indonesia, misalnya 0821... atau 628....');
  }

  const userUpdate: Record<string, unknown> = {
    recoveryEmail: cleanEmail,
    whatsappNumber: normalizedWa,
    updatedAt: serverTimestamp(),
  };
  if (payload.nama && payload.nama.trim().length >= 2) {
    userUpdate.nama = sanitizeStr(payload.nama, BLUEPRINT_LIMITS.NAMA_MAX);
  }

  try {
    await updateDoc(doc(db, 'users', uid), userUpdate);
    await updateDoc(doc(db, 'users_private', uid), {
      noHp: normalizedWa,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }

  return {
    recoveryEmail: cleanEmail,
    whatsappNumber: normalizedWa,
  };
}

export async function updateOwnProfile(
  uid: string,
  updates: { nama: string; noHp: string; recoveryEmail?: string; whatsappNumber?: string }
): Promise<{ recoveryEmail?: string; whatsappNumber?: string }> {
  const userUpdate: Record<string, unknown> = {
    nama: sanitizeStr(updates.nama, BLUEPRINT_LIMITS.NAMA_MAX),
    updatedAt: serverTimestamp(),
  };

  let savedRecovery: string | undefined;
  if (updates.recoveryEmail !== undefined && updates.recoveryEmail.trim() !== '') {
    const cleanEmail = updates.recoveryEmail.trim().toLowerCase();
    if (!isValidRecoveryEmail(cleanEmail)) {
      throw new Error('Masukkan alamat email pemulihan yang valid (bukan @ksa.internal).');
    }
    userUpdate.recoveryEmail = cleanEmail;
    savedRecovery = cleanEmail;
  }

  let savedWa: string | undefined;
  const waCandidate = updates.whatsappNumber ?? updates.noHp;
  if (waCandidate && waCandidate.trim() !== '' && waCandidate.trim() !== '-') {
    const normalizedWa = normalizeWhatsAppNumber(waCandidate);
    if (!isValidWhatsAppNumber(normalizedWa)) {
      throw new Error('Nomor WhatsApp tidak valid. Gunakan format 628... atau 08....');
    }
    userUpdate.whatsappNumber = normalizedWa;
    savedWa = normalizedWa;
  }

  try {
    await updateDoc(doc(db, 'users', uid), userUpdate);
    await updateDoc(doc(db, 'users_private', uid), {
      noHp: sanitizeStr(savedWa || updates.noHp, BLUEPRINT_LIMITS.NO_HP_MAX, '-'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }

  return {
    recoveryEmail: savedRecovery,
    whatsappNumber: savedWa,
  };
}

export async function saveLokasiKantor(
  admin: UserProfile,
  lokasi: { nama: string; alamat: string; lat: number; lng: number; radiusMeter: number }
): Promise<LokasiKantor> {
  const radiusMeter = Math.min(
    BLUEPRINT_LIMITS.RADIUS_MAX,
    Math.max(BLUEPRINT_LIMITS.RADIUS_MIN, Math.round(lokasi.radiusMeter))
  );
  const payload = {
    nama: sanitizeStr(lokasi.nama, BLUEPRINT_LIMITS.LOKASI_NAMA_MAX, DEFAULT_OFFICE.nama),
    alamat: sanitizeStr(lokasi.alamat, BLUEPRINT_LIMITS.LOKASI_ALAMAT_MAX, DEFAULT_OFFICE.alamat),
    lat: Number(lokasi.lat.toFixed(6)),
    lng: Number(lokasi.lng.toFixed(6)),
    radiusMeter,
    aktif: true,
    updatedBy: admin.uid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'lokasi', 'LOK-001'), payload, { merge: true });
    await writeAuditLog(
      admin,
      'UPDATE_LOKASI_KANTOR',
      'LOK-001',
      `Lokasi ${payload.nama} (${payload.lat}, ${payload.lng}) radius ${radiusMeter}m`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'lokasi/LOK-001');
  }

  return {
    id: 'LOK-001',
    nama: payload.nama,
    alamat: payload.alamat,
    lat: payload.lat,
    lng: payload.lng,
    radiusMeter: payload.radiusMeter,
    aktif: true,
    updatedBy: admin.uid,
  };
}

export async function saveJamKerja(
  admin: UserProfile,
  jam: {
    nama: string;
    jamMasuk: string;
    jamPulang: string;
    toleransiMenit: number;
    hariKerja: string;
    jadwalHarian?: WeeklyScheduleMap;
  }
): Promise<JamKerjaConfig> {
  const fallbackTol = Math.min(
    BLUEPRINT_LIMITS.TOLERANSI_MAX,
    Math.max(BLUEPRINT_LIMITS.TOLERANSI_MIN, Math.round(jam.toleransiMenit))
  );
  const fallbackMasuk = BLUEPRINT_LIMITS.TIME_PATTERN.test(jam.jamMasuk) ? jam.jamMasuk : '08:00';
  const fallbackPulang = BLUEPRINT_LIMITS.TIME_PATTERN.test(jam.jamPulang) ? jam.jamPulang : '17:00';

  const cleanWeekly: WeeklyScheduleMap = jam.jadwalHarian
    ? buildWeeklyScheduleFromJamKerja({
        jamMasuk: fallbackMasuk,
        jamPulang: fallbackPulang,
        toleransiMenit: fallbackTol,
        hariKerja: jam.hariKerja,
        jadwalHarian: jam.jadwalHarian,
      })
    : buildWeeklyScheduleFromJamKerja({
        jamMasuk: fallbackMasuk,
        jamPulang: fallbackPulang,
        toleransiMenit: fallbackTol,
        hariKerja: jam.hariKerja,
      });

  const firstActiveDay = DAY_KEYS_INDO.map((k) => cleanWeekly[k]).find((d) => d.aktif);
  const jamMasuk = firstActiveDay?.jamMasuk || fallbackMasuk;
  const jamPulang = firstActiveDay?.jamPulang || fallbackPulang;
  const toleransiMenit = firstActiveDay ? firstActiveDay.toleransiMenit : fallbackTol;
  const hariKerjaLabel = jam.jadwalHarian
    ? summarizeWeeklyScheduleLabel(cleanWeekly)
    : sanitizeStr(jam.hariKerja, BLUEPRINT_LIMITS.HARI_KERJA_MAX, DEFAULT_JAM_KERJA.hariKerja);

  const payload = {
    nama: sanitizeStr(jam.nama, 80, DEFAULT_JAM_KERJA.nama),
    jamMasuk,
    jamPulang,
    toleransiMenit,
    hariKerja: sanitizeStr(hariKerjaLabel, BLUEPRINT_LIMITS.HARI_KERJA_MAX, DEFAULT_JAM_KERJA.hariKerja),
    jadwalHarian: cleanWeekly,
    aktif: true,
    updatedBy: admin.uid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'jam_kerja', 'JAM-001'), payload, { merge: true });
    await writeAuditLog(
      admin,
      'UPDATE_JAM_KERJA',
      'JAM-001',
      `Jadwal ${payload.hariKerja} (masuk default ${jamMasuk}, pulang ${jamPulang}, toleransi ${toleransiMenit} mnt)`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'jam_kerja/JAM-001');
  }

  return {
    id: 'JAM-001',
    nama: payload.nama,
    jamMasuk: payload.jamMasuk,
    jamPulang: payload.jamPulang,
    toleransiMenit: payload.toleransiMenit,
    hariKerja: payload.hariKerja,
    jadwalHarian: cleanWeekly,
    aktif: true,
    updatedBy: admin.uid,
  };
}

export async function fetchEmployeeScheduleExceptions(
  maxRows = 300
): Promise<EmployeeScheduleExceptionDoc[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'employeeScheduleExceptions'), limit(maxRows))
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<EmployeeScheduleExceptionDoc, 'id'>) }))
      .sort((a, b) => {
        const cmpDate = b.tanggalMulai.localeCompare(a.tanggalMulai);
        if (cmpDate !== 0) return cmpDate;
        return a.nama.localeCompare(b.nama);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'employeeScheduleExceptions');
  }
}

export async function fetchMyScheduleExceptions(
  uid: string,
  maxRows = 100
): Promise<EmployeeScheduleExceptionDoc[]> {
  try {
    const q = query(
      collection(db, 'employeeScheduleExceptions'),
      where('uid', '==', uid),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<EmployeeScheduleExceptionDoc, 'id'>) }))
      .sort((a, b) => b.tanggalMulai.localeCompare(a.tanggalMulai));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'employeeScheduleExceptions');
  }
}

export async function saveEmployeeScheduleException(
  admin: UserProfile,
  input: {
    id?: string;
    uid: string;
    nama: string;
    nip: string;
    judul: string;
    alasan?: string;
    tipeCakupan?: ScheduleExceptionScope;
    tanggalMulai: string;
    tanggalSelesai: string;
    hariKhusus?: DayKeyIndo[];
    statusHari: 'kerja' | 'libur';
    jamMasuk?: string;
    jamPulang?: string;
    toleransiMenit?: number;
    lemburDiizinkan?: boolean;
    jamMulaiLembur?: string;
    maksJamLemburHarian?: number;
    kategoriHariLembur?: 'auto' | 'hari_kerja' | 'hari_libur';
    tarifLemburKhusus?: number;
    pengaliLemburKhusus?: number;
    aktif: boolean;
  }
): Promise<EmployeeScheduleExceptionDoc> {
  if (admin.role !== 'Admin') {
    throw new Error('Hanya Admin yang dapat mengatur jadwal khusus pegawai.');
  }
  const cleanJudul = sanitizeStr(input.judul, 120);
  if (cleanJudul.length < 3) {
    throw new Error('Judul jadwal khusus minimal 3 karakter.');
  }
  const tglMulai = input.tanggalMulai.trim();
  const tipeCakupan: ScheduleExceptionScope = input.tipeCakupan || 'rentang_tanggal';
  const tglSelesai =
    tipeCakupan === 'tanggal_tertentu' ? tglMulai : input.tanggalSelesai.trim();

  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(tglMulai) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(tglSelesai)) {
    throw new Error('Format tanggal mulai dan selesai wajib YYYY-MM-DD.');
  }
  if (tglMulai > tglSelesai) {
    throw new Error('Tanggal mulai tidak boleh lebih besar dari tanggal selesai.');
  }

  const validHariKhusus = Array.from(
    new Set((input.hariKhusus || []).filter((h): h is DayKeyIndo => DAY_KEYS_INDO.includes(h)))
  );
  if (tipeCakupan === 'hari_tertentu' && validHariKhusus.length === 0) {
    throw new Error('Pilih minimal satu hari dalam sepekan untuk cakupan Hari Tertentu.');
  }

  const cleanJamMasuk = input.jamMasuk?.trim();
  const cleanJamPulang = input.jamPulang?.trim();
  if (cleanJamMasuk && !BLUEPRINT_LIMITS.TIME_PATTERN.test(cleanJamMasuk)) {
    throw new Error('Format jam masuk khusus wajib HH:mm.');
  }
  if (cleanJamPulang && !BLUEPRINT_LIMITS.TIME_PATTERN.test(cleanJamPulang)) {
    throw new Error('Format jam pulang khusus wajib HH:mm.');
  }
  const cleanJamMulaiLembur = input.jamMulaiLembur?.trim();
  if (cleanJamMulaiLembur && !BLUEPRINT_LIMITS.TIME_PATTERN.test(cleanJamMulaiLembur)) {
    throw new Error('Format jam mulai lembur khusus wajib HH:mm.');
  }

  const exceptionId = input.id ? sanitizeId(input.id) : generateLogId('EXC');
  const cleanAlasan = sanitizeStr(input.alasan, 300);
  const toleransiClean =
    typeof input.toleransiMenit === 'number' && !Number.isNaN(input.toleransiMenit)
      ? Math.min(120, Math.max(0, Math.round(input.toleransiMenit)))
      : undefined;
  const maksLemburClean =
    typeof input.maksJamLemburHarian === 'number' && !Number.isNaN(input.maksJamLemburHarian) && input.maksJamLemburHarian > 0
      ? Math.min(12, Math.max(0.5, Math.round(input.maksJamLemburHarian * 2) / 2))
      : undefined;
  const tarifKhususClean =
    typeof input.tarifLemburKhusus === 'number' && !Number.isNaN(input.tarifLemburKhusus) && input.tarifLemburKhusus >= 0
      ? Math.min(10000000, Math.round(input.tarifLemburKhusus))
      : undefined;
  const pengaliKhususClean =
    typeof input.pengaliLemburKhusus === 'number' && !Number.isNaN(input.pengaliLemburKhusus) && input.pengaliLemburKhusus >= 0.5
      ? Math.min(5, Math.round(input.pengaliLemburKhusus * 100) / 100)
      : undefined;

  const isUpdate = Boolean(input.id);

  if (isUpdate) {
    const updatePayload: Record<string, unknown> = {
      nama: sanitizeStr(input.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Pegawai KSA'),
      nip: sanitizeStr(input.nip, BLUEPRINT_LIMITS.NIP_MAX, '-'),
      judul: cleanJudul,
      alasan: cleanAlasan ? cleanAlasan : deleteField(),
      tipeCakupan,
      tanggalMulai: tglMulai,
      tanggalSelesai: tglSelesai,
      hariKhusus: validHariKhusus.length > 0 ? validHariKhusus : deleteField(),
      statusHari: input.statusHari,
      jamMasuk: cleanJamMasuk ? cleanJamMasuk : deleteField(),
      jamPulang: cleanJamPulang ? cleanJamPulang : deleteField(),
      toleransiMenit: toleransiClean !== undefined ? toleransiClean : deleteField(),
      lemburDiizinkan:
        typeof input.lemburDiizinkan === 'boolean' ? input.lemburDiizinkan : deleteField(),
      jamMulaiLembur: cleanJamMulaiLembur ? cleanJamMulaiLembur : deleteField(),
      maksJamLemburHarian: maksLemburClean !== undefined ? maksLemburClean : deleteField(),
      kategoriHariLembur: input.kategoriHariLembur || deleteField(),
      tarifLemburKhusus: tarifKhususClean !== undefined ? tarifKhususClean : deleteField(),
      pengaliLemburKhusus: pengaliKhususClean !== undefined ? pengaliKhususClean : deleteField(),
      aktif: Boolean(input.aktif),
      updatedBy: admin.uid,
      updatedAt: serverTimestamp(),
    };

    try {
      await updateDoc(doc(db, 'employeeScheduleExceptions', exceptionId), updatePayload);
      await writeAuditLog(
        admin,
        'UBAH_JADWAL_KHUSUS',
        exceptionId,
        `Perbarui jadwal khusus ${input.nama}: "${cleanJudul}" (${tglMulai}..${tglSelesai}, status=${input.statusHari})`
      );
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `employeeScheduleExceptions/${exceptionId}`
      );
    }
  } else {
    const createPayload: Record<string, unknown> = {
      uid: sanitizeId(input.uid),
      nama: sanitizeStr(input.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Pegawai KSA'),
      nip: sanitizeStr(input.nip, BLUEPRINT_LIMITS.NIP_MAX, '-'),
      judul: cleanJudul,
      tipeCakupan,
      tanggalMulai: tglMulai,
      tanggalSelesai: tglSelesai,
      statusHari: input.statusHari,
      aktif: Boolean(input.aktif),
      updatedBy: admin.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (cleanAlasan) createPayload.alasan = cleanAlasan;
    if (validHariKhusus.length > 0) createPayload.hariKhusus = validHariKhusus;
    if (cleanJamMasuk) createPayload.jamMasuk = cleanJamMasuk;
    if (cleanJamPulang) createPayload.jamPulang = cleanJamPulang;
    if (toleransiClean !== undefined) createPayload.toleransiMenit = toleransiClean;
    if (typeof input.lemburDiizinkan === 'boolean') {
      createPayload.lemburDiizinkan = input.lemburDiizinkan;
    }
    if (cleanJamMulaiLembur) createPayload.jamMulaiLembur = cleanJamMulaiLembur;
    if (maksLemburClean !== undefined) createPayload.maksJamLemburHarian = maksLemburClean;
    if (input.kategoriHariLembur) createPayload.kategoriHariLembur = input.kategoriHariLembur;
    if (tarifKhususClean !== undefined) createPayload.tarifLemburKhusus = tarifKhususClean;
    if (pengaliKhususClean !== undefined) createPayload.pengaliLemburKhusus = pengaliKhususClean;

    try {
      await setDoc(doc(db, 'employeeScheduleExceptions', exceptionId), createPayload);
      await writeAuditLog(
        admin,
        'TAMBAH_JADWAL_KHUSUS',
        exceptionId,
        `Tambah jadwal khusus ${input.nama}: "${cleanJudul}" (${tglMulai}..${tglSelesai}, status=${input.statusHari})`
      );
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.CREATE,
        `employeeScheduleExceptions/${exceptionId}`
      );
    }
  }

  return {
    id: exceptionId,
    uid: sanitizeId(input.uid),
    nama: sanitizeStr(input.nama, BLUEPRINT_LIMITS.NAMA_MAX, 'Pegawai KSA'),
    nip: sanitizeStr(input.nip, BLUEPRINT_LIMITS.NIP_MAX, '-'),
    judul: cleanJudul,
    alasan: cleanAlasan || undefined,
    tipeCakupan,
    tanggalMulai: tglMulai,
    tanggalSelesai: tglSelesai,
    hariKhusus: validHariKhusus.length > 0 ? validHariKhusus : undefined,
    statusHari: input.statusHari,
    jamMasuk: cleanJamMasuk || undefined,
    jamPulang: cleanJamPulang || undefined,
    toleransiMenit: toleransiClean,
    lemburDiizinkan: input.lemburDiizinkan,
    jamMulaiLembur: cleanJamMulaiLembur || undefined,
    maksJamLemburHarian: maksLemburClean,
    kategoriHariLembur: input.kategoriHariLembur,
    tarifLemburKhusus: tarifKhususClean,
    pengaliLemburKhusus: pengaliKhususClean,
    aktif: Boolean(input.aktif),
    updatedBy: admin.uid,
  };
}

export async function toggleEmployeeScheduleExceptionActive(
  admin: UserProfile,
  item: EmployeeScheduleExceptionDoc,
  nextAktif: boolean
): Promise<void> {
  if (admin.role !== 'Admin') throw new Error('Khusus Admin.');
  try {
    await updateDoc(doc(db, 'employeeScheduleExceptions', item.id), {
      aktif: nextAktif,
      updatedBy: admin.uid,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(
      admin,
      nextAktif ? 'AKTIFKAN_JADWAL_KHUSUS' : 'NONAKTIFKAN_JADWAL_KHUSUS',
      item.id,
      `Jadwal khusus ${item.nama} ("${item.judul}") -> aktif=${nextAktif}`
    );
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `employeeScheduleExceptions/${item.id}`
    );
  }
}

export async function deleteEmployeeScheduleException(
  admin: UserProfile,
  item: EmployeeScheduleExceptionDoc
): Promise<void> {
  if (admin.role !== 'Admin') throw new Error('Khusus Admin.');
  try {
    await deleteDoc(doc(db, 'employeeScheduleExceptions', item.id));
    await writeAuditLog(
      admin,
      'HAPUS_JADWAL_KHUSUS',
      item.id,
      `Hapus jadwal khusus ${item.nama} ("${item.judul}", ${item.tanggalMulai}..${item.tanggalSelesai})`
    );
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `employeeScheduleExceptions/${item.id}`
    );
  }
}

export async function fetchAuditLogs(maxRows = 50): Promise<AuditLog[]> {
  try {
    const q = query(collection(db, 'audit_logs'), orderBy('timestamp', 'desc'), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AuditLog, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'audit_logs');
  }
}

async function writeAuditLog(
  aktor: UserProfile,
  aksi: string,
  target: string,
  detail: string
): Promise<void> {
  const logId = generateLogId('ADM');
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
