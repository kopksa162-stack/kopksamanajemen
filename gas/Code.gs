/**
 * ============================================================================
 * SISTEM PRESENSI GEOFENCING & SELFIE - KOPERASI KARYA SEDANA ARTHA
 * FASE 3: Kode Backend Lengkap (Code.gs)
 * Mencakup: Auth, Users, Lokasi, JamKerja, Absensi, Foto Drive, Laporan, Audit
 * ============================================================================
 */

// ============================================================================
// 1. KONFIGURASI GLOBAL (CONFIG)
// ============================================================================
var CONFIG = {
  ORG: {
    nama: "Koperasi Karya Sedana Artha",
    tagline: "Bersatu dalam karya, bertumbuh bersama sejahtera",
    alamat: "Jl. Rampai, Br. Cengkok, Baha, Kec. Mengwi, Kab. Badung",
    telp: "082135296232",
    email: "kopksa16@gmail.com",
    timezone: "Asia/Makassar" // WITA (UTC+8)
  },
  AUTH: {
    tokenExpiryDays: 7,
    maxLoginAttempts: 5,
    lockoutMinutes: 15
  },
  PRESENSI: {
    maxGpsAccuracyMeters: 50, // GPS akurasi maksimal 50 meter
    maxPhotoSizeBytes: 350000 // Batas ukuran foto ~350 KB
  },
  FOTO_PUBLIK_LINK: false, // Default: FALSE (Private, streaming via getFoto untuk menjaga privasi)
  SHEETS: {
    USERS: "Users",
    LOKASI: "Lokasi",
    JAM_KERJA: "JamKerja",
    ABSENSI: "Absensi",
    SESI: "Sesi",
    AUDIT_LOG: "AuditLog"
  },
  CACHE: {
    EXPIRY_SECONDS: 600 // 10 menit
  }
};

/**
 * Mengambil Spreadsheet aktif atau berdasarkan Script Properties
 */
