# Panduan Penggunaan Sistem Presensi & Kepegawaian KSA (Tahap 2)

Panduan ini disusun untuk seluruh pengguna **Koperasi Karya Sedana Artha (KSA)**: **Pegawai**, **Pengurus**, **Dewan Pengawas**, dan **Administrator**.

---

## A. Panduan Pegawai & Pengurus (Harian)

1. **Masuk Aplikasi**: buka **KSA Presensi** (PWA Browser atau APK Android), lalu tekan **Masuk dengan Akun Google**.
2. **Presensi Masuk & Pulang (Menu `Presensi`)**:
   - Pastikan GPS aktif dan Anda berada di dalam radius kantor (default `50 m`). Pada APK Android, Opsi Pengembang (*Developer Options*) dan aplikasi *Fake GPS* wajib nonaktif.
   - Jika pada hari tersebut Anda memiliki **Cuti yang disetujui**, aplikasi menampilkan pengingat di layar Presensi.
   - Ambil swafoto langsung (kamera *live*, watermark nama, NIP, waktu WITA, dan GPS otomatis tertempel) lalu kirim.
3. **Riwayat Kehadiran (Menu `Riwayat`)**: lihat catatan presensi harian beserta penanda khusus untuk presensi hasil koreksi **Lupa Absen** dan status **Cuti Disetujui**.
4. **Pengajuan Cuti & Saldo (Menu `Cuti`)**:
   - Lihat kartu **Sisa Cuti** pada siklus aktif. Hak Cuti Tahunan (default 12 hari kerja) aktif setelah masa kerja minimal 12 bulan sejak `tglMasuk`; jenis cuti lain (Sakit, Alasan Penting, Dinas Luar) tetap bisa diajukan sesuai kebijakan.
   - Pilih tanggal mulai & selesai (mendukung **Setengah Hari** 0,5 hk) dan sistem otomatis mengecualikan hari non-kerja serta daftar **Hari Libur (`holidays`)**.
   - Setelah berstatus **Disetujui**, tekan **Cetak Surat Cuti (PDF)** untuk mengunduh surat resmi berkop KSA.
5. **Pengajuan Lupa Absen (Menu `Lupa Absen`)**:
   - Digunakan bila lupa menekan Masuk/Pulang (maksimal batas hari ke belakang & kuota bulanan sesuai kebijakan koperasi).
   - Setelah disetujui Sekretaris, sistem membuat catatan presensi bertanda **`sumber: lupa_absen`** tanpa menghapus/mengubah catatan selfie asli.
6. **Pengajuan Lembur (Menu `Lembur`)**:
   - Isi tanggal, jam mulai, jam selesai, dan uraian pekerjaan. Sistem menghitung otomatis durasi jam, kategori hari kerja/libur, dan estimasi upah lembur sesuai `config/payComponents`.
7. **Berkas SK (Menu `SK`)**:
   - Buka daftar Surat Keputusan yang ditujukan kepada Anda, ketuk tautan PDF Google Drive untuk membaca, lalu tekan **Tandai Sudah Dibaca** sebagai konfirmasi penerimaan resmi.
8. **Slip Gaji Saya (Menu `Slip Gaji`)**:
   - Slip gaji bulanan muncul setelah batch penggajian disetujui pejabat berwenang (`status: terbit`). Tekan **Unduh Slip Gaji Resmi (PDF)** untuk menyimpan slip gaji berkop KSA.

---

## B. Panduan Pejabat Penyetuju & Penerbit (`Pengurus`)

1. **Kotak Persetujuan Terpadu (Menu `Persetujuan`)**:
   - Menampilkan badge jumlah tugas menunggu untuk modul **Cuti**, **Lupa Absen**, **Lembur**, dan **Slip Gaji** sesuai jabatan Anda (`ketua`, `wakil_ketua`, `sekretaris_1`, `sekretaris_2`, `bendahara`, atau `ketua_pengawas`).
   - Aturan sistem yang berlaku otomatis: tidak bisa menyetujui pengajuan milik sendiri, persetujuan 2 slot wajib diisi **2 orang berbeda**, dan **Penolakan wajib disertai alasan**.
   - Jika pengajuan melewati batas eskalasi (default 3 hari kerja), tombol **Kirim Pengingat Eskalasi** mengirim notifikasi ke pejabat/pengganti (tanpa persetujuan otomatis).
