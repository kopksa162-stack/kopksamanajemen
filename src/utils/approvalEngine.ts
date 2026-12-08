import {
  DEFAULT_APPROVAL_CONFIG,
  type ApprovalConfig,
  type ApprovalModuleJenis,
  type ApprovalRequestDoc,
  type ApprovalSlotName,
  type ApprovalStatus,
  type DelegationDoc,
  type JabatanKode,
  type ResolveRouteResult,
  type SlotDecisionStatus,
  type SlotRoleType,
  type SlotRouteSpec,
  type SlotStateEntry,
} from '../types/kepegawaian';
import { getIsoDateWita, type JamKerjaConfig } from '../types';
import { hitungHariKerja } from './workdays';

export interface ApprovalActorInfo {
  uid: string;
  nama: string;
  jabatanKode: JabatanKode;
  aktif?: boolean;
}

export interface SlotAuthorizationResult {
  allowed: boolean;
  reason?: string;
  sebagaiPengganti: boolean;
  delegationId?: string;
}

function resolveJabatanKode(jabatanKode?: string): JabatanKode {
  const clean = (jabatanKode || '').trim();
  return clean || 'pegawai';
}

function buildSlotSpec(
  slot: ApprovalSlotName,
  tipe: SlotRoleType,
  pengajuJabatan: JabatanKode,
  config: ApprovalConfig
): SlotRouteSpec {
  const slotCfg = config.slots[slot] ?? DEFAULT_APPROVAL_CONFIG.slots[slot];
  const utama = slotCfg.pemegangUtama;
  const pengganti = slotCfg.pengganti;

  // Jika pemegang utama adalah pengaju sendiri, slot dialihkan penuh ke pengganti
  if (utama === pengajuJabatan) {
    return {
      slot,
      tipe,
      pemegangUtamaJabatan: pengganti,
      penggantiJabatan: null,
      hanyaPengganti: true,
    };
  }

  // Jika pengganti adalah pengaju sendiri, hapus hak pengganti pada slot ini agar tidak terjadi self-approval
  const safePengganti = pengganti === pengajuJabatan ? null : pengganti;

  return {
    slot,
    tipe,
    pemegangUtamaJabatan: utama,
    penggantiJabatan: safePengganti,
    hanyaPengganti: false,
  };
}

/**
 * Menentukan rute persetujuan dinamis berdasarkan jenis modul, jabatan pengaju, dan config/approval.
 */
export function resolveRoute(
  jenis: ApprovalModuleJenis,
  pengaju: { jabatanKode?: string },
  configApproval: ApprovalConfig = DEFAULT_APPROVAL_CONFIG
): ResolveRouteResult {
  const pengajuJabatan = resolveJabatanKode(pengaju.jabatanKode);
  const modePengganti = configApproval.modePerModul[jenis] ?? 'A';
  const slots: SlotRouteSpec[] = [];

  if (jenis === 'cuti') {
    slots.push(buildSlotSpec('KETUA', 'persetujuan', pengajuJabatan, configApproval));
    slots.push(buildSlotSpec('SEKRETARIS', 'persetujuan', pengajuJabatan, configApproval));
    // Jika Ketua yang mengajukan cuti, Ketua Pengawas mendapat slot MENGETAHUI
    if (pengajuJabatan === configApproval.slots.KETUA.pemegangUtama) {
      slots.push(buildSlotSpec('MENGETAHUI', 'mengetahui', pengajuJabatan, configApproval));
    }
  } else if (jenis === 'lembur') {
    slots.push(buildSlotSpec('BENDAHARA', 'persetujuan', pengajuJabatan, configApproval));
    slots.push(buildSlotSpec('KETUA', 'persetujuan', pengajuJabatan, configApproval));
  } else if (jenis === 'lupaAbsen') {
    slots.push(buildSlotSpec('SEKRETARIS', 'persetujuan', pengajuJabatan, configApproval));
  } else if (jenis === 'slipGaji') {
    // Jika dibuat/diajukan oleh Bendahara, persetujuan oleh KETUA (+ MENGETAHUI)
    if (pengajuJabatan !== configApproval.slots.BENDAHARA.pemegangUtama) {
      slots.push(buildSlotSpec('BENDAHARA', 'persetujuan', pengajuJabatan, configApproval));
    }
    slots.push(buildSlotSpec('KETUA', 'persetujuan', pengajuJabatan, configApproval));
    slots.push(buildSlotSpec('MENGETAHUI', 'mengetahui', pengajuJabatan, configApproval));
  }

  const requiredSlots = slots
    .filter((s) => s.tipe === 'persetujuan')
    .map((s) => s.slot);

  return {
    jenis,
    modePengganti,
    pengajuJabatan,
    slots,
    requiredSlots,
  };
}

