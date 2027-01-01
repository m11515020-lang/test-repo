import React, { useState } from 'react';
import { ApiError, login } from '../lib/bridge';
import { Button, Field, Input } from '../components/ui';

export function LoginScreen({
  onLoggedIn,
  companyName,
  logoPath,
}: {
  onLoggedIn: (mustChangePassword: boolean) => void;
  companyName: string;
  logoPath: string | null;
}): React.JSX.Element {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = (await login(username.trim(), password)) as {
        token: string;
        user: { mustChangePassword: boolean };
      };
      onLoggedIn(Boolean(result.user?.mustChangePassword));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          {logoPath ? (
            <img src={logoPath} alt="شعار الشركة" className="login-logo" />
          ) : (
            <div className="login-logo placeholder">ISP</div>
          )}
          <div>
            <h1>{companyName || 'ISP-in-a-Box'}</h1>
            <p>نظام إدارة مزودي خدمات الإنترنت</p>
          </div>
        </div>

        <Field label="اسم المستخدم" required>
          <Input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoFocus
            autoComplete="username"
            placeholder="admin"
          />
        </Field>

        <Field label="كلمة المرور" required>
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="••••••••"
          />
        </Field>

        {error ? <div className="error-banner">{error}</div> : null}

        <Button type="submit" loading={busy} disabled={!username || !password}>
          دخول
        </Button>

        <p className="login-foot">
          يعمل النظام دون إنترنت. البيانات محفوظة على هذا الجهاز فقط.
        </p>
      </form>
    </div>
  );
}
