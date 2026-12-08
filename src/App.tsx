import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Banknote,
  BarChart3,
  CalendarDays,
  CheckSquare,
  ClipboardCheck,
  Clock,
  FileBadge,
  Home,
  Settings,
  Timer,
  User as UserIcon,
} from 'lucide-react';
import { AdminView } from './components/AdminView';
import { BerandaView } from './components/BerandaView';
import { CutiView } from './components/CutiView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { KotakPersetujuanView } from './components/KotakPersetujuanView';
import { LemburView } from './components/LemburView';
import { LoginView } from './components/LoginView';
import { LupaAbsenView } from './components/LupaAbsenView';
import { MandatoryContactModal } from './components/MandatoryContactModal';
import { MonitoringView } from './components/MonitoringView';
import { NotificationsBell } from './components/NotificationsBell';
import { ProfilView } from './components/ProfilView';
import { RiwayatView } from './components/RiwayatView';
import { SimulationBanner } from './components/SimulationBanner';
import { SimulationSwitcher } from './components/SimulationSwitcher';
import { SkView } from './components/SkView';
import { SlipGajiView } from './components/SlipGajiView';
import { auth, testConnection } from './firebase';
import { needsContactCompletion } from './utils/authHelpers';
import {
  clearSimulationState,
  getUsersForSimulatedRole,
  loadSimulationState,
  resolveEffectiveSession,
  resolveFallbackTab,
  saveSimulationState,
  type AppTabId,
  type SimulationRoleOption,
} from './utils/impersonation';
import {
  countPendingApprovalsForUser,
  fetchApprovalRequests,
  fetchDelegations,
} from './services/approvalService';
import {
  bootstrapUserSession,
  fetchAllUsers,
  fetchAppConfig,
  fetchMyScheduleExceptions,
  fetchTodayStatus,
} from './services/firestoreService';
import { fetchHolidays, fetchMyNotifications, readConfigDoc } from './services/kepegawaianService';
import { fetchMyLeaves } from './services/leaveService';
import { canManagePayroll } from './services/payrollService';
import {
  DEFAULT_JAM_KERJA,
  DEFAULT_OFFICE,
  formatWitaTime,
  getDayKeyWita,
  getIsoDateWita,
  ORG_CONFIG,
  type AbsensiRecord,
  type CombinedUserRow,
  type EmployeeScheduleExceptionDoc,
  type JamKerjaConfig,
  type LokasiKantor,
  type UserPrivateInfo,
  type UserProfile,
} from './types';
import {
  DEFAULT_FEATURES_CONFIG,
  type FeatureFlagsConfig,
  type LeaveDoc,
  type NotificationItem,
} from './types/kepegawaian';

type ActiveTab = AppTabId;

interface ToastState {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

function PresensiAppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [loadingSession, setLoadingSession] = useState(false);

  // State Simulasi terpisah agar sesi & data Admin asli tidak pernah tertimpa
  const [allUsersForSim, setAllUsersForSim] = useState<CombinedUserRow[]>([]);
  const [loadingSimUsers, setLoadingSimUsers] = useState(false);
  const [simulatedRole, setSimulatedRole] = useState<SimulationRoleOption>('Admin');
  const [simulatedUserId, setSimulatedUserId] = useState<string>('');

  const [lokasi, setLokasi] = useState<LokasiKantor>({ ...DEFAULT_OFFICE });
  const [jamKerja, setJamKerja] = useState<JamKerjaConfig>({ ...DEFAULT_JAM_KERJA });
  const [features, setFeatures] = useState<FeatureFlagsConfig>({ ...DEFAULT_FEATURES_CONFIG });
  const [myScheduleExceptions, setMyScheduleExceptions] = useState<EmployeeScheduleExceptionDoc[]>([]);
  const [holidaysSet, setHolidaysSet] = useState<Set<string>>(() => new Set());
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [approvedLeaveToday, setApprovedLeaveToday] = useState<LeaveDoc | null>(null);
  const [todayStatus, setTodayStatus] = useState<{
    masuk: AbsensiRecord | null;
    pulang: AbsensiRecord | null;
  }>({ masuk: null, pulang: null });

