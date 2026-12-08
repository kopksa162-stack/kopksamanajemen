import type {
  AbsensiRecord,
  EmployeeScheduleExceptionDoc,
  JamKerjaConfig,
} from '../types';
import type { LeaveDoc, PayLineItem } from '../types/kepegawaian';
import { dayKeyWitaToIsoDate, getEffectiveWorkScheduleForDate } from './scheduleResolver';
import { listDatesInRange } from './payrollCalculator';

const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export interface ServiceDurationResult {
  valid: boolean;
  totalBulan: number;
  sisaHari: number;
  tahunDesimal: number;
  label: string;
}

export interface ThrCalculationResult {
  valid: boolean;
  masaKerjaBulan: number;
  masaKerjaLabel: string;
  rasioThr: number; // 0 .. 1
  dasarThr: number;
  nominalThr: number;
  statusKelayakan: 'penuh' | 'proporsional' | 'belum_layak';
  keterangan: string;
}

export interface AnnualAttendanceRateResult {
  hariKerjaEfektif: number;
  hariHadir: number;
  hariCuti: number;
  tingkatKehadiran: number; // 0 .. 1
  persenKehadiran: number; // 0 .. 100
}

export interface ShuEmployeeInput {
  uid: string;
  nama: string;
  nip: string;
  role: 'Pengurus' | 'Pegawai';
  jabatan: string;
  jabatanKode: string;
  tglMasuk?: string;
  tingkatKehadiran: number; // 0 .. 1
  hariHadir: number;
  hariKerjaEfektif: number;
}

export interface ShuDistributionRow extends ShuEmployeeInput {
  masaKerjaBulan: number;
  poinMasaKerja: number;
  poinJabatan: number;
  poinKehadiran: number;
  bagianMasaKerja: number;
  bagianJabatan: number;
  bagianKehadiran: number;
  nominalShu: number;
  detailRingkas: string;
}

export interface ShuDistributionResult {
  valid: boolean;
  error?: string;
  totalDanaShu: number;
  rows: ShuDistributionRow[];
}

export const DEFAULT_SHU_JABATAN_WEIGHTS: Record<string, number> = {
  ketua: 2.0,
  wakil_ketua: 1.75,
  bendahara: 1.7,
  sekretaris_1: 1.6,
  sekretaris_2: 1.5,
  anggota_pengurus: 1.35,
  pegawai: 1.0,
};

/**
 * Menghitung masa kerja penuh dalam bulan kalender dari `tglMasuk` hingga `cutOffDate` (YYYY-MM-DD).
 */
export function calculateServiceMonths(
  tglMasuk: string | undefined,
  cutOffDate: string
): ServiceDurationResult {
  if (!tglMasuk || !ISO_DATE_RE.test(tglMasuk) || !ISO_DATE_RE.test(cutOffDate)) {
    return {
      valid: false,
      totalBulan: 0,
      sisaHari: 0,
      tahunDesimal: 0,
      label: 'Tanggal masuk belum diisi',
    };
  }
  if (tglMasuk > cutOffDate) {
    return {
      valid: true,
      totalBulan: 0,
      sisaHari: 0,
      tahunDesimal: 0,
      label: '0 bulan (belum mulai bekerja)',
    };
  }

  const [sy, sm, sd] = tglMasuk.split('-').map((n) => parseInt(n, 10));
  const [ey, em, ed] = cutOffDate.split('-').map((n) => parseInt(n, 10));

  let months = (ey - sy) * 12 + (em - sm);
  let days = ed - sd;
  if (days < 0) {
    months -= 1;
    const prevMonthLastDay = new Date(Date.UTC(ey, em - 1, 0)).getUTCDate();
    days = prevMonthLastDay - sd + ed;
  }
  months = Math.max(0, months);
  days = Math.max(0, days);

  const tahun = Math.floor(months / 12);
  const remMonths = months % 12;
  const parts: string[] = [];
  if (tahun > 0) parts.push(`${tahun} thn`);
  if (remMonths > 0) parts.push(`${remMonths} bln`);
  if (parts.length === 0) parts.push(`${days} hr`);

  return {
    valid: true,
    totalBulan: months,
    sisaHari: days,
    tahunDesimal: Math.round(((months + days / 30) / 12) * 100) / 100,
    label: parts.join(' '),
  };
}