function getSpreadsheet() {
  var props = PropertiesService.getScriptProperties();
  var sheetId = props.getProperty("SPREADSHEET_ID");
  if (sheetId && sheetId.trim() !== "") {
    return SpreadsheetApp.openById(sheetId.trim());
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

/**
 * Mengambil Folder Google Drive untuk penyimpanan foto presensi
 */
function getFotoFolder() {
  var props = PropertiesService.getScriptProperties();
  var folderId = props.getProperty("FOLDER_FOTO_ID");
  if (!folderId || folderId.trim() === "") {
    throw new Error("Properti FOLDER_FOTO_ID belum dikonfigurasi di Script Properties.");
  }
  return DriveApp.getFolderById(folderId.trim());
}

// ============================================================================
// 2. MODUL UTIL (UTILITIES)
// ============================================================================
var Util = {
  formatDateTime: function(date) {
    var d = date || new Date();
    return Utilities.formatDate(d, CONFIG.ORG.timezone, "yyyy-MM-dd HH:mm:ss");
  },

  getDayKey: function(date) {
    var d = date || new Date();
    return Utilities.formatDate(d, CONFIG.ORG.timezone, "yyyyMMdd");
  },

  formatDateIndo: function(date) {
    var d = date || new Date();
    return Utilities.formatDate(d, CONFIG.ORG.timezone, "dd-MM-yyyy");
  },

  formatTimeOnly: function(date) {
    var d = date || new Date();
    return Utilities.formatDate(d, CONFIG.ORG.timezone, "HH:mm");
  },

  jsonResponse: function(obj) {
    return ContentService
      .createTextOutput(JSON.stringify(obj))
      .setMimeType(ContentService.MimeType.TEXT);
  },

  generateRandomString: function(length) {
    var len = length || 32;
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    var result = "";
    for (var i = 0; i < len; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  },

  hashPassword: function(password, salt) {
    var raw = (password || "") + (salt || "");
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
    return digest.map(function(byte) {
      var v = (byte < 0 ? byte + 256 : byte).toString(16);
      return v.length === 1 ? "0" + v : v;
    }).join("");
  },

  hashToken: function(token) {
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token || "", Utilities.Charset.UTF_8);
    return digest.map(function(byte) {
      var v = (byte < 0 ? byte + 256 : byte).toString(16);
      return v.length === 1 ? "0" + v : v;
    }).join("");
  },

  haversineDistance: function(lat1, lon1, lat2, lon2) {
    var toRad = function(x) { return (x * Math.PI) / 180; };
    var R = 6371000; // Radius bumi dalam meter
    var dLat = toRad(lat2 - lat1);
    var dLon = toRad(lon2 - lon1);
    var a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
  },

  logAudit: function(aktorUid, aksi, target, detail) {
    try {
      var ss = getSpreadsheet();
      var sheet = ss.getSheetByName(CONFIG.SHEETS.AUDIT_LOG);
      if (!sheet) return;
      var now = Util.formatDateTime(new Date());
      sheet.appendRow([now, aktorUid || "SYSTEM", aksi, target || "-", JSON.stringify(detail || {})]);
    } catch (e) {
      Logger.log("Gagal mencatat audit: " + e.toString());
    }
  },

  sanitizeString: function(str) {
    if (typeof str !== "string") return str;
    return str.replace(/[<>]/g, "").trim();
  }
};

// ============================================================================
// 3. FUNGSI SETUP SPREADSHEET (IDEMPOTEN)
// ============================================================================
function setupSpreadsheet(adminUsername, adminPassword) {
  var ss = getSpreadsheet();
  var defaultUser = adminUsername || "admin";
  var defaultPass = adminPassword || "AdminKSA2026!";

  var schema = {};
  schema[CONFIG.SHEETS.USERS] = [
    "id", "nama", "username", "passwordHash", "salt", "role", 
    "nip", "jabatan", "noHp", "lokasiId", "aktif", "createdAt", 
    "lastLogin", "gagalLogin", "terkunciSampai"
  ];

  schema[CONFIG.SHEETS.LOKASI] = [
    "id", "nama", "alamat", "lat", "lng", "radiusMeter", "aktif"
  ];

  schema[CONFIG.SHEETS.JAM_KERJA] = [
    "id", "nama", "jamMasuk", "jamPulang", "toleransiMenit", "hariKerja", "aktif"
  ];

  schema[CONFIG.SHEETS.ABSENSI] = [
    "id", "dayKey", "timestampServer", "uid", "nama", "role", "lokasiId", 
    "type", "lat", "lng", "accuracy", "jarakMeter", "dalamRadius", 
    "fotoFileId", "fotoUrl", "deviceModel", "androidVersion", "appVersion", 
    "mockDetected", "devOptions"
  ];

  schema[CONFIG.SHEETS.SESI] = [
    "tokenHash", "uid", "role", "dibuatPada", "kedaluwarsa"
  ];

  schema[CONFIG.SHEETS.AUDIT_LOG] = [
    "timestamp", "aktorUid", "aksi", "target", "detail"
  ];

  for (var sheetName in schema) {
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(schema[sheetName]);
      var headerRange = sheet.getRange(1, 1, 1, schema[sheetName].length);
      headerRange.setFontWeight("bold");
      headerRange.setBackground("#0F2B5C");
      headerRange.setFontColor("#FFFFFF");
      sheet.setFrozenRows(1);
    }
  }

  // Seed Lokasi
  var sheetLokasi = ss.getSheetByName(CONFIG.SHEETS.LOKASI);
  if (sheetLokasi.getLastRow() === 1) {
    sheetLokasi.appendRow([
      "LOK-001",
      "Kantor Pusat Koperasi Karya Sedana Artha",
      CONFIG.ORG.alamat,
      -8.539800,
      115.184500,
      50,
      true
    ]);
  }

  // Seed Jam Kerja
  var sheetJam = ss.getSheetByName(CONFIG.SHEETS.JAM_KERJA);
  if (sheetJam.getLastRow() === 1) {
    sheetJam.appendRow([
      "JAM-001",
      "Jam Operasional Standar",
      "08:00",
      "16:00",
      15,
      "1,2,3,4,5,6",
      true
    ]);
  }

  // Seed Admin Awal
  var sheetUsers = ss.getSheetByName(CONFIG.SHEETS.USERS);
  if (sheetUsers.getLastRow() === 1) {
    var salt = Util.generateRandomString(16);
    var passHash = Util.hashPassword(defaultPass, salt);
    var now = Util.formatDateTime(new Date());

    sheetUsers.appendRow([
      "USR-ADMIN-01",
      "Administrator Utama",
      defaultUser,
      passHash,
      salt,
      "Admin",
      "KSA-ADM-001",
      "Sistem Administrator",
      CONFIG.ORG.telp,
      "LOK-001",
      true,
      now,
      "-",
      0,
      "-"
    ]);

    Util.logAudit("SYSTEM", "SETUP_SPREADSHEET", "INIT", {
      adminUser: defaultUser,
      catatan: "Inisialisasi sheet dan user admin awal berhasil."
    });
  }

  return {
    status: "SUKSES",
    pesan: "Setup Spreadsheet berhasil.",
    adminUsername: defaultUser,
    adminPasswordDefault: defaultPass
  };
}

// ============================================================================
// 4. MODUL AUTHENTICATION (AUTH)
// ============================================================================
var Auth = {
  login: function(username, password) {
    if (!username || !password) {
      return { ok: false, error: "Username dan password wajib diisi." };
    }

    var ss = getSpreadsheet();
    var sheetUsers = ss.getSheetByName(CONFIG.SHEETS.USERS);
    var data = sheetUsers.getDataRange().getValues();
    if (data.length <= 1) {
      return { ok: false, error: "Database pengguna kosong. Jalankan setupSpreadsheet()." };
    }

    var headers = data[0];
    var col = {};
    for (var i = 0; i < headers.length; i++) col[headers[i]] = i;

    var rowIndex = -1;
    var userRow = null;
    var cleanUsername = String(username).trim().toLowerCase();

    for (var r = 1; r < data.length; r++) {
      if (String(data[r][col.username]).trim().toLowerCase() === cleanUsername) {
        rowIndex = r + 1;
        userRow = data[r];
        break;
      }
    }

    if (!userRow) {
      return { ok: false, error: "Kredensial tidak valid." };
    }

    var aktif = userRow[col.aktif];
    if (aktif !== true && String(aktif).toUpperCase() !== "TRUE") {
      return { ok: false, error: "Akun Anda dinonaktifkan. Hubungi Administrator." };
    }

    var terkunciSampai = userRow[col.terkunciSampai];
    var nowMs = new Date().getTime();
    if (terkunciSampai && terkunciSampai !== "-") {
      var lockTime = new Date(terkunciSampai).getTime();
      if (nowMs < lockTime) {
        var sisaMenit = Math.ceil((lockTime - nowMs) / (60 * 1000));
        return {
          ok: false,
          error: "Akun terkunci sementara karena salah password. Coba lagi dalam " + sisaMenit + " menit."
        };
      }
    }

    var salt = userRow[col.salt];
    var dbHash = userRow[col.passwordHash];
    var inputHash = Util.hashPassword(password, salt);

    if (inputHash !== dbHash) {
      var gagal = Number(userRow[col.gagalLogin] || 0) + 1;
      var lockUpdate = "-";
      if (gagal >= CONFIG.AUTH.maxLoginAttempts) {
        var lockUntilDate = new Date(nowMs + CONFIG.AUTH.lockoutMinutes * 60 * 1000);
        lockUpdate = Util.formatDateTime(lockUntilDate);
      }
      sheetUsers.getRange(rowIndex, col.gagalLogin + 1).setValue(gagal);
      sheetUsers.getRange(rowIndex, col.terkunciSampai + 1).setValue(lockUpdate);

      Util.logAudit(userRow[col.id], "LOGIN_GAGAL", "AUTH", {
        percobaan: gagal,
        terkunci: lockUpdate !== "-"
      });

      return { ok: false, error: "Kredensial tidak valid." };
    }

    var loginTime = Util.formatDateTime(new Date());
    sheetUsers.getRange(rowIndex, col.gagalLogin + 1).setValue(0);
    sheetUsers.getRange(rowIndex, col.terkunciSampai + 1).setValue("-");
    sheetUsers.getRange(rowIndex, col.lastLogin + 1).setValue(loginTime);

    var rawToken = Util.generateRandomString(32) + "-" + Util.generateRandomString(32);
    var tokenHash = Util.hashToken(rawToken);

    var sheetSesi = ss.getSheetByName(CONFIG.SHEETS.SESI);
    var expiryDate = new Date(nowMs + CONFIG.AUTH.tokenExpiryDays * 24 * 60 * 60 * 1000);
    var expiryStr = Util.formatDateTime(expiryDate);

    sheetSesi.appendRow([
      tokenHash,
      userRow[col.id],
      userRow[col.role],
      loginTime,
      expiryStr
    ]);

    Util.logAudit(userRow[col.id], "LOGIN_BERHASIL", "AUTH", {
      role: userRow[col.role]
    });

    return {
      ok: true,
      data: {
        token: rawToken,
        user: {
          id: userRow[col.id],
          nama: userRow[col.nama],
          username: userRow[col.username],
          role: userRow[col.role],
          nip: userRow[col.nip],
          jabatan: userRow[col.jabatan],
          noHp: userRow[col.noHp],
          lokasiId: userRow[col.lokasiId]
        },
        expiresAt: expiryStr
      }
    };
  },

  validateSession: function(token) {
    if (!token) return null;

    var ss = getSpreadsheet();
    var sheetSesi = ss.getSheetByName(CONFIG.SHEETS.SESI);
    var sesiData = sheetSesi.getDataRange().getValues();
    if (sesiData.length <= 1) return null;

    var tokenHash = Util.hashToken(token);
    var sessionFound = null;
    var nowMs = new Date().getTime();

    for (var i = 1; i < sesiData.length; i++) {
      if (sesiData[i][0] === tokenHash) {
        var expStr = sesiData[i][4];
        var expMs = new Date(expStr).getTime();
        if (nowMs < expMs) {
          sessionFound = {
            uid: sesiData[i][1],
            role: sesiData[i][2]
          };
        }
        break;
      }
    }

    if (!sessionFound) return null;

    var sheetUsers = ss.getSheetByName(CONFIG.SHEETS.USERS);
    var usersData = sheetUsers.getDataRange().getValues();
    var headers = usersData[0];
    var col = {};
    for (var h = 0; h < headers.length; h++) col[headers[h]] = h;

    for (var u = 1; u < usersData.length; u++) {
      if (usersData[u][col.id] === sessionFound.uid) {
        var aktif = usersData[u][col.aktif];
        if (aktif !== true && String(aktif).toUpperCase() !== "TRUE") {
          return null;
        }
        return {
          id: usersData[u][col.id],
          nama: usersData[u][col.nama],
          username: usersData[u][col.username],
          role: usersData[u][col.role],
          nip: usersData[u][col.nip],
          jabatan: usersData[u][col.jabatan],
          noHp: usersData[u][col.noHp],
          lokasiId: usersData[u][col.lokasiId]
        };
      }
    }

    return null;
  },

  logout: function(token) {
    if (!token) return { ok: true };
    var ss = getSpreadsheet();
    var sheetSesi = ss.getSheetByName(CONFIG.SHEETS.SESI);
    var data = sheetSesi.getDataRange().getValues();
    var tokenHash = Util.hashToken(token);

    for (var i = 1; i < data.length; i++) {
      if (data[i][0] === tokenHash) {
        sheetSesi.deleteRow(i + 1);
        break;
      }
    }
    return { ok: true, data: { message: "Logout berhasil." } };
  }
};

// ============================================================================
// 5. MODUL USERS (MANAJEMEN PENGGUNA)
// ============================================================================
var Users = {
  getUsers: function(actor, options) {
    if (actor.role !== "Admin") {
      return { ok: false, error: "Akses ditolak. Hanya Admin yang dapat melihat pengguna." };
    }

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.USERS);
    var data = sheet.getDataRange().getValues();
    if (data.length <= 1) return { ok: true, data: { users: [] } };

    var headers = data[0];
    var col = {};
    for (var i = 0; i < headers.length; i++) col[headers[i]] = i;

    var opt = options || {};
    var search = (opt.search || "").toLowerCase().trim();
    var roleFilter = opt.role || "";

    var users = [];
    for (var r = 1; r < data.length; r++) {
      var row = data[r];
      var nama = String(row[col.nama] || "");
      var username = String(row[col.username] || "");
      var role = String(row[col.role] || "");
      var nip = String(row[col.nip] || "");
      var jabatan = String(row[col.jabatan] || "");
      var noHp = String(row[col.noHp] || "");
      var lokasiId = String(row[col.lokasiId] || "");
      var aktif = row[col.aktif] === true || String(row[col.aktif]).toUpperCase() === "TRUE";

      if (search) {
        var matchNama = nama.toLowerCase().indexOf(search) !== -1;
        var matchUser = username.toLowerCase().indexOf(search) !== -1;
        var matchNip = nip.toLowerCase().indexOf(search) !== -1;
        if (!matchNama && !matchUser && !matchNip) continue;
      }

      if (roleFilter && role !== roleFilter) continue;

      users.push({
        id: row[col.id],
        nama: nama,
        username: username,
        role: role,
        nip: nip,
        jabatan: jabatan,
        noHp: noHp,
        lokasiId: lokasiId,
        aktif: aktif,
        createdAt: row[col.createdAt],
        lastLogin: row[col.lastLogin]
      });
    }

    return { ok: true, data: { users: users } };
  },

  addUser: function(actor, payload) {
    if (actor.role !== "Admin") {
      return { ok: false, error: "Akses ditolak." };
    }

    var nama = Util.sanitizeString(payload.nama);
    var username = Util.sanitizeString(payload.username).toLowerCase();
    var password = payload.password;
    var role = payload.role;
    var nip = Util.sanitizeString(payload.nip || "-");
    var jabatan = Util.sanitizeString(payload.jabatan || "-");
    var noHp = Util.sanitizeString(payload.noHp || "-");
    var lokasiId = payload.lokasiId || "LOK-001";

    if (!nama || !username || !password || !role) {
      return { ok: false, error: "Nama, username, password, dan role wajib diisi." };
    }

    var allowedRoles = ["Admin", "Pengawas", "Pengurus", "Pegawai"];
    if (allowedRoles.indexOf(role) === -1) {
      return { ok: false, error: "Role tidak valid." };
    }

    if (password.length < 6) {
      return { ok: false, error: "Password minimal 6 karakter." };
    }

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.USERS);
    var data = sheet.getDataRange().getValues();
    var colUser = 2;
    for (var r = 1; r < data.length; r++) {
      if (String(data[r][colUser]).trim().toLowerCase() === username) {
        return { ok: false, error: "Username '" + username + "' sudah terdaftar." };
      }
    }

    var newId = "USR-" + new Date().getTime().toString(36).toUpperCase();
    var salt = Util.generateRandomString(16);
    var passHash = Util.hashPassword(password, salt);
    var now = Util.formatDateTime(new Date());

    sheet.appendRow([
      newId, nama, username, passHash, salt, role,
      nip, jabatan, noHp, lokasiId, true, now, "-", 0, "-"
    ]);

    Util.logAudit(actor.id, "USER_TAMBAH", newId, { nama: nama, username: username, role: role });
    return { ok: true, data: { message: "Pengguna berhasil ditambahkan.", userId: newId } };
  },

  updateUser: function(actor, payload) {
    if (actor.role !== "Admin") return { ok: false, error: "Akses ditolak." };
    var targetId = payload.id;
    if (!targetId) return { ok: false, error: "ID pengguna tidak disertakan." };

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.USERS);
    var data = sheet.getDataRange().getValues();
    var headers = data[0];
    var col = {};
    for (var i = 0; i < headers.length; i++) col[headers[i]] = i;

    var rowIndex = -1;
    for (var r = 1; r < data.length; r++) {
      if (data[r][col.id] === targetId) {
        rowIndex = r + 1;
        break;
      }
    }
    if (rowIndex === -1) return { ok: false, error: "Pengguna tidak ditemukan." };

    if (payload.nama !== undefined) sheet.getRange(rowIndex, col.nama + 1).setValue(Util.sanitizeString(payload.nama));
    if (payload.role !== undefined) sheet.getRange(rowIndex, col.role + 1).setValue(payload.role);
    if (payload.nip !== undefined) sheet.getRange(rowIndex, col.nip + 1).setValue(Util.sanitizeString(payload.nip));
    if (payload.jabatan !== undefined) sheet.getRange(rowIndex, col.jabatan + 1).setValue(Util.sanitizeString(payload.jabatan));
    if (payload.noHp !== undefined) sheet.getRange(rowIndex, col.noHp + 1).setValue(Util.sanitizeString(payload.noHp));
    if (payload.lokasiId !== undefined) sheet.getRange(rowIndex, col.lokasiId + 1).setValue(payload.lokasiId);

    Util.logAudit(actor.id, "USER_UPDATE", targetId, { updateBy: actor.username });
    return { ok: true, data: { message: "Data pengguna berhasil diperbarui." } };
  },

  toggleStatus: function(actor, payload) {
    if (actor.role !== "Admin") return { ok: false, error: "Akses ditolak." };
    var targetId = payload.id;
    var aktif = payload.aktif === true;

    if (targetId === actor.id && !aktif) {
      return { ok: false, error: "Anda tidak dapat menonaktifkan akun Admin Anda sendiri." };
    }

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.USERS);
    var data = sheet.getDataRange().getValues();
    var headers = data[0];
    var col = {};
    for (var i = 0; i < headers.length; i++) col[headers[i]] = i;

    var rowIndex = -1;
    for (var r = 1; r < data.length; r++) {
      if (data[r][col.id] === targetId) {
        rowIndex = r + 1;
        break;
      }
    }
    if (rowIndex === -1) return { ok: false, error: "Pengguna tidak ditemukan." };

    sheet.getRange(rowIndex, col.aktif + 1).setValue(aktif);

    if (!aktif) {
      var sheetSesi = ss.getSheetByName(CONFIG.SHEETS.SESI);
      var sesiData = sheetSesi.getDataRange().getValues();
      for (var s = sesiData.length - 1; s >= 1; s--) {
        if (sesiData[s][1] === targetId) {
          sheetSesi.deleteRow(s + 1);
        }
      }
    }

    Util.logAudit(actor.id, "USER_TOGGLE_STATUS", targetId, { aktif: aktif });
    return { ok: true, data: { message: "Status pengguna berhasil diubah." } };
  },

  resetPassword: function(actor, payload) {
    if (actor.role !== "Admin") return { ok: false, error: "Akses ditolak." };
    var targetId = payload.id;
    var newPassword = payload.newPassword;
    if (!targetId || !newPassword || newPassword.length < 6) {
      return { ok: false, error: "Password baru minimal 6 karakter." };
    }

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.USERS);
    var data = sheet.getDataRange().getValues();
    var headers = data[0];
    var col = {};
    for (var i = 0; i < headers.length; i++) col[headers[i]] = i;

    var rowIndex = -1;
    for (var r = 1; r < data.length; r++) {
      if (data[r][col.id] === targetId) {
        rowIndex = r + 1;
        break;
      }
    }
    if (rowIndex === -1) return { ok: false, error: "Pengguna tidak ditemukan." };

    var newSalt = Util.generateRandomString(16);
    var newHash = Util.hashPassword(newPassword, newSalt);

    sheet.getRange(rowIndex, col.salt + 1).setValue(newSalt);
    sheet.getRange(rowIndex, col.passwordHash + 1).setValue(newHash);
    sheet.getRange(rowIndex, col.gagalLogin + 1).setValue(0);
    sheet.getRange(rowIndex, col.terkunciSampai + 1).setValue("-");

    Util.logAudit(actor.id, "USER_RESET_PASSWORD", targetId, {});
    return { ok: true, data: { message: "Password pengguna berhasil direset." } };
  }
};

