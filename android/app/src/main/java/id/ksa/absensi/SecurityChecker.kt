package id.ksa.absensi

import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.os.Build
import android.provider.Settings

/**
 * Modul Pemeriksa Integritas Keamanan Perangkat
 * Mendeteksi Opsi Pengembang (Developer Options), USB Debugging (ADB),
 * dan Lokasi Tiruan (Mock Location / Fake GPS).
 */
object SecurityChecker {

    data class SecurityStatus(
        val isDevOptionsActive: Boolean,
        val isAdbActive: Boolean,
        val isMockAppInstalled: Boolean,
        val detectedMockAppPackage: String?,
        val isSecure: Boolean
    )

    // Daftar paket aplikasi Fake GPS umum di Google Play Store & sideload
    private val KNOWN_MOCK_PACKAGES = listOf(
        "com.lexa.fakegps",
        "com.incorporateapps.fakegps",
        "com.fakegps.mock",
        "com.rosteam.gpsemulator",
        "com.gsmartstudio.fakegps",
        "com.mcastro.fakegps",
        "com.location.changer",
        "com.fly.gps",
        "com.blogspot.skronak.fakegps",
        "ru.gavrikov.mocklocations"
    )

    /**
     * Memeriksa apakah Developer Options aktif di perangkat pengguna
     */
    fun isDeveloperOptionsEnabled(context: Context): Boolean {
        return try {
            Settings.Global.getInt(
                context.contentResolver,
                Settings.Global.DEVELOPMENT_SETTINGS_ENABLED,
                0
            ) != 0
        } catch (e: Exception) {
            false
        }
    }

    /**
     * Memeriksa apakah USB Debugging (ADB) aktif di perangkat
     */
    fun isAdbEnabled(context: Context): Boolean {
        return try {
            Settings.Global.getInt(
                context.contentResolver,
                Settings.Global.ADB_ENABLED,
                0
            ) != 0
        } catch (e: Exception) {
            false
        }
    }

    /**
     * Memeriksa apakah terpasang aplikasi Fake GPS / Mock Location Provider di sistem
     */
    fun detectMockLocationApps(context: Context): Pair<Boolean, String?> {
        val pm = context.packageManager
        for (pkg in KNOWN_MOCK_PACKAGES) {
            try {
                pm.getPackageInfo(pkg, PackageManager.GET_ACTIVITIES)
                return Pair(true, pkg)
            } catch (e: PackageManager.NameNotFoundException) {
                // Paket tidak terpasang, lanjutkan pengecekan
            }
        }
        return Pair(false, null)
    }

    /**
     * Memeriksa objek Location dari hardware GPS apakah merupakan data tiruan (Mock)
     * Menggunakan API 31+ Location.isMock() dan backwards compatibility isFromMockProvider()
     */
    fun isMockLocation(location: Location?): Boolean {
        if (location == null) return false

        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android 12 (API 31) ke atas
            location.isMock
        } else {
            // Android 4.3 (API 18) s.d. Android 11 (API 30)
            @Suppress("DEPRECATION")
            location.isFromMockProvider
        }
    }

    /**
     * Menghasilkan laporan audit keamanan perangkat secara menyeluruh
     */
    fun checkSecurity(context: Context): SecurityStatus {
        val devOptions = isDeveloperOptionsEnabled(context)
        val adb = isAdbEnabled(context)
        val (hasMockApp, mockPkg) = detectMockLocationApps(context)

        // Perangkat dianggap aman jika Developer Options mati dan tidak terpasang aplikasi Fake GPS
        val isSecure = !devOptions && !hasMockApp

        return SecurityStatus(
            isDevOptionsActive = devOptions,
            isAdbActive = adb,
            isMockAppInstalled = hasMockApp,
            detectedMockAppPackage = mockPkg,
            isSecure = isSecure
        )
    }
}
