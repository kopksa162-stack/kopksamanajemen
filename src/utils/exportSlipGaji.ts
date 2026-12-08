import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { getIsoDateWita, ORG_CONFIG } from '../types';
import type { ApprovalRequestDoc, PaySlipDoc } from '../types/kepegawaian';
import { formatPeriodeTanggalLabel, formatRupiah } from './payrollCalculator';
import { formatTanggalDdMmmmYyyy } from './workdays';

export function exportSlipGajiPdf(
  slip: PaySlipDoc,
  approvalReq?: ApprovalRequestDoc
): string {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const safeName = slip.nama.replace(/\s+/g, '_');
  const jenis = slip.jenisSlip || 'bulanan';
  const jenisPrefix =
    jenis === 'thr' ? 'Slip_THR' : jenis === 'shu' ? 'Slip_SHU' : 'Slip_Gaji';
  const fileName = `${jenisPrefix}_${safeName}_${slip.periodeBulan}.pdf`;

  const titleLabel =
    jenis === 'thr'
      ? 'SLIP TUNJANGAN HARI RAYA (THR) ELEKTRONIK'
      : jenis === 'shu'
      ? 'SLIP PEMBAGIAN JASA SHU TAHUNAN ELEKTRONIK'
      : 'SLIP GAJI ELEKTRONIK PEGAWAI / PENGURUS';

  const periodeText = formatPeriodeTanggalLabel(
    slip.periodeMulai,
    slip.periodeSelesai,
    slip.periodeBulan
  );
  const statusLabel =
    slip.isLocked || slip.status === 'terbit'
      ? 'FINAL (TERKUNCI)'
      : slip.status.toUpperCase();

  // Kop Koperasi Karya Sedana Artha
  doc.setFillColor(15, 43, 92);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(ORG_CONFIG.nama.toUpperCase(), 14, 11);
  doc.setFontSize(8.5);
  doc.text(ORG_CONFIG.badanHukum, 14, 16.5);
  doc.text(
    `${ORG_CONFIG.alamat} | Telp: ${ORG_CONFIG.telp} | Email: ${ORG_CONFIG.email}`,
    14,
    21.5
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(12.5);
  doc.text(titleLabel, 105, 36, { align: 'center' });
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  const skLine = slip.nomorSkGaji
    ? ` · SK Gaji: ${slip.nomorSkGaji}${slip.tanggalEfektifSk ? ` (${slip.tanggalEfektifSk})` : ''}`
    : '';
  doc.text(
    `Periode: ${periodeText} · Ref: ${slip.id}${skLine}`,
    105,
    42,
    { align: 'center' }
  );

  // Identitas & Ringkasan Kehadiran / Masa Kerja
  const rightColRows: [string, string][] =
    jenis === 'thr'
      ? [
          ['Masa Kerja Tercatat', `${slip.masaKerjaBulan ?? 0} bulan`],
          [
            'Proporsi THR',
            `${Math.round((slip.rasioThr ?? 0) * 100)}% (${slip.masaKerjaBulan ?? 0}/12)`,
          ],
          ['Nomor SK Gaji', slip.nomorSkGaji || '-'],
          ['Status Dokumen', statusLabel],
        ]
      : jenis === 'shu'
      ? [
          ['Kehadiran Tahunan', `${slip.totalHadir} hari kerja`],
          ['Masa Kerja Tercatat', `${slip.masaKerjaBulan ?? 0} bulan`],
          ['Rincian Bobot SHU', slip.bobotShuDetail || '-'],
          ['Status Dokumen', statusLabel],
        ]
      : [
          ['Kehadiran / Cuti / Lupa', `${slip.totalHadir} hr / ${slip.totalCuti} hr / ${slip.totalLupaAbsen}x`],
          [
            'Keterlambatan / Mangkir',
            `${slip.totalTerlambat} hr (${slip.totalMenitTerlambat ?? 0} mnt) / ${slip.totalMangkir ?? 0} hr`,
          ],
          [
            'Lembur (Kerja / Libur)',
            `${slip.jamLemburKerja ?? slip.jamLembur} jam / ${slip.jamLemburLibur ?? 0} jam`,
          ],
          ['Status Dokumen', statusLabel],
        ];

  autoTable(doc, {
    startY: 47,
    head: [['Identitas Penerima', 'Keterangan', 'Rekap Keterangan', 'Nilai']],
    body: [
      ['Nama Lengkap', slip.nama, rightColRows[0][0], rightColRows[0][1]],
      ['NIP', slip.nip || '-', rightColRows[1][0], rightColRows[1][1]],
      ['Jabatan / Role', `${slip.jabatan} (${slip.role})`, rightColRows[2][0], rightColRows[2][1]],
      ['Nomor SK Gaji', slip.nomorSkGaji || '-', rightColRows[3][0], rightColRows[3][1]],
    ],
    styles: { fontSize: 8.2, cellPadding: 2.3 },
    headStyles: { fillColor: [15, 43, 92] },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 33 },
      1: { cellWidth: 55 },
      2: { fontStyle: 'bold', cellWidth: 42 },
      3: { cellWidth: 52, halign: 'right' },
    },
  });

  const afterInfoY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 88;

  // Rincian Pendapatan
  const incomeRows: string[][] = [];
  if (slip.gajiPokok > 0 || jenis === 'bulanan') {
    incomeRows.push(['Gaji Pokok (Master SK)', formatRupiah(slip.gajiPokok)]);
  }
  for (const item of slip.komponenPendapatan) {
    incomeRows.push([item.nama, formatRupiah(item.nominal)]);
  }
  if (
    (slip.jamLemburKerja !== undefined && slip.jamLemburKerja > 0) ||
    (slip.jamLemburLibur !== undefined && slip.jamLemburLibur > 0)
  ) {
    if ((slip.jamLemburKerja ?? 0) > 0 || (slip.upahLemburKerja ?? 0) > 0) {
      incomeRows.push([
        `Upah Lembur Hari Kerja (${slip.jamLemburKerja ?? 0} jam)`,
        formatRupiah(slip.upahLemburKerja ?? 0),
      ]);
    }
    if ((slip.jamLemburLibur ?? 0) > 0 || (slip.upahLemburLibur ?? 0) > 0) {
      incomeRows.push([
        `Upah Lembur Hari Libur (${slip.jamLemburLibur ?? 0} jam)`,
        formatRupiah(slip.upahLemburLibur ?? 0),
      ]);
    }
  } else if (slip.jamLembur > 0 || slip.upahLembur > 0 || jenis === 'bulanan') {
    incomeRows.push([
      `Upah Lembur (${slip.jamLembur} jam disetujui)`,
      formatRupiah(slip.upahLembur),
    ]);
  }
  incomeRows.push(['TOTAL PENDAPATAN KOTOR', formatRupiah(slip.totalPendapatan)]);

  autoTable(doc, {
    startY: afterInfoY + 5,
    head: [['Rincian Pendapatan', 'Nominal (IDR)']],
    body: incomeRows,
    styles: { fontSize: 8.8, cellPadding: 2.3 },
    headStyles: { fillColor: [22, 163, 74] },
    columnStyles: { 1: { halign: 'right', cellWidth: 55 } },
    didParseCell(hook) {
      if (hook.row.index === incomeRows.length - 1) {
        hook.cell.styles.fontStyle = 'bold';
        hook.cell.styles.fillColor = [240, 253, 244];
      }
    },
  });

  const afterIncomeY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 140;

  // Rincian Potongan
  const deductionRows: string[][] = [
    ...(slip.komponenPotongan.length > 0
      ? slip.komponenPotongan.map((item) => [item.nama, formatRupiah(item.nominal)])
      : [['Tidak ada potongan terdaftar', formatRupiah(0)]]),
    ['TOTAL POTONGAN', formatRupiah(slip.totalPotongan)],
  ];

  autoTable(doc, {
    startY: afterIncomeY + 5,
    head: [['Rincian Potongan', 'Nominal (IDR)']],
    body: deductionRows,
    styles: { fontSize: 8.8, cellPadding: 2.3 },
    headStyles: { fillColor: [180, 83, 9] },
    columnStyles: { 1: { halign: 'right', cellWidth: 55 } },
    didParseCell(hook) {
      if (hook.row.index === deductionRows.length - 1) {
        hook.cell.styles.fontStyle = 'bold';
        hook.cell.styles.fillColor = [255, 251, 235];
      }
    },
  });

  const afterDeductionY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 180;

  // Kotak Take Home Pay
  doc.setFillColor(15, 43, 92);
  doc.roundedRect(14, afterDeductionY + 5, 182, 14, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10);
  doc.text('JUMLAH BERSIH DITERIMA (TAKE HOME PAY)', 19, afterDeductionY + 13.5);
  doc.setFontSize(12);
  doc.text(formatRupiah(slip.gajiBersih), 191, afterDeductionY + 13.5, { align: 'right' });

  // Jejak Persetujuan Elektronik / Snapshot Final
  const slotRows: string[][] = (approvalReq?.slotNames || []).map((sName) => {
    const entry = approvalReq?.slotData[sName];
    if (!entry) return [sName, '-', '-', '-'];
    return [
      sName,
      entry.status.toUpperCase(),
      entry.approverNama
        ? `${entry.approverNama}${entry.sebagaiPengganti ? ' (Pengganti)' : ''}`
        : '-',
      entry.catatan || '-',
    ];
  });

  autoTable(doc, {
    startY: afterDeductionY + 23,
    head: [['Slot Pengesahan', 'Keputusan', 'Pejabat', 'Catatan']],
    body:
      slotRows.length > 0
        ? slotRows
        : [
            [
              slip.isLocked ? 'Kunci Snapshot Final Payroll' : 'Status Payroll',
              statusLabel,
              'Bendahara / Admin KSA',
              slip.catatan || '-',
            ],
          ],
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [51, 65, 85] },
  });

  const footerY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 255;
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Dicetak pada ${formatTanggalDdMmmmYyyy(getIsoDateWita())} dari Sistem Kepegawaian KSA.${
      slip.isLocked ? ' Dokumen ini merupakan snapshot permanen yang telah dikunci.' : ''
    } Komponen pajak/iuran mengikuti konfigurasi pengurus koperasi.`,
    14,
    Math.min(282, footerY + 7),
    { maxWidth: 182 }
  );

  if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
    const base64 = doc.output('datauristring').split(',')[1] || '';
    window.AndroidBridge.saveFile(base64, fileName, 'application/pdf');
    return `Slip (${fileName}) dikirim ke unduhan Android.`;
  }

  doc.save(fileName);
  return `Slip (${fileName}) berhasil diunduh.`;
}