// ============================================================================
// 6. MODUL LOKASI & JAM KERJA
// ============================================================================
var Lokasi = {
  getLokasiList: function(actor) {
    var cache = CacheService.getScriptCache();
    var cached = cache.get("CACHE_LOKASI_LIST");
    if (cached) {
      try { return { ok: true, data: { lokasi: JSON.parse(cached) } }; } catch (e) {}
    }

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.LOKASI);
    var data = sheet.getDataRange().getValues();
    if (data.length <= 1) return { ok: true, data: { lokasi: [] } };

    var headers = data[0];
    var col = {};
    for (var i = 0; i < headers.length; i++) col[headers[i]] = i;

    var list = [];
    for (var r = 1; r < data.length; r++) {
      var row = data[r];
      var aktif = row[col.aktif] === true || String(row[col.aktif]).toUpperCase() === "TRUE";
      list.push({
        id: row[col.id],
        nama: row[col.nama],
        alamat: row[col.alamat],
        lat: Number(row[col.lat]),
        lng: Number(row[col.lng]),
        radiusMeter: Number(row[col.radiusMeter] || 50),
        aktif: aktif
      });
    }

    cache.put("CACHE_LOKASI_LIST", JSON.stringify(list), CONFIG.CACHE.EXPIRY_SECONDS);
    return { ok: true, data: { lokasi: list } };
  },

  addLokasi: function(actor, payload) {
    if (actor.role !== "Admin") return { ok: false, error: "Akses ditolak." };
    var nama = Util.sanitizeString(payload.nama);
    var alamat = Util.sanitizeString(payload.alamat);
    var lat = Number(payload.lat);
    var lng = Number(payload.lng);
    var radius = Number(payload.radiusMeter || 50);

    if (!nama || isNaN(lat) || isNaN(lng)) {
      return { ok: false, error: "Nama lokasi, latitude, dan longitude wajib diisi." };
    }

    var newId = "LOK-" + new Date().getTime().toString(36).toUpperCase();
    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.LOKASI);
    sheet.appendRow([newId, nama, alamat, lat, lng, radius, true]);

    CacheService.getScriptCache().remove("CACHE_LOKASI_LIST");
    Util.logAudit(actor.id, "LOKASI_TAMBAH", newId, { nama: nama, lat: lat, lng: lng, radius: radius });
    return { ok: true, data: { message: "Lokasi berhasil ditambahkan.", id: newId } };
  },

  updateLokasi: function(actor, payload) {
    if (actor.role !== "Admin") return { ok: false, error: "Akses ditolak." };
    var targetId = payload.id;
    if (!targetId) return { ok: false, error: "ID lokasi tidak disertakan." };

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.LOKASI);
    var data = sheet.getDataRange().getValues();
    var headers = data[0];
    var col = {};
    for (var i = 0; i < headers.length; i++) col[headers[i]] = i;

    var rowIndex = -1;
    for (var r = 1; r < data.length; r++) {
      if (data[r][col.id] === targetId) {
        rowIndex = r + 1;
        break;
      }
    }
    if (rowIndex === -1) return { ok: false, error: "Lokasi tidak ditemukan." };

    if (payload.nama !== undefined) sheet.getRange(rowIndex, col.nama + 1).setValue(Util.sanitizeString(payload.nama));
    if (payload.alamat !== undefined) sheet.getRange(rowIndex, col.alamat + 1).setValue(Util.sanitizeString(payload.alamat));
    if (payload.lat !== undefined && !isNaN(Number(payload.lat))) sheet.getRange(rowIndex, col.lat + 1).setValue(Number(payload.lat));
    if (payload.lng !== undefined && !isNaN(Number(payload.lng))) sheet.getRange(rowIndex, col.lng + 1).setValue(Number(payload.lng));
    if (payload.radiusMeter !== undefined && !isNaN(Number(payload.radiusMeter))) sheet.getRange(rowIndex, col.radiusMeter + 1).setValue(Number(payload.radiusMeter));
    if (payload.aktif !== undefined) sheet.getRange(rowIndex, col.aktif + 1).setValue(payload.aktif === true);

    CacheService.getScriptCache().remove("CACHE_LOKASI_LIST");
    Util.logAudit(actor.id, "LOKASI_UPDATE", targetId, payload);
    return { ok: true, data: { message: "Lokasi berhasil diperbarui." } };
  }
};

