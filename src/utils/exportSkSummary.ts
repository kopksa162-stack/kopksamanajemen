import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ORG_CONFIG, getIsoDateWita } from '../types';
import type { SkDocumentDoc } from '../types/kepegawaian';
import { formatTanggalDdMmmmYyyy } from './workdays';

export function exportSkSummaryPdf(sk: SkDocumentDoc): string {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const safeNomor = sk.nomorSk.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `Ringkasan_SK_${safeNomor}.pdf`;

  // Kop Resmi KSA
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
  doc.text('LEMBAR RINGKASAN & TANDA TERIMA SURAT KEPUTUSAN', 105, 38, { align: 'center' });
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Nomor SK: ${sk.nomorSk}`, 105, 44, { align: 'center' });

  const rows: string[][] = [
    ['Judul Surat Keputusan', sk.judul],
    ['Jenis SK', `${sk.jenisNama}${sk.sensitif ? ' (Dokumen Sensitif / Terbatas)' : ''}`],
    ['Penerima SK', `${sk.targetNama} (NIP: ${sk.targetNip || '-'})`],
    ['Role / Jabatan', `${sk.targetJabatan} (${sk.targetRole})`],
    ['Tanggal Terbit', formatTanggalDdMmmmYyyy(sk.tanggalTerbit)],
    [
      'Masa Berlaku',
      sk.tanggalBerakhir
        ? `${formatTanggalDdMmmmYyyy(sk.tanggalBerlaku)} s.d. ${formatTanggalDdMmmmYyyy(sk.tanggalBerakhir)}`
        : `Mulai ${formatTanggalDdMmmmYyyy(sk.tanggalBerlaku)} (Tidak dibatasi tanggal akhir)`,
    ],
    ['Status SK', sk.status.toUpperCase()],
    ['Diterbitkan Oleh', sk.diterbitkanOlehNama],
    [
      'Konfirmasi Penerimaan',
      sk.dibacaOlehTarget ? 'SUDAH DIBACA / DITERIMA PENERIMA' : 'BELUM DIKONFIRMASI',
    ],
    ['Ringkasan Isi', sk.ringkasan || '-'],
    ['Tautan Berkas Resmi', sk.fileUrl],
  ];

  if (sk.catatanStatus) {
    rows.push(['Catatan Status', sk.catatanStatus]);
  }

  autoTable(doc, {
    startY: 50,
    head: [['Atribut SK', 'Keterangan']],
    body: rows,
    styles: { fontSize: 9.2, cellPadding: 3 },
    headStyles: { fillColor: [15, 43, 92] },
    columnStyles: { 0: { cellWidth: 52, fontStyle: 'bold' } },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 175;
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Dicetak pada ${formatTanggalDdMmmmYyyy(getIsoDateWita())} dari Sistem Kepegawaian KSA. Lampiran berkas asli dapat dibuka melalui tautan arsip terverifikasi di atas.`,
    14,
    finalY + 10,
    { maxWidth: 182 }
  );

  if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
    const base64 = doc.output('datauristring').split(',')[1] || '';
    window.AndroidBridge.saveFile(base64, fileName, 'application/pdf');
    return `Ringkasan SK (${fileName}) dikirim ke unduhan Android.`;
  }

  doc.save(fileName);
  return `Ringkasan SK (${fileName}) berhasil diunduh.`;
}