  const [activeTab, setActiveTab] = useState<ActiveTab>('beranda');
  const [clockWita, setClockWita] = useState<string>(() => formatWitaTime());
  const [toast, setToast] = useState<ToastState | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const isRealAdmin = profile?.role === 'Admin';

  const simulationResolution = React.useMemo(() => {
    if (!profile) return null;
    return resolveEffectiveSession({
      realProfile: profile,
      realPrivateInfo: privateInfo,
      allUsers: allUsersForSim,
      simulatedRole,
      simulatedUserId,
    });
  }, [profile, privateInfo, allUsersForSim, simulatedRole, simulatedUserId]);

  const isSimulating = Boolean(simulationResolution?.isSimulating);
  const effectiveProfile = simulationResolution?.effectiveProfile ?? profile;
  const effectivePrivateInfo = simulationResolution?.effectivePrivateInfo ?? privateInfo;
  const simRoleUsers = simulationResolution?.roleUsers ?? [];

  const showToast = useCallback(
    (message: string, type: 'success' | 'error' | 'info' = 'info') => {
      setToast({ id: Date.now(), message, type });
    },
    []
  );

  const refreshSimUsersList = useCallback(async () => {
    if (profile?.role !== 'Admin') return;
    setLoadingSimUsers(true);
    try {
      const list = await fetchAllUsers('Admin');
      setAllUsersForSim(list);
    } catch {
      // Abaikan jika gagal memuat ulang daftar simulasi
    } finally {
      setLoadingSimUsers(false);
    }
  }, [profile?.role]);

  const handleChangeSimulatedRole = useCallback(
    (nextRole: SimulationRoleOption) => {
      if (!profile || profile.role !== 'Admin') return;
      if (nextRole === 'Admin') {
        setSimulatedRole('Admin');
        setSimulatedUserId('');
        clearSimulationState(profile.uid);
        showToast('Kembali ke mode Admin (Asli).', 'info');
        return;
      }

      const matching = getUsersForSimulatedRole(allUsersForSim, nextRole);
      const nextUid = matching[0]?.uid || '';
      setSimulatedRole(nextRole);
      setSimulatedUserId(nextUid);
      saveSimulationState(profile.uid, { role: nextRole, userId: nextUid });
      void refreshSimUsersList();

      const previewLabel = matching[0] ? matching[0].nama : `Pratinjau ${nextRole}`;
      showToast(`Mode Simulasi aktif: ${nextRole} - ${previewLabel}`, 'info');
    },
    [profile, allUsersForSim, refreshSimUsersList, showToast]
  );

  const handleChangeSimulatedUserId = useCallback(
    (nextUserId: string) => {
      if (!profile || profile.role !== 'Admin' || simulatedRole === 'Admin') return;
      setSimulatedUserId(nextUserId);
      saveSimulationState(profile.uid, { role: simulatedRole, userId: nextUserId });
      const chosen = simRoleUsers.find((u) => u.uid === nextUserId);
      if (chosen) {
        showToast(`Simulasi beralih ke ${chosen.role} - ${chosen.nama}`, 'info');
      }
    },
    [profile, simulatedRole, simRoleUsers, showToast]
  );

  const handleExitSimulation = useCallback(() => {
    if (!profile) return;
    setSimulatedRole('Admin');
    setSimulatedUserId('');
    clearSimulationState(profile.uid);
    showToast('Keluar dari Mode Simulasi. Kembali ke tampilan Admin (Asli).', 'info');
  }, [profile, showToast]);

  const refreshNotifications = useCallback(async () => {
    if (!profile?.uid || isSimulating) return;
    try {
      const list = await fetchMyNotifications(profile.uid, 30);
      setNotifications(list);
    } catch {
      // Abaikan jika user baru
    }
  }, [profile?.uid, isSimulating]);

  const refreshScheduleContext = useCallback(async () => {
    const targetUid = effectiveProfile?.uid;
    if (!targetUid) return;
    try {
      const [exList, hols] = await Promise.all([
        fetchMyScheduleExceptions(targetUid, 100).catch(() => []),
        fetchHolidays().catch(() => []),
      ]);
      setMyScheduleExceptions(exList);
      setHolidaysSet(new Set(hols.map((h) => h.tanggal)));
    } catch {
      // Abaikan error non-kritis saat penyegaran jadwal
    }
  }, [effectiveProfile?.uid]);