var JamKerja = {
  getJamKerjaList: function(actor) {
    var cache = CacheService.getScriptCache();
    var cached = cache.get("CACHE_JAM_KERJA");
    if (cached) {
      try { return { ok: true, data: { jamKerja: JSON.parse(cached) } }; } catch (e) {}
    }

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.JAM_KERJA);
    var data = sheet.getDataRange().getValues();
    if (data.length <= 1) return { ok: true, data: { jamKerja: [] } };

    var headers = data[0];
    var col = {};
    for (var i = 0; i < headers.length; i++) col[headers[i]] = i;

    var list = [];
    for (var r = 1; r < data.length; r++) {
      var row = data[r];
      var aktif = row[col.aktif] === true || String(row[col.aktif]).toUpperCase() === "TRUE";
      list.push({
        id: row[col.id],
        nama: row[col.nama],
        jamMasuk: String(row[col.jamMasuk] || "08:00"),
        jamPulang: String(row[col.jamPulang] || "16:00"),
        toleransiMenit: Number(row[col.toleransiMenit] || 15),
        hariKerja: String(row[col.hariKerja] || "1,2,3,4,5,6"),
        aktif: aktif
      });
    }

    cache.put("CACHE_JAM_KERJA", JSON.stringify(list), CONFIG.CACHE.EXPIRY_SECONDS);
    return { ok: true, data: { jamKerja: list } };
  },

  updateJamKerja: function(actor, payload) {
    if (actor.role !== "Admin") return { ok: false, error: "Akses ditolak." };
    var targetId = payload.id;
    if (!targetId) return { ok: false, error: "ID Jam Kerja tidak disertakan." };

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.JAM_KERJA);
    var data = sheet.getDataRange().getValues();
    var headers = data[0];
    var col = {};
    for (var i = 0; i < headers.length; i++) col[headers[i]] = i;

    var rowIndex = -1;
    for (var r = 1; r < data.length; r++) {
      if (data[r][col.id] === targetId) {
        rowIndex = r + 1;
        break;
      }
    }
    if (rowIndex === -1) return { ok: false, error: "Jam kerja tidak ditemukan." };

    if (payload.nama !== undefined) sheet.getRange(rowIndex, col.nama + 1).setValue(Util.sanitizeString(payload.nama));
    if (payload.jamMasuk !== undefined) sheet.getRange(rowIndex, col.jamMasuk + 1).setValue(String(payload.jamMasuk).trim());
    if (payload.jamPulang !== undefined) sheet.getRange(rowIndex, col.jamPulang + 1).setValue(String(payload.jamPulang).trim());
    if (payload.toleransiMenit !== undefined) sheet.getRange(rowIndex, col.toleransiMenit + 1).setValue(Number(payload.toleransiMenit));
    if (payload.hariKerja !== undefined) sheet.getRange(rowIndex, col.hariKerja + 1).setValue(String(payload.hariKerja).trim());

    CacheService.getScriptCache().remove("CACHE_JAM_KERJA");
    Util.logAudit(actor.id, "JAM_KERJA_UPDATE", targetId, payload);
    return { ok: true, data: { message: "Pengaturan jam kerja berhasil diperbarui." } };
  }
};

