import React, { useEffect, useState } from 'react';
import { api, ApiError, appInfo, isElectron, pickImage } from '../lib/bridge';
import { Button, Card, ErrorBanner, Field, Input, Select, Spinner, useFetch, useToast } from '../components/ui';
import type { CompanyDto, CurrencyDto } from '@shared/types';

export function SettingsScreen({
  user,
  onPasswordChanged,
}: {
  user: { id: string; username: string; displayName: string; roleName: string };
  onPasswordChanged: () => void;
}): React.JSX.Element {
  const toast = useToast();
  const company = useFetch(async () => (await api.get<{ item: CompanyDto | null }>('/api/company')).item);
  const currencies = useFetch(async () => (await api.get<{ items: CurrencyDto[] }>('/api/currencies')).items);
  const info = useFetch(async () => appInfo(), []);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [logoPath, setLogoPath] = useState<string | null>(null);
  const [defaultCurrencyId, setDefaultCurrencyId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!company.data) return;
    setName(company.data.name);
    setPhone(company.data.phone ?? '');
    setEmail(company.data.email ?? '');
    setAddress(company.data.address ?? '');
    setLogoPath(company.data.logoPath);
    setDefaultCurrencyId(company.data.defaultCurrencyId ?? '');
  }, [company.data]);

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await api.patch('/api/company', {
        name: name.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        address: address.trim() || null,
        logoPath,
        defaultCurrencyId: defaultCurrencyId || null,
      });
      toast.success('تم حفظ بيانات الشركة — الاسم والشعار قابلان للتغيير في أي وقت');
      company.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const chooseLogo = async (): Promise<void> => {
    try {
      const picked = await pickImage();
      if (picked) setLogoPath(picked.dataUrl);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <div className="stack">
      <Card title="هوية الشركة" actions={<Button loading={busy} onClick={save} disabled={!name.trim()}>حفظ</Button>}>
        {company.loading ? <Spinner /> : null}
        <ErrorBanner message={company.error} onRetry={company.reload} />
        <div className="form-grid">
          <Field label="اسم الشركة / المزود" required hint="مثال: السفينة نت">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="الهاتف">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="البريد الإلكتروني">
            <Input value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" />
          </Field>
          <Field label="العنوان">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
          <Field label="العملة الافتراضية">
            <Select value={defaultCurrencyId} onChange={(e) => setDefaultCurrencyId(e.target.value)}>
              <option value="">— غير محددة —</option>
              {(currencies.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="الشعار">
            <div className="row-gap">
              {logoPath ? <img src={logoPath} alt="الشعار" className="logo-preview" /> : null}
              <Button small variant="subtle" onClick={chooseLogo}>اختيار صورة</Button>
              {logoPath ? <Button small variant="ghost" onClick={() => setLogoPath(null)}>إزالة</Button> : null}
            </div>
          </Field>
          {error ? <div className="error-banner span-2">{error}</div> : null}
        </div>
      </Card>

      <PasswordCard onChanged={onPasswordChanged} />

      <Card title="معلومات النظام">
        <dl className="info-list">
          <div>
            <dt>المستخدم</dt>
            <dd dir="ltr">{user.username} ({user.roleName})</dd>
          </div>
          <div>
            <dt>الوضع</dt>
            <dd>{isElectron ? 'تطبيق سطح المكتب (Electron)' : 'معاينة في المتصفح (وضع التطوير)'}</dd>
          </div>
          {info.data ? (
            <>
              <div>
                <dt>الإصدار</dt>
                <dd dir="ltr">{info.data.version}</dd>
              </div>
              <div>
                <dt>النظام</dt>
                <dd dir="ltr">{info.data.platform} {info.data.arch}</dd>
              </div>
              <div>
                <dt>مجلد البيانات</dt>
                <dd dir="ltr" className="small">{info.data.userData}</dd>
              </div>
            </>
          ) : null}
          <div>
            <dt>قاعدة البيانات</dt>
            <dd>SQLite (WAL) مع Prisma — ملف محلي على هذا الجهاز</dd>
          </div>
        </dl>
      </Card>
    </div>
  );
}

function PasswordCard({ onChanged }: { onChanged: () => void }): React.JSX.Element {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    if (next !== confirm) {
      setError('كلمتا المرور غير متطابقتين');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/change-password', { currentPassword: current, newPassword: next });
      toast.success('تم تغيير كلمة المرور. سجّل الدخول من جديد.');
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="تغيير كلمة المرور" actions={<Button loading={busy} onClick={submit} disabled={!current || next.length < 8}>تغيير</Button>}>
      <div className="form-grid">
        <Field label="كلمة المرور الحالية" required>
          <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="كلمة المرور الجديدة" required hint="8 أحرف على الأقل">
          <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="تأكيد كلمة المرور" required>
          <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        {error ? <div className="error-banner span-2">{error}</div> : null}
      </div>
    </Card>
  );
}
