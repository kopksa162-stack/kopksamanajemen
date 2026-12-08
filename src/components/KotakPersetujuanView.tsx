import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  FileCheck2,
  FlaskConical,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  cancelApprovalRequestByOwner,
  createGenericApprovalRequest,
  editApprovalRequestContent,
  fetchApprovalRequests,
  fetchDelegations,
  fetchUsersForDelegation,
  processApprovalSlotDecision,
  reviseOrCancelByAdmin,
  sendEscalationReminder,
} from '../services/approvalService';
import { readConfigDoc } from '../services/kepegawaianService';
import { fetchLeavesForMonitoring } from '../services/leaveService';
import { fetchAllMissedAttendances } from '../services/missedAttendanceService';
import {
  getIsoDateWita,
  type CombinedUserRow,
  type JamKerjaConfig,
  type UserProfile,
} from '../types';
import {
  DEFAULT_APPROVAL_CONFIG,
  type ApprovalConfig,
  type ApprovalModuleJenis,
  type ApprovalRequestDoc,
  type ApprovalSlotName,
  type DelegationDoc,
  type LeaveDoc,
  type MissedAttendanceDoc,
} from '../types/kepegawaian';
import {
  canUserActOnSlot,
  evaluateEscalationStatus,
  resolveRoute,
} from '../utils/approvalEngine';
import { hasDateRangeOverlap } from '../utils/leaveCalculator';
import {
  countMissedAttendanceInMonth,
  MONTHLY_LUPA_ABSEN_WARNING_THRESHOLD,
} from '../utils/missedAttendance';
import { formatTanggalDdMmmmYyyy } from '../utils/workdays';
import { DelegasiPanel } from './DelegasiPanel';