// ============================================================================
// 7. MODUL FOTO GOOGLE DRIVE (FOTO)
// ============================================================================
var Foto = {
  /**
   * Menyimpan foto base64 JPEG ke Google Drive Folder Koperasi
   */
  simpanFoto: function(base64Data, filename) {
    try {
      if (!base64Data) {
        throw new Error("Data foto selfie tidak ditemukan.");
      }

      // Bersihkan header Data URL jika ada (misal: "data:image/jpeg;base64,")
      var cleanBase64 = base64Data;
      var commaIdx = base64Data.indexOf(",");
      if (commaIdx !== -1) {
        cleanBase64 = base64Data.substring(commaIdx + 1);
      }

      var decoded = Utilities.base64Decode(cleanBase64);
      if (decoded.length > CONFIG.PRESENSI.maxPhotoSizeBytes) {
        throw new Error("Ukuran foto melebihi batas " + Math.round(CONFIG.PRESENSI.maxPhotoSizeBytes / 1024) + " KB.");
      }

      var blob = Utilities.newBlob(decoded, "image/jpeg", filename);
      var folder = getFotoFolder();
      var file = folder.createFile(blob);

      var fileUrl = "-";
      if (CONFIG.FOTO_PUBLIK_LINK) {
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        fileUrl = file.getUrl();
      }

      return {
        fileId: file.getId(),
        fileUrl: fileUrl
      };
    } catch (err) {
      Logger.log("Gagal menyimpan foto ke Drive: " + err.toString());
      throw new Error("Penyimpanan foto gagal: " + err.message);
    }
  },

  /**
   * Mengambil foto sebagai base64 dengan verifikasi hak akses
   */
  getFotoBase64: function(actor, fileId) {
    if (!fileId || fileId === "-") {
      return { ok: false, error: "ID file foto tidak valid." };
    }

    // Role Admin & Pengawas diizinkan melihat semua foto; role lain hanya foto miliknya
    if (actor.role !== "Admin" && actor.role !== "Pengawas") {
      var ss = getSpreadsheet();
      var sheetAbsen = ss.getSheetByName(CONFIG.SHEETS.ABSENSI);
      var data = sheetAbsen.getDataRange().getValues();
      var colFileId = 13;
      var colUid = 3;
      var isOwner = false;
      for (var i = 1; i < data.length; i++) {
        if (data[i][colFileId] === fileId && data[i][colUid] === actor.id) {
          isOwner = true;
          break;
        }
      }
      if (!isOwner) {
        return { ok: false, error: "Akses ditolak. Anda tidak berhak melihat foto ini." };
      }
    }

    try {
      var file = DriveApp.getFileById(fileId);
      var blob = file.getBlob();
      var base64 = Utilities.base64Encode(blob.getBytes());
      return {
        ok: true,
        data: {
          base64: "data:image/jpeg;base64," + base64,
          mimeType: blob.getContentType(),
          nama: file.getName()
        }
      };
    } catch (e) {
      return { ok: false, error: "Foto tidak ditemukan di Google Drive." };
    }
  }
};