  // Sinkronkan context operasional (status hari ini, cuti, jadwal, dan pending approval) saat profil efektif berubah
  useEffect(() => {
    if (!effectiveProfile?.uid) return;
    let cancelled = false;

    void Promise.all([
      fetchApprovalRequests(effectiveProfile, 80).catch(() => []),
      fetchDelegations(effectiveProfile, 50).catch(() => []),
    ]).then(([appReqs, delList]) => {
      if (cancelled) return;
      setPendingApprovalsCount(
        countPendingApprovalsForUser(appReqs, effectiveProfile, delList)
      );
    });

    void refreshScheduleContext();

    if (effectiveProfile.role === 'Pegawai' || effectiveProfile.role === 'Pengurus') {
      const dayKey = getDayKeyWita();
      const todayIso = getIsoDateWita();
      void fetchTodayStatus(effectiveProfile.uid, dayKey)
        .then((status) => {
          if (!cancelled) setTodayStatus(status);
        })
        .catch(() => {
          if (!cancelled) setTodayStatus({ masuk: null, pulang: null });
        });

      if (features.cuti) {
        void fetchMyLeaves(effectiveProfile.uid, 30)
          .then((list) => {
            if (cancelled) return;
            const found =
              list.find(
                (l) => l.status === 'disetujui' && l.tglMulai <= todayIso && l.tglSelesai >= todayIso
              ) || null;
            setApprovedLeaveToday(found);
          })
          .catch(() => {
            if (!cancelled) setApprovedLeaveToday(null);
          });
      } else {
        setApprovedLeaveToday(null);
      }
    } else {
      setTodayStatus({ masuk: null, pulang: null });
      setApprovedLeaveToday(null);
    }

    return () => {
      cancelled = true;
    };
  }, [effectiveProfile, features.cuti, activeTab, refreshScheduleContext]);

  // Pastikan tab aktif selalu valid ketika role / mode simulasi berganti
  useEffect(() => {
    if (!effectiveProfile) return;
    const nextTab = resolveFallbackTab(
      activeTab,
      effectiveProfile,
      features,
      isSimulating,
      canManagePayroll(effectiveProfile)
    );
    if (nextTab !== activeTab) {
      setActiveTab(nextTab);
    }
  }, [effectiveProfile, features, isSimulating, activeTab]);

