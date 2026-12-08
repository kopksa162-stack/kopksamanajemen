import type { Timestamp } from 'firebase/firestore';
import type { DayKeyIndo, UserRole } from '../types';

export type JabatanKode =
  | 'admin'
  | 'ketua'
  | 'wakil_ketua'
  | 'sekretaris_1'
  | 'sekretaris_2'
  | 'bendahara'
  | 'anggota_pengurus'
  | 'ketua_pengawas'
  | 'anggota_pengawas_1'
  | 'anggota_pengawas_2'
  | 'pegawai'
  | string;

export type StatusKepegawaian = 'tetap' | 'kontrak' | 'magang' | 'pengurus' | 'pengawas';

export interface JabatanItem {
  kode: JabatanKode;
  nama: string;
  roleDefault: UserRole;
  aktif: boolean;
}

export interface FeatureFlagsConfig {
  cuti: boolean;
  lupaAbsen: boolean;
  lembur: boolean;
  sk: boolean;
  slipGaji: boolean;
  pendukung: boolean;
}

export type ApprovalSlotName = 'KETUA' | 'SEKRETARIS' | 'BENDAHARA' | 'MENGETAHUI';
export type ApprovalMode = 'A' | 'B';

export interface ApprovalSlotConfig {
  pemegangUtama: JabatanKode;
  pengganti: JabatanKode;
}

export interface ApprovalConfig {
  slots: Record<ApprovalSlotName, ApprovalSlotConfig>;
  modePerModul: {
    cuti: ApprovalMode;
    lupaAbsen: ApprovalMode;
    lembur: ApprovalMode;
    slipGaji: ApprovalMode;
  };
  batasEskalasiHariKerja: number;
}

export interface LeavePolicyConfig {
  jatahTahunan: number;
  masaKerjaMinimalBulan: number;
  siklus: 'tanggalMasuk' | 'tahunKalender';
  maksBawaan: number;
  masaBerlakuBawaanHari: number;
  izinkanSetengahHari: boolean;
  nominalPenggantianPerHari?: number;
  catatanKebijakan: string;
}

export interface PayComponentItem {
  kode: string;
  nama: string;
  jenis: 'pendapatan' | 'potongan';
  nominalDefault: number;
  aktif: boolean;
}

export interface DailyOvertimeRule {
  aktif: boolean;
  sebagaiHariLibur: boolean;
  jamMulaiHitung?: string;
  maksJamHarian?: number;
  tarifPerJam?: number;
  pengali?: number;
}

export interface PayComponentsConfig {
  komponen: PayComponentItem[];
  tarifLemburPerJam: number;
  tarifLemburLiburPerJam?: number;
  gunakanRumusProporsional: boolean;
  pembagiJamBulan: number;
  pengaliLembur: number;
  pengaliHariLibur?: number;
  jamMulaiLemburHariKerja?: string;
  maksJamLemburHariKerja?: number;
  maksJamLemburHariLibur?: number;
  aturanLemburPerHari?: Partial<Record<DayKeyIndo, DailyOvertimeRule>>;
  potonganTerlambatPerMenitDefault?: number;
  potonganMangkirPerHariDefault?: number;
}

export interface SkTypeItem {
  kode: string;
  nama: string;
  otomatisSensitif: boolean;
  aktif: boolean;
}

export type HolidayJenis = 'nasional' | 'cuti_bersama' | 'adat_bali';

export interface HolidayItem {
  id: string;
  tanggal: string; // YYYY-MM-DD
  nama: string;
  jenis: HolidayJenis;
  tahun: number;
  createdBy: string;
  updatedAt?: Timestamp;
}

