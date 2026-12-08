import { DEFAULT_LEAVE_POLICY, type LeavePolicyConfig } from '../types/kepegawaian';
import { hitungMasaKerjaBulan } from './workdays';

export interface ActiveCycleInfo {
  siklusKey: string;
  berlakuMulai: string; // YYYY-MM-DD
  berlakuSampai: string; // YYYY-MM-DD
  masaKerjaBulan: number;
  memenuhiMasaKerja: boolean;
  hakTahunanAktif: number;
}

export interface PenggantianCutiResult {
  uid: string;
  nama: string;
  tglMasuk: string;
  tglBerhenti: string;
  masaKerjaBulan: number;
  memenuhiMasaKerja: boolean;
  siklusKey: string;
  bulanBerjalanSiklus: number;
  hakProporsionalHari: number;
  terpakaiHari: number;
  sisaPenggantianHari: number;
  nominalRupiah: number | null;
  catatan: string;
}

function roundHalf(n: number): number {
  return Math.round(n * 2) / 2;
}

function formatIsoYmd(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function addOneYearMinusOneDay(y: number, m: number, d: number): string {
  // Tangani 29 Februari dengan aman ke 28 Februari di tahun non-kabisat
  const dt = new Date(Date.UTC(y + 1, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

/**
 * Menentukan siklus cuti aktif beserta status kelayakan hak cuti tahunan berdasarkan masa kerja.
 */
export function computeActiveLeaveCycle(
  tglMasukIso: string | undefined,
  todayIso: string,
  policy: LeavePolicyConfig = DEFAULT_LEAVE_POLICY
): ActiveCycleInfo {
  const safeTglMasuk =
    tglMasukIso && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(tglMasukIso) ? tglMasukIso : todayIso;
  const masaKerjaBulan = hitungMasaKerjaBulan(safeTglMasuk, todayIso);
  const memenuhiMasaKerja = masaKerjaBulan >= policy.masaKerjaMinimalBulan;
  const hakTahunanAktif = memenuhiMasaKerja ? policy.jatahTahunan : 0;

  const todayY = parseInt(todayIso.slice(0, 4), 10);

  if (policy.siklus === 'tahunKalender') {
    return {
      siklusKey: `${todayY}`,
      berlakuMulai: `${todayY}-01-01`,
      berlakuSampai: `${todayY}-12-31`,
      masaKerjaBulan,
      memenuhiMasaKerja,
      hakTahunanAktif,
    };
  }

  // Siklus berdasarkan tanggal masuk (anniversary)
  const inM = parseInt(safeTglMasuk.slice(5, 7), 10);
  const inD = parseInt(safeTglMasuk.slice(8, 10), 10);

  const candidateStart = formatIsoYmd(todayY, inM, Math.min(inD, inM === 2 ? 28 : inD));
  const startYear = candidateStart <= todayIso ? todayY : todayY - 1;
  const berlakuMulai = formatIsoYmd(startYear, inM, Math.min(inD, inM === 2 ? 28 : inD));
  const berlakuSampai = addOneYearMinusOneDay(
    startYear,
    inM,
    Math.min(inD, inM === 2 ? 28 : inD)
  );

  return {
    siklusKey: `${startYear}_${String(inM).padStart(2, '0')}${String(inD).padStart(2, '0')}`,
    berlakuMulai,
    berlakuSampai,
    masaKerjaBulan,
    memenuhiMasaKerja,
    hakTahunanAktif,
  };
}

/**
 * Mengecek apakah dua rentang tanggal [startA..endA] dan [startB..endB] tumpang tindih.
 */
export function hasDateRangeOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): boolean {
  return startA <= endB && startB <= endA;
}

/**
 * Menghitung kompensasi/penggantian sisa cuti saat pegawai berhenti bekerja.
 * Mengembalikan sisa dalam satuan HARI; nominal rupiah hanya dihitung jika tarif diisi di config/leavePolicy.
 */
export function hitungPenggantianCuti(params: {
  uid: string;
  nama: string;
  tglMasuk: string;
  tglBerhenti: string;
  terpakaiSiklusBerjalan: number;
  policy?: LeavePolicyConfig;
}): PenggantianCutiResult {
  const policy = params.policy ?? DEFAULT_LEAVE_POLICY;
  const cycle = computeActiveLeaveCycle(params.tglMasuk, params.tglBerhenti, policy);

  if (!cycle.memenuhiMasaKerja) {
    return {
      uid: params.uid,
      nama: params.nama,
      tglMasuk: params.tglMasuk,
      tglBerhenti: params.tglBerhenti,
      masaKerjaBulan: cycle.masaKerjaBulan,
      memenuhiMasaKerja: false,
      siklusKey: cycle.siklusKey,
      bulanBerjalanSiklus: 0,
      hakProporsionalHari: 0,
      terpakaiHari: params.terpakaiSiklusBerjalan,
      sisaPenggantianHari: 0,
      nominalRupiah: null,
      catatan: `Masa kerja (${cycle.masaKerjaBulan} bulan) belum mencapai batas minimal ${policy.masaKerjaMinimalBulan} bulan untuk hak cuti tahunan. [PERLU DIVERIFIKASI ke peraturan koperasi/Dinas Koperasi/konsultan hukum]`,
    };
  }

  const bulanBerjalanSiklus = Math.min(
    12,
    Math.max(1, hitungMasaKerjaBulan(cycle.berlakuMulai, params.tglBerhenti))
  );
  const rawProp = (policy.jatahTahunan * bulanBerjalanSiklus) / 12;
  const hakProporsionalHari = Math.min(policy.jatahTahunan, roundHalf(rawProp));
  const sisaPenggantianHari = Math.max(
    0,
    roundHalf(hakProporsionalHari - Math.max(0, params.terpakaiSiklusBerjalan))
  );

  const tarif = Number(policy.nominalPenggantianPerHari || 0);
  const nominalRupiah = tarif > 0 ? Math.round(sisaPenggantianHari * tarif) : null;

  const catatan =
    nominalRupiah !== null
      ? `Dihitung proporsional (${bulanBerjalanSiklus}/12 siklus × ${policy.jatahTahunan} hari) dikurangi terpakai ${params.terpakaiSiklusBerjalan} hari × tarif Rp ${tarif.toLocaleString('id-ID')}/hari [PERLU DIVERIFIKASI ke peraturan koperasi/Dinas Koperasi/konsultan hukum].`
      : `Sisa penggantian: ${sisaPenggantianHari} hari (hak proporsional ${hakProporsionalHari} hari - terpakai ${params.terpakaiSiklusBerjalan} hari). Nominal rupiah tidak dihitung karena tarif penggantian per hari belum diatur di config/leavePolicy [PERLU DIVERIFIKASI ke peraturan koperasi/Dinas Koperasi/konsultan hukum].`;

  return {
    uid: params.uid,
    nama: params.nama,
    tglMasuk: params.tglMasuk,
    tglBerhenti: params.tglBerhenti,
    masaKerjaBulan: cycle.masaKerjaBulan,
    memenuhiMasaKerja: true,
    siklusKey: cycle.siklusKey,
    bulanBerjalanSiklus,
    hakProporsionalHari,
    terpakaiHari: params.terpakaiSiklusBerjalan,
    sisaPenggantianHari,
    nominalRupiah,
    catatan,
  };
}
