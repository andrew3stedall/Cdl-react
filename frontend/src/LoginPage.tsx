import { type FormEvent, useState } from 'react';
import { ArrowRight, Eye, EyeOff, Fingerprint, KeyRound, LockKeyhole, Mail, RefreshCw } from 'lucide-react';

import { GoogleSignInButton } from './GoogleSignInButton';

interface LoginPageProps {
  appleEnabled?: boolean;
  email: string;
  error: string | null;
  googleClientId: string | null;
  inviteMode?: boolean;
  onAppleSignIn?(): void;
  onPasskeyLogin?(): void | Promise<void>;
  password: string;
  pending: boolean;
  passkeyEnabled?: boolean;
  showRetry: boolean;
  onEmailChange(value: string): void;
  onGoogleCredential(credential: string): void | Promise<void>;
  onPasswordChange(value: string): void;
  onRetry(): void;
  onSubmit(event: FormEvent<HTMLFormElement>): void;
}

function CastleLeagueMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 64 72">
      <path d="M8 13 32 3l24 10v21c0 16-9.8 27.4-24 35C17.8 61.4 8 50 8 34V13Z" />
      <path d="M19 24h7v-7h5v7h7v-7h5v7h3v20H18V24h1Z" />
      <path d="M25 44V33h14v11" />
    </svg>
  );
}

export function LoginPage({
  appleEnabled = false,
  email,
  error,
  googleClientId,
  inviteMode = false,
  onAppleSignIn = () => undefined,
  onPasskeyLogin = () => undefined,
  password,
  pending,
  passkeyEnabled = false,
  showRetry,
  onEmailChange,
  onGoogleCredential,
  onPasswordChange,
  onRetry,
  onSubmit,
}: LoginPageProps) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <main className="login-screen" aria-labelledby="login-title">
      <section className="login-panel">
        <header className="login-brand">
          <span className="login-brand-mark">
            <CastleLeagueMark />
          </span>
          <div>
            <p className="login-brand-name">
              <span>Castle</span>
              <strong> Draft League</strong>
            </p>
          </div>
        </header>

        <div className="login-rule" />

        <div className="login-intro">
          <p className="login-kicker">{inviteMode ? 'League invitation' : 'Manager access'}</p>
          <h1 id="login-title">{inviteMode ? 'Create your manager account' : 'Welcome back'}</h1>
          <p className="login-access-copy">
            {inviteMode ? 'Use Google to register, then your invited team will be assigned automatically.' : 'Sign in to access the Castle Draft League manager workspace.'}
          </p>
        </div>

        <form className="login-form login-form-redesigned" onSubmit={onSubmit}>
          <div className="login-field login-field-redesigned">
            <label htmlFor="login-email">Email address</label>
            <span className="login-input-shell">
              <Mail aria-hidden="true" size={20} />
              <input
                aria-label="Email address"
                autoComplete="email"
                id="login-email"
                inputMode="email"
                name="email"
                onChange={(event) => onEmailChange(event.target.value)}
                placeholder="manager@example.com"
                required
                type="email"
                value={email}
              />
            </span>
          </div>

          <div className="login-field login-field-redesigned">
            <label htmlFor="login-password">Password</label>
            <span className="login-input-shell">
              <LockKeyhole aria-hidden="true" size={20} />
              <input
                aria-label="Password"
                autoComplete="current-password"
                id="login-password"
                name="password"
                onChange={(event) => onPasswordChange(event.target.value)}
                placeholder="Enter your password"
                required
                type={showPassword ? 'text' : 'password'}
                value={password}
              />
              <button
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="login-password-toggle"
                onClick={() => setShowPassword((visible) => !visible)}
                type="button"
              >
                {showPassword ? <EyeOff aria-hidden="true" size={20} /> : <Eye aria-hidden="true" size={20} />}
              </button>
            </span>
          </div>

          {error ? (
            <p className="login-error login-error-redesigned" role="status">
              {error}
            </p>
          ) : null}

          <button className="login-submit" disabled={pending} type="submit">
            <span>{pending ? 'Signing in…' : 'Sign in'}</span>
            <ArrowRight aria-hidden="true" size={22} />
          </button>

          {showRetry ? (
            <button
              className="login-retry"
              disabled={pending}
              onClick={onRetry}
              type="button"
            >
              <RefreshCw aria-hidden="true" size={17} />
              Retry session check
            </button>
          ) : null}
        </form>

        {googleClientId || appleEnabled || passkeyEnabled ? (
          <section className="google-login login-google-redesigned" aria-label="Other sign-in options">
            <div className="login-divider-row">
              <span />
              <p>or continue with</p>
              <span />
            </div>
            {googleClientId ? (
              <GoogleSignInButton
                clientId={googleClientId}
                onCredential={onGoogleCredential}
              />
            ) : null}
            {appleEnabled ? (
              <button className="login-provider-button login-provider-button-apple" onClick={onAppleSignIn} type="button">
                <svg aria-hidden="true" fill="currentColor" height="19" viewBox="0 0 24 24" width="19"><path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.2-2.8.8-3.5.8s-1.8-.8-3-.8c-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.300.8 1.100 1.700 2.400 2.900 2.300 1.200 0 1.600-.7 3-.7s1.800.7 3 .7 2-1.100 2.800-2.200c.9-1.300 1.200-2.500 1.300-2.600-.1 0-2.500-1-2.500-3.800zM14.100 5.800c.600-.800 1.100-1.900 1-3-.9 0-2.100.6-2.700 1.400-.6.700-1.100 1.800-1 2.900 1 .1 2.100-.5 2.700-1.300z" /></svg>
                Continue with Apple
              </button>
            ) : null}
            {passkeyEnabled ? (
              <button className="login-provider-button login-provider-button-passkey" disabled={pending} onClick={() => void onPasskeyLogin()} type="button">
                <Fingerprint aria-hidden="true" size={20} />
                Use Face ID, fingerprint or PIN
                <KeyRound aria-hidden="true" size={17} />
              </button>
            ) : null}
          </section>
        ) : null}

        <p className="login-footnote">
          Access is limited to invited Castle Draft League managers.
        </p>
      </section>
    </main>
  );
}
