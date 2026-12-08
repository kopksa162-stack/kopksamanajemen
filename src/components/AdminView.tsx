import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  Crosshair,
  Edit3,
  Eye,
  EyeOff,
  History,
  KeyRound,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  createUserInvite,
  createUsernameUserByAdmin,
  deleteEmployeeScheduleException,
  deleteUserInvite,
  fetchAllUsers,
  fetchAuditLogs,
  fetchEmployeeScheduleExceptions,
  fetchUserInvites,
  saveEmployeeScheduleException,
  saveJamKerja,
  saveLokasiKantor,
  toggleEmployeeScheduleExceptionActive,
  updateUserByAdmin,
} from '../services/firestoreService';
import { isValidUsername, normalizeUsername, normalizeWhatsAppNumber } from '../utils/authHelpers';
import {
  buildWeeklyScheduleFromJamKerja,
  summarizeWeeklyScheduleLabel,
} from '../utils/scheduleResolver';
import { formatTanggalDdMmmmYyyy } from '../utils/workdays';
import { readConfigDoc } from '../services/kepegawaianService';
import {
  DAY_KEYS_INDO,
  DAY_LABEL_INDO,
  getIsoDateWita,
  type AuditLog,
  type CombinedUserRow,
  type DayKeyIndo,
  type EmployeeScheduleExceptionDoc,
  type JamKerjaConfig,
  type LokasiKantor,
  type ScheduleExceptionScope,
  type UserInvite,
  type UserProfile,
  type UserRole,
  type WeeklyScheduleMap,
} from '../types';
import {
  DEFAULT_JABATAN_LIST,
  type FeatureFlagsConfig,
  type JabatanItem,
  type StatusKepegawaian,
} from '../types/kepegawaian';
import { KepegawaianFoundationPanel } from './KepegawaianFoundationPanel';

