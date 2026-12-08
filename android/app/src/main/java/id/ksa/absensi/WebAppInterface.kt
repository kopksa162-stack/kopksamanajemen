package id.ksa.absensi

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.location.Location
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.core.content.FileProvider
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream

/**
 * Jembatan Komunikasi JavaScript Interface (AndroidBridge) — Tahap 2
 * Menghubungkan front-end PWA dengan fitur native perangkat Android:
 * - Validasi GPS hardware anti-mock
 * - Penyimpanan berkas unduhan PDF (Slip Gaji, Surat Cuti, Rekap SK, Laporan), Excel, & Backup JSON
 * - Pembukaan tautan eksternal aman (misal berkas SK Google Drive)
 * - Penyampaian informasi audit perangkat & kapabilitas bridge
 */
class WebAppInterface(
    private val activity: Activity,
    private val webView: WebView
) {

    private val fusedLocationClient: FusedLocationProviderClient by lazy {
        LocationServices.getFusedLocationProviderClient(activity)
    }

    private fun getAppVersionName(): String {
        return try {
            val pInfo = activity.packageManager.getPackageInfo(activity.packageName, 0)
            pInfo.versionName ?: "2.0.0"
        } catch (e: Exception) {
            "2.0.0"
        }
    }

    private fun sanitizeFileName(rawName: String): String {
        val cleaned = rawName
            .substringAfterLast('/')
            .substringAfterLast('\\')
            .replace(Regex("[^a-zA-Z0-9._-]"), "_")
            .trim('_')
        return if (cleaned.isNotEmpty()) cleaned.take(120) else "Dokumen_KSA_${System.currentTimeMillis()}"
    }

    /**
     * Penanda bahwa aplikasi berjalan di dalam wrapper Android resmi KSA
     */
    @JavascriptInterface
    fun isAndroid(): Boolean = true

    /**
     * Mengembalikan informasi audit perangkat dan status keamanan dalam format JSON
     */
    @JavascriptInterface
    fun getDeviceInfo(): String {
        val secStatus = SecurityChecker.checkSecurity(activity)
        val json = JSONObject()

        try {
            json.put("model", Build.MODEL)
            json.put("manufacturer", Build.MANUFACTURER)
            json.put("androidVersion", Build.VERSION.RELEASE)
            json.put("sdkInt", Build.VERSION.SDK_INT)
            json.put("appVersion", getAppVersionName())
            json.put("isDevOptionsEnabled", secStatus.isDevOptionsActive)
            json.put("isAdbEnabled", secStatus.isAdbActive)
            json.put("isMockAppInstalled", secStatus.isMockAppInstalled)
            json.put("isSecure", secStatus.isSecure)
        } catch (e: Exception) {
            e.printStackTrace()
        }

        return json.toString()
    }

    /**
     * Mengembalikan kapabilitas native yang tersedia untuk PWA Tahap 2
     */
    @JavascriptInterface
    fun getBridgeCapabilities(): String {
        val json = JSONObject()
        try {
            json.put("version", getAppVersionName())
            json.put("secureLocation", true)
            json.put("saveFile", true)
            json.put("openExternalUrl", true)
            json.put("fileChooser", true)
        } catch (e: Exception) {
            e.printStackTrace()
        }
        return json.toString()
    }

    /**
     * Meminta koordinat GPS terverifikasi langsung dari Fused Location Provider
     * dan mengevaluasi status mock location sebelum dikembalikan ke JavaScript PWA
     */
    @JavascriptInterface
    fun requestSecureLocation() {
        try {
            fusedLocationClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, null)
                .addOnSuccessListener { location: Location? ->
                    val resultJson = JSONObject()
                    if (location != null) {
                        val isMock = SecurityChecker.isMockLocation(location)
                        resultJson.put("ok", true)
                        resultJson.put("latitude", location.latitude)
                        resultJson.put("longitude", location.longitude)
                        resultJson.put("accuracy", location.accuracy.toDouble())
                        resultJson.put("mockDetected", isMock)
                        resultJson.put("timestamp", location.time)
                    } else {
                        resultJson.put("ok", false)
                        resultJson.put("error", "Sinyal GPS belum stabil. Harap berada di area terbuka.")
                    }

                    activity.runOnUiThread {
                        val script = "if (window.onAndroidLocationReceived) { window.onAndroidLocationReceived($resultJson); }"
                        webView.evaluateJavascript(script, null)
                    }
                }
                .addOnFailureListener { exception ->
                    val errJson = JSONObject().apply {
                        put("ok", false)
                        put("error", exception.localizedMessage ?: "Gagal memperoleh koordinat GPS.")
                    }
                    activity.runOnUiThread {
                        val script = "if (window.onAndroidLocationReceived) { window.onAndroidLocationReceived($errJson); }"
                        webView.evaluateJavascript(script, null)
                    }
                }
        } catch (secEx: SecurityException) {
            val errJson = JSONObject().apply {
                put("ok", false)
                put("error", "Izin GPS belum diizinkan oleh sistem.")
            }
            activity.runOnUiThread {
                val script = "if (window.onAndroidLocationReceived) { window.onAndroidLocationReceived($errJson); }"
                webView.evaluateJavascript(script, null)
            }
        }
    }

    /**
     * Menyimpan berkas laporan (PDF / Excel / JSON) dari data Base64 ke folder Downloads/KSA_Presensi
     */
    @JavascriptInterface
    fun saveFile(base64Data: String, fileName: String, mimeType: String) {
        activity.runOnUiThread {
            try {
                val safeFileName = sanitizeFileName(fileName)
                val cleanBase64 = if (base64Data.contains(",")) {
                    base64Data.substringAfter(",")
                } else {
                    base64Data
                }

                val bytes = Base64.decode(cleanBase64, Base64.DEFAULT)

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val contentValues = ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, safeFileName)
                        put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
                        put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/KSA_Presensi")
                    }

                    val resolver = activity.contentResolver
                    val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, contentValues)

                    if (uri != null) {
                        resolver.openOutputStream(uri)?.use { os: OutputStream ->
                            os.write(bytes)
                            os.flush()
                        }
                        Toast.makeText(activity, "Berkas disimpan ke Download/KSA_Presensi: $safeFileName", Toast.LENGTH_LONG).show()
                        openDownloadedFile(uri, mimeType)
                    } else {
                        throw Exception("Gagal membuat entri penyimpanan MediaStore.")
                    }
                } else {
                    @Suppress("DEPRECATION")
                    val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    val ksaDir = File(downloadsDir, "KSA_Presensi")
                    if (!ksaDir.exists()) ksaDir.mkdirs()

                    val targetFile = File(ksaDir, safeFileName)
                    FileOutputStream(targetFile).use { fos ->
                        fos.write(bytes)
                        fos.flush()
                    }

                    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", targetFile)
                    Toast.makeText(activity, "Berkas disimpan ke Download/KSA_Presensi: $safeFileName", Toast.LENGTH_LONG).show()
                    openDownloadedFile(uri, mimeType)
                }
            } catch (e: Exception) {
                Toast.makeText(activity, "Gagal mengunduh berkas: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        }
    }

    /**
     * Membuka tautan eksternal tervalidasi (http/https) di aplikasi bawaan (mis. Google Drive PDF SK)
     */
    @JavascriptInterface
    fun openExternalUrl(url: String) {
        val cleanUrl = url.trim()
        if (!cleanUrl.startsWith("https://", ignoreCase = true) &&
            !cleanUrl.startsWith("http://", ignoreCase = true)
        ) {
            return
        }
        activity.runOnUiThread {
            try {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(cleanUrl))
                activity.startActivity(intent)
            } catch (e: Exception) {
                Toast.makeText(activity, "Tidak ditemukan aplikasi pembuka tautan ini.", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun openDownloadedFile(uri: Uri, mimeType: String) {
        try {
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mimeType)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
        } catch (e: Exception) {
            // Abaikan jika perangkat belum memasang penampil dokumen untuk tipe MIME ini
        }
    }

    /**
     * Menampilkan pesan Toast native Android
     */
    @JavascriptInterface
    fun showToast(message: String) {
        activity.runOnUiThread {
            Toast.makeText(activity, message, Toast.LENGTH_SHORT).show()
        }
    }
}