/**
 * Menghitung THR pegawai otomatis berdasarkan masa kerja (Permenaker No. 6/2016):
 * - >= 12 bulan: 100% (1x dasar gaji)
 * - 1 .. 11 bulan: proporsional (masaKerjaBulan / 12) * dasar gaji
 * - < 1 bulan: Rp 0 (belum memenuhi syarat 1 bulan terus-menerus)
 */
export function calculateThrForEmployee(params: {
  gajiPokok: number;
  tunjanganTetap?: PayLineItem[];
  includeTunjanganTetap?: boolean;
  tglMasuk?: string;
  tanggalCutOff: string;
}): ThrCalculationResult {
  const gajiPokok = Math.max(0, Math.round(Number(params.gajiPokok) || 0));
  const totalTunjangan = (params.tunjanganTetap || []).reduce(
    (acc, t) => acc + Math.max(0, Math.round(Number(t.nominal) || 0)),
    0
  );
  const dasarThr =
    params.includeTunjanganTetap !== false ? gajiPokok + totalTunjangan : gajiPokok;

  const svc = calculateServiceMonths(params.tglMasuk, params.tanggalCutOff);
  if (!svc.valid) {
    return {
      valid: false,
      masaKerjaBulan: 0,
      masaKerjaLabel: svc.label,
      rasioThr: 0,
      dasarThr,
      nominalThr: 0,
      statusKelayakan: 'belum_layak',
      keterangan: 'Tanggal masuk kerja belum terdata; periksa profil pegawai.',
    };
  }

  if (svc.totalBulan < 1) {
    return {
      valid: true,
      masaKerjaBulan: svc.totalBulan,
      masaKerjaLabel: svc.label,
      rasioThr: 0,
      dasarThr,
      nominalThr: 0,
      statusKelayakan: 'belum_layak',
      keterangan: 'Masa kerja kurang dari 1 bulan penuh.',
    };
  }

  if (svc.totalBulan >= 12) {
    return {
      valid: true,
      masaKerjaBulan: svc.totalBulan,
      masaKerjaLabel: svc.label,
      rasioThr: 1,
      dasarThr,
      nominalThr: dasarThr,
      statusKelayakan: 'penuh',
      keterangan: `THR penuh 100% (${svc.label}).`,
    };
  }

  const rasioThr = Math.round((svc.totalBulan / 12) * 10000) / 10000;
  const nominalThr = Math.round((svc.totalBulan / 12) * dasarThr);

  return {
    valid: true,
    masaKerjaBulan: svc.totalBulan,
    masaKerjaLabel: svc.label,
    rasioThr,
    dasarThr,
    nominalThr,
    statusKelayakan: 'proporsional',
    keterangan: `Proporsional ${svc.totalBulan}/12 × ${dasarThr.toLocaleString('id-ID')}`,
  };
}

/**
 * Mengukur tingkat kehadiran tahunan pegawai pada tahun buku tertentu
 * (termasuk hari cuti resmi yang disetujui).
 */
