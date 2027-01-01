import React, { useEffect, useState } from 'react';
import { api, ApiError, login } from '../lib/bridge';
import { Button, Field, Input, Spinner } from '../components/ui';

interface SetupStatus {
  needsSetup: boolean;
  users: number;
  currency: string | null;
  company: string | null;
}

export function LoginScreen({
  onLoggedIn,
  companyName,
  logoPath,
}: {
  onLoggedIn: (mustChangePassword: boolean) => void;
  companyName: string;
  logoPath: string | null;
}): React.JSX.Element {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<SetupStatus>('/api/setup/status')
      .then(setStatus)
      .catch((err: Error) => setStatusError(err.message));
  }, []);

  if (statusError) {
    return (
      <div className="login-page">
        <div className="login-card">
          <h1>تعذّر الاتصال بالخدمة المحلية</h1>
          <div className="error-banner">{statusError}</div>
          <p className="muted small">
            هذه نسخة سطح المكتب: تُشغّل الخدمة المحلية تلقائياً عند فتح التطبيق. أعد تشغيل التطبيق، وإن
            تكرر الخطأ راجع سجل الخدمة.
          </p>
        </div>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="boot">
        <Spinner label="جارٍ فحص حالة النظام…" />
      </div>
    );
  }

  if (status.needsSetup) {
    return <SetupForm onDone={onLoggedIn} />;
  }

  return <LoginForm onLoggedIn={onLoggedIn} companyName={companyName} logoPath={logoPath} />;
}

/** First run of an installed app: no users exist yet, so create the administrator. */
function SetupForm({ onDone }: { onDone: (mustChangePassword: boolean) => void }): React.JSX.Element {
  const [companyName, setCompanyName] = useState('');
  const [username, setUsername] = useState('admin');
  const [displayName, setDisplayName] = useState('مدير النظام');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [currencyName, setCurrencyName] = useState('');
  const [minorUnit, setMinorUnit] = useState('2');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('كلمتا المرور غير متطابقتين');
      return;
    }
    setBusy(true);
    try {
      await api.post('/api/setup/first-admin', {
        companyName: companyName.trim(),
        username: username.trim(),
        password,
        displayName: displayName.trim() || username.trim(),
        currencyCode: currencyCode.trim().toUpperCase(),
        currencyName: currencyName.trim() || undefined,
        baseCountryMinorUnit: Number(minorUnit),
      });
      // Sign in with the account just created.
      const result = (await login(username.trim(), password)) as {
        token: string;
        user: { mustChangePassword: boolean };
      };
      onDone(Boolean(result.user?.mustChangePassword));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card login-card-wide" onSubmit={submit}>
        <div className="login-brand">
          <div className="login-logo placeholder">ISP</div>
          <div>
            <h1>الإعداد الأول</h1>
            <p>هذه أول مرة يعمل فيها النظام على هذا الجهاز — أنشئ الشركة وحساب المدير.</p>
          </div>
        </div>

        <div className="form-grid">
          <Field label="اسم الشركة / المزود" required hint="قابل للتغيير لاحقاً من الإعدادات">
            <Input value={companyName} onChange={(e) => setCompanyName(e.target.value)} autoFocus placeholder="السفينة نت" />
          </Field>
          <Field label="اسم المدير الظاهر" required>
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </Field>
          <Field label="اسم المستخدم" required dir="ltr">
            <Input value={username} onChange={(e) => setUsername(e.target.value)} />
          </Field>
          <Field label="كلمة المرور" required hint="8 أحرف على الأقل">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field label="تأكيد كلمة المرور" required>
            <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
          <Field label="رمز العملة الأساس" required hint="3 أحرف ISO: USD، SAR، YER">
            <Input value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())} maxLength={3} dir="ltr" />
          </Field>
          <Field label="اسم العملة">
            <Input value={currencyName} onChange={(e) => setCurrencyName(e.target.value)} placeholder="ريال يمني" />
          </Field>
          <Field label="عدد المنازل العشرية" hint="0 للريال اليمني، 2 للدولار">
            <Input type="number" min={0} max={3} value={minorUnit} onChange={(e) => setMinorUnit(e.target.value)} />
          </Field>
        </div>

        {error ? <div className="error-banner">{error}</div> : null}

        <Button type="submit" loading={busy} disabled={!companyName.trim() || !username.trim() || password.length < 8}>
          إنشاء النظام والدخول
        </Button>
        <p className="login-foot">
          تُنشأ الأدوار والصلاحيات والعملة تلقائياً، وتُسجَّل عملية الإعداد في سجل التدقيق.
        </p>
      </form>
    </div>
  );
}

function LoginForm({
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