  // Auto-hide toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  // Jam live WITA (UTC+8)
  useEffect(() => {
    const timer = setInterval(() => {
      setClockWita(formatWitaTime());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Uji koneksi startup Firestore
  useEffect(() => {
    void testConnection().then((res) => {
      if (res.offline && res.message) {
        setServerError(res.message);
      }
    });
  }, []);

  // Registrasi Service Worker PWA
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Abaikan pada mode dev/sandbox bila SW belum aktif
      });
    }
  }, []);

  // Listener autentikasi Firebase
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setPrivateInfo(null);
        setAllUsersForSim([]);
        setSimulatedRole('Admin');
        setSimulatedUserId('');
        setMyScheduleExceptions([]);
        setHolidaysSet(new Set());
        setTodayStatus({ masuk: null, pulang: null });
        setAuthReady(true);
        return;
      }

      setLoadingSession(true);
      setServerError(null);
      try {
        const bundle = await bootstrapUserSession(user);
        setProfile(bundle.profile);
        setPrivateInfo(bundle.privateInfo);

        const isAdminSession = bundle.profile.role === 'Admin';
        const restoredSim = isAdminSession
          ? loadSimulationState(bundle.profile.uid)
          : { role: 'Admin' as SimulationRoleOption, userId: '' };

        setSimulatedRole(restoredSim.role);
        setSimulatedUserId(restoredSim.userId);

        const [cfg, featCfg, notifList, holList, allUsers] = await Promise.all([
          fetchAppConfig(),
          readConfigDoc<FeatureFlagsConfig>('features', DEFAULT_FEATURES_CONFIG),
          fetchMyNotifications(bundle.profile.uid, 30),
          fetchHolidays().catch(() => []),
          isAdminSession ? fetchAllUsers('Admin').catch(() => []) : Promise.resolve([]),
        ]);
        setLokasi(cfg.lokasi);
        setJamKerja(cfg.jamKerja);
        setFeatures(featCfg);
        setNotifications(notifList);
        setHolidaysSet(new Set(holList.map((h) => h.tanggal)));
        setAllUsersForSim(allUsers);

        const resolvedInitial = resolveEffectiveSession({
          realProfile: bundle.profile,
          realPrivateInfo: bundle.privateInfo,
          allUsers,
          simulatedRole: restoredSim.role,
          simulatedUserId: restoredSim.userId,
        });

        const initialTarget = resolvedInitial.effectiveProfile;
        if (initialTarget.role === 'Pegawai' || initialTarget.role === 'Pengurus') {
          setActiveTab('beranda');
        } else {
          setActiveTab('monitoring');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat sesi Firebase.';
        setServerError(msg);
      } finally {
        setLoadingSession(false);
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, []);

  const navItems = React.useMemo(() => {
    if (!effectiveProfile) return [];
    const items: {
      id: ActiveTab;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: number;
    }[] = [];

    if (effectiveProfile.role === 'Pegawai' || effectiveProfile.role === 'Pengurus') {
      items.push({ id: 'beranda', label: 'Presensi', icon: Home });
      items.push({ id: 'riwayat', label: 'Riwayat', icon: Clock });
      if (features.cuti) {
        items.push({ id: 'cuti', label: 'Cuti', icon: CalendarDays });
      }
      if (features.lupaAbsen) {
        items.push({ id: 'lupaAbsen', label: 'Lupa Absen', icon: ClipboardCheck });
      }
      if (features.lembur) {
        items.push({ id: 'lembur', label: 'Lembur', icon: Timer });
      }
    }
    if (features.sk) {
      items.push({ id: 'sk', label: 'SK', icon: FileBadge });
    }
    if (features.slipGaji || canManagePayroll(effectiveProfile)) {
      items.push({ id: 'slipGaji', label: 'Payroll & Slip', icon: Banknote });
    }
    items.push({
      id: 'persetujuan',
      label: 'Persetujuan',
      icon: CheckSquare,
      badge: pendingApprovalsCount,
    });
    if (
      effectiveProfile.role === 'Pengurus' ||
      effectiveProfile.role === 'Pengawas' ||
      effectiveProfile.role === 'Admin'
    ) {
      items.push({ id: 'monitoring', label: 'Monitoring', icon: BarChart3 });
    }
    if (effectiveProfile.role === 'Admin' && !isSimulating) {
      items.push({ id: 'admin', label: 'Admin', icon: Settings });
    }
    items.push({ id: 'profil', label: 'Profil', icon: UserIcon });

    return items;
  }, [
    effectiveProfile,
    isSimulating,
    features.cuti,
    features.lupaAbsen,
    features.lembur,
    features.sk,
    features.slipGaji,
    pendingApprovalsCount,
  ]);

  const handlePresensiSuccess = (record: AbsensiRecord) => {
    setTodayStatus((prev) => ({
      ...prev,
      [record.type]: record,
    }));
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* Top Bar + Simulation Controls */}
      <div className="sticky top-0 z-30">
        {firebaseUser && profile && isRealAdmin && isSimulating && effectiveProfile && (
          <SimulationBanner
            effectiveProfile={effectiveProfile}
            usingSyntheticPreview={simulationResolution?.usingSyntheticPreview}
            onExitSimulation={handleExitSimulation}
          />
        )}

        <header className="bg-[#0F2B5C] text-white border-b border-white/10 shadow-xs">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
            {/* Brand Zone */}
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-white p-0.5 flex items-center justify-center shrink-0 overflow-hidden">
                <img
                  src="./assets/aistudio/logo_koperasi_413a9e55.png"
                  alt="Logo KSA"
                  className="w-full h-full object-contain"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = './assets/logo.png';
                  }}
                />
              </div>
              <h1 className="text-sm font-bold tracking-tight whitespace-nowrap truncate">
                {ORG_CONFIG.nama}
              </h1>
            </div>

            {/* Desktop Navigation Links */}
            {effectiveProfile && (
              <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-white/80">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`py-1 whitespace-nowrap shrink-0 transition cursor-pointer flex items-center gap-1.5 ${
                      activeTab === item.id
                        ? 'text-[#EAB308] font-semibold border-b-2 border-[#EAB308]'
                        : 'hover:text-white'
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold leading-none">
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    )}
                  </button>
                ))}
              </nav>
            )}

            {/* Notifikasi & Live Clock WITA */}
            <div className="flex items-center gap-3 shrink-0 text-right">
              {effectiveProfile && features.pendukung && (
                <NotificationsBell
                  items={isSimulating ? [] : notifications}
                  onRefresh={refreshNotifications}
                  onNavigateTab={(tab) => {
                    if (
                      [
                        'beranda',
                        'riwayat',
                        'cuti',
                        'lupaAbsen',
                        'lembur',
                        'sk',
                        'slipGaji',
                        'persetujuan',
                        'monitoring',
                        'admin',
                        'profil',
                      ].includes(tab)
                    ) {
                      setActiveTab(tab as ActiveTab);
                    }
                  }}
                />
              )}
              <div>
                <span className="text-xs sm:text-sm font-mono font-bold tabular-nums text-[#EAB308]">
                  {clockWita}
                </span>
                <span className="block text-[10px] text-white/75 leading-none">WITA</span>
              </div>
            </div>
          </div>

          {/* Kontrol Simulasi Role & Akun (khusus Admin asli) */}
          {firebaseUser && profile && isRealAdmin && (
            <SimulationSwitcher
              variant="header"
              simulatedRole={simulatedRole}
              simulatedUserId={
                simulationResolution?.selectedSimulatedUser?.uid || simulatedUserId
              }
              roleUsers={simRoleUsers}
              loadingUsers={loadingSimUsers}
              onChangeRole={handleChangeSimulatedRole}
              onChangeUserId={handleChangeSimulatedUserId}
              onRefreshUsers={() => void refreshSimUsersList()}
            />
          )}
        </header>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-8 flex flex-col">
        {serverError && (
          <div className="mb-5 p-4 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs leading-relaxed">
            <strong>Keterangan:</strong> {serverError}
          </div>
        )}

        {!authReady || loadingSession ? (
          <div className="my-auto flex flex-col items-center justify-center gap-3 py-16">
            <span className="w-8 h-8 border-3 border-[#0F2B5C] border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-medium text-slate-600">
              Menghubungkan ke server Firebase KSA...
            </p>
          </div>
        ) : !firebaseUser || !profile || !effectiveProfile ? (
          <LoginView onError={(msg) => showToast(msg, 'error')} />
        ) : (
          <React.Fragment
            key={`${effectiveProfile.uid}_${effectiveProfile.role}_${isSimulating ? 'sim' : 'real'}`}
          >
            {activeTab === 'beranda' && (
              <BerandaView
                profile={effectiveProfile}
                lokasi={lokasi}
                jamKerja={jamKerja}
                employeeExceptions={myScheduleExceptions}
                holidaysSet={holidaysSet}
                todayStatus={todayStatus}
                approvedLeaveToday={approvedLeaveToday}
                isSimulating={isSimulating}
                onPresensiSuccess={handlePresensiSuccess}
                onToast={showToast}
              />
            )}
            {activeTab === 'riwayat' && (
              <RiwayatView profile={effectiveProfile} onToast={showToast} />
            )}
            {activeTab === 'cuti' && features.cuti && (
              <CutiView
                profile={effectiveProfile}
                jamKerja={jamKerja}
                employeeExceptions={myScheduleExceptions}
                isSimulating={isSimulating}
                onToast={showToast}
              />
            )}
            {activeTab === 'lupaAbsen' && features.lupaAbsen && (
              <LupaAbsenView
                profile={effectiveProfile}
                jamKerja={jamKerja}
                employeeExceptions={myScheduleExceptions}
                holidaysSet={holidaysSet}
                isSimulating={isSimulating}
                onToast={showToast}
              />
            )}
            {activeTab === 'lembur' && features.lembur && (
              <LemburView
                profile={effectiveProfile}
                jamKerja={jamKerja}
                employeeExceptions={myScheduleExceptions}
                isSimulating={isSimulating}
                onToast={showToast}
              />
            )}
            {activeTab === 'sk' && features.sk && (
              <SkView
                profile={effectiveProfile}
                isSimulating={isSimulating}
                onToast={showToast}
              />
            )}
            {activeTab === 'slipGaji' &&
              (features.slipGaji || canManagePayroll(effectiveProfile)) && (
                <SlipGajiView
                  profile={effectiveProfile}
                  isSimulating={isSimulating}
                  onToast={showToast}
                />
              )}
            {activeTab === 'persetujuan' && (
              <KotakPersetujuanView
                profile={effectiveProfile}
                jamKerja={jamKerja}
                holidaysSet={holidaysSet}
                isSimulating={isSimulating}
                onPendingCountChanged={setPendingApprovalsCount}
                onToast={showToast}
              />
            )}
            {activeTab === 'monitoring' && (
              <MonitoringView profile={effectiveProfile} onToast={showToast} />
            )}
            {activeTab === 'admin' && profile.role === 'Admin' && !isSimulating && (
              <AdminView
                profile={profile}
                lokasi={lokasi}
                jamKerja={jamKerja}
                onLokasiUpdated={setLokasi}
                onJamKerjaUpdated={setJamKerja}
                onScheduleExceptionsChanged={() => void refreshScheduleContext()}
                onFeaturesChanged={setFeatures}
                onToast={showToast}
              />
            )}
            {activeTab === 'profil' && (
              <ProfilView
                profile={effectiveProfile}
                privateInfo={effectivePrivateInfo}
                isSimulating={isSimulating}
                isRealAdmin={isRealAdmin}
                simulatedRole={simulatedRole}
                simulatedUserId={
                  simulationResolution?.selectedSimulatedUser?.uid || simulatedUserId
                }
                simRoleUsers={simRoleUsers}
                loadingSimUsers={loadingSimUsers}
                onChangeSimulatedRole={handleChangeSimulatedRole}
                onChangeSimulatedUserId={handleChangeSimulatedUserId}
                onRefreshSimUsers={() => void refreshSimUsersList()}
                onExitSimulation={handleExitSimulation}
                onProfileUpdated={(next, nextPriv) => {
                  if (isSimulating) return;
                  setProfile(next);
                  setPrivateInfo(nextPriv);
                }}
                onToast={showToast}
              />
            )}
            {!isSimulating && needsContactCompletion(profile) && (
              <MandatoryContactModal
                profile={profile}
                privateInfo={privateInfo}
                authEmail={firebaseUser.email}
                onCompleted={(nextProfile, nextPrivateInfo) => {
                  setProfile(nextProfile);
                  setPrivateInfo(nextPrivateInfo);
                }}
                onToast={showToast}
              />
            )}
          </React.Fragment>
        )}
      </main>

      {/* Mobile Bottom Tab Navigation */}
      {effectiveProfile && navItems.length > 0 && (
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200">
          <div
            className="grid h-16 items-center"
            style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative h-full flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition cursor-pointer ${
                    active ? 'text-[#0F2B5C]' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Icon className={`w-5 h-5 ${active ? 'text-[#0F2B5C]' : 'text-slate-400'}`} />
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="absolute top-1.5 right-1/4 px-1 py-0.2 rounded-md bg-red-600 text-white text-[9px] font-bold leading-tight">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-20 md:bottom-6 right-4 left-4 sm:left-auto sm:max-w-sm z-50">
          <div
            className={`px-4 py-3 rounded-2xl shadow-lg text-xs font-semibold text-white border ${
              toast.type === 'success'
                ? 'bg-[#16A34A] border-emerald-500'
                : toast.type === 'error'
                ? 'bg-red-600 border-red-500'
                : 'bg-[#0F2B5C] border-blue-900'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PresensiAppContent />
    </ErrorBoundary>
  );
}