/**
 * Mengubah hasil resolveRoute menjadi struktur slotData awal untuk disimpan ke Firestore.
 */
export function createInitialSlotData(route: ResolveRouteResult): {
  slotNames: ApprovalSlotName[];
  requiredSlots: ApprovalSlotName[];
  slotData: Partial<Record<ApprovalSlotName, SlotStateEntry>>;
} {
  const slotNames: ApprovalSlotName[] = [];
  const slotData: Partial<Record<ApprovalSlotName, SlotStateEntry>> = {};

  for (const s of route.slots) {
    slotNames.push(s.slot);
    slotData[s.slot] = {
      slot: s.slot,
      tipe: s.tipe,
      pemegangUtamaJabatan: s.pemegangUtamaJabatan,
      penggantiJabatan: s.penggantiJabatan || '',
      hanyaPengganti: s.hanyaPengganti,
      status: 'menunggu',
    };
  }

  return {
    slotNames,
    requiredSlots: [...route.requiredSlots],
    slotData,
  };
}

/**
 * Memeriksa apakah delegasi masih berlaku pada tanggal acuan (WITA).
 */
export function isDelegationActiveOnDate(
  delegation: DelegationDoc,
  todayIso: string = getIsoDateWita()
): boolean {
  if (!delegation.aktif) return false;
  return delegation.mulai <= todayIso && delegation.selesai >= todayIso;
}

/**
 * Memeriksa hak seorang aktor untuk memproses satu slot pada dokumen pengajuan.
 * Menegakkan: anti-self-approval, 1 orang tidak mengisi 2 slot, dan Mode A vs Mode B.
 */
