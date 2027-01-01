import React, { useCallback, useEffect, useState } from 'react';
import { api, hasSession, isElectron, logout, subscribe } from './lib/bridge';
import { Button, Field, Input, Modal, Spinner, ToastProvider, useToast } from './components/ui';
import { LoginScreen } from './screens/Login';
import { DashboardScreen } from './screens/Dashboard';
import { BranchesScreen } from './screens/Branches';
import { CatalogScreen } from './screens/Catalog';
import { PricingScreen } from './screens/Pricing';
import { InvoicesScreen } from './screens/Invoices';
import { MoneyScreen } from './screens/Money';
import { UsersScreen } from './screens/Users';
import { AuditScreen } from './screens/Audit';
import { SettingsScreen } from './screens/Settings';
import type { CompanyDto, UserDto } from '@shared/types';

interface NavItem {
  key: string;
  label: string;
  permission?: string;
  icon: string;
}

const NAV: NavItem[] = [
  { key: 'dashboard', label: 'لوحة التحكم', permission: 'dashboard.view', icon: '▤' },
  { key: 'branches', label: 'الفروع', permission: 'branches.view', icon: '⌂' },
  { key: 'catalog', label: 'الباقات والمنتجات', permission: 'pricing.view', icon: '☰' },
  { key: 'pricing', label: 'الأسعار', permission: 'pricing.view', icon: '₪' },
  { key: 'invoices', label: 'الفواتير', permission: 'invoices.view', icon: '▦' },
  { key: 'money', label: 'العملات والضرائب', icon: '¤' },
  { key: 'users', label: 'المستخدمون والأدوار', permission: 'users.view', icon: '☺' },
  { key: 'audit', label: 'سجل التدقيق', permission: 'audit.view', icon: '⌛' },
  { key: 'settings', label: 'الإعدادات', icon: '⚙' },
];

export function App(): React.JSX.Element {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  );
}

function Root(): React.JSX.Element {
  const toast = useToast();
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<UserDto | null>(null);
  const [mustChange, setMustChange] = useState(false);
  const [screen, setScreen] = useState('dashboard');
  const [company, setCompany] = useState<CompanyDto | null>(null);
  const [events, setEvents] = useState<number>(0);
  const [connectionWarning, setConnectionWarning] = useState<string | null>(null);

  const loadUser = useCallback(async () => {
    const res = await api.get<{ user: UserDto }>('/api/auth/me');
    setUser(res.user);
    setMustChange(res.user.mustChangePassword);
    return res.user;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        if (await hasSession()) {
          await loadUser();
        }
      } catch {
        // stale token → show the login screen
      } finally {
        setChecking(false);
      }
    })();
  }, [loadUser]);

  useEffect(() => {
    if (!user) return;
    api
      .get<{ item: CompanyDto | null }>('/api/company')
      .then((res) => setCompany(res.item))
      .catch(() => undefined);
  }, [user]);

  useEffect(() => {
    const unsubscribe = subscribe((event) => {
      if (event.type === 'socket.error' || event.type === 'service:down') {
        setConnectionWarning('انقطع الاتصال بالخدمة المحلية. البيانات المحفوظة آمنة.');
      }
      if (event.type === 'connected') setConnectionWarning(null);
      setEvents((n) => n + 1);
    });
    return unsubscribe;
  }, []);

  const signOut = async (): Promise<void> => {
    await logout();
    setUser(null);
    setScreen('dashboard');
  };

  if (checking) {
    return (
      <div className="boot">
        <Spinner label="جارٍ تشغيل الخدمة المحلية…" />
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        companyName={company?.name ?? ''}
        logoPath={company?.logoPath ?? null}
        onLoggedIn={async (flag) => {
          setMustChange(flag);
          try {
            await loadUser();
            setScreen('dashboard');
            if (flag) toast.info('يجب تغيير كلمة المرور الحالية قبل المتابعة');
          } catch (err) {
            toast.error((err as Error).message);
          }
        }}
      />
    );
  }

  const allowed = NAV.filter((n) => !n.permission || user.permissions.includes(n.permission));

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          {company?.logoPath ? <img src={company.logoPath} alt="" className="brand-logo" /> : <div className="brand-logo placeholder">ISP</div>}
          <div>
            <div className="brand-name">{company?.name ?? 'ISP-in-a-Box'}</div>
            <div className="brand-sub">إدارة مزودي الإنترنت</div>
          </div>
        </div>

        <nav>
          {allowed.map((item) => (
            <button
              key={item.key}
              className={`nav-item${screen === item.key ? ' active' : ''}`}
              onClick={() => setScreen(item.key)}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="user-chip">
            <div className="user-name">{user.displayName}</div>
            <div className="user-role">{user.roleName}</div>
          </div>
          <Button variant="ghost" small onClick={signOut}>
            خروج
          </Button>
        </div>
      </aside>

      <main className="content">
        <header className="topbar">
          <h1>{allowed.find((n) => n.key === screen)?.label ?? ''}</h1>
          <div className="topbar-right">
            <span className="muted small">
              {isElectron ? 'خدمة محلية • سطح المكتب' : 'وضع المعاينة (بدون Electron)'}
            </span>
            <span className="event-pill" title="عدد أحداث الخدمة المستلمة">
              ⟳ {events}
            </span>
          </div>
        </header>

        {connectionWarning ? <div className="error-banner">{connectionWarning}</div> : null}

        <div className="screen">
          {screen === 'dashboard' ? <DashboardScreen onNavigate={setScreen} /> : null}
          {screen === 'branches' ? <BranchesScreen /> : null}
          {screen === 'catalog' ? <CatalogScreen /> : null}
          {screen === 'pricing' ? <PricingScreen /> : null}
          {screen === 'invoices' ? <InvoicesScreen /> : null}
          {screen === 'money' ? <MoneyScreen /> : null}
          {screen === 'users' ? <UsersScreen currentUserId={user.id} /> : null}
          {screen === 'audit' ? <AuditScreen /> : null}
          {screen === 'settings' ? (
            <SettingsScreen
              user={user}
              onPasswordChanged={async () => {
                await logout();
                setUser(null);
              }}
            />
          ) : null}
        </div>
      </main>

      {mustChange ? (
        <ForcePasswordChange
          onDone={async () => {
            setMustChange(false);
            await signOut();
          }}
          onSkip={() => setMustChange(false)}
        />
      ) : null}
    </div>
  );
}

function ForcePasswordChange({ onDone, onSkip }: { onDone: () => void; onSkip: () => void }): React.JSX.Element {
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
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="تغيير كلمة المرور الإلزامي"
      onClose={onSkip}
      footer={
        <>
          <Button variant="ghost" onClick={onSkip}>
            لاحقاً
          </Button>
          <Button loading={busy} onClick={submit} disabled={!current || next.length < 8}>
            تغيير كلمة المرور
          </Button>
        </>
      }
    >
      <p className="muted">
        هذه أول مرة تسجّل فيها الدخول بهذا الحساب. اختر كلمة مرور قوية الآن — سيُطلب تسجيل الدخول من جديد.
      </p>
      <Field label="كلمة المرور الحالية" required>
        <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </Field>
      <Field label="كلمة المرور الجديدة" required hint="8 أحرف على الأقل">
        <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} />
      </Field>
      <Field label="تأكيد كلمة المرور" required>
        <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
      {error ? <div className="error-banner">{error}</div> : null}
    </Modal>
  );
}