// ============================================================================
// 8. MODUL ABSENSI (PRESENSI GEOFENCING + VALIDASI SERVER)
// ============================================================================
var Absensi = {
  /**
   * Catat Presensi Masuk / Pulang dengan Validasi Server Ketat
   */
  submitPresensi: function(actor, payload) {
    // 1. Role Check: Hanya Pegawai dan Pengurus yang boleh melakukan presensi
    if (actor.role !== "Pegawai" && actor.role !== "Pengurus") {
      return {
        ok: false,
        error: "Role '" + actor.role + "' tidak diizinkan melakukan presensi kerja."
      };
    }

    var type = String(payload.type || "").toLowerCase();
    if (type !== "masuk" && type !== "pulang") {
      return { ok: false, error: "Tipe presensi tidak valid. Harus 'masuk' atau 'pulang'." };
    }

    var lat = Number(payload.lat);
    var lng = Number(payload.lng);
    var accuracy = Number(payload.accuracy || 0);
    var mockDetected = payload.mockDetected === true;
    var devOptions = payload.devOptions === true;
    var deviceModel = Util.sanitizeString(payload.deviceModel || "Browser");
    var androidVersion = Util.sanitizeString(payload.androidVersion || "-");
    var appVersion = Util.sanitizeString(payload.appVersion || "1.0.0");
    var fotoBase64 = payload.fotoBase64;

    // 2. Anti-Kecurangan: Deteksi Mock Location & Developer Options
    if (mockDetected || devOptions) {
      Util.logAudit(actor.id, "PRESENSI_DITOLAK_MOCK", type, {
        mockDetected: mockDetected,
        devOptions: devOptions,
        deviceModel: deviceModel
      });
      return {
        ok: false,
        error: "Presensi ditolak! Mock Location atau Developer Options terdeteksi aktif pada perangkat."
      };
    }

    // 3. Validasi Akurasi GPS (Maksimal 50 meter)
    if (isNaN(lat) || isNaN(lng) || accuracy <= 0 || accuracy > CONFIG.PRESENSI.maxGpsAccuracyMeters) {
      return {
        ok: false,
        error: "Akurasi GPS perangkat tidak memadai (" + Math.round(accuracy) + "m). Harap berdiri di area terbuka (maks 50m)."
      };
    }

    // 4. Validasi Foto Selfie Live
    if (!fotoBase64) {
      return { ok: false, error: "Foto selfie kamera live wajib disertakan." };
    }

    // Gunakan LockService agar tidak ada race-condition submit ganda simultan
    var lock = LockService.getScriptLock();
    try {
      lock.waitLock(10000); // Tunggu hingga 10 detik
    } catch (e) {
      return { ok: false, error: "Server sibuk memproses presensi lain. Silakan coba lagi." };
    }

    try {
      var ss = getSpreadsheet();
      var sheetAbsensi = ss.getSheetByName(CONFIG.SHEETS.ABSENSI);
      var absensiData = sheetAbsensi.getDataRange().getValues();

      var now = new Date();
      var dayKey = Util.getDayKey(now);
      var recordId = actor.id + "_" + dayKey + "_" + type;

      // 5. Cek Anti-Duplikat: Apakah ID presensi hari ini sudah ada
      var colId = 0;
      var colDayKey = 1;
      var colUid = 3;
      var colType = 7;

      var sudahMasuk = false;
      var sudahPulang = false;

      for (var r = 1; r < absensiData.length; r++) {
        var row = absensiData[r];
        if (row[colId] === recordId) {
          return {
            ok: false,
            error: "Anda sudah melakukan presensi " + type + " untuk hari ini."
          };
        }
        if (row[colUid] === actor.id && String(row[colDayKey]) === dayKey) {
          if (row[colType] === "masuk") sudahMasuk = true;
          if (row[colType] === "pulang") sudahPulang = true;
        }
      }

      // 6. Tolak Pulang Tanpa Masuk Terlebih Dahulu
      if (type === "pulang" && !sudahMasuk) {
        return {
          ok: false,
          error: "Anda belum melakukan presensi MASUK hari ini. Tidak dapat melakukan presensi pulang."
        };
      }

      // 7. Ambil Data Lokasi Penugasan Pengguna & Hitung Ulang Jarak Haversine
      var lokasiListRes = Lokasi.getLokasiList(actor);
      var lokasiTarget = null;
      if (lokasiListRes.ok && lokasiListRes.data.lokasi.length > 0) {
        var lokList = lokasiListRes.data.lokasi;
        for (var l = 0; l < lokList.length; l++) {
          if (lokList[l].id === actor.lokasiId) {
            lokasiTarget = lokList[l];
            break;
          }
        }
        if (!lokasiTarget) lokasiTarget = lokList[0]; // fallback kantor utama
      }

      if (!lokasiTarget) {
        return { ok: false, error: "Titik lokasi kantor tidak ditemukan dalam konfigurasi sistem." };
      }

      // Hitung Jarak Aktual Menggunakan Rumus Haversine di Server
      var jarakMeter = Util.haversineDistance(lat, lng, lokasiTarget.lat, lokasiTarget.lng);
      var dalamRadius = jarakMeter <= lokasiTarget.radiusMeter;

      // Tolak jika di luar radius geofence kantor
      if (!dalamRadius) {
        return {
          ok: false,
          error: "Presensi ditolak! Posisi Anda berada di luar radius kantor (" + jarakMeter + "m dari batas toleransi " + lokasiTarget.radiusMeter + "m)."
        };
      }

      // 8. Simpan Foto Selfie ke Google Drive
      var photoFileName = actor.id + "_" + dayKey + "_" + type + ".jpg";
      var uploadRes = Foto.simpanFoto(fotoBase64, photoFileName);

      // 9. Tulis Baris Absensi ke Google Sheets
      var timestampServerStr = Util.formatDateTime(now);
      sheetAbsensi.appendRow([
        recordId,
        dayKey,
        timestampServerStr,
        actor.id,
        actor.nama,
        actor.role,
        lokasiTarget.id,
        type,
        lat,
        lng,
        accuracy,
        jarakMeter,
        dalamRadius,
        uploadRes.fileId,
        uploadRes.fileUrl,
        deviceModel,
        androidVersion,
        appVersion,
        false, // mockDetected
        false  // devOptions
      ]);

      // 10. Hitung Status Keterlambatan Berdasarkan Jam Operasional
      var statusKeterangan = Absensi.hitungStatusOperasional(now, type);

      Util.logAudit(actor.id, "PRESENSI_BERHASIL", recordId, {
        type: type,
        jarakMeter: jarakMeter,
        status: statusKeterangan
      });

      return {
        ok: true,
        data: {
          id: recordId,
          type: type,
          timestampServer: timestampServerStr,
          jarakMeter: jarakMeter,
          dalamRadius: true,
          statusOperasional: statusKeterangan,
          lokasiNama: lokasiTarget.nama
        }
      };

    } finally {
      lock.releaseLock();
    }
  },

  /**
   * Menghitung status kedisiplinan kerja secara objektif dari Jam Kerja Server
   */
  hitungStatusOperasional: function(dateServer, type) {
    try {
      var jamKerjaRes = JamKerja.getJamKerjaList({ role: "SYSTEM" });
      if (!jamKerjaRes.ok || jamKerjaRes.data.jamKerja.length === 0) {
        return "Tercatat";
      }

      var aturan = jamKerjaRes.data.jamKerja[0];
      var jamMasukParts = aturan.jamMasuk.split(":");
      var jamPulangParts = aturan.jamPulang.split(":");
      var toleransi = Number(aturan.toleransiMenit || 15);

      var waktuMasukBatas = new Date(dateServer);
      waktuMasukBatas.setHours(Number(jamMasukParts[0]), Number(jamMasukParts[1]), 0, 0);

      var batasToleransi = new Date(waktuMasukBatas.getTime() + toleransi * 60 * 1000);

      var waktuPulangStandar = new Date(dateServer);
      waktuPulangStandar.setHours(Number(jamPulangParts[0]), Number(jamPulangParts[1]), 0, 0);

      if (type === "masuk") {
        if (dateServer.getTime() <= batasToleransi.getTime()) {
          return "Tepat Waktu";
        } else {
          var telatMenit = Math.ceil((dateServer.getTime() - waktuMasukBatas.getTime()) / (60 * 1000));
          return "Terlambat (" + telatMenit + " menit)";
        }
      } else {
        if (dateServer.getTime() >= waktuPulangStandar.getTime()) {
          return "Selesai Jam Kerja";
        } else {
          var cepatMenit = Math.ceil((waktuPulangStandar.getTime() - dateServer.getTime()) / (60 * 1000));
          return "Pulang Cepat (" + cepatMenit + " menit)";
        }
      }
    } catch (e) {
      return "Tercatat";
    }
  },

  /**
   * Mengambil status presensi hari ini untuk pengguna aktif
   */
  getPresensiHariIni: function(actor) {
    var ss = getSpreadsheet();
    var sheetAbsensi = ss.getSheetByName(CONFIG.SHEETS.ABSENSI);
    var data = sheetAbsensi.getDataRange().getValues();
    var dayKey = Util.getDayKey(new Date());

    var colDayKey = 1;
    var colUid = 3;
    var colType = 7;
    var colTime = 2;
    var colJarak = 11;
    var colFileId = 13;

    var hasil = {
      masuk: null,
      pulang: null,
      dayKey: dayKey
    };

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (row[colUid] === actor.id && String(row[colDayKey]) === dayKey) {
        var t = row[colType];
        hasil[t] = {
          id: row[0],
          timestamp: row[colTime],
          jarakMeter: row[colJarak],
          fotoFileId: row[colFileId]
        };
      }
    }

    return { ok: true, data: hasil };
  },

  /**
   * Mengambil riwayat presensi pribadi (Pegawai / Pengurus)
   */
  getRiwayatPribadi: function(actor, options) {
    var ss = getSpreadsheet();
    var sheetAbsensi = ss.getSheetByName(CONFIG.SHEETS.ABSENSI);
    var data = sheetAbsensi.getDataRange().getValues();
    if (data.length <= 1) return { ok: true, data: { riwayat: [] } };

    var opt = options || {};
    var limit = Number(opt.limit || 31);
    var colUid = 3;

    var list = [];
    for (var r = data.length - 1; r >= 1; r--) {
      var row = data[r];
      if (row[colUid] === actor.id) {
        list.push({
          id: row[0],
          dayKey: row[1],
          timestamp: row[2],
          type: row[7],
          lat: row[8],
          lng: row[9],
          accuracy: row[10],
          jarakMeter: row[11],
          dalamRadius: row[12],
          fotoFileId: row[13],
          deviceModel: row[15]
        });
        if (list.length >= limit) break;
      }
    }

    return { ok: true, data: { riwayat: list } };
  }
};