export function canUserActOnSlot(
  req: ApprovalRequestDoc,
  slotName: ApprovalSlotName,
  actor: ApprovalActorInfo,
  delegations: DelegationDoc[] = [],
  todayIso: string = getIsoDateWita()
): SlotAuthorizationResult {
  if (actor.aktif === false) {
    return { allowed: false, reason: 'Akun Anda berstatus non-aktif.', sebagaiPengganti: false };
  }
  const slotEntry = req.slotData[slotName];
  if (!slotEntry) {
    return {
      allowed: false,
      reason: `Slot ${slotName} tidak ada pada rute pengajuan ini.`,
      sebagaiPengganti: false,
    };
  }
  const allowMengetahuiAfterApproved =
    slotEntry.tipe === 'mengetahui' && req.status === 'disetujui';
  if (req.status !== 'menunggu' && !allowMengetahuiAfterApproved) {
    return {
      allowed: false,
      reason: `Pengajuan sudah berstatus final (${req.status}).`,
      sebagaiPengganti: false,
    };
  }
  if (slotEntry.status !== 'menunggu') {
    return {
      allowed: false,
      reason: `Slot ${slotName} sudah diproses (${slotEntry.status}).`,
      sebagaiPengganti: false,
    };
  }

  // Aturan 1: Tidak ada yang boleh menyetujui/memproses pengajuan miliknya sendiri
  if (actor.uid === req.pengajuUid) {
    return {
      allowed: false,
      reason: 'Dilarang menyetujui atau memproses pengajuan milik sendiri.',
      sebagaiPengganti: false,
    };
  }

  // Aturan 2: Satu orang tidak boleh mengisi dua slot berbeda pada pengajuan yang sama
  if ((req.approvedByUids || []).includes(actor.uid)) {
    return {
      allowed: false,
      reason: 'Anda sudah mengisi slot lain pada pengajuan ini (wajib disetujui orang berbeda).',
      sebagaiPengganti: false,
    };
  }

  const actorJabatan = resolveJabatanKode(actor.jabatanKode);

  // Cek apakah aktor adalah pemegang utama slot pada rute ini
  if (actorJabatan === slotEntry.pemegangUtamaJabatan) {
    return {
      allowed: true,
      sebagaiPengganti: slotEntry.hanyaPengganti,
    };
  }

  // Cek apakah ada delegasi aktif ke aktor untuk slot ini
  const matchedDelegation = delegations.find(
    (d) =>
      d.slot === slotName &&
      d.keUid === actor.uid &&
      d.dariJabatan === slotEntry.pemegangUtamaJabatan &&
      isDelegationActiveOnDate(d, todayIso)
  );

  // Cek apakah aktor adalah pengganti default dari config/rute
  const isDefaultPengganti =
    Boolean(slotEntry.penggantiJabatan) && actorJabatan === slotEntry.penggantiJabatan;

  if (req.modePengganti === 'A') {
    if (isDefaultPengganti || matchedDelegation) {
      return {
        allowed: true,
        sebagaiPengganti: true,
        delegationId: matchedDelegation?.id,
      };
    }
  } else {
    // Mode B (Ketat): hanya boleh jika hanyaPengganti=true (sudah ditangani pemegangUtama di atas) ATAU ada delegasi aktif
    if (matchedDelegation) {
      return {
        allowed: true,
        sebagaiPengganti: true,
        delegationId: matchedDelegation.id,
      };
    }
    if (isDefaultPengganti) {
      return {
        allowed: false,
        reason:
          'Mode Ketat (Mode B): Pengganti hanya dapat bertindak jika terdapat delegasi aktif dari Ketua/Admin.',
        sebagaiPengganti: true,
      };
    }
  }

  return {
    allowed: false,
    reason: `Jabatan Anda (${actorJabatan}) tidak berwenang pada slot ${slotName}.`,
    sebagaiPengganti: false,
  };
}

/**
 * Menerapkan keputusan persetujuan/penolakan/tanda-baca pada sebuah slot secara murni (pure).
 */
export function applySlotDecision(params: {
  req: ApprovalRequestDoc;
  slotName: ApprovalSlotName;
  aksi: 'setujui' | 'tolak' | 'dibaca';
  catatan: string;
  actor: ApprovalActorInfo;
  delegations?: DelegationDoc[];
  todayIso?: string;
  waktuIso?: string;
}): {
  nextSlotData: Partial<Record<ApprovalSlotName, SlotStateEntry>>;
  nextApprovedByUids: string[];
  nextStatus: ApprovalStatus;
  auth: SlotAuthorizationResult;
} {
  const { req, slotName, aksi, catatan, actor, delegations = [], todayIso, waktuIso } = params;
  const auth = canUserActOnSlot(req, slotName, actor, delegations, todayIso);
  if (!auth.allowed) {
    throw new Error(auth.reason || 'Anda tidak memiliki wewenang untuk slot ini.');
  }

  const targetSlot = req.slotData[slotName];
  if (!targetSlot) {
    throw new Error(`Slot ${slotName} tidak ditemukan.`);
  }

  if (targetSlot.tipe === 'mengetahui' && aksi !== 'dibaca') {
    throw new Error('Slot MENGETAHUI hanya untuk penanda dibaca/komentar, bukan menyetujui/menolak.');
  }
  if (targetSlot.tipe === 'persetujuan' && aksi === 'dibaca') {
    throw new Error('Slot persetujuan wajib diisi dengan Setujui atau Tolak.');
  }

  const cleanCatatan = catatan.trim();
  if (aksi === 'tolak' && cleanCatatan.length < 3) {
    throw new Error('Penolakan wajib disertai alasan minimal 3 karakter.');
  }

  const slotDecisionStatus: SlotDecisionStatus =
    aksi === 'setujui' ? 'disetujui' : aksi === 'tolak' ? 'ditolak' : 'dibaca';

  const updatedSlot: SlotStateEntry = {
    ...targetSlot,
    status: slotDecisionStatus,
    approverUid: actor.uid,
    approverNama: actor.nama,
    approverJabatan: resolveJabatanKode(actor.jabatanKode),
    sebagaiPengganti: auth.sebagaiPengganti,
    catatan: cleanCatatan,
    waktuIso: waktuIso || new Date().toISOString(),
  };
  if (auth.delegationId) {
    updatedSlot.delegationId = auth.delegationId;
  }

  const nextSlotData: Partial<Record<ApprovalSlotName, SlotStateEntry>> = {
    ...req.slotData,
    [slotName]: updatedSlot,
  };

  const nextApprovedByUids = Array.from(new Set([...(req.approvedByUids || []), actor.uid]));

  let nextStatus: ApprovalStatus = req.status;
  if (aksi === 'tolak') {
    nextStatus = 'ditolak';
  } else if (aksi === 'setujui') {
    const allRequiredApproved = req.requiredSlots.every(
      (s) => nextSlotData[s]?.status === 'disetujui'
    );
    nextStatus = allRequiredApproved ? 'disetujui' : 'menunggu';
  }

  return {
    nextSlotData,
    nextApprovedByUids,
    nextStatus,
    auth,
  };
}

