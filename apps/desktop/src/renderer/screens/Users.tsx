import React, { useState } from 'react';
import { api, ApiError } from '../lib/bridge';
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, Table, useFetch, useToast } from '../components/ui';
import { formatDateTime } from '../lib/format';
import { PERMISSIONS, type BranchDto, type RoleDto, type UserDto } from '@shared/types';

export function UsersScreen({ currentUserId }: { currentUserId: string | null }): React.JSX.Element {
  const [tab, setTab] = useState<'users' | 'roles'>('users');
  return (
    <div className="stack">
      <div className="tabs">
        <button className={`tab${tab === 'users' ? ' active' : ''}`} onClick={() => setTab('users')}>
          المستخدمون
        </button>
        <button className={`tab${tab === 'roles' ? ' active' : ''}`} onClick={() => setTab('roles')}>
          الأدوار والصلاحيات
        </button>
      </div>
      {tab === 'users' ? <UsersTab currentUserId={currentUserId} /> : <RolesTab />}
    </div>
  );
}

function UsersTab({ currentUserId }: { currentUserId: string | null }): React.JSX.Element {
  const toast = useToast();
  const users = useFetch(async () => (await api.get<{ items: UserDto[] }>('/api/users')).items);
  const roles = useFetch(async () => (await api.get<{ items: RoleDto[] }>('/api/roles')).items);
  const branches = useFetch(async () => (await api.get<{ items: BranchDto[] }>('/api/branches')).items);

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserDto | null>(null);
  const [resetting, setResetting] = useState<UserDto | null>(null);

  const unlock = async (user: UserDto): Promise<void> => {
    try {
      await api.post(`/api/users/${user.id}/unlock`);
      toast.success('تم فتح قفل الحساب');
      users.reload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : (err as Error).message);
    }
  };

  const toggleActive = async (user: UserDto): Promise<void> => {
    if (!window.confirm(`${user.isActive ? 'تعطيل' : 'تفعيل'} الحساب «${user.username}»؟`)) return;
    try {
      await api.patch(`/api/users/${user.id}`, { isActive: !user.isActive });
      toast.success('تم تحديث حالة الحساب');
      users.reload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : (err as Error).message);
    }
  };

  return (
    <Card title="المستخدمون" actions={<Button onClick={() => setCreating(true)}>مستخدم جديد</Button>}>
      <ErrorBanner message={users.error} onRetry={users.reload} />
      <Table
        loading={users.loading}
        rows={users.data ?? []}
        rowKey={(u) => u.id}
        empty="لا يوجد مستخدمون"
        columns={[
          {
            key: 'user',
            header: 'المستخدم',
            render: (u) => (
              <div>
                <strong>{u.displayName}</strong>
                <div className="muted small" dir="ltr">
                  {u.username}
                </div>
              </div>
            ),
          },
          { key: 'role', header: 'الدور', render: (u) => u.roleName },
          { key: 'branch', header: 'الفرع', render: (u) => branches.data?.find((b) => b.id === u.branchId)?.name ?? 'كل الفروع' },
          {
            key: 'status',
            header: 'الحالة',
            render: (u) =>
              u.lockedUntil && new Date(u.lockedUntil) > new Date() ? (
                <Badge tone="danger">مقفل مؤقتاً</Badge>
              ) : u.isActive ? (
                <Badge tone="success">مفعّل</Badge>
              ) : (
                <Badge tone="neutral">معطّل</Badge>
              ),
          },
          { key: 'last', header: 'آخر دخول', render: (u) => formatDateTime(u.lastLoginAt) },
          {
            key: 'actions',
            header: '',
            render: (u) => (
              <div className="row-gap">
                <Button small variant="subtle" onClick={() => setEditing(u)}>
                  تعديل
                </Button>
                <Button small variant="subtle" onClick={() => setResetting(u)}>
                  كلمة مرور
                </Button>
                {u.lockedUntil && new Date(u.lockedUntil) > new Date() ? (
                  <Button small variant="danger" onClick={() => unlock(u)}>
                    فتح القفل
                  </Button>
                ) : null}
                {u.id !== currentUserId ? (
                  <Button small variant={u.isActive ? 'danger' : 'primary'} onClick={() => toggleActive(u)}>
                    {u.isActive ? 'تعطيل' : 'تفعيل'}
                  </Button>
                ) : null}
              </div>
            ),
          },
        ]}
      />

      {creating ? (
        <UserModal
          roles={roles.data ?? []}
          branches={branches.data ?? []}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            users.reload();
            toast.success('تم إنشاء المستخدم (يجب تغيير كلمة المرور عند أول دخول)');
          }}
        />
      ) : null}

      {editing ? (
        <UserModal
          user={editing}
          roles={roles.data ?? []}
          branches={branches.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            users.reload();
            toast.success('تم تحديث المستخدم');
          }}
        />
      ) : null}

      {resetting ? (
        <ResetPasswordModal
          user={resetting}
          onClose={() => setResetting(null)}
          onSaved={() => {
            setResetting(null);
            users.reload();
            toast.success('تم تعيين كلمة مرور جديدة وإبطال الجلسات');
          }}
        />
      ) : null}
    </Card>
  );
}