interface KotakPersetujuanViewProps {
  profile: UserProfile;
  jamKerja: JamKerjaConfig;
  holidaysSet?: Set<string>;
  isSimulating?: boolean;
  onPendingCountChanged?: (count: number) => void;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

type PersetujuanSubTab = 'tugas' | 'semua' | 'delegasi' | 'simulasi';

const LABEL_JENIS: Record<ApprovalModuleJenis, string> = {
  cuti: 'Cuti',
  lupaAbsen: 'Lupa Absen',
  lembur: 'Lembur',
  slipGaji: 'Slip Gaji',
};

export const KotakPersetujuanView: React.FC<KotakPersetujuanViewProps> = ({
  profile,
  jamKerja,
  holidaysSet,
  isSimulating = false,
  onPendingCountChanged,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<PersetujuanSubTab>('tugas');
  const [loading, setLoading] = useState(true);
  const [requests, setRequests] = useState<ApprovalRequestDoc[]>([]);
  const [delegations, setDelegations] = useState<DelegationDoc[]>([]);
  const [eligibleUsers, setEligibleUsers] = useState<UserProfile[]>([]);
  const [leavesList, setLeavesList] = useState<LeaveDoc[]>([]);
  const [missedList, setMissedList] = useState<MissedAttendanceDoc[]>([]);
  const [approvalCfg, setApprovalCfg] = useState<ApprovalConfig>(DEFAULT_APPROVAL_CONFIG);

  const [filterJenis, setFilterJenis] = useState<'all' | ApprovalModuleJenis>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'menunggu' | 'disetujui' | 'ditolak' | 'dibatalkan'>('all');
  const [notesMap, setNotesMap] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Edit pengajuan sendiri (mereset persetujuan sebagian)
  const [editingReq, setEditingReq] = useState<ApprovalRequestDoc | null>(null);
  const [editJudul, setEditJudul] = useState('');
  const [editRingkasan, setEditRingkasan] = useState('');

  // Simulasi uji engine Fase 2
  const [simJenis, setSimJenis] = useState<ApprovalModuleJenis>('cuti');
  const [simJudul, setSimJudul] = useState('');
  const [simRingkasan, setSimRingkasan] = useState('');
  const [creatingSim, setCreatingSim] = useState(false);

  const actorInfo = useMemo(
    () => ({
      uid: profile.uid,
      nama: profile.nama,
      jabatanKode: profile.jabatanKode || 'pegawai',
      aktif: profile.aktif,
    }),
    [profile]
  );

  const todayIso = getIsoDateWita();

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const canInspectTeamLeaves =
        profile.role === 'Pengurus' || profile.role === 'Admin' || profile.role === 'Pengawas';
      const [reqList, delList, cfg, delUsers, allLeaves, allMissed] = await Promise.all([
        fetchApprovalRequests(profile),
        fetchDelegations(profile),
        readConfigDoc<ApprovalConfig>('approval', DEFAULT_APPROVAL_CONFIG),
        fetchUsersForDelegation(profile),
        canInspectTeamLeaves ? fetchLeavesForMonitoring(120).catch(() => []) : Promise.resolve([]),
        canInspectTeamLeaves ? fetchAllMissedAttendances(150).catch(() => []) : Promise.resolve([]),
      ]);
      setRequests(reqList);
      setDelegations(delList);
      setApprovalCfg(cfg);
      setEligibleUsers(delUsers);
      setLeavesList(allLeaves);
      setMissedList(allMissed);

      const pendingCount = reqList.filter((req) =>
        req.slotNames.some(
          (slotName) =>
            canUserActOnSlot(req, slotName, actorInfo, delList, todayIso).allowed
        )
      ).length;
      onPendingCountChanged?.(pendingCount);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat kotak persetujuan.', 'error');
    } finally {
      setLoading(false);
    }
  }, [profile, actorInfo, todayIso, onPendingCountChanged, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Daftar tugas yang benar-benar bisa ditindaklanjuti oleh user saat ini
  const myPendingTasks = useMemo(() => {
    return requests
      .map((req) => {
        const actionableSlots = req.slotNames.filter(
          (sName) => canUserActOnSlot(req, sName, actorInfo, delegations, todayIso).allowed
        );
        return { req, actionableSlots };
      })
      .filter((x) => x.actionableSlots.length > 0)
      .filter((x) => filterJenis === 'all' || x.req.jenis === filterJenis);
  }, [requests, actorInfo, delegations, todayIso, filterJenis]);

  const filteredHistory = useMemo(() => {
    return requests.filter((req) => {
      if (filterJenis !== 'all' && req.jenis !== filterJenis) return false;
      if (filterStatus !== 'all' && req.status !== filterStatus) return false;
      return true;
    });
  }, [requests, filterJenis, filterStatus]);

  const leavesById = useMemo(() => {
    const map = new Map<string, LeaveDoc>();
    for (const lv of leavesList) {
      map.set(lv.id, lv);
    }
    return map;
  }, [leavesList]);

  const getOverlappingTeamLeaves = useCallback(
    (req: ApprovalRequestDoc): LeaveDoc[] => {
      if (req.jenis !== 'cuti') return [];
      const current = leavesById.get(req.modulRefId);
      if (!current) return [];
      return leavesList.filter(
        (other) =>
          other.id !== current.id &&
          other.uid !== current.uid &&
          (other.status === 'disetujui' || other.status === 'menunggu') &&
          hasDateRangeOverlap(current.tglMulai, current.tglSelesai, other.tglMulai, other.tglSelesai)
      );
    },
    [leavesById, leavesList]
  );

  const missedById = useMemo(() => {
    const map = new Map<string, MissedAttendanceDoc>();
    for (const m of missedList) map.set(m.id, m);
    return map;
  }, [missedList]);

  const routePreview = useMemo(() => {
    return resolveRoute(
      simJenis,
      { jabatanKode: profile.jabatanKode || 'pegawai' },
      approvalCfg
    );
  }, [simJenis, profile.jabatanKode, approvalCfg]);

  const handleDecision = async (
    req: ApprovalRequestDoc,
    slotName: ApprovalSlotName,
    aksi: 'setujui' | 'tolak' | 'dibaca'
  ) => {
    const note = (notesMap[`${req.id}_${slotName}`] || '').trim();
    if (aksi === 'tolak' && note.length < 3) {
      onToast('Penolakan wajib disertai catatan/alasan minimal 3 karakter.', 'error');
      return;
    }
    if (isSimulating) {
      onToast(
        `Mode Simulasi: Aksi "${aksi}" pada slot ${slotName} tidak disimpan ke server agar data pengajuan asli tetap aman.`,
        'info'
      );
      return;
    }

    setBusyId(`${req.id}_${slotName}`);
    try {
      await processApprovalSlotDecision(profile, req.id, slotName, aksi, note, delegations);
      setNotesMap((prev) => ({ ...prev, [`${req.id}_${slotName}`]: '' }));
      await loadData();
      onToast(
        aksi === 'setujui'
          ? `Slot ${slotName} berhasil disetujui.`
          : aksi === 'tolak'
          ? `Pengajuan ditolak pada slot ${slotName}.`
          : `Slot ${slotName} ditandai sudah dibaca.`,
        aksi === 'tolak' ? 'info' : 'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memproses keputusan slot.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateSimulasi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSimulating) {
      onToast(
        'Mode Simulasi: Pembuatan data uji di server dinonaktifkan saat Mode Tampilan simulasi aktif.',
        'info'
      );
      return;
    }
    setCreatingSim(true);
    try {
      await createGenericApprovalRequest(
        profile,
        {
          jenis: simJenis,
          modulRefId: `SIM_${Date.now()}`,
          judul: simJudul,
          ringkasan: simRingkasan,
        },
        eligibleUsers as unknown as CombinedUserRow[]
      );
      setSimJudul('');
      setSimRingkasan('');
      await loadData();
      setSubTab('semua');
      onToast('Pengajuan uji engine persetujuan berhasil dibuat.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat pengajuan uji.', 'error');
    } finally {
      setCreatingSim(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingReq) return;
    if (isSimulating) {
      onToast('Mode Simulasi: Edit pengajuan dinonaktifkan agar data asli tidak berubah.', 'info');
      setEditingReq(null);
      return;
    }
    setBusyId(editingReq.id);
    try {
      await editApprovalRequestContent(profile, editingReq, {
        judul: editJudul,
        ringkasan: editRingkasan,
      });
      setEditingReq(null);
      await loadData();
      onToast('Isi pengajuan diperbarui; seluruh persetujuan parsial diulang.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengubah isi pengajuan.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelByOwner = async (req: ApprovalRequestDoc) => {
    if (isSimulating) {
      onToast('Mode Simulasi: Pembatalan pengajuan dinonaktifkan agar data asli tidak berubah.', 'info');
      return;
    }
    setBusyId(req.id);
    try {
      await cancelApprovalRequestByOwner(profile, req);
      await loadData();
      onToast('Pengajuan dibatalkan.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membatalkan pengajuan.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleAdminRevise = async (req: ApprovalRequestDoc, targetStatus: 'dibatalkan' | 'menunggu') => {
    if (isSimulating) {
      onToast('Mode Simulasi: Revisi Admin dinonaktifkan saat mode simulasi.', 'info');
      return;
    }
    const alasan = notesMap[`REV_${req.id}`] || 'Revisi tercatat oleh Admin';
    setBusyId(req.id);
    try {
      await reviseOrCancelByAdmin(profile, req, targetStatus, alasan);
      await loadData();
      onToast(`Revisi Admin diterapkan (${targetStatus}).`, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal melakukan revisi Admin.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleEscalationReminder = async (req: ApprovalRequestDoc) => {
    if (isSimulating) {
      onToast('Mode Simulasi: Pengingat eskalasi dinonaktifkan agar tidak mengirim notifikasi nyata.', 'info');
      return;
    }
    setBusyId(req.id);
    try {
      const sent = await sendEscalationReminder(
        profile,
        req,
        eligibleUsers as unknown as CombinedUserRow[]
      );
      onToast(
        sent > 0
          ? `Pengingat eskalasi dikirim ke ${sent} pejabat/pengganti (tanpa auto-approve).`
          : 'Log pengingat eskalasi dicatat (gunakan akun Ketua/Admin untuk kirim notif ke semua pejabat).',
        'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengirim pengingat eskalasi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Kotak Persetujuan */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Kotak Persetujuan Terpadu KSA
          </h2>
          <p className="text-xs text-slate-500">
            Jabatan aktif Anda:{' '}
            <span className="font-mono font-semibold text-[#0F2B5C]">
              {profile.jabatanKode || 'pegawai'}
            </span>{' '}
            ({profile.role}) · Aturan: anti-persetujuan diri sendiri &amp; 2 slot wajib 2 orang berbeda.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Muat Ulang</span>
        </button>
      </div>

      {/* Sub-Navigasi */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            {
              id: 'tugas',
              label: `Tugas Menunggu (${myPendingTasks.length})`,
              icon: Clock,
            },
            {
              id: 'semua',
              label: `Riwayat & Pengajuan (${requests.length})`,
              icon: FileCheck2,
            },
            {
              id: 'delegasi',
              label: `Delegasi Wewenang (${delegations.filter((d) => d.aktif).length})`,
              icon: UserCheck,
            },
            {
              id: 'simulasi',
              label: 'Uji Engine Persetujuan',
              icon: FlaskConical,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                active
                  ? 'bg-[#0F2B5C] text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Filter Bar untuk Tugas & Riwayat */}
      {(subTab === 'tugas' || subTab === 'semua') && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-600">Modul:</span>
            <select
              value={filterJenis}
              onChange={(e) => setFilterJenis(e.target.value as 'all' | ApprovalModuleJenis)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="all">Semua Modul</option>
              <option value="cuti">Cuti</option>
              <option value="lupaAbsen">Lupa Absen</option>
              <option value="lembur">Lembur</option>
              <option value="slipGaji">Slip Gaji</option>
            </select>
          </div>
          {subTab === 'semua' && (
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-600">Status:</span>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white"
              >
                <option value="all">Semua Status</option>
                <option value="menunggu">Menunggu</option>
                <option value="disetujui">Disetujui</option>
                <option value="ditolak">Ditolak</option>
                <option value="dibatalkan">Dibatalkan</option>
              </select>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: TUGAS MENUNGGU SAYA */}
      {subTab === 'tugas' && (
        <div className="space-y-4">
          {loading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500">
              Memeriksa tugas persetujuan sesuai jabatan Anda...
            </div>
          ) : myPendingTasks.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-[#16A34A] mx-auto" />
              <p className="text-sm font-bold text-slate-900">Tidak ada tugas menunggu</p>
              <p className="text-xs text-slate-500">
                Semua pengajuan untuk slot jabatan Anda telah selesai diproses atau belum ada pengajuan baru.
              </p>
            </div>
          ) : (
            myPendingTasks.map(({ req, actionableSlots }) => {
              const createdIso = req.createdAt
                ? getIsoDateWita(req.createdAt.toDate())
                : todayIso;
              const esc = evaluateEscalationStatus({
                createdIsoDate: createdIso,
                todayIsoDate: todayIso,
                batasHariKerja: approvalCfg.batasEskalasiHariKerja,
                hariKerjaStr: jamKerja.hariKerja,
                status: req.status,
              });

              return (
                <div
                  key={req.id}
                  className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-[#0F2B5C]">
                          {LABEL_JENIS[req.jenis]}
                        </span>
                        <span className="text-slate-400">· Mode {req.modePengganti}</span>
                        {esc.perluEskalasi && (
                          <span className="text-amber-700 font-semibold flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Melewati batas {approvalCfg.batasEskalasiHariKerja} hari kerja ({esc.lamaHariKerja} hk)
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-slate-900">{req.judul}</h3>
                      <p className="text-xs text-slate-600">{req.ringkasan}</p>
                      <p className="text-[11px] text-slate-500">
                        Pengaju: <strong>{req.pengajuNama}</strong> ({req.pengajuJabatan}) · Dibuat:{' '}
                        {formatTanggalDdMmmmYyyy(createdIso)}
                      </p>
                      {(() => {
                        const overlaps = getOverlappingTeamLeaves(req);
                        if (overlaps.length === 0) return null;
                        return (
                          <div className="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-semibold">
                                Peringatan Bentrok Jadwal Tim ({overlaps.length + 1} orang cuti di tanggal beririsan):
                              </span>{' '}
                              {overlaps
                                .slice(0, 4)
                                .map(
                                  (o) =>
                                    `${o.nama} (${o.tglMulai} s.d. ${o.tglSelesai}, ${o.status})`
                                )
                                .join('; ')}
                            </div>
                          </div>
                        );
                      })()}
                      {req.jenis === 'lupaAbsen' &&
                        (() => {
                          const missedDoc = missedById.get(req.modulRefId);
                          const monthKey = (missedDoc?.tanggal || createdIso).slice(0, 7);
                          const monthFreq = countMissedAttendanceInMonth(
                            missedList,
                            req.pengajuUid,
                            monthKey
                          );
                          if (monthFreq < MONTHLY_LUPA_ABSEN_WARNING_THRESHOLD) return null;
                          return (
                            <div className="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                              <span>
                                <strong>Frekuensi Tinggi ({monthFreq}x di bulan {monthKey}):</strong>{' '}
                                Pegawai ini sudah sering mengajukan lupa absen bulan berjalan. Periksa alasan dan bukti pendukung sebelum menyetujui.
                              </span>
                            </div>
                          );
                        })()}
                    </div>
                  </div>

                  {/* Aksi per slot yang cocok untuk user ini */}
                  <div className="space-y-3">
                    {actionableSlots.map((slotName) => {
                      const entry = req.slotData[slotName];
                      if (!entry) return null;
                      const auth = canUserActOnSlot(req, slotName, actorInfo, delegations, todayIso);
                      const noteKey = `${req.id}_${slotName}`;
                      const isBusy = busyId === noteKey;

                      return (
                        <div
                          key={slotName}
                          className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="font-bold text-slate-900">
                              Slot Anda: {slotName}{' '}
                              <span className="font-normal text-slate-500">
                                ({entry.tipe === 'mengetahui' ? 'Penanda Baca / Komentar' : 'Persetujuan Wajib'})
                              </span>
                            </div>
                            {auth.sebagaiPengganti && (
                              <span className="text-amber-700 font-semibold">
                                Bertindak Sebagai Pengganti
                                {auth.delegationId ? ' (Delegasi Aktif)' : ''}
                              </span>
                            )}
                          </div>

                          <input
                            type="text"
                            placeholder={
                              entry.tipe === 'mengetahui'
                                ? 'Komentar pengawasan (opsional)'
                                : 'Catatan persetujuan / alasan wajib jika menolak (min 3 karakter)'
                            }
                            value={notesMap[noteKey] || ''}
                            onChange={(e) =>
                              setNotesMap((prev) => ({ ...prev, [noteKey]: e.target.value }))
                            }
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                          />

                          <div className="flex flex-wrap gap-2">
                            {entry.tipe === 'mengetahui' ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDecision(req, slotName, 'dibaca')}
                                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>{isBusy ? 'Menyimpan...' : 'Tandai Dibaca'}</span>
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDecision(req, slotName, 'setujui')}
                                  className="min-h-[38px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>{isBusy ? 'Memproses...' : 'Setujui'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDecision(req, slotName, 'tolak')}
                                  className="min-h-[38px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  <span>Tolak</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: RIWAYAT & SEMUA PENGAJUAN */}
      {subTab === 'semua' && (
        <div className="space-y-4">
          {editingReq && (
            <form
              onSubmit={handleSaveEdit}
              className="bg-amber-50 border border-amber-200 rounded-2xl p-5 space-y-3 text-xs"
            >
              <div className="flex items-center gap-2 font-bold text-amber-900">
                <AlertTriangle className="w-4 h-4" />
                <span>
                  Edit Isi Pengajuan: Mengubah isi akan mengulang seluruh persetujuan yang sudah masuk!
                </span>
              </div>
              <input
                type="text"
                required
                minLength={3}
                value={editJudul}
                onChange={(e) => setEditJudul(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white"
              />
              <textarea
                rows={2}
                required
                minLength={3}
                value={editRingkasan}
                onChange={(e) => setEditRingkasan(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busyId === editingReq.id}
                  className="px-4 py-2 rounded-xl bg-[#0F2B5C] text-white font-semibold cursor-pointer"
                >
                  Simpan &amp; Reset Persetujuan
                </button>
                <button
                  type="button"
                  onClick={() => setEditingReq(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white font-semibold cursor-pointer"
                >
                  Batal
                </button>
              </div>
            </form>
          )}

          {filteredHistory.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500">
              Belum ada riwayat pengajuan pada filter ini.
            </div>
          ) : (
            filteredHistory.map((req) => {
              const createdIso = req.createdAt
                ? getIsoDateWita(req.createdAt.toDate())
                : todayIso;
              const esc = evaluateEscalationStatus({
                createdIsoDate: createdIso,
                todayIsoDate: todayIso,
                batasHariKerja: approvalCfg.batasEskalasiHariKerja,
                hariKerjaStr: jamKerja.hariKerja,
                jamKerja,
                holidaysSet,
                status: req.status,
              });
              const isOwner = req.pengajuUid === profile.uid;

              return (
                <div
                  key={req.id}
                  className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 border-b border-slate-100 pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-[#0F2B5C]">{LABEL_JENIS[req.jenis]}</span>
                        <span className="text-slate-400">· Mode {req.modePengganti}</span>
                        <span
                          className={`font-bold ${
                            req.status === 'disetujui'
                              ? 'text-[#16A34A]'
                              : req.status === 'ditolak'
                              ? 'text-red-600'
                              : req.status === 'dibatalkan'
                              ? 'text-slate-500'
                              : 'text-amber-700'
                          }`}
                        >
                          Status: {req.status.toUpperCase()}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-slate-900">{req.judul}</h4>
                      <p className="text-slate-600">{req.ringkasan}</p>
                      <p className="text-[11px] text-slate-500">
                        Pengaju: {req.pengajuNama} ({req.pengajuJabatan}) · {formatTanggalDdMmmmYyyy(createdIso)}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2 shrink-0">
                      {req.status === 'menunggu' && (
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleEscalationReminder(req)}
                          className="px-3 py-1.5 rounded-xl border border-amber-200 text-amber-800 hover:bg-amber-50 font-semibold flex items-center gap-1 cursor-pointer"
                          title="Kirim pengingat ke pejabat terkait (tanpa persetujuan otomatis)"
                        >
                          <BellRing className="w-3.5 h-3.5" />
                          <span>{esc.perluEskalasi ? 'Eskalasi Pengingat' : 'Ingatkan'}</span>
                        </button>
                      )}
                      {isOwner && req.status === 'menunggu' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingReq(req);
                              setEditJudul(req.judul);
                              setEditRingkasan(req.ringkasan);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === req.id}
                            onClick={() => void handleCancelByOwner(req)}
                            className="px-3 py-1.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
                          >
                            Batalkan
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Timeline Status per Slot */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {req.slotNames.map((sName) => {
                      const entry = req.slotData[sName];
                      if (!entry) return null;
                      return (
                        <div
                          key={sName}
                          className="p-3 rounded-xl border border-slate-100 bg-slate-50 space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900">{sName}</span>
                            <span
                              className={`text-[11px] font-semibold ${
                                entry.status === 'disetujui'
                                  ? 'text-[#16A34A]'
                                  : entry.status === 'ditolak'
                                  ? 'text-red-600'
                                  : entry.status === 'dibaca'
                                  ? 'text-[#0F2B5C]'
                                  : 'text-amber-700'
                              }`}
                            >
                              {entry.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            Utama: <span className="font-mono">{entry.pemegangUtamaJabatan}</span>
                            {entry.penggantiJabatan ? ` / Pengganti: ${entry.penggantiJabatan}` : ''}
                          </p>
                          {entry.approverNama && (
                            <p className="text-[11px] text-slate-700">
                              Oleh: <strong>{entry.approverNama}</strong>
                              {entry.sebagaiPengganti ? ' (Pengganti)' : ''}
                            </p>
                          )}
                          {entry.catatan && (
                            <p className="text-[11px] text-slate-500 italic">"{entry.catatan}"</p>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Prosedur Revisi / Pembatalan Tercatat khusus Admin bila sudah final */}
                  {profile.role === 'Admin' && req.status !== 'menunggu' && (
                    <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-slate-500 shrink-0" />
                      <input
                        type="text"
                        placeholder="Alasan revisi/pembatalan tercatat oleh Admin..."
                        value={notesMap[`REV_${req.id}`] || ''}
                        onChange={(e) =>
                          setNotesMap((prev) => ({ ...prev, [`REV_${req.id}`]: e.target.value }))
                        }
                        className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => void handleAdminRevise(req, 'menunggu')}
                        className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-semibold cursor-pointer"
                      >
                        Buka Ulang (Reset)
                      </button>
                      {req.status !== 'dibatalkan' && (
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleAdminRevise(req, 'dibatalkan')}
                          className="px-3 py-1.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
                        >
                          Batalkan Final
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: DELEGASI WEWENANG */}
      {subTab === 'delegasi' && (
        <DelegasiPanel
          profile={profile}
          delegations={delegations}
          eligibleUsers={eligibleUsers}
          isSimulating={isSimulating}
          onChanged={loadData}
          onToast={onToast}
        />
      )}

      {/* TAB 4: SIMULASI & INSPEKSI RUTE ENGINE PERSETUJUAN */}
      {subTab === 'simulasi' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCreateSimulasi}
            className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs"
          >
            <div className="border-b border-slate-100 pb-2.5">
              <h4 className="text-sm font-bold text-slate-900">
                Uji Engine Persetujuan Generik (Simulasi Fase 2)
              </h4>
              <p className="text-slate-500">
                Membuat pengajuan uji ke koleksi <code className="font-mono">approval_requests</code> menggunakan konfigurasi aktif di <code className="font-mono">config/approval</code>.
              </p>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Jenis Modul</label>
              <select
                value={simJenis}
                onChange={(e) => setSimJenis(e.target.value as ApprovalModuleJenis)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="cuti">Cuti (Ketua + Sekretaris)</option>
                <option value="lupaAbsen">Lupa Absen (Sekretaris)</option>
                <option value="lembur">Lembur (Bendahara + Ketua)</option>
                <option value="slipGaji">Slip Gaji (Bendahara/Ketua + Mengetahui)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Judul Pengajuan Uji</label>
              <input
                type="text"
                required
                minLength={3}
                placeholder="Mis. Simulasi Uji Rute Cuti"
                value={simJudul}
                onChange={(e) => setSimJudul(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Ringkasan / Detail</label>
              <textarea
                rows={3}
                required
                minLength={3}
                placeholder="Detail pengujian persetujuan multi-slot..."
                value={simRingkasan}
                onChange={(e) => setSimRingkasan(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>

            <button
              type="submit"
              disabled={creatingSim}
              className="min-h-[42px] px-5 py-2.5 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {creatingSim ? 'Mengirim Pengajuan Uji...' : 'Kirim Pengajuan Uji ke Engine'}
            </button>
          </form>

          {/* Preview Hasil resolveRoute() secara langsung */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-3 text-xs">
            <h4 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2.5">
              Pratinjau <code className="font-mono">resolveRoute()</code> untuk Anda
            </h4>
            <p className="text-slate-600">
              Pengaju: <strong>{profile.nama}</strong> (<code className="font-mono">{routePreview.pengajuJabatan}</code>) · Mode Pengganti:{' '}
              <strong>Mode {routePreview.modePengganti}</strong>
            </p>
            <div className="space-y-2">
              {routePreview.slots.map((s) => (
                <div
                  key={s.slot}
                  className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1"
                >
                  <div className="flex items-center justify-between font-bold text-slate-900">
                    <span>{s.slot}</span>
                    <span className="text-[11px] font-normal text-slate-500">{s.tipe}</span>
                  </div>
                  <p className="text-slate-700">
                    Pemegang Utama: <code className="font-mono font-semibold">{s.pemegangUtamaJabatan}</code>
                  </p>
                  <p className="text-slate-500">
                    Pengganti:{' '}
                    {s.penggantiJabatan ? (
                      <code className="font-mono">{s.penggantiJabatan}</code>
                    ) : (
                      <span>Tidak ada (dialihkan / dibatasi agar tidak self-approve)</span>
                    )}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