export function calculateAnnualAttendanceRateForYear(params: {
  uid: string;
  tahunBuku: number;
  todayIso?: string;
  tglMasuk?: string;
  absensiRecords: Pick<AbsensiRecord, 'uid' | 'dayKey' | 'type'>[];
  approvedLeaves: (Pick<LeaveDoc, 'uid' | 'status' | 'tglMulai' | 'tglSelesai'> & {
    setengahHari?: boolean;
  })[];
  jamKerja?: Partial<JamKerjaConfig> | null;
  holidaysSet?: Set<string>;
  employeeExceptions?: EmployeeScheduleExceptionDoc[];
}): AnnualAttendanceRateResult {
  const startIso = `${params.tahunBuku}-01-01`;
  const yearEndIso = `${params.tahunBuku}-12-31`;
  const endIso =
    params.todayIso && ISO_DATE_RE.test(params.todayIso) && params.todayIso < yearEndIso
      ? params.todayIso
      : yearEndIso;

  const effectiveStart =
    params.tglMasuk && ISO_DATE_RE.test(params.tglMasuk) && params.tglMasuk > startIso
      ? params.tglMasuk
      : startIso;

  const dates = listDatesInRange(effectiveStart, endIso, 366);
  if (dates.length === 0) {
    return {
      hariKerjaEfektif: 0,
      hariHadir: 0,
      hariCuti: 0,
      tingkatKehadiran: 0,
      persenKehadiran: 0,
    };
  }

  const hadirDates = new Set<string>();
  for (const rec of params.absensiRecords) {
    if (rec.uid !== params.uid || !rec.dayKey) continue;
    if (rec.type !== 'masuk' && rec.type !== 'pulang') continue;
    const iso = dayKeyWitaToIsoDate(rec.dayKey);
    if (iso && iso >= effectiveStart && iso <= endIso) {
      hadirDates.add(iso);
    }
  }

  let hariKerjaEfektif = 0;
  let hariHadir = 0;
  let hariCuti = 0;

  for (const iso of dates) {
    const eff = getEffectiveWorkScheduleForDate({
      uid: params.uid,
      isoDate: iso,
      jamKerja: params.jamKerja,
      holidaysSet: params.holidaysSet,
      exceptions: params.employeeExceptions,
    });
    if (!eff.aktif) continue;
    hariKerjaEfektif++;

    if (hadirDates.has(iso)) {
      hariHadir++;
      continue;
    }

    const leavesOnDay = params.approvedLeaves.filter(
      (lv) =>
        lv.uid === params.uid &&
        lv.status === 'disetujui' &&
        lv.tglMulai <= iso &&
        lv.tglSelesai >= iso
    );
    if (leavesOnDay.length > 0) {
      const hasFull = leavesOnDay.some((l) => !l.setengahHari);
      hariCuti += hasFull ? 1 : 0.5;
    }
  }

  const kredit = Math.min(hariKerjaEfektif, hariHadir + hariCuti);
  const tingkatKehadiran = hariKerjaEfektif > 0 ? kredit / hariKerjaEfektif : 0;

  return {
    hariKerjaEfektif,
    hariHadir,
    hariCuti,
    tingkatKehadiran: Math.round(tingkatKehadiran * 10000) / 10000,
    persenKehadiran: Math.round(tingkatKehadiran * 1000) / 10,
  };
}

/**
 * Mendistribusikan total dana SHU bagian pegawai secara proporsional berdasarkan bobot:
 * 1. Masa Kerja
 * 2. Jabatan
 * 3. Tingkat Kehadiran Tahunan
 * Dijamin jumlah pembagian tepat sama dengan totalDanaShu (selisih pembulatan disesuaikan ke penerima porsi terbesar).
 */
