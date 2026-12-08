import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  dayKeyToIsoDate,
  formatWitaTime,
  getIsoDateWita,
  ORG_CONFIG,
  type AbsensiRecord,
  type UserProfile,
} from '../types';

export interface ExportMeta {
  startDate: string;
  endDate: string;
  generatedBy: UserProfile;
}

export function exportPresensiToExcel(records: AbsensiRecord[], meta: ExportMeta): string {
  const wb = XLSX.utils.book_new();
  const startStr = meta.startDate || 'Awal';
  const endStr = meta.endDate || 'Akhir';
  const printTime = `${getIsoDateWita()} ${formatWitaTime()} WITA`;

  const aoaData: (string | number)[][] = [
    [ORG_CONFIG.nama.toUpperCase()],
    [`"${ORG_CONFIG.tagline}"`],
    [`Alamat: ${ORG_CONFIG.alamat} | Telp/WA: ${ORG_CONFIG.telp} | Email: ${ORG_CONFIG.email}`],
    ['LAPORAN REKAPITULASI PRESENSI KEHADIRAN KARYAWAN'],
    [
      `Periode: ${startStr} s/d ${endStr} | Dicetak: ${printTime} | Operator: ${meta.generatedBy.nama} (${meta.generatedBy.role})`,
    ],
    [],
    [
      'No',
      'Tanggal',
      'Waktu (WITA)',
      'NIP',
      'Nama Karyawan',
      'Role',
      'Tipe Presensi',
      'Status Kehadiran',
      'Jarak Kantor (m)',
      'Akurasi GPS (m)',
      'Radius Valid',
      'Model Perangkat',
      'Mock GPS',
      'Developer Options',
    ],
  ];

  records.forEach((r, idx) => {
    const datePart = dayKeyToIsoDate(r.dayKey);
    const timePart = r.waktuWita?.split(' ')[1] || r.waktuWita || '-';

    aoaData.push([
      idx + 1,
      datePart,
      timePart,
      r.nip || r.uid || '-',
      r.nama || '-',
      r.role || '-',
      r.type === 'masuk' ? 'Masuk' : 'Pulang',
      r.statusKedisiplinan || (r.type === 'masuk' ? 'Tepat Waktu' : 'Selesai'),
      r.jarakMeter ?? '-',
      r.accuracy ?? '-',
      r.dalamRadius ? 'Ya (Valid)' : 'Di Luar Radius',
      r.deviceModel || 'Browser/PWA',
      r.mockDetected ? 'YA (TERDETEKSI)' : 'Tidak',
      r.devOptions ? 'AKTIF' : 'Nonaktif',
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(aoaData);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 13 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 13 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 13 } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: 13 } },
    { s: { r: 4, c: 0 }, e: { r: 4, c: 13 } },
  ];
  ws['!cols'] = [
    { wch: 6 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 25 },
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 22 },
    { wch: 18 },
    { wch: 18 },
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Rekap Presensi KSA');

  const cleanStart = (meta.startDate || 'all').replace(/-/g, '');
  const cleanEnd = (meta.endDate || 'all').replace(/-/g, '');
  const fileName = `Laporan_Presensi_KSA_${cleanStart}_${cleanEnd}.xlsx`;

  if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
    window.AndroidBridge.saveFile(
      wbout,
      fileName,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    return 'Laporan Excel disimpan ke folder Download/KSA_Presensi via Android.';
  }

  XLSX.writeFile(wb, fileName);
  return 'Berkas Excel berhasil diunduh.';
}

