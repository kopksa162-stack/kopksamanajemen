# ProGuard Rules untuk KSA Presensi Native WebView Wrapper

# Pertahankan anotasi JavascriptInterface agar WebAppInterface dapat dipanggil dari JavaScript
-keepattributes JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Pertahankan kelas WebAppInterface di package id.ksa.absensi
-keep class id.ksa.absensi.WebAppInterface {
    <methods>;
}

# Pertahankan model location Google Play Services
-keep class com.google.android.gms.location.** { *; }

# Optimasi standar Android
-dontobfuscate
-dontoptimize