function UserModal({
  user,
  roles,
  branches,
  onClose,
  onSaved,
}: {
  user?: UserDto;
  roles: RoleDto[];
  branches: BranchDto[];
  onClose: () => void;
  onSaved: () => void;
}): React.JSX.Element {
  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [password, setPassword] = useState('');
  const [roleId, setRoleId] = useState(user?.roleId ?? roles.find((r) => r.name === 'Cashier')?.id ?? roles[0]?.id ?? '');
  const [branchId, setBranchId] = useState(user?.branchId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      if (user) {
        await api.patch(`/api/users/${user.id}`, { displayName: displayName.trim(), roleId, branchId: branchId || null });
      } else {
        await api.post('/api/users', {
          username: username.trim(),
          password,
          displayName: displayName.trim(),
          roleId,
          branchId: branchId || null,
        });
      }
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={user ? 'تعديل مستخدم' : 'مستخدم جديد'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>إلغاء</Button>
          <Button loading={busy} onClick={save} disabled={!displayName.trim() || !roleId || (!user && (!username.trim() || password.length < 8))}>حفظ</Button>
        </>
      }
    >
      <div className="form-grid">
        {!user ? (
          <>
            <Field label="اسم المستخدم" required hint="أحرف إنجليزية وأرقام فقط">
              <Input value={username} onChange={(e) => setUsername(e.target.value)} dir="ltr" />
            </Field>
            <Field label="كلمة المرور" required hint="8 أحرف على الأقل — تُخزَّن بـ Argon2">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          </>
        ) : null}
        <Field label="الاسم الظاهر" required>
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="الدور" required>
          <select className="input" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        </Field>
        <Field label="الفرع">
          <select className="input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">كل الفروع</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </Field>
        {error ? <div className="error-banner span-2">{error}</div> : null}
      </div>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose, onSaved }: { user: UserDto; onClose: () => void; onSaved: () => void }): React.JSX.Element {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/users/${user.id}/reset-password`, { newPassword: password });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`تعيين كلمة مرور: ${user.username}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>إلغاء</Button>
          <Button loading={busy} onClick={submit} disabled={password.length < 8}>تعيين</Button>
        </>
      }
    >
      <p className="muted">سيُطلب من المستخدم تغيير كلمة المرور عند أول دخول، وستُلغى جلساته الحالية.</p>
      <Field label="كلمة المرور الجديدة" required hint="8 أحرف على الأقل">
        <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      {error ? <div className="error-banner">{error}</div> : null}
    </Modal>
  );
}

function RolesTab(): React.JSX.Element {
  const toast = useToast();
  const roles = useFetch(async () => (await api.get<{ items: RoleDto[] }>('/api/roles')).items);
  const [editing, setEditing] = useState<RoleDto | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <Card title="الأدوار والصلاحيات" actions={<Button onClick={() => setCreating(true)}>دور جديد</Button>}>
      <ErrorBanner message={roles.error} onRetry={roles.reload} />
      <Table
        loading={roles.loading}
        rows={roles.data ?? []}
        rowKey={(r) => r.id}
        empty="لا توجد أدوار"
        columns={[
          { key: 'name', header: 'الدور', render: (r) => <strong>{r.name}</strong> },
          { key: 'desc', header: 'الوصف', render: (r) => r.description ?? '—' },
          { key: 'count', header: 'عدد الصلاحيات', render: (r) => String(r.permissionKeys.length) },
          { key: 'system', header: 'النوع', render: (r) => (r.isSystem ? <Badge tone="info">نظام</Badge> : <Badge tone="neutral">مخصص</Badge>) },
          {
            key: 'actions',
            header: '',
            render: (r) => (
              <Button small variant="subtle" onClick={() => setEditing(r)}>
                الصلاحيات
              </Button>
            ),
          },
        ]}
      />
      {editing || creating ? (
        <RoleModal
          role={editing ?? undefined}
          onClose={() => {
            setEditing(null);
            setCreating(false);
          }}
          onSaved={() => {
            setEditing(null);
            setCreating(false);
            roles.reload();
            toast.success('تم حفظ الدور');
          }}
        />
      ) : null}
    </Card>
  );
}

function RoleModal({ role, onClose, onSaved }: { role?: RoleDto; onClose: () => void; onSaved: () => void }): React.JSX.Element {
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [keys, setKeys] = useState<string[]>(role?.permissionKeys ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (key: string): void => {
    setKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      if (role) await api.patch(`/api/roles/${role.id}`, { description: description.trim() || null, permissionKeys: keys });
      else await api.post('/api/roles', { name: name.trim(), description: description.trim() || null, permissionKeys: keys });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      wide
      title={role ? `صلاحيات ${role.name}` : 'دور جديد'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>إلغاء</Button>
          <Button loading={busy} onClick={save} disabled={!role && !name.trim()}>حفظ</Button>
        </>
      }
    >
      {!role ? (
        <Field label="اسم الدور" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      ) : null}
      <Field label="الوصف">
        <Input value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className="perm-grid">
        {PERMISSIONS.map((p) => (
          <label key={p.key} className="checkbox">
            <input type="checkbox" checked={keys.includes(p.key)} onChange={() => toggle(p.key)} />
            {p.nameAr}
            <span className="muted small" dir="ltr"> ({p.key})</span>
          </label>
        ))}
      </div>
      {error ? <div className="error-banner">{error}</div> : null}
    </Modal>
  );
}
