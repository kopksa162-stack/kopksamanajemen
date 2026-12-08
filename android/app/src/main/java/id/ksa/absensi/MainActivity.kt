package id.ksa.absensi

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.view.View
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout

/**
 * Activity Utama PWA Wrapper Koperasi Karya Sedana Artha (Tahap 2: Presensi + Kepegawaian)
 * Mengatur siklus hidup WebView, izin kamera & GPS, pemilih berkas,
 * allowlist domain yang aman, popup Google Sign-In, handoff tautan Google Drive SK,
 * serta jembatan native AndroidBridge.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        // GANTI DI SINI: Masukkan URL hosting PWA resmi Anda (misal: GitHub Pages / Cloudflare Pages)
        const val PWA_HOSTING_URL = "https://kopksa162-stack.github.io/ksa-presensi/"

        // Domain-domain yang diizinkan dimuat di dalam WebView KSA (cocok persis atau subdomain)
        val ALLOWED_DOMAINS = listOf(
            "run.app",
            "github.io",
            "pages.dev",
            "web.app",
            "firebaseapp.com",
            "firebaseio.com",
            "googleapis.com",
            "accounts.google.com",
            "apis.google.com",
            "gstatic.com",
            "googleusercontent.com",
            "openstreetmap.org"
        )
    }

    private lateinit var webView: WebView
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private lateinit var progressBar: ProgressBar
    private lateinit var layoutOffline: LinearLayout
    private lateinit var btnRetry: Button

    private var cameraPermissionRequest: PermissionRequest? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        val results = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(results)
        filePathCallback = null
    }

    // Peluncur permintaan izin runtime (Kamera dan Lokasi Presisi)
    private val requestPermissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val cameraGranted = permissions[Manifest.permission.CAMERA] ?: false
        val fineLocationGranted = permissions[Manifest.permission.ACCESS_FINE_LOCATION] ?: false

        if (!cameraGranted || !fineLocationGranted) {
            Toast.makeText(
                this,
                "Izin Kamera dan Lokasi GPS wajib diaktifkan untuk melakukan presensi.",
                Toast.LENGTH_LONG
            ).show()
        }

        // Tangani jika ada antrean izin WebChromeClient kamera
        cameraPermissionRequest?.let { request ->
            if (cameraGranted) {
                request.grant(request.resources)
            } else {
                request.deny()
            }
            cameraPermissionRequest = null
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 1. Validasi Keamanan Sistem (Developer Options & Mock Location)
        if (!verifyDeviceSecurity()) {
            return
        }

        setContentView(R.layout.activity_main)

        initViews()
        setupWebView()
        setupBackNavigation()
        requestAppPermissions()

        loadPwaUrl(PWA_HOSTING_URL)
    }

    override fun onResume() {
        super.onResume()
        // Pengecekan keamanan berulang saat aplikasi kembali ke latar depan
        if (!verifyDeviceSecurity()) {
            return
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    /**
     * Memeriksa kepatuhan integritas keamanan perangkat
     */
    private fun verifyDeviceSecurity(): Boolean {
        val status = SecurityChecker.checkSecurity(this)
        if (!status.isSecure) {
            val intent = Intent(this, BlockedActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            }
            startActivity(intent)
            finish()
            return false
        }
        return true
    }

    private fun initViews() {
        webView = findViewById(R.id.webView)
        swipeRefresh = findViewById(R.id.swipeRefresh)
        progressBar = findViewById(R.id.progressBar)
        layoutOffline = findViewById(R.id.layoutOffline)
        btnRetry = findViewById(R.id.btnRetry)

        swipeRefresh.setColorSchemeResources(R.color.ksa_primary, R.color.ksa_secondary, R.color.ksa_accent)
        swipeRefresh.setOnRefreshListener {
            webView.reload()
        }

        btnRetry.setOnClickListener {
            layoutOffline.visibility = View.GONE
            webView.visibility = View.VISIBLE
            webView.reload()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val settings: WebSettings = webView.settings

        // Pengaturan Eksekusi JavaScript & Penyimpanan Lokal
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.setGeolocationEnabled(true)
        settings.mediaPlaybackRequiresUserGesture = false

        // Cache & Responsivitas Mobile
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.setSupportMultipleWindows(true)
        settings.javaScriptCanOpenWindowsAutomatically = true

        // Aktifkan Cookie Pihak Ketiga agar Google Auth Popup berjalan mulus
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        // User Agent kustom untuk identifikasi Android Wrapper KSA (tanpa token "; wv" agar Google Auth didukung)
        val defaultUserAgent = settings.userAgentString.replace("; wv", "")
        settings.userAgentString = "$defaultUserAgent KSA-AndroidWrapper/2.0.0"

        // Pasang Jembatan JavaScript AndroidBridge
        webView.addJavascriptInterface(WebAppInterface(this, webView), "AndroidBridge")

        // Klien WebChromeClient untuk Kamera PWA, Geolocation, Pemilih Berkas, & Popup Login Google
        webView.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val popupWebView = WebView(this@MainActivity).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.userAgentString = webView.settings.userAgentString
                }
                CookieManager.getInstance().setAcceptThirdPartyCookies(popupWebView, true)

                val dialog = Dialog(this@MainActivity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
                dialog.setContentView(popupWebView)
                dialog.setOnDismissListener {
                    popupWebView.destroy()
                }

                popupWebView.webChromeClient = object : WebChromeClient() {
                    override fun onCloseWindow(window: WebView?) {
                        if (dialog.isShowing) dialog.dismiss()
                    }
                }

                popupWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        val targetUri = request?.url ?: return false
                        val host = targetUri.host ?: ""
                        // Jika tautan target="_blank" menuju domain eksternal (mis. Google Drive PDF SK / bukti lampiran), buka di aplikasi eksternal
                        if (host.isNotEmpty() && !isHostAllowed(host)) {
                            openExternalUri(targetUri)
                            if (dialog.isShowing) dialog.dismiss()
                            return true
                        }
                        return false
                    }
                }

                dialog.show()
                val transport = resultMsg?.obj as? WebView.WebViewTransport
                transport?.webView = popupWebView
                resultMsg?.sendToTarget()
                return true
            }

            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (e: Exception) {
                    filePathCallback = null
                    Toast.makeText(this@MainActivity, "Tidak dapat membuka pemilih berkas.", Toast.LENGTH_SHORT).show()
                    false
                }
            }

            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress < 100) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                    swipeRefresh.isRefreshing = false
                }
            }

            // Izinkan kamera depan (getUserMedia) saat diakses oleh PWA KSA
            override fun onPermissionRequest(request: PermissionRequest) {
                val origin = request.origin.toString()
                if (isOriginAllowed(origin)) {
                    val cameraPermission = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA)
                    if (cameraPermission == PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.resources)
                    } else {
                        cameraPermissionRequest = request
                        requestPermissionsLauncher.launch(arrayOf(Manifest.permission.CAMERA))
                    }
                } else {
                    request.deny()
                }
            }

            // Izinkan lokasi GPS W3C Geolocation pada WebView
            override fun onGeolocationPermissionsShowPrompt(
                origin: String,
                callback: GeolocationPermissions.Callback
            ) {
                val fineLocPermission = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION)
                if (fineLocPermission == PackageManager.PERMISSION_GRANTED) {
                    callback.invoke(origin, true, false)
                } else {
                    requestPermissionsLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                    callback.invoke(origin, true, false)
                }
            }
        }

        // Klien WebViewClient untuk membatasi navigasi hanya ke domain KSA (Anti Open Redirect)
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val targetUri = request?.url ?: return false
                val scheme = targetUri.scheme?.lowercase() ?: ""
                val host = targetUri.host ?: ""

                // Jika HTTPS menuju domain yang diizinkan, muat di WebView
                if (scheme == "https" && isHostAllowed(host)) {
                    return false
                }

                // Tautan eksternal (Google Drive SK, WhatsApp, Telepon, Google Maps) dibuka di aplikasi native
                openExternalUri(targetUri)
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                layoutOffline.visibility = View.GONE
                webView.visibility = View.VISIBLE
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    webView.visibility = View.GONE
                    layoutOffline.visibility = View.VISIBLE
                    swipeRefresh.isRefreshing = false
                }
            }
        }
    }

    private fun openExternalUri(uri: Uri) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, uri)
            startActivity(intent)
        } catch (e: Exception) {
            Toast.makeText(this@MainActivity, "Tidak dapat membuka tautan eksternal.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun isHostAllowed(host: String): Boolean {
        if (host.isBlank()) return false
        return ALLOWED_DOMAINS.any { allowed ->
            host.equals(allowed, ignoreCase = true) || host.endsWith(".$allowed", ignoreCase = true)
        }
    }

    private fun isOriginAllowed(origin: String): Boolean {
        val host = Uri.parse(origin).host ?: ""
        return isHostAllowed(host)
    }

    private fun requestAppPermissions() {
        val permissionsToRequest = mutableListOf<String>()

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            permissionsToRequest.add(Manifest.permission.CAMERA)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            permissionsToRequest.add(Manifest.permission.ACCESS_FINE_LOCATION)
            permissionsToRequest.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }

        if (permissionsToRequest.isNotEmpty()) {
            requestPermissionsLauncher.launch(permissionsToRequest.toTypedArray())
        }
    }

    private fun loadPwaUrl(url: String) {
        webView.loadUrl(url)
    }

    override fun onDestroy() {
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        if (::webView.isInitialized) {
            webView.destroy()
        }
        super.onDestroy()
    }
}