interface AdminViewProps {
  profile: UserProfile;
  lokasi: LokasiKantor;
  jamKerja: JamKerjaConfig;
  onLokasiUpdated: (next: LokasiKantor) => void;
  onJamKerjaUpdated: (next: JamKerjaConfig) => void;
  onScheduleExceptionsChanged?: () => void;
  onFeaturesChanged?: (next: FeatureFlagsConfig) => void;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

type AdminSubTab = 'lokasi' | 'pegawai' | 'jam_kerja' | 'kepegawaian' | 'audit';

export const AdminView: React.FC<AdminViewProps> = ({
  profile,
  lokasi,
  jamKerja,
  onLokasiUpdated,
  onJamKerjaUpdated,
  onScheduleExceptionsChanged,
  onFeaturesChanged,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<AdminSubTab>('lokasi');

  // Form Lokasi Kantor & Leaflet Map Refs
  const [lokNama, setLokNama] = useState(lokasi.nama);
  const [lokAlamat, setLokAlamat] = useState(lokasi.alamat);
  const [lokLat, setLokLat] = useState(lokasi.lat);
  const [lokLng, setLokLng] = useState(lokasi.lng);
  const [lokRadius, setLokRadius] = useState(lokasi.radiusMeter);
  const [savingLok, setSavingLok] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);

  // Form Jam Kerja Per Hari (Senin - Minggu)
  const [jamNama, setJamNama] = useState(jamKerja.nama);
  const [weeklySchedule, setWeeklySchedule] = useState<WeeklyScheduleMap>(() =>
    buildWeeklyScheduleFromJamKerja(jamKerja)
  );
  const [templateMasuk, setTemplateMasuk] = useState(jamKerja.jamMasuk || '08:00');
  const [templatePulang, setTemplatePulang] = useState(jamKerja.jamPulang || '17:00');
  const [templateTol, setTemplateTol] = useState(jamKerja.toleransiMenit ?? 15);
  const [savingJam, setSavingJam] = useState(false);

  // Jadwal Khusus & Pengecualian Per Pegawai
  const todayIso = getIsoDateWita();
  const [exceptions, setExceptions] = useState<EmployeeScheduleExceptionDoc[]>([]);
  const [loadingExceptions, setLoadingExceptions] = useState(false);
  const [excFormOpen, setExcFormOpen] = useState(false);
  const [savingExc, setSavingExc] = useState(false);
  const [editingExcId, setEditingExcId] = useState<string | null>(null);
  const [excUid, setExcUid] = useState('');
  const [excJudul, setExcJudul] = useState('');
  const [excAlasan, setExcAlasan] = useState('');
  const [excScope, setExcScope] = useState<ScheduleExceptionScope>('tanggal_tertentu');
  const [excTglMulai, setExcTglMulai] = useState(todayIso);
  const [excTglSelesai, setExcTglSelesai] = useState(todayIso);
  const [excHariKhusus, setExcHariKhusus] = useState<DayKeyIndo[]>(['sabtu']);
  const [excStatusHari, setExcStatusHari] = useState<'kerja' | 'libur'>('kerja');
  const [excJamMasuk, setExcJamMasuk] = useState('');
  const [excJamPulang, setExcJamPulang] = useState('');
  const [excToleransi, setExcToleransi] = useState('');
  const [excLemburIzin, setExcLemburIzin] = useState<'standar' | 'izinkan' | 'nonaktifkan'>('standar');
  const [excKategoriLembur, setExcKategoriLembur] = useState<'auto' | 'hari_kerja' | 'hari_libur'>('auto');
  const [excJamMulaiLembur, setExcJamMulaiLembur] = useState('');
  const [excMaksJamLembur, setExcMaksJamLembur] = useState('');
  const [excTarifLemburKhusus, setExcTarifLemburKhusus] = useState('');
  const [excPengaliLemburKhusus, setExcPengaliLemburKhusus] = useState('');
  const [excAktif, setExcAktif] = useState(true);

  // Pegawai & Invites + Jabatan List
  const [users, setUsers] = useState<CombinedUserRow[]>([]);
  const [invites, setInvites] = useState<UserInvite[]>([]);
  const [jabatanOptions, setJabatanOptions] = useState<JabatanItem[]>([...DEFAULT_JABATAN_LIST]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [editingUser, setEditingUser] = useState<CombinedUserRow | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [newInvite, setNewInvite] = useState<{
    email: string;
    nama: string;
    role: UserRole;
    nip: string;
    jabatan: string;
    jabatanKode: string;
    tglMasuk: string;
    statusKepegawaian: StatusKepegawaian;
    unit: string;
    noHp: string;
  }>({
    email: '',
    nama: '',
    role: 'Pegawai',
    nip: '',
    jabatan: 'Pegawai / Staf Operasional',
    jabatanKode: 'pegawai',
    tglMasuk: '',
    statusKepegawaian: 'tetap',
    unit: 'Kantor Pusat',
    noHp: '',
  });
  const [savingInvite, setSavingInvite] = useState(false);

  // Modal Buat Akun Username & Password (Secondary Firebase App Instance)
  const [createAccountOpen, setCreateAccountOpen] = useState(false);
  const [showInitialPassword, setShowInitialPassword] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);
  const [createdSummary, setCreatedSummary] = useState<{
    username: string;
    password: string;
    nama: string;
  } | null>(null);
  const [newAccount, setNewAccount] = useState<{
    username: string;
    password: string;
    nama: string;
    role: UserRole;
    nip: string;
    jabatan: string;
    jabatanKode: string;
    tglMasuk: string;
    statusKepegawaian: StatusKepegawaian;
    unit: string;
    recoveryEmail: string;
    whatsappNumber: string;
  }>({
    username: '',
    password: '',
    nama: '',
    role: 'Pegawai',
    nip: '',
    jabatan: 'Pegawai / Staf Operasional',
    jabatanKode: 'pegawai',
    tglMasuk: '',
    statusKepegawaian: 'tetap',
    unit: 'Kantor Pusat',
    recoveryEmail: '',
    whatsappNumber: '',
  });

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Sinkronkan props ke form saat lokasi/jam kerja berubah dari server
  useEffect(() => {
    setLokNama(lokasi.nama);
    setLokAlamat(lokasi.alamat);
    setLokLat(lokasi.lat);
    setLokLng(lokasi.lng);
    setLokRadius(lokasi.radiusMeter);
  }, [lokasi]);

  useEffect(() => {
    setJamNama(jamKerja.nama);
    setWeeklySchedule(buildWeeklyScheduleFromJamKerja(jamKerja));
    setTemplateMasuk(jamKerja.jamMasuk);
    setTemplatePulang(jamKerja.jamPulang);
    setTemplateTol(jamKerja.toleransiMenit);
  }, [jamKerja]);

  // Inisialisasi Leaflet Map pada sub-tab Lokasi
  useEffect(() => {
    if (subTab !== 'lokasi' || !mapContainerRef.current) return;

    const map = L.map(mapContainerRef.current).setView([lokLat, lokLng], 17);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const pinIcon = L.divIcon({
      className: 'ksa-map-pin',
      html: `<div style="width:28px;height:28px;border-radius:9999px;background:#0F2B5C;border:3px solid #EAB308;box-shadow:0 2px 8px rgba(0,0,0,0.35);"></div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });

    const marker = L.marker([lokLat, lokLng], {
      draggable: true,
      icon: pinIcon,
    }).addTo(map);

    const circle = L.circle([lokLat, lokLng], {
      radius: lokRadius,
      color: '#16A34A',
      fillColor: '#16A34A',
      fillOpacity: 0.18,
      weight: 2,
    }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      setLokLat(Number(pos.lat.toFixed(6)));
      setLokLng(Number(pos.lng.toFixed(6)));
      circle.setLatLng(pos);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const pos = e.latlng;
      setLokLat(Number(pos.lat.toFixed(6)));
      setLokLng(Number(pos.lng.toFixed(6)));
      marker.setLatLng(pos);
      circle.setLatLng(pos);
    });

    mapInstanceRef.current = map;
    markerRef.current = marker;
    circleRef.current = circle;

    setTimeout(() => map.invalidateSize(), 200);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
  }, [subTab]);

  // Update pin & radius circle ketika slider / koordinat input berubah
  useEffect(() => {
    if (markerRef.current && circleRef.current && mapInstanceRef.current) {
      const latlng = L.latLng(lokLat, lokLng);
      markerRef.current.setLatLng(latlng);
      circleRef.current.setLatLng(latlng);
      circleRef.current.setRadius(lokRadius);
    }
  }, [lokLat, lokLng, lokRadius]);

  const loadPegawaiData = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const [uList, invList, jabList] = await Promise.all([
        fetchAllUsers(profile.role),
        fetchUserInvites(),
        readConfigDoc<JabatanItem[]>('jabatan', DEFAULT_JABATAN_LIST),
      ]);
      setUsers(uList);
      setInvites(invList);
      setJabatanOptions(jabList.filter((j) => j.aktif));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat daftar pengguna.', 'error');
    } finally {
      setLoadingUsers(false);
    }
  }, [profile.role, onToast]);

  const loadAuditData = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const logs = await fetchAuditLogs(50);
      setAuditLogs(logs);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat log audit.', 'error');
    } finally {
      setLoadingAudit(false);
    }
  }, [onToast]);

  const loadExceptionsData = useCallback(async () => {
    setLoadingExceptions(true);
    try {
      const list = await fetchEmployeeScheduleExceptions(300);
      setExceptions(list);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat pengecualian jadwal.', 'error');
    } finally {
      setLoadingExceptions(false);
    }
  }, [onToast]);

  useEffect(() => {
    if (subTab === 'pegawai') {
      void loadPegawaiData();
    } else if (subTab === 'jam_kerja') {
      if (users.length === 0) void loadPegawaiData();
      void loadExceptionsData();
    } else if (subTab === 'audit') {
      void loadAuditData();
    }
  }, [subTab, users.length, loadPegawaiData, loadExceptionsData, loadAuditData]);

  const handleUseCurrentGpsForMap = () => {
    if (!navigator.geolocation) {
      onToast('Peramban tidak mendukung GPS.', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setLokLat(lat);
        setLokLng(lng);
        mapInstanceRef.current?.setView([lat, lng], 18);
        onToast('Koordinat peta dipusatkan ke posisi GPS Anda saat ini.', 'success');
      },
      () => onToast('Gagal mengambil GPS saat ini.', 'error'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSaveLokasi = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingLok(true);
    try {
      const saved = await saveLokasiKantor(profile, {
        nama: lokNama,
        alamat: lokAlamat,
        lat: lokLat,
        lng: lokLng,
        radiusMeter: lokRadius,
      });
      onLokasiUpdated(saved);
      onToast('Lokasi kantor dan radius geofence berhasil disimpan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan lokasi.', 'error');
    } finally {
      setSavingLok(false);
    }
  };

  const applyTemplateToWeek = (mode: 'sen_jum' | 'sen_sab' | 'semua') => {
    const activeSet = new Set<DayKeyIndo>(
      mode === 'sen_jum'
        ? ['senin', 'selasa', 'rabu', 'kamis', 'jumat']
        : mode === 'sen_sab'
        ? ['senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu']
        : DAY_KEYS_INDO
    );
    const tol = Math.min(120, Math.max(0, Math.round(templateTol || 0)));
    setWeeklySchedule((prev) => {
      const next = { ...prev };
      for (const k of DAY_KEYS_INDO) {
        next[k] = {
          aktif: activeSet.has(k),
          jamMasuk: templateMasuk || '08:00',
          jamPulang: templatePulang || '17:00',
          toleransiMenit: tol,
        };
      }
      return next;
    });
    onToast(
      mode === 'sen_jum'
        ? 'Template jam kerja diterapkan ke Senin – Jumat (Sabtu & Minggu libur).'
        : mode === 'sen_sab'
        ? 'Template jam kerja diterapkan ke Senin – Sabtu (Minggu libur).'
        : 'Template jam kerja diterapkan ke seluruh hari (Senin – Minggu).',
      'info'
    );
  };

  const copyDayToAllActive = (sourceDay: DayKeyIndo) => {
    const src = weeklySchedule[sourceDay];
    setWeeklySchedule((prev) => {
      const next = { ...prev };
      for (const k of DAY_KEYS_INDO) {
        if (next[k].aktif || k === sourceDay) {
          next[k] = {
            ...next[k],
            jamMasuk: src.jamMasuk,
            jamPulang: src.jamPulang,
            toleransiMenit: src.toleransiMenit,
          };
        }
      }
      return next;
    });
    onToast(
      `Jam kerja ${DAY_LABEL_INDO[sourceDay]} (${src.jamMasuk}–${src.jamPulang}) disalin ke seluruh hari aktif.`,
      'info'
    );
  };

  const handleSaveJamKerja = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingJam(true);
    try {
      const firstActive = DAY_KEYS_INDO.map((k) => weeklySchedule[k]).find((d) => d.aktif);
      const summaryLabel = summarizeWeeklyScheduleLabel(weeklySchedule);
      const saved = await saveJamKerja(profile, {
        nama: jamNama,
        jamMasuk: firstActive?.jamMasuk || templateMasuk || '08:00',
        jamPulang: firstActive?.jamPulang || templatePulang || '17:00',
        toleransiMenit: firstActive ? firstActive.toleransiMenit : templateTol,
        hariKerja: summaryLabel,
        jadwalHarian: weeklySchedule,
      });
      onJamKerjaUpdated(saved);
      onScheduleExceptionsChanged?.();
      onToast('Pengaturan jam kerja per hari (Senin – Minggu) berhasil disimpan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan jam kerja.', 'error');
    } finally {
      setSavingJam(false);
    }
  };

  const resetExceptionForm = () => {
    const defaultPegawai = users.find((u) => u.aktif) || users[0];
    setEditingExcId(null);
    setExcUid(defaultPegawai?.uid || '');
    setExcJudul('');
    setExcAlasan('');
    setExcScope('tanggal_tertentu');
    setExcTglMulai(todayIso);
    setExcTglSelesai(todayIso);
    setExcHariKhusus(['sabtu']);
    setExcStatusHari('kerja');
    setExcJamMasuk('');
    setExcJamPulang('');
    setExcToleransi('');
    setExcLemburIzin('standar');
    setExcKategoriLembur('auto');
    setExcJamMulaiLembur('');
    setExcMaksJamLembur('');
    setExcTarifLemburKhusus('');
    setExcPengaliLemburKhusus('');
    setExcAktif(true);
  };

  const handleEditException = (item: EmployeeScheduleExceptionDoc) => {
    setEditingExcId(item.id);
    setExcUid(item.uid);
    setExcJudul(item.judul);
    setExcAlasan(item.alasan || '');
    setExcScope(
      item.tipeCakupan ||
        (item.hariKhusus && item.hariKhusus.length > 0
          ? 'hari_tertentu'
          : item.tanggalMulai === item.tanggalSelesai
          ? 'tanggal_tertentu'
          : 'rentang_tanggal')
    );
    setExcTglMulai(item.tanggalMulai);
    setExcTglSelesai(item.tanggalSelesai);
    setExcHariKhusus(item.hariKhusus && item.hariKhusus.length > 0 ? item.hariKhusus : ['sabtu']);
    setExcStatusHari(item.statusHari);
    setExcJamMasuk(item.jamMasuk || '');
    setExcJamPulang(item.jamPulang || '');
    setExcToleransi(typeof item.toleransiMenit === 'number' ? String(item.toleransiMenit) : '');
    setExcLemburIzin(
      typeof item.lemburDiizinkan === 'boolean'
        ? item.lemburDiizinkan
          ? 'izinkan'
          : 'nonaktifkan'
        : 'standar'
    );
    setExcKategoriLembur(item.kategoriHariLembur || 'auto');
    setExcJamMulaiLembur(item.jamMulaiLembur || '');
    setExcMaksJamLembur(
      typeof item.maksJamLemburHarian === 'number' ? String(item.maksJamLemburHarian) : ''
    );
    setExcTarifLemburKhusus(
      typeof item.tarifLemburKhusus === 'number' ? String(item.tarifLemburKhusus) : ''
    );
    setExcPengaliLemburKhusus(
      typeof item.pengaliLemburKhusus === 'number' ? String(item.pengaliLemburKhusus) : ''
    );
    setExcAktif(item.aktif);
    setExcFormOpen(true);
  };

  const handleSaveException = async (e: React.FormEvent) => {
    e.preventDefault();
    const pickedUser = users.find((u) => u.uid === excUid);
    const existingItem = editingExcId
      ? exceptions.find((ex) => ex.id === editingExcId)
      : undefined;
    const targetUid = pickedUser?.uid || existingItem?.uid;
    const targetNama = pickedUser?.nama || existingItem?.nama || '';
    const targetNip = pickedUser?.nip || existingItem?.nip || '-';

    if (!targetUid) {
      onToast('Pilih pegawai terlebih dahulu.', 'error');
      return;
    }

    setSavingExc(true);
    try {
      await saveEmployeeScheduleException(profile, {
        id: editingExcId || undefined,
        uid: targetUid,
        nama: targetNama,
        nip: targetNip,
        judul: excJudul,
        alasan: excAlasan,
        tipeCakupan: excScope,
        tanggalMulai: excTglMulai,
        tanggalSelesai: excScope === 'tanggal_tertentu' ? excTglMulai : excTglSelesai,
        hariKhusus: excScope === 'hari_tertentu' ? excHariKhusus : undefined,
        statusHari: excStatusHari,
        jamMasuk: excStatusHari === 'kerja' && excJamMasuk ? excJamMasuk : undefined,
        jamPulang: excStatusHari === 'kerja' && excJamPulang ? excJamPulang : undefined,
        toleransiMenit:
          excStatusHari === 'kerja' && excToleransi !== ''
            ? Number(excToleransi)
            : undefined,
        lemburDiizinkan:
          excLemburIzin === 'izinkan'
            ? true
            : excLemburIzin === 'nonaktifkan'
            ? false
            : undefined,
        kategoriHariLembur: excKategoriLembur,
        jamMulaiLembur: excJamMulaiLembur || undefined,
        maksJamLemburHarian: excMaksJamLembur !== '' ? Number(excMaksJamLembur) : undefined,
        tarifLemburKhusus: excTarifLemburKhusus !== '' ? Number(excTarifLemburKhusus) : undefined,
        pengaliLemburKhusus:
          excPengaliLemburKhusus !== '' ? Number(excPengaliLemburKhusus) : undefined,
        aktif: excAktif,
      });

      setExcFormOpen(false);
      resetExceptionForm();
      await loadExceptionsData();
      onScheduleExceptionsChanged?.();
      onToast(
        editingExcId
          ? 'Jadwal khusus pegawai berhasil diperbarui.'
          : 'Jadwal khusus pegawai berhasil ditambahkan.',
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan jadwal khusus.', 'error');
    } finally {
      setSavingExc(false);
    }
  };

  const handleToggleException = async (item: EmployeeScheduleExceptionDoc) => {
    try {
      await toggleEmployeeScheduleExceptionActive(profile, item, !item.aktif);
      await loadExceptionsData();
      onScheduleExceptionsChanged?.();
      onToast(
        !item.aktif ? 'Jadwal khusus diaktifkan.' : 'Jadwal khusus dinonaktifkan.',
        'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengubah status jadwal khusus.', 'error');
    }
  };

  const handleDeleteException = async (item: EmployeeScheduleExceptionDoc) => {
    try {
      await deleteEmployeeScheduleException(profile, item);
      await loadExceptionsData();
      onScheduleExceptionsChanged?.();
      onToast('Jadwal khusus pegawai dihapus.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus jadwal khusus.', 'error');
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newInvite.email.includes('@')) {
      onToast('Masukkan alamat email Google yang valid.', 'error');
      return;
    }
    setSavingInvite(true);
    try {
      await createUserInvite(profile, {
        ...newInvite,
        tglMasuk: newInvite.tglMasuk || undefined,
        lokasiId: 'LOK-001',
      });
      setInviteOpen(false);
      setNewInvite({
        email: '',
        nama: '',
        role: 'Pegawai',
        nip: '',
        jabatan: 'Pegawai / Staf Operasional',
        jabatanKode: 'pegawai',
        tglMasuk: '',
        statusKepegawaian: 'tetap',
        unit: 'Kantor Pusat',
        noHp: '',
      });
      onToast('Undangan akun Google berhasil ditambahkan.', 'success');
      await loadPegawaiData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat undangan.', 'error');
    } finally {
      setSavingInvite(false);
    }
  };

  const handleDeleteInvite = async (inv: UserInvite) => {
    try {
      await deleteUserInvite(profile, inv.id, inv.email);
      onToast('Undangan dihapus.', 'info');
      await loadPegawaiData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus undangan.', 'error');
    }
  };

  const handleGenerateInitialPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    let pass = 'Ksa@';
    for (let i = 0; i < 6; i += 1) {
      pass += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setNewAccount((prev) => ({ ...prev, password: pass }));
    setShowInitialPassword(true);
  };

  const handleCreateUsernameAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUsername = normalizeUsername(newAccount.username);
    if (!isValidUsername(cleanUsername)) {
      onToast(
        'Username harus 3–30 karakter dan hanya boleh huruf kecil, angka, titik, underscore, atau strip.',
        'error'
      );
      return;
    }
    if (newAccount.password.length < 6) {
      onToast('Password awal minimal 6 karakter.', 'error');
      return;
    }

    setSavingAccount(true);
    try {
      const created = await createUsernameUserByAdmin(profile, {
        username: cleanUsername,
        password: newAccount.password,
        nama: newAccount.nama,
        role: newAccount.role,
        nip: newAccount.nip,
        jabatan: newAccount.jabatan,
        jabatanKode: newAccount.jabatanKode,
        tglMasuk: newAccount.tglMasuk || undefined,
        statusKepegawaian: newAccount.statusKepegawaian,
        unit: newAccount.unit,
        lokasiId: 'LOK-001',
        recoveryEmail: newAccount.recoveryEmail || undefined,
        whatsappNumber: newAccount.whatsappNumber || undefined,
      });

      setCreatedSummary({
        username: created.username || cleanUsername,
        password: newAccount.password,
        nama: created.nama,
      });
      setNewAccount({
        username: '',
        password: '',
        nama: '',
        role: 'Pegawai',
        nip: '',
        jabatan: 'Pegawai / Staf Operasional',
        jabatanKode: 'pegawai',
        tglMasuk: '',
        statusKepegawaian: 'tetap',
        unit: 'Kantor Pusat',
        recoveryEmail: '',
        whatsappNumber: '',
      });
      onToast(`Akun @${cleanUsername} berhasil dibuat tanpa keluar dari sesi Admin.`, 'success');
      await loadPegawaiData();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('auth/email-already-in-use')) {
        onToast('Username tersebut sudah terdaftar di Firebase Auth.', 'error');
      } else if (raw.includes('auth/operation-not-allowed')) {
        onToast('Aktifkan metode sign-in Email/Password terlebih dahulu di Firebase Console.', 'error');
      } else {
        onToast(raw || 'Gagal membuat akun username baru.', 'error');
      }
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSaveEditedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    try {
      await updateUserByAdmin(profile, editingUser.uid, {
        nama: editingUser.nama,
        role: editingUser.role,
        nip: editingUser.nip,
        jabatan: editingUser.jabatan,
        jabatanKode: editingUser.jabatanKode,
        tglMasuk: editingUser.tglMasuk,
        statusKepegawaian: editingUser.statusKepegawaian,
        unit: editingUser.unit,
        lokasiId: editingUser.lokasiId || 'LOK-001',
        aktif: editingUser.aktif,
        email: editingUser.email,
        noHp: editingUser.whatsappNumber || editingUser.noHp,
        recoveryEmail: editingUser.recoveryEmail,
        whatsappNumber: editingUser.whatsappNumber,
      });
      setEditingUser(null);
      onToast('Data pegawai berhasil diperbarui.', 'success');
      await loadPegawaiData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui user.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Panel Administrator</h2>
          <p className="text-xs text-slate-500">
            Kelola titik geofence kantor, undangan role pegawai, jam kerja, fondasi kepegawaian, dan audit sistem.
          </p>
        </div>

        {/* Sub-Tabs */}
        <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-xl">
          {[
            { id: 'lokasi' as const, label: 'Lokasi Peta', icon: MapPin },
            { id: 'pegawai' as const, label: 'Pegawai', icon: Users },
            { id: 'jam_kerja' as const, label: 'Jam Kerja', icon: Clock },
            { id: 'kepegawaian' as const, label: 'Kepegawaian', icon: Briefcase },
            { id: 'audit' as const, label: 'Log Audit', icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#0F2B5C] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SUBTAB 1: LOKASI & PETA LEAFLET */}
      {subTab === 'lokasi' && (
        <form
          onSubmit={handleSaveLokasi}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
        >
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-800">
                Geser pin atau klik peta untuk menentukan titik kantor
              </p>
              <button
                type="button"
                onClick={handleUseCurrentGpsForMap}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#0F2B5C] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>Lokasi GPS Saya</span>
              </button>
            </div>
            <div
              ref={mapContainerRef}
              className="w-full h-80 sm:h-96 rounded-xl border border-slate-200 overflow-hidden z-0"
            />
          </div>

          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
              Detail Geofencing Kantor
            </h3>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">Nama Lokasi</label>
              <input
                type="text"
                required
                value={lokNama}
                onChange={(e) => setLokNama(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#0F2B5C]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">Alamat</label>
              <input
                type="text"
                value={lokAlamat}
                onChange={(e) => setLokAlamat(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#0F2B5C]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">Latitude</label>
                <input
                  type="number"
                  step="0.000001"
                  required
                  value={lokLat}
                  onChange={(e) => setLokLat(parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">Longitude</label>
                <input
                  type="number"
                  step="0.000001"
                  required
                  value={lokLng}
                  onChange={(e) => setLokLng(parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label className="font-semibold text-slate-700">Radius Geofence</label>
                <span className="font-mono font-bold text-[#0F2B5C]">{lokRadius} meter</span>
              </div>
              <input
                type="range"
                min={10}
                max={500}
                step={5}
                value={lokRadius}
                onChange={(e) => setLokRadius(Number(e.target.value))}
                className="w-full accent-[#0F2B5C]"
              />
              <p className="text-[11px] text-slate-500">Batas yang diizinkan: 10 m hingga 500 m.</p>
            </div>

            <button
              type="submit"
              disabled={savingLok}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{savingLok ? 'Menyimpan...' : 'Simpan Pengaturan Lokasi'}</span>
            </button>
          </div>
        </form>
      )}

      {/* SUBTAB 2: MANAJEMEN PEGAWAI & UNDANGAN */}
      {subTab === 'pegawai' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-sm">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Pendaftaran Akun Username &amp; Undangan Google
                </h3>
                <p className="text-xs text-slate-500">
                  Buat akun Username &amp; Password langsung tanpa keluar sesi Admin, atau daftarkan undangan email Google.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setCreatedSummary(null);
                    setCreateAccountOpen(true);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Buat Akun Username</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInviteOpen(true)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Undangan Google</span>
                </button>
              </div>
            </div>

            {invites.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">Belum ada daftar undangan Google tertunda.</p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                {invites.map((inv) => (
                  <div
                    key={inv.id}
                    className="p-3.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {inv.nama} · {inv.role}
                      </p>
                      <p className="text-slate-500 font-mono">
                        {inv.email} · {inv.nip} · {inv.jabatan}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteInvite(inv)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                      title="Hapus Undangan"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">Daftar Pengguna Terdaftar</h3>
            </div>
            {loadingUsers ? (
              <div className="p-6 text-center text-xs text-slate-500">Memuat data pengguna...</div>
            ) : users.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">Belum ada pengguna.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {users.map((u) => (
                  <div
                    key={u.uid}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold text-slate-900">
                        {u.nama} ·{' '}
                        <span className="text-[#0F2B5C]">{u.role}</span> ·{' '}
                        <span className={u.aktif ? 'text-[#16A34A]' : 'text-red-600'}>
                          {u.aktif ? 'Aktif' : 'Nonaktif'}
                        </span>
                        {u.username ? (
                          <span className="ml-1.5 font-mono text-[11px] text-slate-600">
                            (@{u.username})
                          </span>
                        ) : null}
                      </p>
                      <p className="text-slate-500">
                        NIP: {u.nip} · {u.jabatan}
                        {u.recoveryEmail
                          ? ` · Pemulihan: ${u.recoveryEmail}`
                          : u.email
                          ? ` · ${u.email}`
                          : ''}
                        {u.whatsappNumber ? ` · WA: ${u.whatsappNumber}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingUser({ ...u })}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 text-[#0F2B5C] font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Ubah</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 3: JAM KERJA PER HARI & PENGECUALIAN PEGAWAI */}
      {subTab === 'jam_kerja' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveJamKerja}
            className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5 shadow-sm text-xs"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Pengaturan Jam Kerja Per Hari (Senin – Minggu)
                </h3>
                <p className="text-slate-500">
                  Atur status aktif/libur, jam masuk, jam pulang, dan toleransi per hari. Ringkasan aktif saat ini:{' '}
                  <strong className="text-[#0F2B5C]">{summarizeWeeklyScheduleLabel(weeklySchedule)}</strong>.
                </p>
              </div>
              <button
                type="submit"
                disabled={savingJam}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60 shrink-0 self-start sm:self-auto"
              >
                <Save className="w-4 h-4" />
                <span>{savingJam ? 'Menyimpan...' : 'Simpan Jadwal Mingguan'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div className="lg:col-span-4 space-y-1">
                <label className="font-semibold text-slate-700">Nama Profil Jadwal</label>
                <input
                  type="text"
                  required
                  value={jamNama}
                  onChange={(e) => setJamNama(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
              </div>

              <div className="lg:col-span-2 space-y-1">
                <label className="font-semibold text-slate-700">Template Masuk</label>
                <input
                  type="time"
                  value={templateMasuk}
                  onChange={(e) => setTemplateMasuk(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                />
              </div>

              <div className="lg:col-span-2 space-y-1">
                <label className="font-semibold text-slate-700">Template Pulang</label>
                <input
                  type="time"
                  value={templatePulang}
                  onChange={(e) => setTemplatePulang(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                />
              </div>

              <div className="lg:col-span-1 space-y-1">
                <label className="font-semibold text-slate-700">Tol (Mnt)</label>
                <input
                  type="number"
                  min={0}
                  max={120}
                  value={templateTol}
                  onChange={(e) => setTemplateTol(Number(e.target.value))}
                  className="w-full px-2 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                />
              </div>

              <div className="lg:col-span-3 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => applyTemplateToWeek('sen_jum')}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                >
                  Sen–Jum
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplateToWeek('sen_sab')}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                >
                  Sen–Sab
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplateToWeek('semua')}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                >
                  Semua Hari
                </button>
              </div>
            </div>

            {/* Tabel 7 Hari (Senin - Minggu) */}
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {DAY_KEYS_INDO.map((dayKey) => {
                const row = weeklySchedule[dayKey];
                return (
                  <div
                    key={dayKey}
                    className={`p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-center ${
                      row.aktif ? 'bg-white' : 'bg-slate-50/80 text-slate-500'
                    }`}
                  >
                    <div className="md:col-span-3 flex items-center justify-between md:justify-start gap-3">
                      <label className="flex items-center gap-2.5 cursor-pointer font-semibold text-slate-900">
                        <input
                          type="checkbox"
                          checked={row.aktif}
                          onChange={(e) =>
                            setWeeklySchedule((prev) => ({
                              ...prev,
                              [dayKey]: { ...prev[dayKey], aktif: e.target.checked },
                            }))
                          }
                          className="accent-[#16A34A] w-4 h-4"
                        />
                        <span>{DAY_LABEL_INDO[dayKey]}</span>
                      </label>
                      <span
                        className={`text-[11px] font-semibold ${
                          row.aktif ? 'text-[#16A34A]' : 'text-slate-400'
                        }`}
                      >
                        {row.aktif ? 'Hari Kerja' : 'Libur'}
                      </span>
                    </div>

                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[10px] font-semibold text-slate-500 md:hidden">
                        Jam Masuk
                      </label>
                      <input
                        type="time"
                        disabled={!row.aktif}
                        required={row.aktif}
                        value={row.jamMasuk}
                        onChange={(e) =>
                          setWeeklySchedule((prev) => ({
                            ...prev,
                            [dayKey]: { ...prev[dayKey], jamMasuk: e.target.value },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono disabled:bg-slate-100"
                      />
                    </div>

                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[10px] font-semibold text-slate-500 md:hidden">
                        Jam Pulang
                      </label>
                      <input
                        type="time"
                        disabled={!row.aktif}
                        required={row.aktif}
                        value={row.jamPulang}
                        onChange={(e) =>
                          setWeeklySchedule((prev) => ({
                            ...prev,
                            [dayKey]: { ...prev[dayKey], jamPulang: e.target.value },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono disabled:bg-slate-100"
                      />
                    </div>

                    <div className="md:col-span-2 flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        max={120}
                        disabled={!row.aktif}
                        value={row.toleransiMenit}
                        onChange={(e) =>
                          setWeeklySchedule((prev) => ({
                            ...prev,
                            [dayKey]: {
                              ...prev[dayKey],
                              toleransiMenit: Math.min(
                                120,
                                Math.max(0, Number(e.target.value) || 0)
                              ),
                            },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono disabled:bg-slate-100"
                      />
                      <span className="text-[11px] text-slate-500 shrink-0">mnt</span>
                    </div>

                    <div className="md:col-span-3 flex justify-end">
                      <button
                        type="button"
                        onClick={() => copyDayToAllActive(dayKey)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-[#0F2B5C] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Salin ke hari aktif lain</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </form>

          {/* JADWAL KHUSUS & PENGECUALIAN PER PEGAWAI */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4 shadow-sm text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-start gap-2">
                <Calendar className="w-4 h-4 text-[#0F2B5C] mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Jadwal Khusus &amp; Pengecualian Per Pegawai
                  </h3>
                  <p className="text-slate-500">
                    Prioritas tertinggi: menimpa Jadwal Harian Standar pada tanggal, rentang, atau hari tertentu untuk presensi, cuti, lembur, dan slip gaji pegawai terkait.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadExceptionsData()}
                  disabled={loadingExceptions}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingExceptions ? 'animate-spin' : ''}`} />
                  <span>Muat Ulang</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (excFormOpen && !editingExcId) {
                      setExcFormOpen(false);
                    } else {
                      resetExceptionForm();
                      setExcFormOpen(true);
                    }
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{excFormOpen && !editingExcId ? 'Tutup Form' : 'Tambah Jadwal Khusus'}</span>
                </button>
              </div>
            </div>

            {excFormOpen && (
              <form
                onSubmit={handleSaveException}
                className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4"
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="font-bold text-[#0F2B5C]">
                    {editingExcId ? 'Ubah Jadwal Khusus Pegawai' : 'Buat Jadwal Khusus Pegawai Baru'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setExcFormOpen(false);
                      resetExceptionForm();
                    }}
                    className="text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Pegawai</label>
                    <select
                      required
                      disabled={Boolean(editingExcId)}
                      value={excUid}
                      onChange={(e) => setExcUid(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white disabled:bg-slate-100"
                    >
                      <option value="">-- Pilih Pegawai --</option>
                      {users
                        .slice()
                        .sort((a, b) => a.nama.localeCompare(b.nama))
                        .map((u) => (
                          <option key={u.uid} value={u.uid}>
                            {u.nama} ({u.nip} · {u.role})
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Judul / Nama Kondisi</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={120}
                      placeholder="mis. Shift Pagi Khusus / Dinas Lapangan / Libur Khusus"
                      value={excJudul}
                      onChange={(e) => setExcJudul(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Cakupan Periode</label>
                    <select
                      value={excScope}
                      onChange={(e) => setExcScope(e.target.value as ScheduleExceptionScope)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    >
                      <option value="tanggal_tertentu">Tanggal Tertentu (1 Hari)</option>
                      <option value="rentang_tanggal">Rentang Tanggal</option>
                      <option value="hari_tertentu">Hari Tertentu dalam Rentang</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">
                      {excScope === 'tanggal_tertentu' ? 'Tanggal Berlaku' : 'Tanggal Mulai'}
                    </label>
                    <input
                      type="date"
                      required
                      value={excTglMulai}
                      onChange={(e) => {
                        setExcTglMulai(e.target.value);
                        if (excScope === 'tanggal_tertentu' || e.target.value > excTglSelesai) {
                          setExcTglSelesai(e.target.value);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    />
                  </div>

                  {excScope !== 'tanggal_tertentu' && (
                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">Tanggal Selesai</label>
                      <input
                        type="date"
                        required
                        min={excTglMulai}
                        value={excTglSelesai}
                        onChange={(e) => setExcTglSelesai(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Status Kehadiran Hari</label>
                    <select
                      value={excStatusHari}
                      onChange={(e) => setExcStatusHari(e.target.value as 'kerja' | 'libur')}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    >
                      <option value="kerja">Hari Kerja (Custom / Masuk)</option>
                      <option value="libur">Hari Libur Khusus Pegawai</option>
                    </select>
                  </div>
                </div>

                {excScope === 'hari_tertentu' && (
                  <div className="space-y-1.5">
                    <label className="font-semibold text-slate-700 block">
                      Pilih Hari Berlaku dalam Rentang
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {DAY_KEYS_INDO.map((dk) => {
                        const checked = excHariKhusus.includes(dk);
                        return (
                          <label
                            key={dk}
                            className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer ${
                              checked
                                ? 'bg-[#0F2B5C] text-white border-[#0F2B5C]'
                                : 'bg-white text-slate-700 border-slate-200'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setExcHariKhusus((prev) => Array.from(new Set([...prev, dk])));
                                } else {
                                  setExcHariKhusus((prev) => prev.filter((x) => x !== dk));
                                }
                              }}
                              className="sr-only"
                            />
                            <span>{DAY_LABEL_INDO[dk]}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {excStatusHari === 'kerja' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">
                        Jam Masuk Khusus (Kosong = Ikut Standar)
                      </label>
                      <input
                        type="time"
                        value={excJamMasuk}
                        onChange={(e) => setExcJamMasuk(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">
                        Jam Pulang Khusus (Kosong = Ikut Standar)
                      </label>
                      <input
                        type="time"
                        value={excJamPulang}
                        onChange={(e) => setExcJamPulang(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">
                        Toleransi Khusus (Menit, Opsional)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={120}
                        placeholder="Ikut standar"
                        value={excToleransi}
                        onChange={(e) => setExcToleransi(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>
                  </div>
                )}

                {/* Aturan Lembur Khusus Pegawai */}
                <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-3">
                  <p className="font-bold text-slate-800">
                    Pengecualian Jam Lembur Pegawai (Opsional)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">Izin Lembur</label>
                      <select
                        value={excLemburIzin}
                        onChange={(e) =>
                          setExcLemburIzin(e.target.value as 'standar' | 'izinkan' | 'nonaktifkan')
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                      >
                        <option value="standar">Ikut Aturan Standar</option>
                        <option value="izinkan">Izinkan Lembur</option>
                        <option value="nonaktifkan">Nonaktifkan Lembur</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">Kategori Hari Lembur</label>
                      <select
                        value={excKategoriLembur}
                        onChange={(e) =>
                          setExcKategoriLembur(
                            e.target.value as 'auto' | 'hari_kerja' | 'hari_libur'
                          )
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                      >
                        <option value="auto">Otomatis dari Status Hari</option>
                        <option value="hari_kerja">Paksa Tarif Hari Kerja</option>
                        <option value="hari_libur">Paksa Tarif Hari Libur</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">
                        Jam Mulai Lembur Minimal
                      </label>
                      <input
                        type="time"
                        value={excJamMulaiLembur}
                        onChange={(e) => setExcJamMulaiLembur(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">
                        Batas Maks Jam Lembur / Hari
                      </label>
                      <input
                        type="number"
                        min={0.5}
                        max={12}
                        step={0.5}
                        placeholder="Ikut standar"
                        value={excMaksJamLembur}
                        onChange={(e) => setExcMaksJamLembur(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">
                        Tarif Lembur Khusus (Rp/Jam)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1000}
                        placeholder="Ikut standar"
                        value={excTarifLemburKhusus}
                        onChange={(e) => setExcTarifLemburKhusus(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700">
                        Pengali Proporsional Khusus
                      </label>
                      <input
                        type="number"
                        min={0.5}
                        max={5}
                        step={0.1}
                        placeholder="Ikut standar"
                        value={excPengaliLemburKhusus}
                        onChange={(e) => setExcPengaliLemburKhusus(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                  <div className="sm:col-span-2 space-y-1">
                    <label className="font-semibold text-slate-700">Alasan / Catatan (Opsional)</label>
                    <input
                      type="text"
                      maxLength={300}
                      placeholder="Catatan kondisi khusus pegawai..."
                      value={excAlasan}
                      onChange={(e) => setExcAlasan(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    />
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-800 pt-4">
                    <input
                      type="checkbox"
                      checked={excAktif}
                      onChange={(e) => setExcAktif(e.target.checked)}
                      className="accent-[#16A34A] w-4 h-4"
                    />
                    <span>Aktifkan aturan ini</span>
                  </label>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={savingExc}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {savingExc
                      ? 'Menyimpan...'
                      : editingExcId
                      ? 'Simpan Perubahan Jadwal Khusus'
                      : 'Simpan Jadwal Khusus'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExcFormOpen(false);
                      resetExceptionForm();
                    }}
                    className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              </form>
            )}

            {/* Daftar Pengecualian Pegawai */}
            {loadingExceptions ? (
              <p className="text-center text-slate-500 py-6">Memuat jadwal khusus pegawai...</p>
            ) : exceptions.length === 0 ? (
              <p className="text-center text-slate-500 py-6">
                Belum ada pengecualian jadwal khusus pegawai yang terdaftar.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {exceptions.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">{item.nama}</span>
                        <span className="font-mono text-slate-500">({item.nip})</span>
                        <span className="font-semibold text-[#0F2B5C]">· {item.judul}</span>
                        <span
                          className={`font-bold ${
                            item.aktif ? 'text-[#16A34A]' : 'text-slate-400'
                          }`}
                        >
                          {item.aktif ? 'AKTIF' : 'NONAKTIF'}
                        </span>
                      </div>

                      <p className="text-slate-700 font-mono text-[11px]">
                        Periode:{' '}
                        {item.tanggalMulai === item.tanggalSelesai
                          ? formatTanggalDdMmmmYyyy(item.tanggalMulai)
                          : `${formatTanggalDdMmmmYyyy(item.tanggalMulai)} s.d. ${formatTanggalDdMmmmYyyy(item.tanggalSelesai)}`}
                        {item.hariKhusus && item.hariKhusus.length > 0
                          ? ` · Hari: ${item.hariKhusus.map((d) => DAY_LABEL_INDO[d]).join(', ')}`
                          : ''}
                        {' · '}
                        {item.statusHari === 'libur'
                          ? 'Libur Khusus'
                          : `Masuk ${item.jamMasuk || 'Standar'} – Pulang ${item.jamPulang || 'Standar'}${
                              typeof item.toleransiMenit === 'number'
                                ? ` (Tol ${item.toleransiMenit} mnt)`
                                : ''
                            }`}
                      </p>

                      {(typeof item.lemburDiizinkan === 'boolean' ||
                        item.jamMulaiLembur ||
                        typeof item.maksJamLemburHarian === 'number' ||
                        (item.kategoriHariLembur && item.kategoriHariLembur !== 'auto') ||
                        typeof item.tarifLemburKhusus === 'number' ||
                        typeof item.pengaliLemburKhusus === 'number') && (
                        <p className="text-[11px] text-slate-600">
                          Lembur:{' '}
                          {item.lemburDiizinkan === false
                            ? 'Dinonaktifkan'
                            : item.lemburDiizinkan === true
                            ? 'Diizinkan'
                            : 'Ikut standar'}
                          {item.kategoriHariLembur && item.kategoriHariLembur !== 'auto'
                            ? ` · Kategori ${item.kategoriHariLembur === 'hari_libur' ? 'Hari Libur' : 'Hari Kerja'}`
                            : ''}
                          {item.jamMulaiLembur ? ` · Mulai ≥ ${item.jamMulaiLembur}` : ''}
                          {typeof item.maksJamLemburHarian === 'number'
                            ? ` · Maks ${item.maksJamLemburHarian} jam`
                            : ''}
                          {typeof item.tarifLemburKhusus === 'number'
                            ? ` · Tarif Rp ${item.tarifLemburKhusus.toLocaleString('id-ID')}/jam`
                            : ''}
                          {typeof item.pengaliLemburKhusus === 'number'
                            ? ` · Pengali ${item.pengaliLemburKhusus}x`
                            : ''}
                        </p>
                      )}

                      {item.alasan && <p className="text-slate-500 italic">{item.alasan}</p>}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditException(item)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[#0F2B5C] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Ubah</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleException(item)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                      >
                        {item.aktif ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteException(item)}
                        className="p-2 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Hapus jadwal khusus"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 4: FONDASI KEPEGAWAIAN */}
      {subTab === 'kepegawaian' && (
        <KepegawaianFoundationPanel
          profile={profile}
          jamKerja={jamKerja}
          onFeaturesChanged={onFeaturesChanged}
          onToast={onToast}
        />
      )}

      {/* SUBTAB 5: LOG AUDIT */}
      {subTab === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">50 Catatan Audit Sistem Terbaru</h3>
            <button
              type="button"
              onClick={() => void loadAuditData()}
              className="text-xs font-semibold text-[#0F2B5C] hover:underline cursor-pointer"
            >
              Muat Ulang
            </button>
          </div>
          {loadingAudit ? (
            <div className="p-6 text-center text-xs text-slate-500">Memuat log audit...</div>
          ) : auditLogs.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">Belum ada log audit.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-4 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#0F2B5C]">{log.aksi}</span>
                    <span className="font-mono text-[11px] text-slate-400">{log.target}</span>
                  </div>
                  <p className="text-slate-700">{log.detail}</p>
                  <p className="text-[11px] text-slate-500">Oleh: {log.aktorNama}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODAL TAMBAH UNDANGAN */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateInvite}
            className="bg-white rounded-3xl max-w-md w-full overflow-hidden border border-slate-200 shadow-xl"
          >
            <div className="px-5 py-4 bg-[#0F2B5C] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Tambah Undangan Pegawai / Pengurus</h3>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">Email Google Staf</label>
                <input
                  type="email"
                  required
                  placeholder="nama@gmail.com"
                  value={newInvite.email}
                  onChange={(e) => setNewInvite({ ...newInvite, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">Nama Lengkap</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={newInvite.nama}
                  onChange={(e) => setNewInvite({ ...newInvite, nama: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Role</label>
                  <select
                    value={newInvite.role}
                    onChange={(e) =>
                      setNewInvite({ ...newInvite, role: e.target.value as UserRole })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                  >
                    <option value="Pegawai">Pegawai</option>
                    <option value="Pengurus">Pengurus</option>
                    <option value="Pengawas">Pengawas</option>
                    <option value="Admin">Admin</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">NIP</label>
                  <input
                    type="text"
                    required
                    placeholder="KSA-PGW-001"
                    value={newInvite.nip}
                    onChange={(e) => setNewInvite({ ...newInvite, nip: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Jabatan Sistem</label>
                  <select
                    value={newInvite.jabatanKode}
                    onChange={(e) => {
                      const picked = jabatanOptions.find((j) => j.kode === e.target.value);
                      setNewInvite({
                        ...newInvite,
                        jabatanKode: e.target.value,
                        jabatan: picked ? picked.nama : newInvite.jabatan,
                        role: picked ? picked.roleDefault : newInvite.role,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                  >
                    {jabatanOptions.map((j) => (
                      <option key={j.kode} value={j.kode}>
                        {j.nama}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">No HP / WA</label>
                  <input
                    type="text"
                    value={newInvite.noHp}
                    onChange={(e) => setNewInvite({ ...newInvite, noHp: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Status</label>
                  <select
                    value={newInvite.statusKepegawaian}
                    onChange={(e) =>
                      setNewInvite({
                        ...newInvite,
                        statusKepegawaian: e.target.value as StatusKepegawaian,
                      })
                    }
                    className="w-full px-2 py-2 rounded-xl border border-slate-200 bg-white"
                  >
                    <option value="tetap">Tetap</option>
                    <option value="kontrak">Kontrak</option>
                    <option value="magang">Magang</option>
                    <option value="pengurus">Pengurus</option>
                    <option value="pengawas">Pengawas</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Tgl Masuk</label>
                  <input
                    type="date"
                    value={newInvite.tglMasuk}
                    onChange={(e) => setNewInvite({ ...newInvite, tglMasuk: e.target.value })}
                    className="w-full px-2 py-2 rounded-xl border border-slate-200"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Unit</label>
                  <input
                    type="text"
                    value={newInvite.unit}
                    onChange={(e) => setNewInvite({ ...newInvite, unit: e.target.value })}
                    className="w-full px-2 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingInvite}
                className="w-full min-h-[44px] mt-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingInvite ? 'Menyimpan...' : 'Simpan Undangan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL BUAT AKUN USERNAME & PASSWORD */}
      {createAccountOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto border border-slate-200 shadow-xl">
            <div className="sticky top-0 z-10 px-5 py-4 bg-[#0F2B5C] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#EAB308]" />
                <h3 className="text-sm font-bold">Buat Akun Username &amp; Password</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreateAccountOpen(false);
                  setCreatedSummary(null);
                }}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdSummary ? (
              <div className="p-6 space-y-4 text-xs">
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-800 font-bold">
                    <CheckCircle2 className="w-5 h-5" />
                    <span>Akun Berhasil Dibuat!</span>
                  </div>
                  <p className="text-emerald-900">
                    Bagikan kredensial berikut secara pribadi kepada{' '}
                    <span className="font-bold">{createdSummary.nama}</span>:
                  </p>
                  <div className="p-3 rounded-xl bg-white border border-emerald-200 font-mono space-y-1 text-slate-800">
                    <div>Username: {createdSummary.username}</div>
                    <div>Password: {createdSummary.password}</div>
                  </div>
                  <p className="text-[11px] text-emerald-800">
                    Saat login pertama, sistem akan meminta pegawai mengisi Email Pemulihan &amp; Nomor WhatsApp aktif apabila belum dilengkapi Admin.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setCreatedSummary(null)}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold cursor-pointer"
                  >
                    Buat Akun Lagi
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateAccountOpen(false);
                      setCreatedSummary(null);
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateUsernameAccount} className="p-5 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Username (Huruf Kecil)</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={30}
                      placeholder="contoh: budi.santoso"
                      value={newAccount.username}
                      onChange={(e) =>
                        setNewAccount({
                          ...newAccount,
                          username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                    />
                    <p className="text-[10px] text-slate-500 font-mono truncate">
                      Auth: {normalizeUsername(newAccount.username) || 'username'}@ksa.internal
                    </p>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-slate-700">Password Awal</label>
                      <button
                        type="button"
                        onClick={handleGenerateInitialPassword}
                        className="text-[11px] font-semibold text-[#0F2B5C] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Acak</span>
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showInitialPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        placeholder="Min 6 karakter"
                        value={newAccount.password}
                        onChange={(e) => setNewAccount({ ...newAccount, password: e.target.value })}
                        className="w-full px-3 pr-9 py-2 rounded-xl border border-slate-200 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowInitialPassword((p) => !p)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showInitialPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Nama Lengkap</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={newAccount.nama}
                    onChange={(e) => setNewAccount({ ...newAccount, nama: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Role</label>
                    <select
                      value={newAccount.role}
                      onChange={(e) =>
                        setNewAccount({ ...newAccount, role: e.target.value as UserRole })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    >
                      <option value="Pegawai">Pegawai</option>
                      <option value="Pengurus">Pengurus</option>
                      <option value="Pengawas">Pengawas</option>
                      <option value="Admin">Admin</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">NIP</label>
                    <input
                      type="text"
                      required
                      placeholder="KSA-PGW-001"
                      value={newAccount.nip}
                      onChange={(e) => setNewAccount({ ...newAccount, nip: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Jabatan Sistem</label>
                    <select
                      value={newAccount.jabatanKode}
                      onChange={(e) => {
                        const picked = jabatanOptions.find((j) => j.kode === e.target.value);
                        setNewAccount({
                          ...newAccount,
                          jabatanKode: e.target.value,
                          jabatan: picked ? picked.nama : newAccount.jabatan,
                          role: picked ? picked.roleDefault : newAccount.role,
                        });
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    >
                      {jabatanOptions.map((j) => (
                        <option key={j.kode} value={j.kode}>
                          {j.nama}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Unit Kerja</label>
                    <input
                      type="text"
                      value={newAccount.unit}
                      onChange={(e) => setNewAccount({ ...newAccount, unit: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Status</label>
                    <select
                      value={newAccount.statusKepegawaian}
                      onChange={(e) =>
                        setNewAccount({
                          ...newAccount,
                          statusKepegawaian: e.target.value as StatusKepegawaian,
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    >
                      <option value="tetap">Tetap</option>
                      <option value="kontrak">Kontrak</option>
                      <option value="magang">Magang</option>
                      <option value="pengurus">Pengurus</option>
                      <option value="pengawas">Pengawas</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">Tgl Masuk</label>
                    <input
                      type="date"
                      value={newAccount.tglMasuk}
                      onChange={(e) => setNewAccount({ ...newAccount, tglMasuk: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100">
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">
                      Email Pemulihan (Opsional)
                    </label>
                    <input
                      type="email"
                      placeholder="pegawai@gmail.com"
                      value={newAccount.recoveryEmail}
                      onChange={(e) =>
                        setNewAccount({ ...newAccount, recoveryEmail: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-semibold text-slate-700">
                      Nomor WhatsApp (Opsional)
                    </label>
                    <input
                      type="tel"
                      placeholder="0821... / 628..."
                      value={newAccount.whatsappNumber}
                      onChange={(e) =>
                        setNewAccount({ ...newAccount, whatsappNumber: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingAccount}
                  className="w-full min-h-[44px] mt-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingAccount ? 'Membuat Akun...' : 'Buat Akun Pegawai'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL EDIT PENGGUNA */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditedUser}
            className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto border border-slate-200 shadow-xl"
          >
            <div className="px-5 py-4 bg-[#0F2B5C] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">Ubah Data Pegawai</h3>
                {editingUser.username ? (
                  <p className="text-[11px] font-mono text-white/80">@{editingUser.username}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">Nama Lengkap</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={editingUser.nama}
                  onChange={(e) => setEditingUser({ ...editingUser, nama: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Role</label>
                  <select
                    value={editingUser.role}
                    onChange={(e) =>
                      setEditingUser({ ...editingUser, role: e.target.value as UserRole })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                  >
                    <option value="Pegawai">Pegawai</option>
                    <option value="Pengurus">Pengurus</option>
                    <option value="Pengawas">Pengawas</option>
                    <option value="Admin">Admin</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">NIP</label>
                  <input
                    type="text"
                    value={editingUser.nip}
                    onChange={(e) => setEditingUser({ ...editingUser, nip: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Jabatan Sistem</label>
                  <select
                    value={editingUser.jabatanKode || 'pegawai'}
                    onChange={(e) => {
                      const picked = jabatanOptions.find((j) => j.kode === e.target.value);
                      setEditingUser({
                        ...editingUser,
                        jabatanKode: e.target.value,
                        jabatan: picked ? picked.nama : editingUser.jabatan,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                  >
                    {jabatanOptions.map((j) => (
                      <option key={j.kode} value={j.kode}>
                        {j.nama}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">No WhatsApp (628...)</label>
                  <input
                    type="text"
                    value={editingUser.whatsappNumber || editingUser.noHp || ''}
                    onChange={(e) =>
                      setEditingUser({
                        ...editingUser,
                        whatsappNumber: e.target.value,
                        noHp: normalizeWhatsAppNumber(e.target.value) || e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">Email Pemulihan Asli</label>
                <input
                  type="email"
                  placeholder="nama@gmail.com"
                  value={editingUser.recoveryEmail || ''}
                  onChange={(e) =>
                    setEditingUser({ ...editingUser, recoveryEmail: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Status</label>
                  <select
                    value={editingUser.statusKepegawaian || 'tetap'}
                    onChange={(e) =>
                      setEditingUser({
                        ...editingUser,
                        statusKepegawaian: e.target.value as StatusKepegawaian,
                      })
                    }
                    className="w-full px-2 py-2 rounded-xl border border-slate-200 bg-white"
                  >
                    <option value="tetap">Tetap</option>
                    <option value="kontrak">Kontrak</option>
                    <option value="magang">Magang</option>
                    <option value="pengurus">Pengurus</option>
                    <option value="pengawas">Pengawas</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Tgl Masuk</label>
                  <input
                    type="date"
                    value={editingUser.tglMasuk || ''}
                    onChange={(e) => setEditingUser({ ...editingUser, tglMasuk: e.target.value })}
                    className="w-full px-2 py-2 rounded-xl border border-slate-200"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Unit</label>
                  <input
                    type="text"
                    value={editingUser.unit || 'Kantor Pusat'}
                    onChange={(e) => setEditingUser({ ...editingUser, unit: e.target.value })}
                    className="w-full px-2 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingUser.aktif}
                  onChange={(e) => setEditingUser({ ...editingUser, aktif: e.target.checked })}
                  className="accent-[#0F2B5C]"
                />
                <span className="font-semibold text-slate-700">Status Akun Aktif</span>
              </label>

              <button
                type="submit"
                className="w-full min-h-[44px] mt-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold cursor-pointer"
              >
                Simpan Perubahan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
