import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ORG_CONFIG, getIsoDateWita } from '../types';
import type { ApprovalRequestDoc, LeaveDoc } from '../types/kepegawaian';
import { formatTanggalDdMmmmYyyy } from './workdays';

export function exportSuratCutiPdf(
  leave: LeaveDoc,
  approvalReq?: ApprovalRequestDoc
): string {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const fileName = `Surat_Cuti_${leave.nama.replace(/\s+/g, '_')}_${leave.tglMulai}.pdf`;

  // Kop Koperasi KSA
  doc.setFillColor(15, 43, 92);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(ORG_CONFIG.nama.toUpperCase(), 14, 11);
  doc.setFontSize(8.5);
  doc.text(ORG_CONFIG.badanHukum, 14, 16.5);
  doc.text(`${ORG_CONFIG.alamat} | Telp: ${ORG_CONFIG.telp} | Email: ${ORG_CONFIG.email}`, 14, 21.5);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(13);
  doc.text('SURAT KETERANGAN PERSETUJUAN CUTI / IZIN', 105, 38, { align: 'center' });
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`Nomor Referensi: ${leave.id}`, 105, 44, { align: 'center' });

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);

  const infoRows: string[][] = [
    ['Nama Pegawai / Pengurus', leave.nama],
    ['NIP', leave.nip || '-'],
    ['Jabatan / Role', `${leave.jabatanKode} (${leave.role})`],
    ['Jenis Cuti / Izin', leave.jenisNama],
    [
      'Periode',
      leave.tglMulai === leave.tglSelesai
        ? formatTanggalDdMmmmYyyy(leave.tglMulai)
        : `${formatTanggalDdMmmmYyyy(leave.tglMulai)} s.d. ${formatTanggalDdMmmmYyyy(leave.tglSelesai)}`,
    ],
    [
      'Durasi',
      `${leave.durasiHari} hari kerja${leave.setengahHari ? ` (Setengah hari - ${leave.sesiSetengahHari || 'pagi'})` : ''}`,
    ],
    ['Alasan', leave.alasan],
    ['Status Pengajuan', leave.status.toUpperCase()],
  ];

  autoTable(doc, {
    startY: 50,
    head: [['Keterangan', 'Rincian']],
    body: infoRows,
    styles: { fontSize: 9.5, cellPadding: 3 },
    headStyles: { fillColor: [15, 43, 92] },
    columnStyles: { 0: { cellWidth: 55, fontStyle: 'bold' } },
  });

  const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 130;

  // Jejak Persetujuan Elektronik per Slot
  doc.setFontSize(10.5);
  doc.text('Jejak Persetujuan Elektronik:', 14, lastY + 10);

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
    startY: lastY + 14,
    head: [['Slot Persetujuan', 'Keputusan', 'Pejabat Penyetuju', 'Catatan']],
    body: slotRows.length > 0 ? slotRows : [['Persetujuan', leave.status.toUpperCase(), '-', '-']],
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [22, 163, 74] },
  });

  const footerY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 190;
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Dicetak otomatis dari Sistem Kepegawaian KSA pada ${formatTanggalDdMmmmYyyy(getIsoDateWita())}. Dokumen ini sah berdasarkan catatan persetujuan elektronik di Firestore tanpa tanda tangan basah.`,
    14,
    footerY + 10,
    { maxWidth: 182 }
  );

  if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
    const base64 = doc.output('datauristring').split(',')[1] || '';
    window.AndroidBridge.saveFile(base64, fileName, 'application/pdf');
    return `Surat Cuti (${fileName}) dikirim ke unduhan Android.`;
  }

  doc.save(fileName);
  return `Surat Cuti (${fileName}) berhasil diunduh.`;
}
