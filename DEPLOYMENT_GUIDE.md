# Panduan Deployment, Staging, & Go-Live — Sistem Presensi & Kepegawaian KSA (Tahap 2)

Dokumen ini memandu Administrator Koperasi Karya Sedana Artha (KSA) menerapkan aplikasi **PWA Presensi + Sistem Kepegawaian (Cuti, Lupa Absen, Lembur, Berkas SK, & Slip Gaji)** secara aman, bertahap, dan tetap berada pada paket **Firebase Spark (Gratis)** untuk skala ≤ 25 pengguna.

---

## 1. Informasi Lingkungan & Titik Konfigurasi (`// GANTI DI SINI`)

Semua pengaturan lingkungan dikumpulkan terpusat agar mudah dipindah antara proyek **Staging** (uji coba) dan **Produksi**:

1. **`src/config/envConfig.ts`**
   - `ACTIVE_ENV`: `'prod'` atau `'staging'` (`// GANTI DI SINI`).
   - `BACKEND_MODE`: `'rules'` (wajib untuk paket Spark gratis; menggunakan Firestore Security Rules & transaksi atomik tanpa Cloud Functions berbayar).
   - `SK_STORAGE_MODE`: `'drive_link'` (berkas PDF SK disimpan di Google Drive koperasi lalu tautannya dicatat di Firestore agar tidak memerlukan Firebase Storage berbayar).
   - `STAGING_FIREBASE_CONFIG`: isi konfigurasi proyek Firebase kedua saat menguji di lingkungan Staging (`// GANTI DI SINI`).
2. **`src/types.ts`**
   - `ORG_CONFIG`: identitas resmi KSA, badan hukum, alamat, telepon, email (`kopksa16@gmail.com`), admin bootstrap (`kopksa162@gmail.com`), dan zona waktu `Asia/Makassar` (WITA / UTC+8).
3. **`android/app/src/main/java/id/ksa/absensi/MainActivity.kt`**
   - `PWA_HOSTING_URL`: URL hosting produksi/staging GitHub Pages Anda (`// GANTI DI SINI`, default: `https://kopksa162-stack.github.io/ksa-presensi/`).
4. **`android/app/build.gradle.kts`**
   - `signingConfig` pada `buildTypes.release` (`// GANTI DI SINI` saat memakai keystore rilis internal koperasi).

### Info Proyek Produksi Saat Ini
- **Project ID**: `the-center-tdrm3`
- **Firestore Database ID**: `ai-studio-ksapresensigeofe-0f006735-5e4e-47f9-8880-4159560cb9a7`
- **Auth Provider**: Google Sign-In (`GoogleAuthProvider` + `signInWithPopup`)
- **Admin Utama (Bootstrapped)**: `kopksa162@gmail.com`

---

## 2. Panduan Membuat Proyek Firebase STAGING (Proyek Kedua)

Sangat disarankan menguji seluruh fitur baru di proyek **Staging** terlebih dahulu sebelum mengaktifkannya di data Produksi pegawai:

1. Buka [Firebase Console](https://console.firebase.google.com/) -> klik **Add project** (misal nama: `ksa-kepegawaian-staging`), pilih paket **Spark (Gratis)**.
2. Aktifkan **Authentication** -> **Sign-in method** -> aktifkan **Google** dan masukkan email dukungan.
3. Pada **Authentication → Settings → Authorized domains**, tambahkan `localhost` dan domain GitHub Pages Anda (mis. `kopksa162-stack.github.io`).
4. Buat database **Cloud Firestore** (pilih lokasi terdekat, mis. `asia-southeast2` Jakarta atau `asia-southeast1` Singapura).
5. Salin aturan dari file **`firestore.rules`** ke tab **Firestore Database → Rules → Publish**.
6. Buka **Project Settings → Your apps → Web app**, salin `apiKey`, `authDomain`, `projectId`, `appId`, `messagingSenderId`, lalu tempel ke `STAGING_FIREBASE_CONFIG` di `src/config/envConfig.ts` dan ubah `ACTIVE_ENV = 'staging'`.

---

## 3. Strategi Tetap Gratis (Spark Plan) untuk ≤ 25 Pegawai

1. **Tanpa Cloud Functions / Blaze Plan**: seluruh alur persetujuan multi-slot, mutasi saldo cuti, pembuatan catatan lupa absen, dan penerbitan batch slip gaji berjalan lewat **Firestore Security Rules** + `runTransaction()` atomik (`BACKEND_MODE = 'rules'`).
2. **Tanpa Firebase Storage Berbayar**:
   - Swafoto presensi dikompresi ke thumbnail ≤ 32 KB di `/absensi_fotos/{absensiId}` (hanya dimuat saat tombol audit foto ditekan).
   - Berkas PDF SK menggunakan Google Drive resmi koperasi (`SK_STORAGE_MODE = 'drive_link'`), bukan unggah biner ke Storage bucket.
3. **Hemat Kuota Harian**: seluruh kueri memakai `limit(...)` terukur dan `getDocs` satu kali per buka tab (bukan listener `onSnapshot` terus-menerus di seluruh koleksi).
   - Untuk detail kuota terkini, selalu rujuk halaman resmi [Firebase Pricing](https://firebase.google.com/pricing) bagian **Spark Plan**.

---

## 4. Urutan Langkah Go-Live Produksi (Aman & Aditif)

1. **Cadangkan Data Produksi**: sebelum mengubah apa pun, ekspor snapshot koleksi `users`, `lokasi`, `jam_kerja`, dan `absensi` dari Firebase Console atau unduh JSON Backup saat melakukan Dry-Run di panel Admin.
2. **Deploy `firestore.rules`**: pastikan seluruh aturan baru Tahap 2 sudah terpasang di proyek target dan lolos `npx eslint firestore.rules`.
3. **Build & Publish PWA**:
   ```bash
   npm run lint
   npm run build
   ```
   Unggah isi folder `dist/` ke branch `gh-pages` repositori `ksa-presensi`.
4. **Login Admin (`kopksa162@gmail.com`) -> Tab `Admin` → `Fondasi Data Kepegawaian`**:
   - Klik **Inisialisasi Config Default** (membuat `config/features`, `config/jabatan`, `config/approval`, `config/leavePolicy`, `config/payComponents`, `config/skTypes`). Saat inisialisasi awal, seluruh modul baru dalam posisi **MATI (`false`)** sehingga aplikasi presensi berjalan seperti biasa tanpa gangguan.
   - Klik **1. Simulasi (Dry-Run)** pada bagian **Skrip Migrasi Idempoten `users`** -> klik **2. Unduh Backup JSON** dan simpan file cadangan -> klik **3. Jalankan Migrasi** untuk melengkapi `jabatanKode`, `statusKepegawaian`, `tglMasuk`, dan `unit` tanpa mengubah field lama.
   - Lengkapi daftar hari libur nasional/adat Bali pada bagian **Hari Libur (`holidays`)** (bisa lewat form atau impor CSV).
5. **Aktifkan Modul Secara Bertahap via Feature Flags (`config/features`)**:
   - Centang modul yang sudah siap digunakan (`cuti`, `lupaAbsen`, `lembur`, `sk`, `slipGaji`), lalu klik **Simpan Feature Flags**.
6. **Build APK Android Wrapper (`/android`)**:
   - Buka folder `/android` di **Android Studio**, pastikan `PWA_HOSTING_URL` sudah benar, lakukan Gradle Sync, dan jalankan **Build APK(s)** / **Generate Signed App Bundle**.

---

## 5. Prosedur Rollback Cepat (Jika Terjadi Kendala)

- **Mematikan Modul Seketika Tanpa Deploy Ulang**: buka **Admin → Fondasi Data Kepegawaian → Feature Flags**, hapus centang modul bermasalah, lalu klik **Simpan Feature Flags** (atau ubah langsung di Firestore dokumen `config/features`).
- **Mengembalikan Field `users` Sebelum Migrasi**: unggah/gunakan kembali data JSON dari **Backup JSON** melalui tombol **Rollback** pada panel Skrip Migrasi di tab **Admin**.
- **Rollback Tampilan Web**: kembalikan commit sebelumnya pada branch `gh-pages` GitHub Pages.
