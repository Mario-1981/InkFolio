import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Fingerprint,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
  User as UserIcon,
} from 'lucide-react';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { api, setAuthToken } from '../lib/api.ts';
import { evaluatePasswordPolicy } from '../lib/passwordPolicy.ts';
import { PasswordPolicyChecklist } from './PasswordPolicyChecklist.tsx';
import type { SsoProviderPublic, User } from '../types.ts';

interface AuthGateProps {
  initialized: boolean;
  ssoProviders: SsoProviderPublic[];
  ssoOnly: boolean;
  onAuthenticated: (token: string, user: User) => void;
}

export function AuthGate({ initialized, ssoProviders, ssoOnly, onAuthenticated }: AuthGateProps) {
  const [username, setUsername] = useState(initialized ? '' : 'admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 2FA Challenge step state
  const [mfaChallenge, setMfaChallenge] = useState<{
    mfaToken: string;
    username: string;
  } | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  const webAuthnSupported = typeof window !== 'undefined' && browserSupportsWebAuthn();

  // Listen for SSO OAuth2/OIDC popup callback message
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      const origin = event.origin;
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost')
      ) {
        return;
      }
      if (event.data?.type === 'SSO_AUTH_SUCCESS' && typeof event.data.token === 'string') {
        try {
          setAuthToken(event.data.token);
          const { user } = await api.getMe();
          onAuthenticated(event.data.token, user);
        } catch (err) {
          setAuthToken(null);
          setError((err as Error).message);
        }
      } else if (event.data?.type === 'SSO_AUTH_ERROR') {
        setError(String(event.data.error || 'SSO-Anmeldung fehlgeschlagen.'));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onAuthenticated]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!initialized) {
      const policy = evaluatePasswordPolicy(password);
      if (!policy.valid) {
        setError(policy.error || 'Das Passwort erfüllt die Passwortrichtlinie nicht.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Die beiden Passwörter stimmen nicht überein.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (!initialized) {
        const res = await api.setupInitialAdmin(username, password);
        setAuthToken(res.token);
        onAuthenticated(res.token, res.user);
      } else {
        const res = await api.login(username, password);
        if (res.mfaRequired) {
          setMfaChallenge({ mfaToken: res.mfaToken, username: res.username });
          setMfaCode('');
          return;
        }
        setAuthToken(res.token);
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.verifyLogin2fa(mfaChallenge.mfaToken, mfaCode);
      setAuthToken(res.token);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setError(null);
    if (!webAuthnSupported) {
      setError('Dieser Browser unterstützt keine Passkeys (WebAuthn).');
      return;
    }
    setPasskeyBusy(true);
    try {
      const { challengeId, options } = await api.getPasskeyLoginOptions(username.trim() || undefined);
      const authResp = await startAuthentication({ optionsJSON: options });
      const res = await api.verifyPasskeyLogin(challengeId, authResp);
      setAuthToken(res.token);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('NotAllowedError') || msg.toLowerCase().includes('cancelled') || msg.toLowerCase().includes('aborted')) {
        if (window.self !== window.top) {
          setError(
            'Passkey-Anmeldung wurde abgebrochen oder im eingebetteten Frame blockiert. Öffne die App direkt in einem eigenen Browser-Tab.'
          );
        } else {
          setError('Passkey-Anmeldung wurde abgebrochen.');
        }
      } else {
        setError(msg);
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleSsoClick = async (providerId: string) => {
    setError(null);
    try {
      const { url } = await api.getSsoAuthUrl(providerId);
      const popup = window.open(url, 'inkfolio_sso_popup', 'width=560,height=680');
      if (!popup) {
        setError('Popup wurde vom Browser blockiert. Bitte Popups für diese Seite zulassen.');
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[#F8F9FB] dark:bg-[#0E1015] flex flex-col items-center justify-center px-4 py-8 pb-safe">
      <div className="w-full max-w-[420px]">
        <div className="flex items-center gap-3 mb-7 justify-center">
          <img
            src="/icon-192.png?v=2"
            alt="InkFolio"
            referrerPolicy="no-referrer"
            className="w-11 h-11 rounded-xl shadow-sm bg-[#6B21A8] object-cover shrink-0"
          />
          <span className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            InkFolio
          </span>
        </div>

        <div className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-7">
          {mfaChallenge ? (
            <>
              <div className="mb-6">
                <div className="flex items-center gap-2 text-xs font-medium text-[#6B21A8] dark:text-purple-400 mb-2">
                  <Smartphone className="w-4 h-4" />
                  <span>Zwei-Faktor-Bestätigung</span>
                </div>
                <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                  2FA-Code eingeben
                </h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                  Gib den 6-stelligen Code aus deiner Authenticator-App für{' '}
                  <span className="font-mono text-slate-800 dark:text-slate-200">
                    @{mfaChallenge.username}
                  </span>{' '}
                  oder einen Wiederherstellungscode ein.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-sm text-red-700 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleVerify2fa} className="space-y-4">
                <div>
                  <label
                    htmlFor="auth-mfa-code"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Authenticator- oder Wiederherstellungscode
                  </label>
                  <input
                    id="auth-mfa-code"
                    type="text"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="123456 oder XXXX-XXXX"
                    className="w-full h-11 px-3.5 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono tracking-widest text-center text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/30 focus:border-[#6B21A8]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting || mfaCode.trim().length < 6}
                  className="w-full h-11 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] active:scale-[0.99] text-white text-sm font-medium transition-all disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Prüfe…' : 'Bestätigen & anmelden'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMfaChallenge(null);
                    setMfaCode('');
                    setError(null);
                  }}
                  className="w-full h-9 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Zurück zur Anmeldung</span>
                </button>
              </form>
            </>
          ) : (
            <>
              {!initialized ? (
                <div className="mb-6">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#6B21A8] dark:text-purple-400 mb-2">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Ersteinrichtung</span>
                  </div>
                  <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                    Administrator anlegen
                  </h1>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                    Lege Benutzername und Passwort für das erste Admin-Konto fest. SQLite ist sofort
                    aktiv — Benutzer, SSO und eine optionale MariaDB-Migration richtest du danach
                    direkt im Webinterface ein.
                  </p>
                </div>
              ) : ssoOnly ? (
                <div className="mb-6">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#6B21A8] dark:text-purple-400 mb-2">
                    <KeyRound className="w-4 h-4" />
                    <span>Single Sign-On</span>
                  </div>
                  <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                    Bei InkFolio anmelden
                  </h1>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    Für diese Instanz ist ausschließlich die Anmeldung per SSO aktiviert.
                  </p>
                </div>
              ) : (
                <div className="mb-6">
                  <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                    Bei InkFolio anmelden
                  </h1>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    Synchronisierte Notizbücher für PC, Tablet und Smartphone.
                  </p>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-sm text-red-700 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              {initialized && ssoOnly ? (
                <div className="space-y-3">
                  {ssoProviders.length > 0 ? (
                    ssoProviders.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSsoClick(p.id)}
                        className="w-full h-11 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] active:scale-[0.99] text-white text-sm font-medium flex items-center justify-center gap-2.5 transition-all cursor-pointer"
                      >
                        <KeyRound className="w-4 h-4" />
                        <span>Mit {p.name} anmelden</span>
                      </button>
                    ))
                  ) : (
                    <div
                      role="alert"
                      className="px-4 py-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-sm text-amber-900 dark:text-amber-200 space-y-1.5"
                    >
                      <p className="font-medium">Kein aktiver SSO-Anbieter konfiguriert</p>
                      <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-300">
                        Die Option „Nur SSO-Anmeldung“ ist aktiv, aber es steht kein aktiver
                        SSO-Anbieter zur Verfügung. Ein Administrator kann die lokale Anmeldung über
                        die Umgebungsvariable <span className="font-mono">SSO_ONLY=false</span>{' '}
                        wieder freischalten.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                      <label
                        htmlFor="auth-username"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Benutzername
                      </label>
                      <div className="relative">
                        <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-username"
                          type="text"
                          autoComplete="username webauthn"
                          required
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="admin"
                          className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/30 focus:border-[#6B21A8]"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="auth-password"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Passwort
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-password"
                          type="password"
                          autoComplete={initialized ? 'current-password' : 'new-password'}
                          required
                          minLength={initialized ? 1 : 8}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={initialized ? 'Passwort eingeben' : 'Mindestens 8 Zeichen'}
                          className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/30 focus:border-[#6B21A8]"
                        />
                      </div>
                      {!initialized && (
                        <div className="mt-2">
                          <PasswordPolicyChecklist password={password} />
                        </div>
                      )}
                    </div>

                    {!initialized && (
                      <div>
                        <label
                          htmlFor="auth-password-confirm"
                          className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          Passwort bestätigen
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-password-confirm"
                            type="password"
                            autoComplete="new-password"
                            required
                            minLength={8}
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Passwort wiederholen"
                            className="w-full h-11 pl-10 pr-3.5 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/30 focus:border-[#6B21A8]"
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full h-11 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] active:scale-[0.99] text-white text-sm font-medium transition-all disabled:opacity-50 cursor-pointer"
                    >
                      {submitting
                        ? 'Bitte warten…'
                        : initialized
                          ? 'Anmelden'
                          : 'Admin-Konto erstellen & starten'}
                    </button>
                  </form>

                  {initialized && (webAuthnSupported || ssoProviders.length > 0) && (
                    <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                      <p className="text-xs text-slate-500 dark:text-slate-400 text-center mb-1">
                        Oder passwortlos anmelden
                      </p>
                      {webAuthnSupported && (
                        <button
                          type="button"
                          disabled={passkeyBusy}
                          onClick={handlePasskeyLogin}
                          className="w-full h-11 px-4 rounded-lg bg-slate-50 dark:bg-[#111318] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-2.5 transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Fingerprint className="w-4 h-4 text-[#6B21A8] dark:text-purple-400" />
                          <span>{passkeyBusy ? 'Warte auf Passkey…' : 'Mit Passkey anmelden'}</span>
                        </button>
                      )}
                      {ssoProviders.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSsoClick(p.id)}
                          className="w-full h-11 px-4 rounded-lg bg-slate-50 dark:bg-[#111318] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                        >
                          <KeyRound className="w-4 h-4 text-[#6B21A8] dark:text-purple-400" />
                          <span>Mit {p.name} anmelden</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
