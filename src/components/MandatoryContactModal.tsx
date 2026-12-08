import React, { useMemo, useState } from 'react';
import { LogOut, Mail, Phone, ShieldAlert, Save } from 'lucide-react';
import { signOutUser } from '../firebase';
import { updateOwnContactRecovery } from '../services/firestoreService';
import type { UserPrivateInfo, UserProfile } from '../types';
import {
  isInternalAuthEmail,
  isValidRecoveryEmail,
  isValidWhatsAppNumber,
  normalizeWhatsAppNumber,
} from '../utils/authHelpers';

interface MandatoryContactModalProps {
  profile: UserProfile;
  privateInfo: UserPrivateInfo | null;
  authEmail: string | null;
  onCompleted: (nextProfile: UserProfile, nextPrivateInfo: UserPrivateInfo | null) => void;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export const MandatoryContactModal: React.FC<MandatoryContactModalProps> = ({
  profile,
  privateInfo,
  authEmail,
  onCompleted,
  onToast,
}) => {
  const initialEmail = useMemo(() => {
    if (profile.recoveryEmail && isValidRecoveryEmail(profile.recoveryEmail)) {
      return profile.recoveryEmail;
    }
    if (authEmail && !isInternalAuthEmail(authEmail) && isValidRecoveryEmail(authEmail)) {
      return authEmail;
    }
    if (privateInfo?.email && !isInternalAuthEmail(privateInfo.email) && isValidRecoveryEmail(privateInfo.email)) {
      return privateInfo.email;
    }
    return '';
  }, [profile.recoveryEmail, authEmail, privateInfo?.email]);

  const initialWa = useMemo(() => {
    if (profile.whatsappNumber && isValidWhatsAppNumber(profile.whatsappNumber)) {
      return profile.whatsappNumber;
    }
    if (privateInfo?.noHp && isValidWhatsAppNumber(privateInfo.noHp)) {
      return normalizeWhatsAppNumber(privateInfo.noHp);
    }
    return '';
  }, [profile.whatsappNumber, privateInfo?.noHp]);

  const [recoveryEmail, setRecoveryEmail] = useState(initialEmail);
  const [whatsappInput, setWhatsappInput] = useState(initialWa);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const normalizedWaPreview = normalizeWhatsAppNumber(whatsappInput);
  const emailValid = isValidRecoveryEmail(recoveryEmail);
  const waValid = isValidWhatsAppNumber(normalizedWaPreview);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!emailValid) {
      setErrorMsg('Masukkan Email Pemulihan asli yang aktif (bukan domain @ksa.internal).');
      return;
    }
    if (!waValid) {
      setErrorMsg('Nomor WhatsApp wajib valid format Indonesia (contoh: 082135296232 atau 6282135296232).');
      return;
    }

    setSaving(true);
    try {
      const saved = await updateOwnContactRecovery(profile.uid, {
        recoveryEmail,
        whatsappNumber: normalizedWaPreview,
      });

      const nextProfile: UserProfile = {
        ...profile,
        recoveryEmail: saved.recoveryEmail,
        whatsappNumber: saved.whatsappNumber,
      };
      const nextPrivate: UserPrivateInfo | null = privateInfo
        ? { ...privateInfo, noHp: saved.whatsappNumber }
        : null;

      onToast('Email Pemulihan dan Nomor WhatsApp berhasil disimpan.', 'success');
      onCompleted(nextProfile, nextPrivate);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan data kontak pemulihan.';
      setErrorMsg(msg);
      onToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mandatory-contact-title"
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-3xl max-w-md w-full overflow-hidden border border-slate-200 shadow-2xl"
      >
        <div className="px-6 py-4 bg-[#0F2B5C] text-white flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#EAB308]/20 text-[#EAB308] flex items-center justify-center shrink-0 mt-0.5">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h3 id="mandatory-contact-title" className="text-sm font-bold leading-snug">
              Lengkapi Email &amp; Nomor WhatsApp Wajib
            </h3>
            <p className="text-[11px] text-white/80 mt-0.5">
              Demi keamanan akun &amp; kelancaran reset password, data ini wajib dilengkapi sebelum melanjutkan.
            </p>
          </div>
        </div>

        <div className="p-6 space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 leading-relaxed">
            Halo <span className="font-bold">{profile.nama}</span>
            {profile.username ? (
              <span className="font-mono"> (@{profile.username})</span>
            ) : null}
            , silakan isi Email Pemulihan asli dan Nomor WhatsApp aktif Anda. Modal ini tidak dapat ditutup hingga keduanya tersimpan.
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 leading-relaxed">
              {errorMsg}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="font-semibold text-slate-700 flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-[#0F2B5C]" />
              <span>Email Pemulihan Asli (Wajib)</span>
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              placeholder="nama.anda@gmail.com"
              value={recoveryEmail}
              onChange={(e) => setRecoveryEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#0F2B5C]"
            />
            <p className="text-[11px] text-slate-500">
              Gunakan email pribadi/kantor aktif (bukan domain <span className="font-mono">@ksa.internal</span>).
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="font-semibold text-slate-700 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-[#16A34A]" />
              <span>Nomor WhatsApp Aktif (Wajib)</span>
            </label>
            <input
              type="tel"
              required
              autoComplete="tel"
              placeholder="0821xxxxxxxx atau 62821xxxxxxxx"
              value={whatsappInput}
              onChange={(e) => setWhatsappInput(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-mono focus:outline-none focus:ring-2 focus:ring-[#0F2B5C]"
            />
            <p className="text-[11px] text-slate-500">
              Format tersimpan:{' '}
              <span className={`font-mono font-semibold ${waValid ? 'text-[#16A34A]' : 'text-slate-700'}`}>
                {normalizedWaPreview || '628xxxxxxxxxx'}
              </span>
            </p>
          </div>

          <div className="pt-2 space-y-2">
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F2B5C] hover:bg-[#091D40] text-white font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan Data...' : 'Simpan & Lanjutkan'}</span>
            </button>

            <button
              type="button"
              onClick={() => void signOutUser()}
              disabled={saving}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar &amp; Ganti Akun</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
