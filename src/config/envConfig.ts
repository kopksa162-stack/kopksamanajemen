// Konfigurasi Lingkungan & Mode Backend KSA Presensi + Kepegawaian
// Semua nilai yang perlu diganti saat pindah Staging/Produksi ditandai "// GANTI DI SINI"

import prodFirebaseConfig from '../../firebase-applet-config.json';

export type EnvMode = 'prod' | 'staging';
export type BackendMode = 'rules' | 'functions';
export type SkStorageMode = 'drive_link' | 'storage';

// GANTI DI SINI: Pilih lingkungan aktif ('prod' atau 'staging')
export const ACTIVE_ENV = 'prod' as EnvMode;

// GANTI DI SINI: Pilih mode backend ('rules' untuk paket Spark gratis, 'functions' untuk paket Blaze)
export const BACKEND_MODE = 'rules' as BackendMode;

// GANTI DI SINI: Pilih penyimpanan berkas SK ('drive_link' untuk Spark gratis, 'storage' untuk Firebase Storage)
export const SK_STORAGE_MODE = 'drive_link' as SkStorageMode;

// GANTI DI SINI: Konfigurasi Proyek Firebase STAGING (Proyek Kedua untuk uji coba)
export const STAGING_FIREBASE_CONFIG = {
  projectId: 'GANTI-DENGAN-PROJECT-ID-STAGING',
  appId: 'GANTI-DENGAN-APP-ID-STAGING',
  apiKey: 'GANTI-DENGAN-API-KEY-STAGING',
  authDomain: 'GANTI-DENGAN-PROJECT-ID-STAGING.firebaseapp.com',
  firestoreDatabaseId: '(default)',
  storageBucket: 'GANTI-DENGAN-PROJECT-ID-STAGING.firebasestorage.app',
  messagingSenderId: 'GANTI-DENGAN-SENDER-ID-STAGING',
};

export const ACTIVE_FIREBASE_CONFIG =
  ACTIVE_ENV === 'staging' && !STAGING_FIREBASE_CONFIG.projectId.startsWith('GANTI-')
    ? STAGING_FIREBASE_CONFIG
    : prodFirebaseConfig;