export function exportPresensiToPdf(records: AbsensiRecord[], meta: ExportMeta): string {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const centerX = pageWidth / 2;

  // Kop Surat Resmi Koperasi Karya Sedana Artha
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 43, 92);
  doc.text('KOPERASI KARYA SEDANA ARTHA', centerX, 13, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(ORG_CONFIG.badanHukum, centerX, 17.5, { align: 'center' });
  doc.text(`${ORG_CONFIG.alamat} - Telp/WA: ${ORG_CONFIG.telp}`, centerX, 21.5, { align: 'center' });

  doc.setFont('helvetica', 'italic');
  doc.setTextColor(22, 163, 74);
  doc.text(`Email: ${ORG_CONFIG.email} | "${ORG_CONFIG.tagline}"`, centerX, 25.5, { align: 'center' });

  // Garis Pemisah Kop Ganda
  doc.setDrawColor(15, 43, 92);
  doc.setLineWidth(0.8);
  doc.line(14, 28, pageWidth - 14, 28);
  doc.setDrawColor(234, 179, 8);
  doc.setLineWidth(0.3);
  doc.line(14, 29.2, pageWidth - 14, 29.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('LAPORAN REKAPITULASI PRESENSI KEHADIRAN', centerX, 35, { align: 'center' });

  const startStr = meta.startDate || 'Awal';
  const endStr = meta.endDate || 'Akhir';
  const printTime = `${getIsoDateWita()} ${formatWitaTime()} WITA`;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Periode: ${startStr} s/d ${endStr}   |   Dicetak: ${printTime}   |   Operator: ${meta.generatedBy.nama} (${meta.generatedBy.role})`,
    centerX,
    39.5,
    { align: 'center' }
  );

  const tableRows = records.map((r, i) => [
    i + 1,
    r.waktuWita || '-',
    r.nip || r.uid || '-',
    r.nama || '-',
    r.role || '-',
    r.type ? r.type.toUpperCase() : '-',
    r.jarakMeter != null ? `${r.jarakMeter}m` : '-',
    r.accuracy != null ? `±${r.accuracy}m` : '-',
    r.statusKedisiplinan || (r.type === 'masuk' ? 'Tepat Waktu' : 'Selesai'),
    r.mockDetected ? 'MOCK TERDETEKSI' : 'Aman',
  ]);

  autoTable(doc, {
    startY: 43,
    head: [['No', 'Waktu (WITA)', 'NIP', 'Nama Karyawan', 'Role', 'Tipe', 'Jarak', 'Akurasi', 'Status', 'Mock GPS']],
    body: tableRows,
    theme: 'grid',
    headStyles: {
      fillColor: [15, 43, 92],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
      halign: 'center',
    },
    styles: {
      fontSize: 7,
      cellPadding: 1.8,
      textColor: [30, 41, 59],
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      1: { cellWidth: 32 },
      2: { cellWidth: 26 },
      3: { fontStyle: 'bold' },
      4: { halign: 'center', cellWidth: 20 },
      5: { halign: 'center', cellWidth: 18 },
      6: { halign: 'right', cellWidth: 18 },
      7: { halign: 'right', cellWidth: 18 },
      8: { halign: 'center', cellWidth: 28 },
      9: { halign: 'center', cellWidth: 28 },
    },
    margin: { left: 14, right: 14 },
    didDrawPage: (data) => {
      const pageCount = doc.getNumberOfPages();
      doc.setFontSize(7);
      doc.setTextColor(148, 163, 184);
      doc.text(
        `Halaman ${data.pageNumber} dari ${pageCount} | Koperasi Karya Sedana Artha - Sistem Presensi Geofencing`,
        centerX,
        203,
        { align: 'center' }
      );
    },
  });

  const lastY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120;
  let finalY = lastY + 8;
  if (finalY > 165) {
    doc.addPage();
    finalY = 22;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);

  doc.text('Mengetahui,', 35, finalY);
  doc.text('Pengawas Koperasi Karya Sedana Artha', 35, finalY + 4.5);
  doc.text('( ................................................................ )', 35, finalY + 22);

  doc.text(`Mengwi, ${getIsoDateWita()}`, 200, finalY);
  doc.text('Pengurus Koperasi Karya Sedana Artha', 200, finalY + 4.5);
  doc.text('( ................................................................ )', 200, finalY + 22);

  const cleanStart = (meta.startDate || 'all').replace(/-/g, '');
  const cleanEnd = (meta.endDate || 'all').replace(/-/g, '');
  const fileName = `Laporan_Presensi_KSA_${cleanStart}_${cleanEnd}.pdf`;

  if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
    const dataUri = doc.output('datauristring');
    const base64Data = dataUri.split(',')[1];
    window.AndroidBridge.saveFile(base64Data, fileName, 'application/pdf');
    return 'Laporan PDF disimpan ke folder Download/KSA_Presensi via Android.';
  }

  doc.save(fileName);
  return 'Berkas PDF berhasil diunduh.';
}