2. **Delegasi Wewenang (Menu `Persetujuan` → Panel `Delegasi`)**:
   - **Ketua Pengurus** (atau Admin) dapat menunjuk delegasi aktif berjangka tanggal (dibutuhkan pada **Mode B Ketat** seperti modul **Lembur** dan **Slip Gaji**).
3. **Manajemen Berkas SK (Menu `SK` — Khusus `Ketua Pengurus` & `Admin`)**:
   - Terbitkan SK baru dengan menempelkan tautan PDF Google Drive koperasi, atur penanda **Sensitif** (mis. SK gaji/sanksi/pemberhentian hanya terlihat oleh penerima, Ketua, Pengawas, dan Admin), serta perbarui status (`berlaku`, `kedaluwarsa`, `dicabut`).
4. **Master Gaji & Batch Slip Gaji (Menu `Slip Gaji` — Khusus `Bendahara`, `Ketua`, & `Admin`)**:
   - Atur **Master Gaji** (Gaji Pokok, Tunjangan Tetap, Potongan Tetap) per pegawai/pengurus.
   - Pada tab **Buat Batch Bulanan**, pilih periode `YYYY-MM` -> tekan **Tarik Data Bulanan** (otomatis menggabungkan gaji pokok, komponen tetap, jam & upah lembur yang disetujui, rekap hadir, terlambat, lupa absen, dan cuti) -> periksa/ubah bonus atau potongan bila perlu -> tekan **Ajukan Persetujuan Batch Slip Gaji**.

---

## C. Panduan Dewan Pengawas (`Pengawas`)

- **Monitoring & Audit (Menu `Monitoring`, `SK`, `Slip Gaji`, `Persetujuan`)**:
  - Memantau seluruh presensi Pegawai & Pengurus, riwayat koreksi lupa absen, rekap lembur disetujui, seluruh Berkas SK (termasuk SK sensitif), serta audit Master Gaji & Batch Payroll dalam mode baca (*read-only*).
  - **Ketua Pengawas** (atau pengganti sesuai delegasi) mengisi slot **`MENGETAHUI`** (*Dibaca / Komentar*) pada pengajuan Slip Gaji dan Cuti Ketua.

---

## D. Panduan Administrator (`kopksa162@gmail.com`)

1. **Manajemen Akun & Jabatan (Menu `Admin` → `Pegawai`)**:
   - Tambah undangan atau perbarui `role` (`Admin`, `Pengurus`, `Pengawas`, `Pegawai`), `jabatanKode`, `tglMasuk`, `statusKepegawaian`, dan `unit`.
2. **Lokasi Geofence & Jam Kerja (`Admin` → `Lokasi Peta` & `Jam Kerja`)**:
   - Atur koordinat kantor, radius meter (10–500 m), jam masuk/pulang, toleransi keterlambatan, dan hari kerja aktif (mis. `Senin - Sabtu`).
3. **Fondasi Data Kepegawaian (`Admin` → `Fondasi`)**:
   - **Feature Flags**: nyalakan/matikan modul `cuti`, `lupaAbsen`, `lembur`, `sk`, `slipGaji` kapan saja tanpa deploy ulang.
   - **Daftar Jabatan & Slot Persetujuan**: tambah jabatan koperasi baru atau sesuaikan pemegang utama/pengganti & Mode A/B per modul.
   - **Tarif Lembur & Komponen Gaji (`config/payComponents`)**: atur tarif datar/proporsional lembur dan template komponen pendapatan/potongan default.
   - **Daftar Jenis SK (`config/skTypes`)**: kelola kategori SK dan penanda otomatis sensitif.
   - **Hari Libur (`holidays`)**: tambah manual atau impor CSV (`YYYY-MM-DD,Nama Libur,nasional|cuti_bersama|adat_bali`).
   - **Kebijakan & Saldo Cuti**: atur `jatahTahunan`, `masaKerjaMinimalBulan`, kebijakan sisa cuti, serta alat hitung estimasi penggantian cuti saat berhenti.
4. **Prosedur Revisi / Pembatalan Tercatat (`Persetujuan`)**:
   - Bila terdapat dokumen final yang perlu direvisi karena kesalahan administratif, hanya Admin yang dapat menjalankan revisi/pembatalan dengan alasan tercatat di `audit_logs`.
