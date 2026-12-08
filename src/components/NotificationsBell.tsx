import React, { useState } from 'react';
import { Bell, Check, X } from 'lucide-react';
import { markNotificationRead } from '../services/kepegawaianService';
import type { NotificationItem } from '../types/kepegawaian';

interface NotificationsBellProps {
  items: NotificationItem[];
  onRefresh: () => Promise<void>;
  onNavigateTab?: (tab: string) => void;
}

export const NotificationsBell: React.FC<NotificationsBellProps> = ({
  items,
  onRefresh,
  onNavigateTab,
}) => {
  const [open, setOpen] = useState(false);
  const unreadCount = items.filter((i) => !i.dibaca).length;

  const handleMarkRead = async (item: NotificationItem) => {
    if (!item.dibaca) {
      await markNotificationRead(item.id);
      await onRefresh();
    }
    if (item.tautanTab && onNavigateTab) {
      onNavigateTab(item.tautanTab);
      setOpen(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          void onRefresh();
          setOpen(true);
        }}
        className="relative min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer"
        aria-label="Kotak Notifikasi"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#EAB308] text-[#0F2B5C] text-[10px] font-bold flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full overflow-hidden border border-slate-200 shadow-xl max-h-[80vh] flex flex-col">
            <div className="px-5 py-4 bg-[#0F2B5C] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">Kotak Notifikasi</h3>
                <p className="text-[11px] text-white/75">
                  {unreadCount} pesan belum dibaca
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="min-h-[36px] min-w-[36px] rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto divide-y divide-slate-100">
              {items.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Belum ada notifikasi baru.
                </div>
              ) : (
                items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleMarkRead(item)}
                    className={`w-full text-left p-4 space-y-1 transition cursor-pointer hover:bg-slate-50 ${
                      item.dibaca ? 'bg-white text-slate-600' : 'bg-sky-50/50 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold">{item.judul}</span>
                      {!item.dibaca ? (
                        <span className="text-[10px] font-semibold text-[#0F2B5C]">Baru</span>
                      ) : (
                        <Check className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </div>
                    <p className="text-xs leading-relaxed">{item.pesan}</p>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
