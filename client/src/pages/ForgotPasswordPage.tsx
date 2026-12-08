import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Mail } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { apiRequest } from '../lib/api';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ message: string; demoResetToken?: string }>(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email }),
        },
      );
      setMessage(res.message);
      if (res.demoResetToken) {
        setToken(res.demoResetToken);
      }
      setStep('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      });
      setMessage(res.message);
      setStep('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main style={{ minBlockSize: '100dvb', display: 'grid', placeItems: 'center', padding: '1.5rem' }}>
      <section className="card" style={{ inlineSize: 'min(460px, 100%)' }} aria-labelledby="fp-heading">
        <Link to="/login" className="flex-row" style={{ marginBlockEnd: '1rem', fontSize: '0.88rem' }}>
          <ArrowLeft size={15} aria-hidden="true" /> Back to Sign In
        </Link>

        <div className="flex-row" style={{ marginBlockEnd: '0.5rem' }}>
          <BrandLogo size={36} />
          <h1 id="fp-heading" style={{ margin: 0, fontSize: '1.35rem' }}>
            Reset Password
          </h1>
        </div>
        <p className="page-subtitle" style={{ marginBlockEnd: '1.1rem' }}>
          Request a single-use security token to restore account access.
        </p>

        {error ? (
          <div className="alert alert-danger" role="alert" style={{ marginBlockEnd: '1rem' }}>
            {error}
          </div>
        ) : null}

        {message ? (
          <div className="alert alert-info" role="status" style={{ marginBlockEnd: '1rem' }}>
            {message}
          </div>
        ) : null}

        {step === 'request' ? (
          <form onSubmit={handleRequest}>
            <div className="field">
              <label htmlFor="fp-email">Account Email</label>
              <input
                id="fp-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy} style={{ inlineSize: '100%' }}>
              <Mail size={16} aria-hidden="true" />
              {busy ? 'Sending...' : 'Send Reset Token'}
            </button>
          </form>
        ) : step === 'reset' ? (
          <form onSubmit={handleReset}>
            <div className="field">
              <label htmlFor="fp-token">Reset Token</label>
              <span id="fp-token-hint" className="hint">
                In local dev/demo mode, your issued token is pre-filled automatically.
              </span>
              <input
                id="fp-token"
                type="text"
                className="mono"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                aria-describedby="fp-token-hint"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="fp-new-pass">New Password (8+ characters)</label>
              <input
                id="fp-new-pass"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy} style={{ inlineSize: '100%' }}>
              {busy ? 'Updating...' : 'Confirm Password Reset'}
            </button>
          </form>
        ) : (
          <div className="alert alert-success">
            <CheckCircle2 size={18} aria-hidden="true" />
            <div>
              <strong>Password Updated</strong> —{' '}
              <Link to="/login">Return to Sign In</Link>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
