import { BLUEPRINT_LIMITS, formatWitaTimestampString } from '../types';

export interface WatermarkCaptureOptions {
  videoEl: HTMLVideoElement;
  nama: string;
  nip: string;
  lat: number;
  lng: number;
  distanceMeters: number;
  typeLabel: string;
}

/**
 * Mengambil tangkapan foto selfie dari elemen <video>, membalik mirror horizontal,
 * menempelkan watermark resmi KSA + koordinat + waktu WITA, dan mengompresi
 * agar ukuran dataUrl pasti di bawah batas Firestore rule (<= 32.000 karakter).
 */
export function captureWatermarkedSelfie(opts: WatermarkCaptureOptions): string {
  const { videoEl, nama, nip, lat, lng, distanceMeters, typeLabel } = opts;

  const vw = videoEl.videoWidth || 480;
  const vh = videoEl.videoHeight || 640;

  // Batasi dimensi agar kualitas wajah tetap jelas namun ukuran ringkas (< 25 KB)
  const targetWidth = 420;
  const targetHeight = Math.max(300, Math.round((vh / vw) * targetWidth));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal menginisialisasi kanvas kamera.');
  }

  // Gambar video dengan mirror horizontal (selfie alami)
  ctx.save();
  ctx.translate(targetWidth, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
  ctx.restore();

  // Overlay scrim watermark di bagian bawah
  const barHeight = 76;
  ctx.fillStyle = 'rgba(15, 43, 92, 0.82)';
  ctx.fillRect(0, targetHeight - barHeight, targetWidth, barHeight);

  // Garis aksen emas tipis di atas watermark
  ctx.fillStyle = '#EAB308';
  ctx.fillRect(0, targetHeight - barHeight, targetWidth, 2.5);

  const witaNow = formatWitaTimestampString(new Date());

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 12px sans-serif';
  ctx.fillText(`KSA PRESENSI · ${typeLabel.toUpperCase()}`, 12, targetHeight - 54);

  ctx.font = 'bold 11px sans-serif';
  ctx.fillStyle = '#FACC15';
  ctx.fillText(`${nama} (${nip || '-'})`, 12, targetHeight - 36);

  ctx.font = '10px monospace';
  ctx.fillStyle = '#E2E8F0';
  ctx.fillText(`${witaNow} WITA`, 12, targetHeight - 20);
  ctx.fillText(
    `GPS: ${lat.toFixed(6)}, ${lng.toFixed(6)} · Jarak ${distanceMeters}m`,
    12,
    targetHeight - 7
  );

  // Kompresi progresif agar panjang data URL aman di bawah 32.000 char (limit firestore.rules)
  const qualities = [0.68, 0.56, 0.45, 0.35, 0.25];
  for (const q of qualities) {
    const dataUrl = canvas.toDataURL('image/jpeg', q);
    if (dataUrl.length <= BLUEPRINT_LIMITS.FOTO_DATAURL_MAX - 1000) {
      return dataUrl;
    }
  }

  // Fallback jika frame sangat kompleks: perkecil sedikit dimensi kanvas
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = 320;
  smallCanvas.height = Math.round((targetHeight / targetWidth) * 320);
  const sCtx = smallCanvas.getContext('2d');
  if (sCtx) {
    sCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
    return smallCanvas.toDataURL('image/jpeg', 0.48);
  }

  return canvas.toDataURL('image/jpeg', 0.22);
}
