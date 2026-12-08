import type { CombinedUserRow, UserPrivateInfo, UserProfile, UserRole } from '../types';
import type { FeatureFlagsConfig } from '../types/kepegawaian';

export type SimulationRoleOption = 'Admin' | Exclude<UserRole, 'Admin'>;

export interface SimulationState {
  role: SimulationRoleOption;
  userId: string;
}

export type AppTabId =
  | 'beranda'
  | 'riwayat'
  | 'cuti'
  | 'lupaAbsen'
  | 'lembur'
  | 'sk'
  | 'slipGaji'
  | 'persetujuan'
  | 'monitoring'
  | 'admin'
  | 'profil';

export const SIMULATION_ROLE_OPTIONS: {
  value: SimulationRoleOption;
  label: string;
  shortLabel: string;
}[] = [
  { value: 'Admin', label: 'Admin (Asli)', shortLabel: 'Admin (Asli)' },
  { value: 'Pegawai', label: 'Pegawai', shortLabel: 'Pegawai' },
  {
    value: 'Pengurus',
    label: 'Pengurus (Ketua / Bendahara / Sekretaris)',
    shortLabel: 'Pengurus',
  },
  { value: 'Pengawas', label: 'Pengawas (Auditor)', shortLabel: 'Pengawas' },
];

const STORAGE_PREFIX = 'ksa_impersonate_';

function isValidSimulationRole(value: unknown): value is SimulationRoleOption {
  return value === 'Admin' || value === 'Pegawai' || value === 'Pengurus' || value === 'Pengawas';
}

export function loadSimulationState(adminUid: string): SimulationState {
  if (!adminUid || typeof window === 'undefined' || !window.localStorage) {
    return { role: 'Admin', userId: '' };
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${adminUid}`);
    if (!raw) return { role: 'Admin', userId: '' };
    const parsed = JSON.parse(raw) as Partial<SimulationState>;
    if (!isValidSimulationRole(parsed.role) || parsed.role === 'Admin') {
      return { role: 'Admin', userId: '' };
    }
    return {
      role: parsed.role,
      userId: typeof parsed.userId === 'string' ? parsed.userId : '',
    };
  } catch {
    return { role: 'Admin', userId: '' };
  }
}

export function saveSimulationState(adminUid: string, state: SimulationState): void {
  if (!adminUid || typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (state.role === 'Admin') {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${adminUid}`);
      return;
    }
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${adminUid}`,
      JSON.stringify({
        role: state.role,
        userId: state.userId || '',
      })
    );
  } catch {
    // Abaikan jika storage penuh / diblokir sandbox
  }
}

export function clearSimulationState(adminUid: string): void {
  if (!adminUid || typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${adminUid}`);
  } catch {
    // Abaikan error storage
  }
}

export function buildSyntheticPreviewUser(
  role: Exclude<UserRole, 'Admin'>,
  lokasiId = 'LOK-001'
): CombinedUserRow {
  const defaultJabatan =
    role === 'Pengurus' ? 'Ketua Pengurus' : role === 'Pengawas' ? 'Ketua Pengawas' : 'Staf Operasional';
  const defaultKode =
    role === 'Pengurus' ? 'ketua' : role === 'Pengawas' ? 'pengawas' : 'pegawai';

  return {
    uid: `sim_preview_${role.toLowerCase()}`,
    nama: `Pratinjau ${role}`,
    role,
    nip: `SIM-${role.toUpperCase()}`,
    jabatan: defaultJabatan,
    jabatanKode: defaultKode,
    statusKepegawaian:
      role === 'Pengurus' ? 'pengurus' : role === 'Pengawas' ? 'pengawas' : 'tetap',
    unit: 'Kantor Pusat',
    lokasiId,
    aktif: true,
    email: `simulasi.${role.toLowerCase()}@ksa.internal`,
    noHp: '-',
  };
}

export function getUsersForSimulatedRole(
  allUsers: CombinedUserRow[],
  role: Exclude<UserRole, 'Admin'>
): CombinedUserRow[] {
  const matching = allUsers
    .filter((u) => u.role === role)
    .sort((a, b) => {
      if (a.aktif !== b.aktif) return a.aktif ? -1 : 1;
      return a.nama.localeCompare(b.nama);
    });
  return matching;
}

