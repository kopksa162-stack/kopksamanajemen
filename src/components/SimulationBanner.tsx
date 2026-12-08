import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { UserProfile } from '../types';

interface SimulationBannerProps {
  effectiveProfile: UserProfile;
  usingSyntheticPreview?: boolean;
  onExitSimulation: () => void;
}

export const SimulationBanner: React.FC<SimulationBannerProps> = ({
  effectiveProfile,
  usingSyntheticPreview = false,
  onExitSimulation,
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-amber-400 text-slate-950 border-b border-amber-500 px-4 sm:px-6 py-2 shadow-xs"
    >
      <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex items-start sm:items-center gap-2 min-w-0">
          <AlertTriangle className="w-4 h-4 text-slate-950 shrink-0 mt-0.5 sm:mt-0" />
          <p className="font-semibold leading-snug">
            <span>
              Mode Simulasi Aktif: Melihat sebagai{' '}
              <strong className="font-bold">{effectiveProfile.role}</strong> -{' '}
              <strong className="font-bold">{effectiveProfile.nama}</strong>
            </span>
            {effectiveProfile.jabatan && (
              <span className="text-slate-900/85 font-normal">
                {' '}
                ({effectiveProfile.jabatan}
                {usingSyntheticPreview ? ' · Pratinjau Default' : ''})
              </span>
            )}
            <span className="block sm:inline text-[11px] font-medium text-slate-900/80 sm:ml-2">
              · Perubahan/pengiriman form hanya bersifat simulasi &amp; tidak merusak data server.
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={onExitSimulation}
          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 text-amber-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition self-start sm:self-auto"
        >
          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
          <span>Kembali ke Admin</span>
        </button>
      </div>
    </div>
  );
};
