import React, { useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw, Send, X } from 'lucide-react';
import { captureWatermarkedSelfie } from '../utils/camera';
import type { PresensiType } from '../types';

interface CameraModalProps {
  isOpen: boolean;
  type: PresensiType;
  nama: string;
  nip: string;
  lat: number;
  lng: number;
  distanceMeters: number;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (fotoDataUrl: string) => Promise<void>;
}

export const CameraModal: React.FC<CameraModalProps> = ({
  isOpen,
  type,
  nama,
  nip,
  lat,
  lng,
  distanceMeters,
  submitting,
  onClose,
  onConfirm,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  };

  const startCamera = async () => {
    stopStream();
    setCameraError(null);
    setCapturedUrl(null);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Peramban tidak mendukung akses kamera langsung.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 720 },
          height: { ideal: 960 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraReady(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kamera tidak dapat diakses.';
      setCameraError(
        msg.includes('Permission') || msg.includes('NotAllowed')
          ? 'Izin kamera ditolak. Aktifkan izin kamera pada perangkat atau browser Anda.'
          : `Gagal membuka kamera depan: ${msg}`
      );
    }
  };

  useEffect(() => {
    if (isOpen) {
      void startCamera();
    } else {
      stopStream();
      setCapturedUrl(null);
    }
    return () => {
      stopStream();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCapture = () => {
    if (!videoRef.current || !cameraReady) return;
    const dataUrl = captureWatermarkedSelfie({
      videoEl: videoRef.current,
      nama,
      nip,
      lat,
      lng,
      distanceMeters,
      typeLabel: type === 'masuk' ? 'Presensi Masuk' : 'Presensi Pulang',
    });
    setCapturedUrl(dataUrl);
    stopStream();
  };

  const handleRetake = () => {
    void startCamera();
  };

  const handleSubmit = async () => {
    if (!capturedUrl) return;
    await onConfirm(capturedUrl);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-xl border border-slate-200 flex flex-col">
        <div className="px-5 py-4 bg-[#0F2B5C] text-white flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold">
              Swafoto {type === 'masuk' ? 'Presensi Masuk' : 'Presensi Pulang'}
            </h3>
            <p className="text-[11px] text-white/80">
              {nama} · Jarak {distanceMeters} m dari kantor
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 transition cursor-pointer"
            aria-label="Tutup Kamera"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="relative w-full aspect-[3/4] max-h-[380px] bg-slate-900 rounded-2xl overflow-hidden flex items-center justify-center">
            {cameraError ? (
              <div className="p-6 text-center text-white space-y-3">
                <p className="text-xs text-red-300 leading-relaxed">{cameraError}</p>
                <button
                  type="button"
                  onClick={startCamera}
                  className="px-4 py-2 bg-white text-slate-900 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Coba Buka Kamera Lagi
                </button>
              </div>
            ) : capturedUrl ? (
              <img
                src={capturedUrl}
                alt="Hasil Swafoto Ber-Watermark"
                className="w-full h-full object-contain bg-slate-950"
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="w-full h-full object-cover -scale-x-100"
                />
                {!cameraReady && (
                  <div className="absolute inset-0 flex items-center justify-center bg-slate-900/70 text-white text-xs">
                    Menyiapkan kamera depan...
                  </div>
                )}
              </>
            )}
          </div>

          {capturedUrl ? (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleRetake}
                disabled={submitting}
                className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold text-xs sm:text-sm hover:bg-slate-50 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Ulangi Foto</span>
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {submitting ? (
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>{submitting ? 'Mengirim...' : 'Kirim Presensi'}</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleCapture}
              disabled={!cameraReady || Boolean(cameraError)}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Camera className="w-4 h-4" />
              <span>Ambil Swafoto Sekarang</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
