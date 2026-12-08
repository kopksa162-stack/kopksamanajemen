import React from 'react';
import { FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from '../firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isQuotaError: boolean;
  isPermissionError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isQuotaError: false,
      isPermissionError: false,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let message = error.message || 'Terjadi kesalahan pada aplikasi.';
    let isQuotaError = message.toLowerCase().includes('quota exceeded');
    let isPermissionError = message.toLowerCase().includes('permission') || message.toLowerCase().includes('insufficient permissions');

    try {
      const parsed = JSON.parse(message);
      if (parsed && typeof parsed.error === 'string') {
        message = `${parsed.error} (Operasi: ${parsed.operationType || '-'}, Path: ${parsed.path || '-'})`;
        isQuotaError = parsed.error.toLowerCase().includes('quota exceeded');
        isPermissionError =
          parsed.error.toLowerCase().includes('permission') ||
          parsed.error.toLowerCase().includes('insufficient permissions');
      }
    } catch {
      // plain error string
    }

    return {
      hasError: true,
      errorMessage: message,
      isQuotaError,
      isPermissionError,
    };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const quotaUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIRESTORE_DATABASE_ID}/data?openUpgradeDialog=true`;

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-red-200 shadow-sm p-6 space-y-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-red-600 uppercase tracking-wide">
              Gangguan Sistem Presensi
            </p>
            <h2 className="text-lg font-bold text-slate-900">
              {this.state.isQuotaError
                ? 'Batas Kuota Harian Firestore Tercapai'
                : this.state.isPermissionError
                ? 'Akses Ditolak oleh Aturan Keamanan'
                : 'Terjadi Kesalahan Aplikasi'}
            </h2>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed break-words bg-slate-50 p-3 rounded-xl border border-slate-200">
            {this.state.errorMessage}
          </p>

          {this.state.isQuotaError && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2">
              <p>
                Kuota gratis harian Firestore akan di-reset pada hari berikutnya (tengah malam waktu Pasifik).
              </p>
              <a
                href={quotaUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-block font-semibold text-[#0F2B5C] underline"
              >
                Lihat Status Kuota di Firebase Console
              </a>
            </div>
          )}

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full min-h-[44px] bg-[#0F2B5C] text-white text-sm font-semibold rounded-xl hover:bg-[#091D40] transition cursor-pointer"
          >
            Muat Ulang Aplikasi
          </button>
        </div>
      </div>
    );
  }
}
