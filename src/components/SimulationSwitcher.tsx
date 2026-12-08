import React from 'react';
import { Eye, RefreshCw, Users } from 'lucide-react';
import type { CombinedUserRow } from '../types';
import {
  SIMULATION_ROLE_OPTIONS,
  type SimulationRoleOption,
} from '../utils/impersonation';

interface SimulationSwitcherProps {
  simulatedRole: SimulationRoleOption;
  simulatedUserId: string;
  roleUsers: CombinedUserRow[];
  loadingUsers?: boolean;
  variant?: 'header' | 'card';
  onChangeRole: (role: SimulationRoleOption) => void;
  onChangeUserId: (userId: string) => void;
  onRefreshUsers?: () => void;
}

export const SimulationSwitcher: React.FC<SimulationSwitcherProps> = ({
  simulatedRole,
  simulatedUserId,
  roleUsers,
  loadingUsers = false,
  variant = 'header',
  onChangeRole,
  onChangeUserId,
  onRefreshUsers,
}) => {
  const isHeader = variant === 'header';

  return (
    <div
      className={
        isHeader
          ? 'bg-[#091D40] border-t border-white/10 text-white px-4 sm:px-6 py-2'
          : 'bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-2.5 text-slate-900'
      }
    >
      <div
        className={
          isHeader
            ? 'max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs'
            : 'flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs'
        }
      >
        <div className="flex items-center gap-2 shrink-0">
          <Eye className={`w-3.5 h-3.5 ${isHeader ? 'text-[#EAB308]' : 'text-amber-700'}`} />
          <label
            htmlFor={`sim-role-${variant}`}
            className={`font-semibold whitespace-nowrap ${
              isHeader ? 'text-white/90' : 'text-slate-800'
            }`}
          >
            Mode Tampilan
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 sm:justify-end">
          <select
            id={`sim-role-${variant}`}
            value={simulatedRole}
            onChange={(e) => onChangeRole(e.target.value as SimulationRoleOption)}
            className={
              isHeader
                ? 'min-h-[32px] px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#EAB308] cursor-pointer'
                : 'min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-slate-900 text-xs font-semibold cursor-pointer'
            }
          >
            {SIMULATION_ROLE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value} className="text-slate-900 bg-white">
                {opt.label}
              </option>
            ))}
          </select>

          {simulatedRole !== 'Admin' && (
            <div className="flex items-center gap-1.5 min-w-0 max-w-full">
              <Users
                className={`w-3.5 h-3.5 shrink-0 ${
                  isHeader ? 'text-white/75' : 'text-slate-500'
                }`}
              />
              <select
                aria-label="Pilih Pegawai atau Akun Simulasi"
                value={simulatedUserId}
                onChange={(e) => onChangeUserId(e.target.value)}
                disabled={loadingUsers}
                className={
                  isHeader
                    ? 'min-h-[32px] max-w-[260px] sm:max-w-[320px] px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-white text-xs font-medium truncate focus:outline-none focus:ring-2 focus:ring-[#EAB308] cursor-pointer'
                    : 'min-h-[38px] max-w-full sm:max-w-[340px] px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-slate-900 text-xs font-medium truncate cursor-pointer'
                }
              >
                {roleUsers.length === 0 ? (
                  <option value="" className="text-slate-900 bg-white">
                    Pratinjau Default ({simulatedRole})
                  </option>
                ) : (
                  roleUsers.map((u) => (
                    <option key={u.uid} value={u.uid} className="text-slate-900 bg-white">
                      {u.nama} — {u.jabatan} ({u.nip || '-'})
                      {!u.aktif ? ' [Nonaktif]' : ''}
                    </option>
                  ))
                )}
              </select>

              {onRefreshUsers && (
                <button
                  type="button"
                  onClick={onRefreshUsers}
                  disabled={loadingUsers}
                  title="Muat ulang daftar akun"
                  className={
                    isHeader
                      ? 'min-h-[32px] px-2 rounded-lg bg-white/10 hover:bg-white/20 text-white/85 flex items-center justify-center cursor-pointer disabled:opacity-50'
                      : 'min-h-[38px] px-2.5 rounded-xl bg-white border border-amber-300 hover:bg-amber-100 text-slate-700 flex items-center justify-center cursor-pointer disabled:opacity-50'
                  }
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