export interface NotificationItem {
  id: string;
  targetUid: string;
  judul: string;
  pesan: string;
  modul: string;
  tautanTab?: string;
  dibaca: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MigrationDryRunItem {
  uid: string;
  nama: string;
  role: UserRole;
  currentJabatan: string;
  currentJabatanKode?: string;
  proposedJabatanKode: JabatanKode;
  proposedStatusKepegawaian: StatusKepegawaian;
  proposedTglMasuk: string;
  proposedUnit: string;
  needsUpdate: boolean;
}

export interface MigrationBackupItem {
  uid: string;
  hadJabatanKode: boolean;
  jabatanKode?: string;
  hadTglMasuk: boolean;
  tglMasuk?: string;
  hadStatusKepegawaian: boolean;
  statusKepegawaian?: StatusKepegawaian;
  hadUnit: boolean;
  unit?: string;
}

export interface MigrationBackupBundle {
  exportedAt: string;
  exportedBy: string;
  items: MigrationBackupItem[];
}

// Default Konfigurasi Fase 1 (dapat diubah Admin dari Firestore tanpa deploy ulang)
export const DEFAULT_FEATURES_CONFIG: FeatureFlagsConfig = {
  cuti: false,
  lupaAbsen: false,
  lembur: false,
  sk: false,
  slipGaji: true,
  pendukung: true,
};

export const DEFAULT_JABATAN_LIST: JabatanItem[] = [
  { kode: 'admin', nama: 'Administrator Sistem', roleDefault: 'Admin', aktif: true },
  { kode: 'ketua', nama: 'Ketua Pengurus', roleDefault: 'Pengurus', aktif: true },
  { kode: 'wakil_ketua', nama: 'Wakil Ketua Pengurus', roleDefault: 'Pengurus', aktif: true },
  { kode: 'sekretaris_1', nama: 'Sekretaris 1', roleDefault: 'Pengurus', aktif: true },
  { kode: 'sekretaris_2', nama: 'Sekretaris 2', roleDefault: 'Pengurus', aktif: true },
  { kode: 'bendahara', nama: 'Bendahara', roleDefault: 'Pengurus', aktif: true },
  { kode: 'anggota_pengurus', nama: 'Anggota Pengurus', roleDefault: 'Pengurus', aktif: true },
  { kode: 'ketua_pengawas', nama: 'Ketua Pengawas', roleDefault: 'Pengawas', aktif: true },
  { kode: 'anggota_pengawas_1', nama: 'Anggota Pengawas 1', roleDefault: 'Pengawas', aktif: true },
  { kode: 'anggota_pengawas_2', nama: 'Anggota Pengawas 2', roleDefault: 'Pengawas', aktif: true },
  { kode: 'pegawai', nama: 'Pegawai / Staf Operasional', roleDefault: 'Pegawai', aktif: true },
];

export const DEFAULT_APPROVAL_CONFIG: ApprovalConfig = {
  slots: {
    KETUA: { pemegangUtama: 'ketua', pengganti: 'wakil_ketua' },
    SEKRETARIS: { pemegangUtama: 'sekretaris_1', pengganti: 'sekretaris_2' },
    BENDAHARA: { pemegangUtama: 'bendahara', pengganti: 'sekretaris_1' },
    MENGETAHUI: { pemegangUtama: 'ketua_pengawas', pengganti: 'anggota_pengawas_1' },
  },
  modePerModul: {
    cuti: 'A',
    lupaAbsen: 'A',
    lembur: 'B',
    slipGaji: 'B',
  },
  batasEskalasiHariKerja: 3,
};

export const DEFAULT_LEAVE_POLICY: LeavePolicyConfig = {
  jatahTahunan: 12,
  masaKerjaMinimalBulan: 12,
  siklus: 'tanggalMasuk',
  maksBawaan: 0,
  masaBerlakuBawaanHari: 0,
  izinkanSetengahHari: true,
  nominalPenggantianPerHari: 0,
  catatanKebijakan:
    'Default aplikasi: 12 hari kerja setelah 12 bulan kerja terus-menerus, sisa hangus di akhir siklus [PERLU DIVERIFIKASI ke peraturan koperasi/Dinas Koperasi/konsultan hukum].',
};

export const DEFAULT_PAY_COMPONENTS: PayComponentsConfig = {
  komponen: [
    { kode: 'TUNJ_JABATAN', nama: 'Tunjangan Jabatan', jenis: 'pendapatan', nominalDefault: 0, aktif: true },
    { kode: 'TUNJ_TRANSPORT', nama: 'Tunjangan Transport & Makan', jenis: 'pendapatan', nominalDefault: 0, aktif: true },
    { kode: 'POT_BPJS', nama: 'Potongan BPJS', jenis: 'potongan', nominalDefault: 0, aktif: true },
    { kode: 'POT_KOPERASI', nama: 'Potongan Simpanan / Pinjaman Koperasi', jenis: 'potongan', nominalDefault: 0, aktif: true },
  ],
  tarifLemburPerJam: 20000,
  tarifLemburLiburPerJam: 20000,
  gunakanRumusProporsional: false,
  pembagiJamBulan: 173,
  pengaliLembur: 1.5,
  pengaliHariLibur: 2.0,
  jamMulaiLemburHariKerja: '',
  maksJamLemburHariKerja: 12,
  maksJamLemburHariLibur: 12,
  potonganTerlambatPerMenitDefault: 0,
  potonganMangkirPerHariDefault: 0,
};

export const DEFAULT_SK_TYPES: SkTypeItem[] = [
  { kode: 'pengangkatan_pegawai', nama: 'SK Pengangkatan Pegawai', otomatisSensitif: false, aktif: true },
  { kode: 'pengangkatan_pengurus', nama: 'SK Pengangkatan Pengurus', otomatisSensitif: false, aktif: true },
  { kode: 'pengangkatan_pengawas', nama: 'SK Pengangkatan Pengawas', otomatisSensitif: false, aktif: true },
  { kode: 'kontrak_perpanjangan', nama: 'SK Perpanjangan Kontrak', otomatisSensitif: false, aktif: true },
  { kode: 'mutasi_promosi', nama: 'SK Mutasi / Promosi', otomatisSensitif: false, aktif: true },
  { kode: 'penugasan', nama: 'SK Penugasan Khusus', otomatisSensitif: false, aktif: true },
  { kode: 'penyesuaian_gaji', nama: 'SK Penyesuaian Gaji', otomatisSensitif: true, aktif: true },
  { kode: 'pemberhentian', nama: 'SK Pemberhentian', otomatisSensitif: true, aktif: true },
  { kode: 'sanksi', nama: 'SK Sanksi / Peringatan', otomatisSensitif: true, aktif: true },
  { kode: 'lainnya', nama: 'SK Lainnya', otomatisSensitif: false, aktif: true },
];

export function inferJabatanKodeFromRole(role: UserRole, jabatanLabel = ''): JabatanKode {
  const lower = jabatanLabel.toLowerCase();
  if (role === 'Admin') return 'admin';
  if (role === 'Pengawas') {
    if (lower.includes('ketua')) return 'ketua_pengawas';
    if (lower.includes('2')) return 'anggota_pengawas_2';
    return 'anggota_pengawas_1';
  }
  if (role === 'Pengurus') {
    if (lower.includes('wakil')) return 'wakil_ketua';
    if (lower.includes('ketua')) return 'ketua';
    if (lower.includes('sekretaris') && lower.includes('2')) return 'sekretaris_2';
    if (lower.includes('sekretaris')) return 'sekretaris_1';
    if (lower.includes('bendahara')) return 'bendahara';
    return 'anggota_pengurus';
  }
  return 'pegawai';
}

export function inferStatusKepegawaianFromRole(role: UserRole): StatusKepegawaian {
  if (role === 'Pengurus') return 'pengurus';
  if (role === 'Pengawas') return 'pengawas';
  return 'tetap';
}

// ============================================================================
// TIPE DATA FASE 2: ENGINE PERSETUJUAN GENERIK & DELEGASI WEWENANG
// ============================================================================

export type ApprovalModuleJenis = 'cuti' | 'lupaAbsen' | 'lembur' | 'slipGaji';
export type ApprovalStatus = 'menunggu' | 'disetujui' | 'ditolak' | 'dibatalkan';
export type SlotDecisionStatus = 'menunggu' | 'disetujui' | 'ditolak' | 'dibaca';
export type SlotRoleType = 'persetujuan' | 'mengetahui';

export interface SlotRouteSpec {
  slot: ApprovalSlotName;
  tipe: SlotRoleType;
  pemegangUtamaJabatan: JabatanKode;
  penggantiJabatan: JabatanKode | null;
  hanyaPengganti: boolean;
}

export interface ResolveRouteResult {
  jenis: ApprovalModuleJenis;
  modePengganti: ApprovalMode;
  pengajuJabatan: JabatanKode;
  slots: SlotRouteSpec[];
  requiredSlots: ApprovalSlotName[];
}

export interface SlotStateEntry {
  slot: ApprovalSlotName;
  tipe: SlotRoleType;
  pemegangUtamaJabatan: JabatanKode;
  penggantiJabatan: string;
  hanyaPengganti: boolean;
  status: SlotDecisionStatus;
  approverUid?: string;
  approverNama?: string;
  approverJabatan?: string;
  sebagaiPengganti?: boolean;
  delegationId?: string;
  catatan?: string;
  waktuIso?: string;
}

export interface ApprovalRequestDoc {
  id: string;
  jenis: ApprovalModuleJenis;
  modulRefId: string;
  judul: string;
  ringkasan: string;
  pengajuUid: string;
  pengajuNama: string;
  pengajuJabatan: string;
  status: ApprovalStatus;
  modePengganti: ApprovalMode;
  slotNames: ApprovalSlotName[];
  requiredSlots: ApprovalSlotName[];
  approvedByUids: string[];
  slotData: Partial<Record<ApprovalSlotName, SlotStateEntry>>;
  lastActionSlot?: ApprovalSlotName;
  lastActionDelegationId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DelegationDoc {
  id: string;
  slot: ApprovalSlotName;
  dariUid: string;
  dariNama: string;
  dariJabatan: string;
  keUid: string;
  keNama: string;
  keJabatan: string;
  mulai: string; // YYYY-MM-DD
  selesai: string; // YYYY-MM-DD
  alasan: string;
  aktif: boolean;
  createdBy?: string;
  dibuatOlehUid: string;
  dibuatOlehNama: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// ============================================================================
// TIPE DATA FASE 3: MODUL CUTI DAN SALDO
// ============================================================================

export interface LeaveTypeDoc {
  id: string;
  kode: string;
  nama: string;
  jatah: number;
  memotongSaldo: boolean;
  perluLampiran: boolean;
  aktif: boolean;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface LeaveBalanceDoc {
  id: string; // {uid}_{siklusKey}
  uid: string;
  nama: string;
  siklusKey: string;
  hak: number;
  bawaan: number;
  terpakai: number;
  pending: number;
  sisa: number;
  berlakuMulai: string; // YYYY-MM-DD
  berlakuSampai: string; // YYYY-MM-DD
  updatedBy: string;
  updatedAt?: Timestamp;
}

export type LeaveStatus = 'menunggu' | 'disetujui' | 'ditolak' | 'dibatalkan';

export interface LeaveDoc {
  id: string;
  uid: string;
  nama: string;
  nip: string;
  role: UserRole;
  jabatanKode: string;
  jenisKode: string;
  jenisNama: string;
  memotongSaldo: boolean;
  tglMulai: string; // YYYY-MM-DD
  tglSelesai: string; // YYYY-MM-DD
  setengahHari: boolean;
  sesiSetengahHari?: 'pagi' | 'siang';
  durasiHari: number;
  alasan: string;
  lampiranUrl?: string;
  saldoBalanceId?: string;
  approvalRequestId: string;
  status: LeaveStatus;
  catatanPembatalan?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const DEFAULT_LEAVE_TYPES: Omit<LeaveTypeDoc, 'updatedBy' | 'updatedAt'>[] = [
  {
    id: 'LT_TAHUNAN',
    kode: 'tahunan',
    nama: 'Cuti Tahunan',
    jatah: 12,
    memotongSaldo: true,
    perluLampiran: false,
    aktif: true,
  },
  {
    id: 'LT_SAKIT',
    kode: 'sakit',
    nama: 'Cuti Sakit',
    jatah: 14,
    memotongSaldo: false,
    perluLampiran: true,
    aktif: true,
  },
  {
    id: 'LT_ALASAN_PENTING',
    kode: 'alasan_penting',
    nama: 'Izin / Cuti Alasan Penting',
    jatah: 5,
    memotongSaldo: false,
    perluLampiran: true,
    aktif: true,
  },
  {
    id: 'LT_DINAS_LUAR',
    kode: 'dinas_luar',
    nama: 'Penugasan / Dinas Luar',
    jatah: 30,
    memotongSaldo: false,
    perluLampiran: false,
    aktif: true,
  },
];

// ============================================================================
// TIPE DATA FASE 4: MODUL LUPA ABSEN
// ============================================================================

export type MissedAttendanceJenis = 'masuk' | 'pulang' | 'keduanya';
export type MissedAttendanceStatus = 'menunggu' | 'disetujui' | 'ditolak' | 'dibatalkan';

export interface MissedAttendanceDoc {
  id: string;
  uid: string;
  nama: string;
  nip: string;
  role: UserRole;
  jabatanKode: string;
  tanggal: string; // YYYY-MM-DD
  dayKey: string; // YYYYMMDD
  jenis: MissedAttendanceJenis;
  jamMasukDiajukan?: string; // HH:mm
  jamPulangDiajukan?: string; // HH:mm
  alasan: string;
  buktiPendukungUrl?: string;
  approvalRequestId: string;
  status: MissedAttendanceStatus;
  catatanPembatalan?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// ============================================================================
// TIPE DATA FASE 5: MODUL LEMBUR
// ============================================================================

export type OvertimeStatus = 'menunggu' | 'disetujui' | 'ditolak' | 'dibatalkan';
export type OvertimeKategoriHari = 'hari_kerja' | 'hari_libur';

export interface OvertimeDoc {
  id: string;
  uid: string;
  nama: string;
  nip: string;
  role: UserRole;
  jabatanKode: string;
  tanggal: string; // YYYY-MM-DD
  periodeBulan: string; // YYYY-MM
  jamMulai: string; // HH:mm
  jamSelesai: string; // HH:mm
  durasiJam: number;
  kategoriHari: OvertimeKategoriHari;
  tarifPerJam: number;
  estimasiUpah: number;
  pekerjaan: string;
  buktiPendukungUrl?: string;
  approvalRequestId: string;
  status: OvertimeStatus;
  catatanPembatalan?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// ============================================================================
// TIPE DATA FASE 6: MODUL BERKAS SK (SURAT KEPUTUSAN)
// ============================================================================

export type SkStatus = 'berlaku' | 'kedaluwarsa' | 'dicabut';

export interface SkDocumentDoc {
  id: string;
  nomorSk: string;
  judul: string;
  jenisKode: string;
  jenisNama: string;
  targetUid: string;
  targetNama: string;
  targetNip: string;
  targetRole: UserRole;
  targetJabatan: string;
  tanggalTerbit: string; // YYYY-MM-DD
  tanggalBerlaku: string; // YYYY-MM-DD
  tanggalBerakhir?: string; // YYYY-MM-DD (opsional untuk SK kontrak/penugasan)
  sensitif: boolean;
  status: SkStatus;
  catatanStatus?: string;
  storageMode: 'drive_link' | 'storage';
  fileUrl: string;
  ringkasan?: string;
  diterbitkanOlehUid: string;
  diterbitkanOlehNama: string;
  dibacaOlehTarget: boolean;
  dibacaAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// ============================================================================
// TIPE DATA FASE 7: MODUL SLIP GAJI (PAYROLL)
// ============================================================================

export interface PayLineItem {
  kode: string;
  nama: string;
  nominal: number;
}

export interface EmployeeSalaryDoc {
  id: string; // uid
  uid: string;
  nama: string;
  nip: string;
  role: UserRole;
  jabatan: string;
  jabatanKode: string;
  gajiPokok: number;
  tunjanganTetap: PayLineItem[];
  potonganTetap: PayLineItem[];
  nomorSkGaji?: string;
  skDocumentId?: string;
  tanggalEfektif?: string; // YYYY-MM-DD
  tarifLemburHariKerja?: number;
  tarifLemburHariLibur?: number;
  potonganTerlambatPerMenit?: number;
  potonganMangkirPerHari?: number;
  catatan?: string;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export type PayrollBatchJenis = 'bulanan' | 'thr' | 'shu';
export type PayrollRunStatus = 'draft' | 'menunggu' | 'disetujui' | 'ditolak' | 'dibatalkan';
export type PaySlipStatus = 'draft' | 'menunggu' | 'terbit' | 'ditolak' | 'dibatalkan';

export interface PayrollRunDoc {
  id: string;
  periodeBulan: string; // YYYY-MM
  jenisBatch?: PayrollBatchJenis;
  periodeMulai?: string; // YYYY-MM-DD
  periodeSelesai?: string; // YYYY-MM-DD
  tahunBuku?: number;
  totalDanaShu?: number;
  judul: string;
  jumlahPegawai: number;
  slipIds: string[];
  totalPendapatan: number;
  totalPotongan: number;
  totalGajiBersih: number;
  status: PayrollRunStatus;
  isLocked?: boolean;
  lockedAt?: Timestamp;
  lockedByUid?: string;
  lockedByNama?: string;
  approvalRequestId?: string;
  dibuatOlehUid: string;
  dibuatOlehNama: string;
  dibuatOlehJabatan: string;
  catatanPembatalan?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PaySlipDoc {
  id: string; // {runId}_{uid}
  runId: string;
  periodeBulan: string; // YYYY-MM
  jenisSlip?: PayrollBatchJenis;
  periodeMulai?: string; // YYYY-MM-DD
  periodeSelesai?: string; // YYYY-MM-DD
  nomorSkGaji?: string;
  tanggalEfektifSk?: string;
  uid: string;
  nama: string;
  nip: string;
  role: UserRole;
  jabatan: string;
  gajiPokok: number;
  komponenPendapatan: PayLineItem[];
  komponenPotongan: PayLineItem[];
  jamLembur: number;
  upahLembur: number;
  jamLemburKerja?: number;
  upahLemburKerja?: number;
  jamLemburLibur?: number;
  upahLemburLibur?: number;
  totalHadir: number;
  totalTerlambat: number;
  totalMenitTerlambat?: number;
  totalMangkir?: number;
  totalCuti: number;
  totalLupaAbsen: number;
  masaKerjaBulan?: number;
  rasioThr?: number;
  bobotShuDetail?: string;
  totalPendapatan: number;
  totalPotongan: number;
  gajiBersih: number;
  status: PaySlipStatus;
  isLocked?: boolean;
  lockedAt?: Timestamp;
  catatan?: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}


