# Spesifikasi Keamanan Firestore - KSA Presensi Geofencing

## 1. Data Invariants (Hukum Integritas Data)
1. **Identitas & Role Terkunci**: Pengguna baru yang login lewat Google tidak boleh memilih role `Admin`, `Pengawas`, atau `Pengurus` sendiri. Hanya Admin (`kopksa162@gmail.com` atau user ber-role `Admin` aktif) atau dokumen `user_invites` yang terverifikasi emailnya yang dapat menetapkan role selain `Pegawai`.
2. **Isolasi PII**: Email dan nomor HP disimpan terpisah di `/users_private/{userId}` dan hanya boleh dibaca oleh pemilik akun sendiri atau Admin.
3. **Deduplikasi & Urutan Presensi**: ID dokumen presensi wajib mengikuti pola `{uid}_{dayKey}_{type}`. Presensi `pulang` wajib memverifikasi bahwa dokumen `{uid}_{dayKey}_masuk` sudah ada. Catatan presensi bersifat *append-only* (tidak dapat diubah atau dihapus).
4. **Integritas Geofence & Waktu Server**: Presensi hanya diterima jika `timestampServer == request.time`, `dalamRadius == true`, `mockDetected == false`, `lokasiId` valid ada di `/lokasi`, dan pasangan foto selfie di `/absensi_fotos/{absensiId}` ditulis secara atomik dalam batch yang sama (`existsAfter`).
5. **Audit Foto Tanpa Kebocoran Kuota**: Daftar presensi (`/absensi`) tidak menyimpan string gambar base64; foto thumbnail ringkas disimpan di `/absensi_fotos/{absensiId}` dan tidak mengizinkan operasi `list` massal.

## 2. The "Dirty Dozen" Payloads (12 Uji Serangan)
1. **Privilege Escalation (Self-Assign Admin)**: Pegawai membuat `/users/{uid}` dengan `role: "Admin"` tanpa undangan -> **PERMISSION_DENIED**.
2. **Shadow Field Injection**: Mengirim field tambahan `isSuperAdmin: true` pada `/users/{uid}` atau `/absensi/{id}` -> **PERMISSION_DENIED**.
3. **Email Spoofing (Unverified Email)**: Login dengan email `kopksa162@gmail.com` namun `email_verified: false` mencoba akses Admin -> **PERMISSION_DENIED**.
4. **PII Blanket Read**: Pegawai mencoba membaca `/users_private/{otherUid}` atau melakukan `list` pada `/users_private` -> **PERMISSION_DENIED**.
5. **Cross-User Presensi Spoofing**: Pegawai A mencoba menulis `/absensi/{uidB}_{dayKey}_masuk` dengan `uid: uidB` -> **PERMISSION_DENIED**.
6. **Pulang Tanpa Masuk**: Pegawai mencoba membuat dokumen `{uid}_{dayKey}_pulang` sebelum dokumen `{uid}_{dayKey}_masuk` ada -> **PERMISSION_DENIED**.
7. **Out-of-Radius Bypass**: Pegawai mengirim presensi dengan `dalamRadius: false` atau `mockDetected: true` -> **PERMISSION_DENIED**.
8. **Client Timestamp Forgery**: Pegawai mengirim `timestampServer` buatan klien bukan `request.time` -> **PERMISSION_DENIED**.
9. **Orphaned Presensi (Tanpa Foto)**: Pegawai membuat `/absensi/{id}` tanpa menulis `/absensi_fotos/{id}` dalam batch yang sama -> **PERMISSION_DENIED**.
10. **ID Poisoning (1MB ID)**: Mengirim `absensiId` atau `lokasiId` sepanjang 1.500 karakter atau mengandung karakter ilegal `/` -> **PERMISSION_DENIED**.
11. **Presensi Tampering (Update/Delete)**: Pegawai mencoba mengubah jam/status pada dokumen `/absensi/{id}` miliknya setelah tercatat -> **PERMISSION_DENIED**.
12. **Bulk Photo Scraping**: Pengguna mencoba `list` pada koleksi `/absensi_fotos` -> **PERMISSION_DENIED**.
