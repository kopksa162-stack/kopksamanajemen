import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  verifyBeforeUpdateEmail,
} from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import { ACTIVE_FIREBASE_CONFIG } from './config/envConfig';
import {
  isValidRecoveryEmail,
  isValidUsername,
  normalizeUsername,
  resolveAuthLoginEmail,
  usernameToInternalEmail,
} from './utils/authHelpers';

const app = initializeApp(ACTIVE_FIREBASE_CONFIG);

export const db = getFirestore(app, ACTIVE_FIREBASE_CONFIG.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = ACTIVE_FIREBASE_CONFIG.projectId;
export const FIRESTORE_DATABASE_ID = ACTIVE_FIREBASE_CONFIG.firestoreDatabaseId;
export const BOOTSTRAPPED_ADMIN_EMAIL = 'kopksa162@gmail.com';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<{ ok: boolean; offline: boolean; message?: string }> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true, offline: false };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { ok: false, offline: true, message: 'Koneksi ke server Firestore terputus atau konfigurasi belum siap.' };
    }
    // Permission denied or not-found means server IS reachable
    return { ok: true, offline: false };
  }
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signInWithUsernameOrEmail(identifier: string, password: string) {
  const authEmail = resolveAuthLoginEmail(identifier);
  if (!password || password.length < 6) {
    throw new Error('Password minimal 6 karakter.');
  }
  return signInWithEmailAndPassword(auth, authEmail, password);
}

/**
 * Membuat akun Firebase Auth baru (username@ksa.internal) menggunakan instance Firebase sekunder
 * agar sesi login Admin di aplikasi utama tidak terkeluar/logout otomatis.
 */
export async function createUsernameAccountByAdmin(
  username: string,
  password: string
): Promise<{ uid: string; username: string; internalEmail: string }> {
  const cleanUsername = normalizeUsername(username);
  if (!isValidUsername(cleanUsername)) {
    throw new Error('Username harus 3–30 karakter (huruf kecil, angka, titik, underscore, atau strip).');
  }
  if (!password || password.length < 6) {
    throw new Error('Password awal minimal 6 karakter.');
  }

  const internalEmail = usernameToInternalEmail(cleanUsername);
  const secondaryAppName = `admin-user-creator-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const secondaryApp = initializeApp(ACTIVE_FIREBASE_CONFIG, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const credential = await createUserWithEmailAndPassword(secondaryAuth, internalEmail, password);
    return {
      uid: credential.user.uid,
      username: cleanUsername,
      internalEmail,
    };
  } finally {
    await signOut(secondaryAuth).catch(() => {});
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export async function requestRecoveryEmailVerification(newRecoveryEmail: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sesi login tidak ditemukan. Silakan masuk kembali.');
  }
  const clean = newRecoveryEmail.trim().toLowerCase();
  if (!isValidRecoveryEmail(clean)) {
    throw new Error('Masukkan alamat email aktif yang valid (bukan domain @ksa.internal).');
  }
  await verifyBeforeUpdateEmail(user, clean);
}

export async function sendRecoveryPasswordReset(recoveryEmail: string): Promise<void> {
  const clean = recoveryEmail.trim().toLowerCase();
  if (!isValidRecoveryEmail(clean)) {
    throw new Error('Masukkan email pemulihan asli Anda yang valid (bukan username atau @ksa.internal).');
  }
  await sendPasswordResetEmail(auth, clean);
}

export async function signOutUser() {
  return signOut(auth);
}