// ============================================================================
// 9. MODUL LAPORAN & MONITORING (LAPORAN)
// ============================================================================
var Laporan = {
  /**
   * Rekap Data Presensi Berdasarkan Role
   * - Pengurus: Rekap seluruh Pegawai
   * - Admin & Pengawas: Rekap seluruh Pegawai + Pengurus
   */
  getRekap: function(actor, options) {
    if (actor.role === "Pegawai") {
      return { ok: false, error: "Akses ditolak. Pegawai hanya dapat mengakses riwayat pribadi." };
    }

    var opt = options || {};
    var startDate = opt.startDate ? String(opt.startDate).replace(/-/g, "") : "";
    var endDate = opt.endDate ? String(opt.endDate).replace(/-/g, "") : "";
    var search = (opt.search || "").toLowerCase().trim();

    var ss = getSpreadsheet();
    var sheetAbsensi = ss.getSheetByName(CONFIG.SHEETS.ABSENSI);
    var data = sheetAbsensi.getDataRange().getValues();
    if (data.length <= 1) return { ok: true, data: { records: [] } };

    var records = [];
    for (var r = data.length - 1; r >= 1; r--) {
      var row = data[r];
      var roleRow = String(row[5] || "");
      var dayKeyRow = String(row[1] || "");
      var namaRow = String(row[4] || "");
      var uidRow = String(row[3] || "");

      // Role filter check: Pengurus hanya boleh melihat Pegawai
      if (actor.role === "Pengurus" && roleRow !== "Pegawai") {
        continue;
      }

      // Filter Rentang Tanggal (dayKey YYYYMMDD)
      if (startDate && dayKeyRow < startDate) continue;
      if (endDate && dayKeyRow > endDate) continue;

      // Filter Pencarian Nama / NIP
      if (search && namaRow.toLowerCase().indexOf(search) === -1 && uidRow.toLowerCase().indexOf(search) === -1) {
        continue;
      }

      records.push({
        id: row[0],
        dayKey: row[1],
        timestamp: row[2],
        uid: row[3],
        nama: row[4],
        role: row[5],
        lokasiId: row[6],
        type: row[7],
        lat: row[8],
        lng: row[9],
        accuracy: row[10],
        jarakMeter: row[11],
        dalamRadius: row[12],
        fotoFileId: row[13],
        fotoUrl: row[14],
        deviceModel: row[15],
        androidVersion: row[16],
        appVersion: row[17],
        mockDetected: row[18],
        devOptions: row[19]
      });

      if (records.length >= 500) break; // Batasi batch 500 baris agar respons cepat
    }

    return { ok: true, data: { records: records } };
  }
};

