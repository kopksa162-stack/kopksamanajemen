import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  LogIn,
  LogOut,
  MapPin,
  RefreshCw,
} from 'lucide-react';
import { submitAbsensiAtomic } from '../services/firestoreService';
import {
  calculateDistanceMeters,
  computeStatusKedisiplinan,
  formatWitaReadableDate,
  formatWitaTimestampString,
  getDayKeyWita,
  getDeviceMetadata,
  getIsoDateWita,
  type AbsensiRecord,
  type AndroidLocationPayload,
  type EmployeeScheduleExceptionDoc,
  type GeoLocationState,
  type JamKerjaConfig,
  type LokasiKantor,
  type PresensiType,
  type UserProfile,
} from '../types';
import type { LeaveDoc } from '../types/kepegawaian';
import { getEffectiveWorkScheduleForDate } from '../utils/scheduleResolver';
import { formatTanggalDdMmmmYyyy } from '../utils/workdays';
import { CameraModal } from './CameraModal';

interface BerandaViewProps {
  profile: UserProfile;
  lokasi: LokasiKantor;
  jamKerja: JamKerjaConfig;
  employeeExceptions?: EmployeeScheduleExceptionDoc[];
  holidaysSet?: Set<string>;
  todayStatus: { masuk: AbsensiRecord | null; pulang: AbsensiRecord | null };
  approvedLeaveToday?: LeaveDoc | null;
  isSimulating?: boolean;
  onPresensiSuccess: (record: AbsensiRecord) => void;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const BerandaView: React.FC<BerandaViewProps> = ({
  profile,
  lokasi,
  jamKerja,
  employeeExceptions,
  holidaysSet,
  todayStatus,
  approvedLeaveToday,
  isSimulating = false,
  onPresensiSuccess,
  onToast,
}) => {
  const [geo, setGeo] = useState<GeoLocationState | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [activeType, setActiveType] = useState<PresensiType>('masuk');
  const [submitting, setSubmitting] = useState(false);

  const todayIso = getIsoDateWita();
  const todaySchedule = useMemo(
    () =>
      getEffectiveWorkScheduleForDate({
        uid: profile.uid,
        isoDate: todayIso,
        jamKerja,
        holidaysSet,
        exceptions: employeeExceptions,
      }),
    [profile.uid, todayIso, jamKerja, holidaysSet, employeeExceptions]
  );

  const evaluateCoordinates = useCallback(
    (
      lat: number,
      lng: number,
      accuracy: number,
      mockDetected: boolean,
      source: 'android' | 'browser'
    ) => {
      const distanceMeters = calculateDistanceMeters(lat, lng, lokasi.lat, lokasi.lng);
      const inRadius = distanceMeters <= lokasi.radiusMeter;
      const meta = getDeviceMetadata();

      setGeo({
        lat,
        lng,
        accuracy: Math.round(accuracy),
        distanceMeters,
        inRadius,
        mockDetected,
        devOptions: meta.devOptions,
        source,
        timestamp: Date.now(),
      });
      setGeoError(null);
      setGeoLoading(false);
    },
    [lokasi.lat, lokasi.lng, lokasi.radiusMeter]
  );

  const refreshLocation = useCallback(
    (showNotice = false) => {
      setGeoLoading(true);
      setGeoError(null);

      // Prioritas 1: Android Native Bridge anti-mock GPS
      if (
        window.AndroidBridge &&
        typeof window.AndroidBridge.requestSecureLocation === 'function'
      ) {
        window.onAndroidLocationReceived = (res: AndroidLocationPayload) => {
          if (
            res &&
            res.ok &&
            typeof res.latitude === 'number' &&
            typeof res.longitude === 'number'
          ) {
            evaluateCoordinates(
              res.latitude,
              res.longitude,
              res.accuracy ?? 15,
              Boolean(res.mockDetected),
              'android'
            );
            if (showNotice) onToast('Koordinat GPS Android berhasil diperbarui.', 'success');
          } else {
            setGeoLoading(false);
            setGeoError(res?.error || 'Sinyal GPS Android belum stabil. Coba di area terbuka.');
          }
        };
        window.AndroidBridge.requestSecureLocation();
        return;
      }

      // Prioritas 2: Browser W3C Geolocation
      if (!navigator.geolocation) {
        setGeoLoading(false);
        setGeoError('Peramban tidak mendukung layanan lokasi GPS.');
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          evaluateCoordinates(
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.accuracy,
            false,
            'browser'
          );
          if (showNotice) onToast('Lokasi GPS berhasil diperbarui.', 'success');
        },
        (err) => {
          setGeoLoading(false);
          let msg = 'Gagal mendapatkan lokasi GPS.';
          if (err.code === 1) msg = 'Izin akses lokasi ditolak. Aktifkan izin lokasi di pengaturan.';
          else if (err.code === 2) msg = 'Sinyal GPS tidak tersedia. Pastikan GPS perangkat aktif.';
          else if (err.code === 3) msg = 'Waktu tunggu pencarian GPS habis. Coba lagi.';
          setGeoError(msg);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    },
    [evaluateCoordinates, onToast]
  );

  useEffect(() => {
    refreshLocation(false);
  }, [refreshLocation]);

  const canCheckInRole = profile.role === 'Pegawai' || profile.role === 'Pengurus';

  const handleOpenPresensi = (type: PresensiType) => {
    if (!canCheckInRole) {
      onToast('Role Admin/Pengawas tidak melakukan presensi pegawai.', 'info');
      return;
    }
    if (!profile.aktif) {
      onToast('Akun Anda sedang dinonaktifkan oleh Admin.', 'error');
      return;
    }
    if (!geo) {
      onToast('Lokasi GPS belum terdeteksi. Tekan tombol Segarkan GPS.', 'error');
      return;
    }
    if (geo.mockDetected) {
      onToast('Fake GPS terdeteksi! Presensi diblokir oleh sistem keamanan.', 'error');
      return;
    }
    if (geo.accuracy > 200) {
      onToast(
        `Akurasi GPS terlalu rendah (±${geo.accuracy} m, maks 200 m). Silakan berpindah ke area lebih terbuka.`,
        'error'
      );
      return;
    }
    if (!geo.inRadius) {
      onToast(
        `Anda berada ${geo.distanceMeters} m dari kantor (batas radius ${lokasi.radiusMeter} m).`,
        'error'
      );
      return;
    }
    if (type === 'masuk' && todayStatus.masuk) {
      onToast('Anda sudah melakukan presensi masuk hari ini.', 'info');
      return;
    }
    if (type === 'pulang' && !todayStatus.masuk) {
      onToast('Silakan lakukan Presensi Masuk terlebih dahulu.', 'error');
      return;
    }
    if (type === 'pulang' && todayStatus.pulang) {
      onToast('Anda sudah melakukan presensi pulang hari ini.', 'info');
      return;
    }

    if (approvedLeaveToday) {
      onToast(
        `Peringatan: Anda tercatat sedang dalam masa ${approvedLeaveToday.jenisNama} hari ini (${formatTanggalDdMmmmYyyy(approvedLeaveToday.tglMulai)} s.d. ${formatTanggalDdMmmmYyyy(approvedLeaveToday.tglSelesai)}).`,
        'info'
      );
    }

    setActiveType(type);
    setCameraOpen(true);
  };

  const handleConfirmPresensi = async (fotoDataUrl: string) => {
    if (!geo) return;
    setSubmitting(true);
    try {
      const now = new Date();
      const dayKey = getDayKeyWita(now);
      const waktuWita = formatWitaTimestampString(now);
      const effectiveOnSubmit = getEffectiveWorkScheduleForDate({
        uid: profile.uid,
        isoDate: getIsoDateWita(now),
        jamKerja,
        holidaysSet,
        exceptions: employeeExceptions,
      });
      const statusKedisiplinan = computeStatusKedisiplinan(activeType, effectiveOnSubmit, now);
      const deviceMeta = getDeviceMetadata();

      if (isSimulating) {
        const simRecord: AbsensiRecord = {
          id: `SIM_${profile.uid}_${dayKey}_${activeType}`,
          uid: profile.uid,
          nama: profile.nama,
          nip: profile.nip,
          role: profile.role === 'Pengurus' ? 'Pengurus' : 'Pegawai',
          dayKey,
          waktuWita,
          lokasiId: lokasi.id || 'LOK-001',
          type: activeType,
          lat: geo.lat,
          lng: geo.lng,
          accuracy: geo.accuracy,
          jarakMeter: geo.distanceMeters,
          dalamRadius: geo.inRadius,
          statusKedisiplinan,
          deviceModel: 'Simulasi Admin (Tanpa Simpan Server)',
          androidVersion: deviceMeta.androidVersion,
          appVersion: 'SIM',
          mockDetected: geo.mockDetected,
          devOptions: geo.devOptions || deviceMeta.devOptions,
          hasPhoto: false,
          sumber: 'selfie',
        };
        setCameraOpen(false);
        onPresensiSuccess(simRecord);
        onToast(
          `Mode Simulasi: Uji presensi ${activeType === 'masuk' ? 'Masuk' : 'Pulang'} berhasil (${statusKedisiplinan}) — data server tidak diubah.`,
          'success'
        );
        return;
      }

      const saved = await submitAbsensiAtomic({
        profile,
        type: activeType,
        dayKey,
        waktuWita,
        lokasiId: lokasi.id || 'LOK-001',
        lat: geo.lat,
        lng: geo.lng,
        accuracy: geo.accuracy,
        jarakMeter: geo.distanceMeters,
        dalamRadius: geo.inRadius,
        statusKedisiplinan,
        deviceModel: deviceMeta.deviceModel,
        androidVersion: deviceMeta.androidVersion,
        devOptions: geo.devOptions || deviceMeta.devOptions,
        mockDetected: geo.mockDetected,
        fotoDataUrl,
      });

      setCameraOpen(false);
      onPresensiSuccess(saved);
      onToast(
        `Presensi ${activeType === 'masuk' ? 'Masuk' : 'Pulang'} berhasil tercatat (${statusKedisiplinan}).`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim presensi.';
      onToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSimulateOfficeGps = () => {
    evaluateCoordinates(lokasi.lat, lokasi.lng, 10, false, 'browser');
    onToast(
      'Mode Simulasi: Menggunakan titik koordinat kantor KSA agar Admin dapat menguji alur presensi.',
      'info'
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Identitas & Geofence */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 bg-[#0F2B5C] text-white rounded-3xl p-6 flex flex-col justify-between space-y-5 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs text-white/75">Selamat Datang,</p>
              <h2 className="text-xl font-bold tracking-tight">{profile.nama}</h2>
              <p className="text-xs text-white/80">
                {profile.jabatan} · {profile.nip} · {profile.role}
              </p>
            </div>
            <div className="text-right text-xs text-white/80 shrink-0">
              <p className="font-semibold text-[#EAB308]">{formatWitaReadableDate()}</p>
              <p className="mt-0.5 font-mono tabular-nums">
                {todaySchedule.aktif
                  ? `Shift ${todaySchedule.jamMasuk} – ${todaySchedule.jamPulang} WITA`
                  : 'Hari Libur / Non-Kerja'}
              </p>
              <p className="text-[11px] text-white/70 mt-0.5">{todaySchedule.sourceLabel}</p>
            </div>
          </div>

          {/* Geofencing Telemetry Box */}
          <div className="bg-white/10 rounded-2xl p-4 border border-white/15 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="mt-1 shrink-0">
                <span
                  className={`block w-2.5 h-2.5 rounded-full ${
                    geoLoading
                      ? 'bg-amber-400 animate-pulse'
                      : geo?.mockDetected
                      ? 'bg-red-500'
                      : geo?.inRadius
                      ? 'bg-emerald-400'
                      : 'bg-amber-400'
                  }`}
                />
              </div>
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-semibold truncate">{lokasi.nama}</p>
                {geoLoading ? (
                  <p className="text-xs text-white/80">Mencari titik koordinat GPS...</p>
                ) : geoError ? (
                  <p className="text-xs text-amber-200">{geoError}</p>
                ) : geo ? (
                  <p className="text-xs text-white/85 font-mono tabular-nums">
                    Jarak {geo.distanceMeters}m / batas {lokasi.radiusMeter}m · Akurasi ±{geo.accuracy}m
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isSimulating && (
                <button
                  type="button"
                  onClick={handleSimulateOfficeGps}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>Uji GPS Kantor</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => refreshLocation(true)}
                disabled={geoLoading}
                className="min-h-[40px] px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${geoLoading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Segarkan GPS</span>
              </button>
            </div>
          </div>
        </div>

        {/* Status Presensi Hari Ini & Tombol Aksi */}
        <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 flex flex-col justify-between space-y-5 shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#0F2B5C]" />
              <h3 className="text-sm font-bold text-slate-900">Presensi Hari Ini</h3>
            </div>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {todaySchedule.aktif
                ? `Toleransi ${todaySchedule.toleransiMenit} mnt`
                : 'Jadwal Non-Kerja'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-1">
              <span className="text-[11px] font-semibold text-slate-500">Masuk</span>
              {todayStatus.masuk ? (
                <>
                  <p className="text-base font-bold text-[#16A34A] font-mono tabular-nums">
                    {todayStatus.masuk.waktuWita.split(' ')[1] || '-'}
                  </p>
                  <p className="text-[11px] text-slate-600">{todayStatus.masuk.statusKedisiplinan}</p>
                </>
              ) : (
                <>
                  <p className="text-sm font-bold text-slate-400">Belum Masuk</p>
                  <p className="text-[11px] text-slate-400">Menunggu check-in</p>
                </>
              )}
            </div>

            <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-1">
              <span className="text-[11px] font-semibold text-slate-500">Pulang</span>
              {todayStatus.pulang ? (
                <>
                  <p className="text-base font-bold text-[#0F2B5C] font-mono tabular-nums">
                    {todayStatus.pulang.waktuWita.split(' ')[1] || '-'}
                  </p>
                  <p className="text-[11px] text-slate-600">{todayStatus.pulang.statusKedisiplinan}</p>
                </>
              ) : (
                <>
                  <p className="text-sm font-bold text-slate-400">Belum Pulang</p>
                  <p className="text-[11px] text-slate-400">
                    {todayStatus.masuk ? 'Siap presensi pulang' : 'Masuk dahulu'}
                  </p>
                </>
              )}
            </div>
          </div>

          {!todaySchedule.aktif && !approvedLeaveToday && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 text-xs flex items-start gap-2">
              <Clock className="w-4 h-4 text-[#0F2B5C] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-slate-900">
                  Hari Ini Terjadwal Non-Kerja ({todaySchedule.sourceLabel})
                </p>
                <p className="text-[11px] leading-relaxed text-slate-600">
                  {todaySchedule.isHoliday
                    ? 'Tanggal merah / hari libur kalender aktif. Jika ada penugasan lembur, ajukan melalui tab Lembur.'
                    : 'Anda tetap dapat melakukan presensi masuk/pulang apabila ditugaskan bekerja pada hari ini.'}
                </p>
              </div>
            </div>
          )}

          {approvedLeaveToday && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Peringatan: Hari Ini Anda Berstatus Cuti</p>
                <p className="text-[11px] leading-relaxed">
                  {approvedLeaveToday.jenisNama} disetujui ({formatTanggalDdMmmmYyyy(approvedLeaveToday.tglMulai)} s.d.{' '}
                  {formatTanggalDdMmmmYyyy(approvedLeaveToday.tglSelesai)}). Presensi harian tidak diwajibkan.
                </p>
              </div>
            </div>
          )}

          {canCheckInRole ? (
            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={() => handleOpenPresensi('masuk')}
                disabled={Boolean(todayStatus.masuk) || geoLoading}
                className="min-h-[48px] px-4 py-3 rounded-xl bg-[#16A34A] hover:bg-[#15803D] disabled:bg-slate-200 disabled:text-slate-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span className="whitespace-nowrap">Presensi Masuk</span>
              </button>

              <button
                type="button"
                onClick={() => handleOpenPresensi('pulang')}
                disabled={!todayStatus.masuk || Boolean(todayStatus.pulang) || geoLoading}
                className="min-h-[48px] px-4 py-3 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] disabled:bg-slate-200 disabled:text-slate-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span className="whitespace-nowrap">Presensi Pulang</span>
              </button>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
              Akun Anda memiliki role <span className="font-semibold">{profile.role}</span>. Gunakan menu Monitoring untuk memantau presensi staf.
            </div>
          )}
        </div>
      </div>

      {/* Informasi Radius & Keamanan */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          {geo?.mockDetected ? (
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          ) : geo?.inRadius ? (
            <CheckCircle2 className="w-5 h-5 text-[#16A34A] shrink-0 mt-0.5" />
          ) : (
            <MapPin className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          )}
          <div className="text-xs text-slate-600 space-y-0.5">
            <p className="font-semibold text-slate-900">
              {geo?.mockDetected
                ? 'Peringatan Keamanan: Lokasi Palsu (Mock GPS) Terdeteksi'
                : geo?.inRadius
                ? 'Anda berada di dalam radius geofence kantor'
                : 'Anda berada di luar radius geofence kantor'}
            </p>
            <p>
              Koordinat kantor: {lokasi.lat.toFixed(6)}, {lokasi.lng.toFixed(6)} · Radius maksimal {lokasi.radiusMeter} meter ·{' '}
              {lokasi.alamat}
            </p>
          </div>
        </div>
      </div>

      {geo && (
        <CameraModal
          isOpen={cameraOpen}
          type={activeType}
          nama={profile.nama}
          nip={profile.nip}
          lat={geo.lat}
          lng={geo.lng}
          distanceMeters={geo.distanceMeters}
          submitting={submitting}
          onClose={() => setCameraOpen(false)}
          onConfirm={handleConfirmPresensi}
        />
      )}
    </div>
  );
};
