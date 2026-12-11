import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import { api, setAuthToken } from '../lib/api.ts';
import { evaluatePasswordPolicy } from '../lib/passwordPolicy.ts';
import { PasswordPolicyChecklist } from './PasswordPolicyChecklist.tsx';
import type { User, UserSecurityStatus } from '../types.ts';

interface AccountSecurityModalProps {
  user: User;
  onClose: () => void;
  onUserUpdated: (user: User, nextToken?: string) => void;
}

type SecurityTab = 'password' | '2fa' | 'passkeys';

function formatShortDate(iso: string | null): string {
  if (!iso) return 'Noch nie';
  try {
    return new Date(iso).toLocaleString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatPasskeyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('NotAllowedError') || msg.toLowerCase().includes('cancelled') || msg.toLowerCase().includes('aborted')) {
    if (window.self !== window.top) {
      return 'Passkey-Vorgang wurde abgebrochen oder im eingebetteten Frame blockiert. Öffne die App direkt in einem eigenen Browser-Tab über HTTPS oder localhost.';
    }
    return 'Passkey-Vorgang wurde abgebrochen oder Zeitüberschreitung erreicht.';
  }
  if (msg.includes('SecurityError') || msg.includes('publickey-credentials-create')) {
    return 'Passkeys erfordern eine sichere HTTPS-Verbindung (oder localhost) im Hauptfenster des Browsers.';
  }
  return msg;
}