export function calculateShuDistribution(params: {
  tahunBuku: number;
  totalDanaShuPegawai: number;
  bobotMasaKerjaPersen: number;
  bobotJabatanPersen: number;
  bobotKehadiranPersen: number;
  bobotPerJabatan?: Record<string, number>;
  employees: ShuEmployeeInput[];
}): ShuDistributionResult {
  const totalDana = Math.max(0, Math.round(Number(params.totalDanaShuPegawai) || 0));
  const wMasa = Math.max(0, Number(params.bobotMasaKerjaPersen) || 0);
  const wJab = Math.max(0, Number(params.bobotJabatanPersen) || 0);
  const wHad = Math.max(0, Number(params.bobotKehadiranPersen) || 0);
  const totalWeight = Math.round((wMasa + wJab + wHad) * 100) / 100;

  if (totalDana <= 0) {
    return {
      valid: false,
      error: 'Total dana Jasa SHU pegawai harus lebih besar dari Rp 0.',
      totalDanaShu: 0,
      rows: [],
    };
  }
  if (Math.abs(totalWeight - 100) > 0.01) {
    return {
      valid: false,
      error: `Total persentase bobot SHU harus tepat 100% (saat ini ${totalWeight}%).`,
      totalDanaShu: totalDana,
      rows: [],
    };
  }
  if (params.employees.length === 0) {
    return {
      valid: false,
      error: 'Tidak ada pegawai atau pengurus aktif penerima SHU.',
      totalDanaShu: totalDana,
      rows: [],
    };
  }

  const cutOffYearEnd = `${params.tahunBuku}-12-31`;
  const jabatanWeights = {
    ...DEFAULT_SHU_JABATAN_WEIGHTS,
    ...(params.bobotPerJabatan || {}),
  };

  const scored = params.employees.map((emp) => {
    const svc = calculateServiceMonths(emp.tglMasuk, cutOffYearEnd);
    const masaKerjaBulan = svc.valid ? svc.totalBulan : 0;
    const poinMasaKerja = Math.max(0, Math.round((masaKerjaBulan / 12) * 100) / 100);
    const poinJabatan = Math.max(0, Number(jabatanWeights[emp.jabatanKode] ?? 1.0));
    const poinKehadiran = Math.min(1, Math.max(0, Number(emp.tingkatKehadiran) || 0));
    return {
      emp,
      masaKerjaBulan,
      poinMasaKerja,
      poinJabatan,
      poinKehadiran,
    };
  });

  const sumMasa = scored.reduce((a, b) => a + b.poinMasaKerja, 0);
  const sumJab = scored.reduce((a, b) => a + b.poinJabatan, 0);
  const sumHad = scored.reduce((a, b) => a + b.poinKehadiran, 0);

  const poolMasa = Math.round(totalDana * (wMasa / 100));
  const poolJab = Math.round(totalDana * (wJab / 100));
  const poolHad = Math.max(0, totalDana - poolMasa - poolJab);

  const rows: ShuDistributionRow[] = scored.map((s) => {
    const fallbackEqual = Math.round(totalDana / scored.length);
    const bagianMasaKerja =
      sumMasa > 0 ? Math.round((s.poinMasaKerja / sumMasa) * poolMasa) : 0;
    const bagianJabatan =
      sumJab > 0 ? Math.round((s.poinJabatan / sumJab) * poolJab) : 0;
    const bagianKehadiran =
      sumHad > 0 ? Math.round((s.poinKehadiran / sumHad) * poolHad) : 0;

    const nominalShu =
      sumMasa === 0 && sumJab === 0 && sumHad === 0
        ? fallbackEqual
        : bagianMasaKerja + bagianJabatan + bagianKehadiran;

    const detailRingkas = `MK ${s.masaKerjaBulan} bln (${bagianMasaKerja.toLocaleString('id-ID')}) · Jab ${s.poinJabatan}x (${bagianJabatan.toLocaleString('id-ID')}) · Hadir ${Math.round(s.poinKehadiran * 100)}% (${bagianKehadiran.toLocaleString('id-ID')})`;

    return {
      ...s.emp,
      masaKerjaBulan: s.masaKerjaBulan,
      poinMasaKerja: s.poinMasaKerja,
      poinJabatan: s.poinJabatan,
      poinKehadiran: s.poinKehadiran,
      bagianMasaKerja,
      bagianJabatan,
      bagianKehadiran,
      nominalShu,
      detailRingkas,
    };
  });

  // Rekonsiliasi sisa pembulatan Rupiah agar total distribusi tepat 100% sama dengan totalDana
  const currentSum = rows.reduce((a, r) => a + r.nominalShu, 0);
  const delta = totalDana - currentSum;
  if (delta !== 0 && rows.length > 0) {
    let topIdx = 0;
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].nominalShu > rows[topIdx].nominalShu) {
        topIdx = i;
      }
    }
    rows[topIdx] = {
      ...rows[topIdx],
      nominalShu: Math.max(0, rows[topIdx].nominalShu + delta),
    };
  }

  return {
    valid: true,
    totalDanaShu: totalDana,
    rows,
  };
}