// ============================================================================
// 10. MODUL AUDIT LOG (AUDIT)
// ============================================================================
var Audit = {
  getLogs: function(actor, options) {
    if (actor.role !== "Admin" && actor.role !== "Pengawas") {
      return { ok: false, error: "Akses ditolak. Hanya Admin dan Pengawas yang dapat melihat Audit Log." };
    }

    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(CONFIG.SHEETS.AUDIT_LOG);
    var data = sheet.getDataRange().getValues();
    if (data.length <= 1) return { ok: true, data: { logs: [] } };

    var opt = options || {};
    var limit = Number(opt.limit || 50);

    var logs = [];
    for (var r = data.length - 1; r >= 1; r--) {
      logs.push({
        timestamp: data[r][0],
        aktorUid: data[r][1],
        aksi: data[r][2],
        target: data[r][3],
        detail: data[r][4]
      });
      if (logs.length >= limit) break;
    }

    return { ok: true, data: { logs: logs } };
  }
};

// ============================================================================
// 11. ROUTER UTAMA: doGet & doPost
// ============================================================================

function doGet(e) {
  var serverTime = Util.formatDateTime(new Date());
  return Util.jsonResponse({
    ok: true,
    data: {
      app: CONFIG.ORG.nama,
      status: "ONLINE",
      serverTime: serverTime,
      timezone: CONFIG.ORG.timezone,
      timestamp: new Date().getTime()
    }
  });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return Util.jsonResponse({ ok: false, error: "Permintaan tidak memiliki payload data." });
    }

    var body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return Util.jsonResponse({ ok: false, error: "Format payload JSON tidak valid." });
    }

    var action = body.action;
    var payload = body.payload || {};
    var token = body.token || null;

    // 1. Aksi Publik
    if (action === "ping") {
      return Util.jsonResponse({
        ok: true,
        data: {
          serverTime: Util.formatDateTime(new Date()),
          timestamp: new Date().getTime()
        }
      });
    }

    if (action === "login") {
      return Util.jsonResponse(Auth.login(payload.username, payload.password));
    }

    // 2. Validasi Sesi Pengguna
    var authUser = Auth.validateSession(token);
    if (!authUser) {
      return Util.jsonResponse({
        ok: false,
        error: "Sesi tidak valid atau telah kedaluwarsa. Silakan login kembali."
      });
    }

    // 3. Router Berdasarkan Aksi
    if (action === "logout") return Util.jsonResponse(Auth.logout(token));
    if (action === "getProfile") return Util.jsonResponse({ ok: true, data: { user: authUser } });

    // Modul Users
    if (action === "getUsers") return Util.jsonResponse(Users.getUsers(authUser, payload));
    if (action === "addUser") return Util.jsonResponse(Users.addUser(authUser, payload));
    if (action === "updateUser") return Util.jsonResponse(Users.updateUser(authUser, payload));
    if (action === "toggleUserStatus") return Util.jsonResponse(Users.toggleStatus(authUser, payload));
    if (action === "resetPassword") return Util.jsonResponse(Users.resetPassword(authUser, payload));

    // Modul Lokasi & Jam Kerja
    if (action === "getLokasiList") return Util.jsonResponse(Lokasi.getLokasiList(authUser));
    if (action === "addLokasi") return Util.jsonResponse(Lokasi.addLokasi(authUser, payload));
    if (action === "updateLokasi") return Util.jsonResponse(Lokasi.updateLokasi(authUser, payload));
    if (action === "getJamKerjaList") return Util.jsonResponse(JamKerja.getJamKerjaList(authUser));
    if (action === "updateJamKerja") return Util.jsonResponse(JamKerja.updateJamKerja(authUser, payload));

    // Modul Absensi (Presensi Kerja)
    if (action === "submitPresensi") return Util.jsonResponse(Absensi.submitPresensi(authUser, payload));
    if (action === "getPresensiHariIni") return Util.jsonResponse(Absensi.getPresensiHariIni(authUser));
    if (action === "getRiwayatPribadi") return Util.jsonResponse(Absensi.getRiwayatPribadi(authUser, payload));

    // Modul Foto
    if (action === "getFoto") return Util.jsonResponse(Foto.getFotoBase64(authUser, payload.fileId));

    // Modul Laporan & Rekapitulasi
    if (action === "getRekap") return Util.jsonResponse(Laporan.getRekap(authUser, payload));

    // Modul Audit Log
    if (action === "getAuditLogs") return Util.jsonResponse(Audit.getLogs(authUser, payload));

    return Util.jsonResponse({
      ok: false,
      error: "Aksi '" + action + "' belum diimplementasikan atau tidak dikenal."
    });

  } catch (err) {
    Logger.log("Error doPost: " + err.toString());
    return Util.jsonResponse({
      ok: false,
      error: "Terjadi kesalahan internal server: " + err.message
    });
  }
}