/**
 * Mengatur ulang seluruh persetujuan jika isi pengajuan diubah saat ada persetujuan sebagian.
 */
export function resetApprovalsOnContentEdit(req: ApprovalRequestDoc): {
  nextSlotData: Partial<Record<ApprovalSlotName, SlotStateEntry>>;
  nextApprovedByUids: string[];
  nextStatus: ApprovalStatus;
} {
  if (req.status !== 'menunggu') {
    throw new Error(
      `Pengajuan berstatus "${req.status}" tidak dapat diedit ulang. Gunakan prosedur revisi/pembatalan Admin.`
    );
  }

  const nextSlotData: Partial<Record<ApprovalSlotName, SlotStateEntry>> = {};
  for (const slotName of req.slotNames) {
    const current = req.slotData[slotName];
    if (!current) continue;
    nextSlotData[slotName] = {
      slot: current.slot,
      tipe: current.tipe,
      pemegangUtamaJabatan: current.pemegangUtamaJabatan,
      penggantiJabatan: current.penggantiJabatan,
      hanyaPengganti: current.hanyaPengganti,
      status: 'menunggu',
    };
  }

  return {
    nextSlotData,
    nextApprovedByUids: [],
    nextStatus: 'menunggu',
  };
}

/**
 * Memeriksa apakah pengajuan yang masih menunggu sudah melewati batas hari kerja eskalasi.
 * Catatan: tidak ada auto-approve; eskalasi hanya untuk pengingat.
 */
export function evaluateEscalationStatus(params: {
  createdIsoDate: string;
  todayIsoDate: string;
  batasHariKerja: number;
  hariKerjaStr: string;
  jamKerja?: Partial<JamKerjaConfig>;
  holidaysSet?: Set<string>;
  status: ApprovalStatus;
}): {
  perluEskalasi: boolean;
  lamaHariKerja: number;
} {
  if (params.status !== 'menunggu') {
    return { perluEskalasi: false, lamaHariKerja: 0 };
  }
  const res = hitungHariKerja({
    tglMulai: params.createdIsoDate,
    tglSelesai: params.todayIsoDate,
    hariKerjaStr: params.hariKerjaStr,
    jamKerja: params.jamKerja,
    holidaysSet: params.holidaysSet,
  });
  const elapsed = res.valid ? Math.max(0, res.jumlahHariKerja - 1) : 0;
  return {
    perluEskalasi: elapsed >= params.batasHariKerja,
    lamaHariKerja: elapsed,
  };
}
