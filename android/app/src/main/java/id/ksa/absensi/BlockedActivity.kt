package id.ksa.absensi

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity

/**
 * Layar Pemblokiran Integritas Keamanan
 * Mencegah manipulasi presensi dengan memblokir akses saat:
 * 1. Opsi Pengembang (Developer Options) aktif
 * 2. Aplikasi Fake GPS terpasang
 */
class BlockedActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_blocked)

        val tvDesc = findViewById<TextView>(R.id.tvBlockedDesc)
        val btnOpenSettings = findViewById<Button>(R.id.btnOpenSettings)
        val btnRecheck = findViewById<Button>(R.id.btnRecheck)

        val secStatus = SecurityChecker.checkSecurity(this)

        if (secStatus.isDevOptionsActive) {
            tvDesc.setText(R.string.security_blocked_dev_options)
            btnOpenSettings.setOnClickListener {
                openDeveloperSettings()
            }
        } else if (secStatus.isMockAppInstalled) {
            val pkgName = secStatus.detectedMockAppPackage ?: "Fake GPS"
            tvDesc.text = "Aplikasi pemalsu lokasi ($pkgName) terdeteksi terpasang pada perangkat Anda. Harap copot aplikasi tersebut demi menjaga keabsahan data presensi."
            btnOpenSettings.setOnClickListener {
                openAppManagementSettings(pkgName)
            }
        }

        btnRecheck.setOnClickListener {
            val recheckStatus = SecurityChecker.checkSecurity(this)
            if (recheckStatus.isSecure) {
                val intent = Intent(this, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
                finish()
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                finishAffinity()
            }
        })
    }

    override fun onResume() {
        super.onResume()
        // Otomatis verifikasi kembali jika pengguna baru kembali dari Pengaturan Sistem
        val status = SecurityChecker.checkSecurity(this)
        if (status.isSecure) {
            val intent = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            finish()
        }
    }

    private fun openDeveloperSettings() {
        try {
            startActivity(Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS))
        } catch (e: Exception) {
            try {
                startActivity(Intent(Settings.ACTION_SETTINGS))
            } catch (e2: Exception) {
                // Tangani perangkat tanpa intent pengaturan standar
            }
        }
    }

    private fun openAppManagementSettings(packageName: String) {
        try {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", packageName, null)
            }
            startActivity(intent)
        } catch (e: Exception) {
            startActivity(Intent(Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS))
        }
    }
}