export interface EffectiveSessionResolution {
  isSimulating: boolean;
  effectiveProfile: UserProfile;
  effectivePrivateInfo: UserPrivateInfo | null;
  selectedSimulatedUser: CombinedUserRow | null;
  roleUsers: CombinedUserRow[];
  usingSyntheticPreview: boolean;
}

export function resolveEffectiveSession(params: {
  realProfile: UserProfile;
  realPrivateInfo: UserPrivateInfo | null;
  allUsers: CombinedUserRow[];
  simulatedRole: SimulationRoleOption;
  simulatedUserId: string;
}): EffectiveSessionResolution {
  const { realProfile, realPrivateInfo, allUsers, simulatedRole, simulatedUserId } = params;

  // Keamanan ketat: hanya role asli Admin yang dapat mengaktifkan simulasi
  if (realProfile.role !== 'Admin' || simulatedRole === 'Admin') {
    return {
      isSimulating: false,
      effectiveProfile: realProfile,
      effectivePrivateInfo: realPrivateInfo,
      selectedSimulatedUser: null,
      roleUsers: [],
      usingSyntheticPreview: false,
    };
  }

  const roleUsers = getUsersForSimulatedRole(allUsers, simulatedRole);
  let target = roleUsers.find((u) => u.uid === simulatedUserId) || roleUsers[0] || null;
  let usingSyntheticPreview = false;

  if (!target) {
    target = buildSyntheticPreviewUser(simulatedRole, realProfile.lokasiId || 'LOK-001');
    usingSyntheticPreview = true;
  }

  const effectiveProfile: UserProfile = {
    uid: target.uid,
    nama: target.nama,
    role: target.role,
    nip: target.nip,
    jabatan: target.jabatan,
    jabatanKode: target.jabatanKode,
    tglMasuk: target.tglMasuk,
    statusKepegawaian: target.statusKepegawaian,
    unit: target.unit,
    lokasiId: target.lokasiId || realProfile.lokasiId || 'LOK-001',
    aktif: target.aktif,
    inviteId: target.inviteId,
    username: target.username,
    recoveryEmail: target.recoveryEmail,
    whatsappNumber: target.whatsappNumber,
  };

  const effectivePrivateInfo: UserPrivateInfo | null = {
    uid: target.uid,
    email:
      target.email ||
      target.recoveryEmail ||
      (target.username ? `${target.username}@ksa.internal` : '-'),
    noHp: target.noHp || target.whatsappNumber || '-',
  };

  return {
    isSimulating: true,
    effectiveProfile,
    effectivePrivateInfo,
    selectedSimulatedUser: target,
    roleUsers,
    usingSyntheticPreview,
  };
}

export function getAllowedTabIdsForProfile(
  profile: UserProfile,
  features: FeatureFlagsConfig,
  isSimulating: boolean,
  canManagePayrollUser: boolean
): AppTabId[] {
  const allowed: AppTabId[] = [];
  if (profile.role === 'Pegawai' || profile.role === 'Pengurus') {
    allowed.push('beranda', 'riwayat');
    if (features.cuti) allowed.push('cuti');
    if (features.lupaAbsen) allowed.push('lupaAbsen');
    if (features.lembur) allowed.push('lembur');
  }
  if (features.sk) allowed.push('sk');
  if (features.slipGaji || canManagePayrollUser) allowed.push('slipGaji');
  allowed.push('persetujuan');
  if (profile.role === 'Pengurus' || profile.role === 'Pengawas' || profile.role === 'Admin') {
    allowed.push('monitoring');
  }
  if (profile.role === 'Admin' && !isSimulating) {
    allowed.push('admin');
  }
  allowed.push('profil');
  return allowed;
}

export function resolveFallbackTab(
  currentTab: AppTabId,
  profile: UserProfile,
  features: FeatureFlagsConfig,
  isSimulating: boolean,
  canManagePayrollUser: boolean
): AppTabId {
  const allowed = getAllowedTabIdsForProfile(
    profile,
    features,
    isSimulating,
    canManagePayrollUser
  );
  if (allowed.includes(currentTab)) return currentTab;
  if (profile.role === 'Pegawai' || profile.role === 'Pengurus') return 'beranda';
  return 'monitoring';
}