export function AccountSecurityModal({
  user,
  onClose,
  onUserUpdated,
}: AccountSecurityModalProps) {
  const isLocal = user.authProvider === 'local';
  const [tab, setTab] = useState<SecurityTab>('password');

  const [security, setSecurity] = useState<UserSecurityStatus | null>(null);
  const [loadingSecurity, setLoadingSecurity] = useState(isLocal);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Password tab state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);

  // 2FA tab state
  const [totpBusy, setTotpBusy] = useState(false);
  const [setupData, setSetupData] = useState<{
    qrDataUrl: string;
    manualSecret: string;
    otpauthUrl: string;
  } | null>(null);
  const [setupCode, setSetupCode] = useState('');
  const [freshRecoveryCodes, setFreshRecoveryCodes] = useState<string[] | null>(null);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [disableMode, setDisableMode] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [regenMode, setRegenMode] = useState(false);
  const [regenCode, setRegenCode] = useState('');

  // Passkey tab state
  const [passkeyName, setPasskeyName] = useState('');
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const webAuthnSupported = typeof window !== 'undefined' && browserSupportsWebAuthn();

  const loadSecurity = useCallback(async () => {
    if (!isLocal) {
      setLoadingSecurity(false);
      return;
    }
    setLoadingSecurity(true);
    try {
      const data = await api.getSecurityStatus();
      setSecurity(data);
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setLoadingSecurity(false);
    }
  }, [isLocal]);

  useEffect(() => {
    if (isLocal) {
      void loadSecurity();
    }
  }, [isLocal, loadSecurity]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const policy = evaluatePasswordPolicy(newPassword);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;

  // --- Password handler ---
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!currentPassword) {
      setNotice({ kind: 'err', text: 'Bitte gib dein aktuelles Passwort ein.' });
      return;
    }
    if (!policy.valid) {
      setNotice({ kind: 'err', text: policy.error || 'Passwort erfüllt die Richtlinie nicht.' });
      return;
    }
    if (!passwordsMatch) {
      setNotice({ kind: 'err', text: 'Die beiden neuen Passwörter stimmen nicht überein.' });
      return;
    }
    setPwBusy(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      setAuthToken(res.token);
      onUserUpdated(res.user, res.token);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice({ kind: 'ok', text: 'Passwort erfolgreich geändert.' });
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setPwBusy(false);
    }
  };

  // --- 2FA handlers ---
  const handleStart2faSetup = async () => {
    setNotice(null);
    setTotpBusy(true);
    try {
      const res = await api.setup2fa();
      setSetupData(res);
      setSetupCode('');
      setFreshRecoveryCodes(null);
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleConfirm2faSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setTotpBusy(true);
    try {
      const res = await api.verify2faSetup(setupCode);
      setSetupData(null);
      setSetupCode('');
      setFreshRecoveryCodes(res.recoveryCodes);
      setNotice({ kind: 'ok', text: '2FA erfolgreich aktiviert! Bitte sichere deine Wiederherstellungscodes.' });
      await loadSecurity();
      onUserUpdated({ ...user, totpEnabled: true });
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setTotpBusy(true);
    try {
      await api.disable2fa({
        currentPassword: isLocal ? disablePassword : undefined,
        code: disableCode,
      });
      setDisableMode(false);
      setDisablePassword('');
      setDisableCode('');
      setFreshRecoveryCodes(null);
      setNotice({ kind: 'ok', text: '2FA wurde deaktiviert.' });
      await loadSecurity();
      onUserUpdated({ ...user, totpEnabled: false });
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleRegenerateRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setTotpBusy(true);
    try {
      const res = await api.regenerateRecoveryCodes(regenCode);
      setFreshRecoveryCodes(res.recoveryCodes);
      setRegenMode(false);
      setRegenCode('');
      setNotice({ kind: 'ok', text: 'Neue Wiederherstellungscodes erzeugt. Alte Codes sind ungültig.' });
      await loadSecurity();
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setTotpBusy(false);
    }
  };

  // --- Passkey handlers ---
  const handleRegisterPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!webAuthnSupported) {
      setNotice({ kind: 'err', text: 'Dieser Browser unterstützt keine Passkeys (WebAuthn).' });
      return;
    }
    setPasskeyBusy(true);
    try {
      const { options } = await api.getPasskeyRegisterOptions();
      const attResp = await startRegistration({ optionsJSON: options });
      const label = passkeyName.trim() || 'Passkey';
      const res = await api.verifyPasskeyRegister(attResp, label);
      setPasskeyName('');
      setNotice({ kind: 'ok', text: `Passkey „${res.passkey.name}“ erfolgreich registriert.` });
      await loadSecurity();
      onUserUpdated({ ...user, passkeyCount: (security?.passkeys.length ?? 0) + 1 });
    } catch (err) {
      setNotice({ kind: 'err', text: formatPasskeyError(err) });
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleDeletePasskey = async (id: string, name: string) => {
    setNotice(null);
    setPasskeyBusy(true);
    try {
      await api.deletePasskey(id);
      setNotice({ kind: 'ok', text: `Passkey „${name}“ entfernt.` });
      await loadSecurity();
      onUserUpdated({ ...user, passkeyCount: Math.max(0, (security?.passkeys.length ?? 1) - 1) });
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setPasskeyBusy(false);
    }
  };

  const copyText = async (text: string, which: 'recovery' | 'secret') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'recovery') {
        setCopiedRecovery(true);
        setTimeout(() => setCopiedRecovery(false), 2000);
      } else {
        setCopiedSecret(true);
        setTimeout(() => setCopiedSecret(false), 2000);
      }
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-security-title"
        className="w-full max-w-lg max-h-[90vh] flex flex-col bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-purple-50 dark:bg-purple-950/50 text-[#6B21A8] dark:text-purple-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="account-security-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-white truncate"
              >
                Konto & Sicherheit
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                @{user.username} · {isLocal ? 'Lokales Konto' : 'SSO-Konto'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Dialog schließen"
            className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Bar (local accounts only) */}
        {isLocal && (
          <div className="px-5 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setTab('password');
                setNotice(null);
              }}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
                tab === 'password'
                  ? 'border-[#6B21A8] text-[#6B21A8] dark:text-purple-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Passwort</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('2fa');
                setNotice(null);
              }}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
                tab === '2fa'
                  ? 'border-[#6B21A8] text-[#6B21A8] dark:text-purple-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>2FA (App)</span>
              {security?.totpEnabled && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-label="Aktiv" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('passkeys');
                setNotice(null);
              }}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
                tab === 'passkeys'
                  ? 'border-[#6B21A8] text-[#6B21A8] dark:text-purple-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Fingerprint className="w-3.5 h-3.5" />
              <span>Passkeys</span>
              {security && security.passkeys.length > 0 && (
                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                  ({security.passkeys.length})
                </span>
              )}
            </button>
          </div>
        )}

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {!isLocal && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#111318] p-4 space-y-1.5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Anmeldung über SSO-Anbieter
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Passwort, Zwei-Faktor-Authentifizierung (2FA) und Passkeys werden für dieses Konto
                zentral über deinen SSO-Anbieter verwaltet.
              </p>
            </div>
          )}
          {notice && (
            <div
              role={notice.kind === 'err' ? 'alert' : 'status'}
              className={`px-3.5 py-2.5 rounded-lg border text-xs ${
                notice.kind === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300'
              }`}
            >
              {notice.text}
            </div>
          )}

          {/* ==================== TAB 1: PASSWORD ==================== */}
          {tab === 'password' && isLocal && (
            <form onSubmit={handleChangePassword} className="space-y-4">
              <div>
                <label
                  htmlFor="sec-cp-current"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Aktuelles Passwort *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="sec-cp-current"
                    type={showPasswords ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Aktuelles Passwort eingeben"
                    className="w-full h-10 pl-9 pr-10 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/30 focus:border-[#6B21A8]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords((v) => !v)}
                    aria-label={showPasswords ? 'Passwörter verbergen' : 'Passwörter anzeigen'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 cursor-pointer"
                  >
                    {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="sec-cp-new"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Neues Passwort *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="sec-cp-new"
                    type={showPasswords ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Mindestens 8 Zeichen"
                    className="w-full h-10 pl-9 pr-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/30 focus:border-[#6B21A8]"
                  />
                </div>
                <PasswordPolicyChecklist password={newPassword} />
              </div>

              <div>
                <label
                  htmlFor="sec-cp-confirm"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Neues Passwort bestätigen *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="sec-cp-confirm"
                    type={showPasswords ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Neues Passwort wiederholen"
                    className="w-full h-10 pl-9 pr-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/30 focus:border-[#6B21A8]"
                  />
                </div>
                {confirmPassword.length > 0 && !passwordsMatch && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    Passwörter stimmen nicht überein.
                  </p>
                )}
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={pwBusy || !currentPassword || !policy.valid || !passwordsMatch}
                  className="h-9 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {pwBusy ? 'Wird gespeichert…' : 'Passwort speichern'}
                </button>
              </div>
            </form>
          )}

          {/* ==================== TAB 2: 2FA (TOTP) ==================== */}
          {tab === '2fa' && isLocal && (
            <div className="space-y-4">
              {loadingSecurity ? (
                <p className="text-xs text-slate-500 py-6 text-center">Lade 2FA-Status…</p>
              ) : (
                <>
                  {/* Freshly Generated Recovery Codes Banner */}
                  {freshRecoveryCodes && (
                    <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                            Wiederherstellungscodes jetzt sichern!
                          </h3>
                          <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">
                            Diese Einmal-Codes werden nur dieses eine Mal angezeigt. Bewahre sie
                            sicher auf, falls du keinen Zugriff mehr auf deine Authenticator-App hast.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(freshRecoveryCodes.join('\n'), 'recovery')}
                          className="h-8 px-2.5 rounded-lg bg-white dark:bg-[#111318] border border-amber-300 dark:border-amber-700 text-[11px] font-medium text-amber-900 dark:text-amber-200 flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          {copiedRecovery ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedRecovery ? 'Kopiert' : 'Alle kopieren'}</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs tabular-nums">
                        {freshRecoveryCodes.map((code) => (
                          <div
                            key={code}
                            className="px-2.5 py-1.5 rounded-md bg-white dark:bg-[#111318] border border-amber-200 dark:border-amber-800/60 text-center text-slate-900 dark:text-slate-100 select-all"
                          >
                            {code}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Active 2FA View */}
                  {security?.totpEnabled ? (
                    <div className="space-y-4">
                      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 p-4 flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            <span>Zwei-Faktor-Authentifizierung (TOTP) ist aktiv</span>
                          </div>
                          <p className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90">
                            Aktiviert am {formatShortDate(security.totpEnabledAt)} ·{' '}
                            <span className="font-mono tabular-nums">
                              {security.recoveryCodesRemaining}
                            </span>{' '}
                            Wiederherstellungscodes verfügbar.
                          </p>
                        </div>
                      </div>

                      {!disableMode && !regenMode && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setRegenMode(true);
                              setDisableMode(false);
                              setNotice(null);
                            }}
                            className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Neue Wiederherstellungscodes</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDisableMode(true);
                              setRegenMode(false);
                              setNotice(null);
                            }}
                            className="h-9 px-3.5 rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            2FA deaktivieren
                          </button>
                        </div>
                      )}

                      {regenMode && (
                        <form
                          onSubmit={handleRegenerateRecovery}
                          className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3"
                        >
                          <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                            Neue Wiederherstellungscodes erzeugen (alte Codes werden ungültig):
                          </p>
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            required
                            value={regenCode}
                            onChange={(e) => setRegenCode(e.target.value)}
                            placeholder="6-stelliger Code aus Authenticator-App"
                            className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setRegenMode(false)}
                              className="h-8 px-3 rounded-lg text-xs text-slate-500 cursor-pointer"
                            >
                              Abbrechen
                            </button>
                            <button
                              type="submit"
                              disabled={totpBusy || regenCode.trim().length < 6}
                              className="h-8 px-3.5 rounded-lg bg-[#6B21A8] text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                            >
                              Neu erzeugen
                            </button>
                          </div>
                        </form>
                      )}

                      {disableMode && (
                        <form
                          onSubmit={handleDisable2fa}
                          className="rounded-xl border border-red-200 dark:border-red-900/60 p-4 space-y-3"
                        >
                          <p className="text-xs font-semibold text-red-700 dark:text-red-300">
                            2FA wirklich deaktivieren?
                          </p>
                          {isLocal && (
                            <input
                              type="password"
                              autoComplete="current-password"
                              required
                              value={disablePassword}
                              onChange={(e) => setDisablePassword(e.target.value)}
                              placeholder="Aktuelles Passwort bestätigen"
                              className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                            />
                          )}
                          <input
                            type="text"
                            autoComplete="one-time-code"
                            required
                            value={disableCode}
                            onChange={(e) => setDisableCode(e.target.value)}
                            placeholder="6-stelliger 2FA-Code oder Wiederherstellungscode"
                            className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setDisableMode(false)}
                              className="h-8 px-3 rounded-lg text-xs text-slate-500 cursor-pointer"
                            >
                              Abbrechen
                            </button>
                            <button
                              type="submit"
                              disabled={totpBusy || !disableCode.trim() || (isLocal && !disablePassword)}
                              className="h-8 px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                            >
                              Deaktivieren
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  ) : setupData ? (
                    /* Pending QR Setup View */
                    <form onSubmit={handleConfirm2faSetup} className="space-y-4">
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        Scanne den QR-Code mit deiner Authenticator-App (z. B. Aegis, Bitwarden,
                        1Password, Google oder Microsoft Authenticator) und gib anschließend den
                        angezeigten 6-stelligen Code ein.
                      </p>

                      <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#111318] p-4">
                        <img
                          src={setupData.qrDataUrl}
                          alt="2FA QR-Code"
                          className="w-40 h-40 rounded-lg bg-white p-1.5 border border-slate-200 shrink-0"
                        />
                        <div className="space-y-2 min-w-0 flex-1 w-full">
                          <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Oder Schlüssel manuell eingeben:
                          </div>
                          <div className="flex items-center gap-1.5">
                            <code className="flex-1 px-2.5 py-2 rounded-lg bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100 break-all select-all">
                              {setupData.manualSecret}
                            </code>
                            <button
                              type="button"
                              onClick={() => copyText(setupData.manualSecret, 'secret')}
                              title="Schlüssel kopieren"
                              className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              {copiedSecret ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                            </button>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Typ: Zeitbasiert (TOTP) · 6 Ziffern · 30 Sekunden
                          </p>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="totp-setup-code"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Bestätigungscode (6 Ziffern) *
                        </label>
                        <input
                          id="totp-setup-code"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          autoFocus
                          required
                          maxLength={8}
                          value={setupCode}
                          onChange={(e) => setSetupCode(e.target.value)}
                          placeholder="123456"
                          className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono tracking-[0.25em] text-center text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/30 focus:border-[#6B21A8]"
                        />
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setSetupData(null)}
                          className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          Abbrechen
                        </button>
                        <button
                          type="submit"
                          disabled={totpBusy || setupCode.replace(/\s+/g, '').length < 6}
                          className="h-9 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          {totpBusy ? 'Prüfe…' : '2FA bestätigen & aktivieren'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    /* Not Enabled Yet View */
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#111318] p-4 space-y-3">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Zwei-Faktor-Authentifizierung einrichten
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          Schütze dein Konto zusätzlich zum Passwort mit zeitbasierten Einmalcodes
                          (TOTP) aus einer Authenticator-App sowie 8 persönlichen
                          Wiederherstellungscodes.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={totpBusy}
                        onClick={handleStart2faSetup}
                        className="h-9 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>{totpBusy ? 'Wird vorbereitet…' : '2FA jetzt einrichten'}</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ==================== TAB 3: PASSKEYS ==================== */}
          {tab === 'passkeys' && isLocal && (
            <div className="space-y-4">
              <form
                onSubmit={handleRegisterPasskey}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#111318] p-4 space-y-3"
              >
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Neuen Passkey hinzufügen
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Melde dich künftig passwortlos per Touch ID, Face ID, Windows Hello,
                    Passwortmanager oder FIDO2-Sicherheitsschlüssel (z. B. YubiKey) an.
                  </p>
                </div>

                {!webAuthnSupported ? (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Dein aktueller Browser unterstützt WebAuthn / Passkeys nicht.
                  </p>
                ) : (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      maxLength={80}
                      value={passkeyName}
                      onChange={(e) => setPasskeyName(e.target.value)}
                      placeholder="Bezeichnung (z. B. MacBook Touch ID, YubiKey)"
                      className="flex-1 h-9 px-3 rounded-lg bg-white dark:bg-[#161922] border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/30 focus:border-[#6B21A8]"
                    />
                    <button
                      type="submit"
                      disabled={passkeyBusy}
                      className="h-9 px-3.5 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{passkeyBusy ? 'Warte auf Gerät…' : 'Passkey registrieren'}</span>
                    </button>
                  </div>
                )}
              </form>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Registrierte Passkeys ({security?.passkeys.length ?? 0})
                </h4>
                {loadingSecurity ? (
                  <p className="text-xs text-slate-500 py-4 text-center">Lade Passkeys…</p>
                ) : !security || security.passkeys.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Noch keine Passkeys für dieses Konto hinterlegt.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    {security.passkeys.map((pk) => (
                      <div
                        key={pk.id}
                        className="px-3.5 py-3 bg-white dark:bg-[#161922] flex items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <Fingerprint className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {pk.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {pk.backedUp ? 'Synchronisiert' : 'Gerätegebunden'} · Erstellt:{' '}
                              {formatShortDate(pk.createdAt)} · Zuletzt genutzt:{' '}
                              {formatShortDate(pk.lastUsedAt)}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={passkeyBusy}
                          onClick={() => handleDeletePasskey(pk.id, pk.name)}
                          title="Passkey entfernen"
                          aria-label={`Passkey ${pk.name} entfernen`}
                          className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
