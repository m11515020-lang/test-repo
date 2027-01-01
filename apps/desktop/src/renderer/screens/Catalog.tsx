import React, { useState } from 'react';
import { api, ApiError } from '../lib/bridge';
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, Table, useFetch, useToast } from '../components/ui';
import type { CardProductDto, PackageDto, ProductDto, ServiceItemDto } from '@shared/types';

type Tab = 'packages' | 'products' | 'cards' | 'services';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'packages', label: 'الباقات' },
  { key: 'products', label: 'المنتجات' },
  { key: 'cards', label: 'منتجات الكروت' },
  { key: 'services', label: 'خدمات وأجور' },
];

const SERVICE_KINDS: Record<string, string> = {
  INSTALLATION: 'تركيب',
  MAINTENANCE: 'صيانة',
  FINE: 'غرامة',
  OTHER: 'أخرى',
};

export function CatalogScreen(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('packages');
  return (
    <div className="stack">
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={`tab${tab === t.key ? ' active' : ''}`} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'packages' ? <Packages /> : null}
      {tab === 'products' ? <Products /> : null}
      {tab === 'cards' ? <Cards /> : null}
      {tab === 'services' ? <Services /> : null}
    </div>
  );
}

function Packages(): React.JSX.Element {
  const toast = useToast();
  const list = useFetch(async () => (await api.get<{ items: PackageDto[] }>('/api/packages')).items);
  const [form, setForm] = useState<null | { id: string | null; name: string; durationDays: string; quotaGB: string; down: string; up: string; description: string; isActive: boolean }>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: form.name.trim(),
        durationDays: Number(form.durationDays),
        quotaMB: form.quotaGB ? Math.round(Number(form.quotaGB) * 1024) : null,
        speedDownKbps: form.down ? Number(form.down) : null,
        speedUpKbps: form.up ? Number(form.up) : null,
        description: form.description.trim() || null,
        isActive: form.isActive,
      };
      if (form.id) await api.patch(`/api/packages/${form.id}`, payload);
      else await api.post('/api/packages', payload);
      toast.success(form.id ? 'تم تحديث الباقة' : 'تمت إضافة الباقة');
      setForm(null);
      list.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="الباقات"
      actions={
        <Button
          onClick={() =>
            setForm({ id: null, name: '', durationDays: '30', quotaGB: '', down: '', up: '', description: '', isActive: true })
          }
        >
          باقة جديدة
        </Button>
      }
    >
      <ErrorBanner message={list.error} onRetry={list.reload} />
      <Table
        loading={list.loading}
        rows={list.data ?? []}
        rowKey={(p) => p.id}
        empty="لا توجد باقات — أضف باقة ثم حدّد سعرها من شاشة الأسعار"
        columns={[
          { key: 'name', header: 'الباقة', render: (p) => <strong>{p.name}</strong> },
          { key: 'duration', header: 'المدة', render: (p) => `${p.durationDays} يوم` },
          {
            key: 'quota',
            header: 'الحصة',
            render: (p) => (p.quotaMB === null ? 'غير محدودة' : `${(p.quotaMB / 1024).toFixed(2)} جيجا`),
          },
          {
            key: 'speed',
            header: 'السرعة (تنزيل/رفع)',
            render: (p) =>
              p.speedDownKbps === null && p.speedUpKbps === null
                ? '—'
                : `${p.speedDownKbps ?? '—'} / ${p.speedUpKbps ?? '—'} كيلوبت`,
          },
          {
            key: 'status',
            header: 'الحالة',
            render: (p) => (p.isActive ? <Badge tone="success">مفعّلة</Badge> : <Badge tone="danger">معطّلة</Badge>),
          },
          {
            key: 'actions',
            header: '',
            render: (p) => (
              <Button
                small
                variant="subtle"
                onClick={() =>
                  setForm({
                    id: p.id,
                    name: p.name,
                    durationDays: String(p.durationDays),
                    quotaGB: p.quotaMB === null ? '' : String(p.quotaMB / 1024),
                    down: p.speedDownKbps === null ? '' : String(p.speedDownKbps),
                    up: p.speedUpKbps === null ? '' : String(p.speedUpKbps),
                    description: p.description ?? '',
                    isActive: p.isActive,
                  })
                }
              >
                تعديل
              </Button>
            ),
          },
        ]}
      />

      <Modal
        open={Boolean(form)}
        title={form?.id ? 'تعديل باقة' : 'باقة جديدة'}
        onClose={() => setForm(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              إلغاء
            </Button>
            <Button loading={busy} onClick={save} disabled={!form?.name.trim()}>
              حفظ
            </Button>
          </>
        }
      >
        {form ? (
          <div className="form-grid">
            <Field label="اسم الباقة" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="المدة (أيام)" required>
              <Input
                type="number"
                min={1}
                value={form.durationDays}
                onChange={(e) => setForm({ ...form, durationDays: e.target.value })}
              />
            </Field>
            <Field label="الحصة (جيجابايت)" hint="اتركها فارغة للحصة غير المحدودة">
              <Input
                type="number"
                min={0}
                value={form.quotaGB}
                onChange={(e) => setForm({ ...form, quotaGB: e.target.value })}
              />
            </Field>
            <Field label="سرعة التنزيل (كيلوبت)">
              <Input type="number" value={form.down} onChange={(e) => setForm({ ...form, down: e.target.value })} />
            </Field>
            <Field label="سرعة الرفع (كيلوبت)">
              <Input type="number" value={form.up} onChange={(e) => setForm({ ...form, up: e.target.value })} />
            </Field>
            <Field label="الوصف">
              <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              باقة مفعّلة
            </label>
            {error ? <div className="error-banner span-2">{error}</div> : null}
          </div>
        ) : null}
      </Modal>
    </Card>
  );
}

function Products(): React.JSX.Element {
  const toast = useToast();
  const list = useFetch(async () => (await api.get<{ items: ProductDto[] }>('/api/products')).items);
  const [form, setForm] = useState<null | { id: string | null; name: string; sku: string; description: string; isActive: boolean }>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: form.name.trim(),
        sku: form.sku.trim() || null,
        description: form.description.trim() || null,
        isActive: form.isActive,
      };
      if (form.id) await api.patch(`/api/products/${form.id}`, payload);
      else await api.post('/api/products', payload);
      toast.success(form.id ? 'تم تحديث المنتج' : 'تمت إضافة المنتج');
      setForm(null);
      list.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="المنتجات"
      actions={
        <Button onClick={() => setForm({ id: null, name: '', sku: '', description: '', isActive: true })}>
          منتج جديد
        </Button>
      }
    >
      <ErrorBanner message={list.error} onRetry={list.reload} />
      <Table
        loading={list.loading}
        rows={list.data ?? []}
        rowKey={(p) => p.id}
        empty="لا توجد منتجات"
        columns={[
          { key: 'name', header: 'المنتج', render: (p) => <strong>{p.name}</strong> },
          { key: 'sku', header: 'الرمز', render: (p) => p.sku ?? '—' },
          {
            key: 'status',
            header: 'الحالة',
            render: (p) => (p.isActive ? <Badge tone="success">مفعّل</Badge> : <Badge tone="danger">معطّل</Badge>),
          },
          {
            key: 'actions',
            header: '',
            render: (p) => (
              <Button
                small
                variant="subtle"
                onClick={() =>
                  setForm({ id: p.id, name: p.name, sku: p.sku ?? '', description: p.description ?? '', isActive: p.isActive })
                }
              >
                تعديل
              </Button>
            ),
          },
        ]}
      />
      <Modal
        open={Boolean(form)}
        title={form?.id ? 'تعديل منتج' : 'منتج جديد'}
        onClose={() => setForm(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              إلغاء
            </Button>
            <Button loading={busy} onClick={save} disabled={!form?.name.trim()}>
              حفظ
            </Button>
          </>
        }
      >
        {form ? (
          <div className="form-grid">
            <Field label="الاسم" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="الرمز (SKU)">
              <Input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
            </Field>
            <Field label="الوصف">
              <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              منتج مفعّل
            </label>
            {error ? <div className="error-banner span-2">{error}</div> : null}
          </div>
        ) : null}
      </Modal>
    </Card>
  );
}

function Cards(): React.JSX.Element {
  const toast = useToast();
  const list = useFetch(async () => (await api.get<{ items: CardProductDto[] }>('/api/cards')).items);
  const [form, setForm] = useState<null | { id: string | null; name: string; validityDays: string; quotaGB: string; isActive: boolean }>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: form.name.trim(),
        validityDays: Number(form.validityDays),
        quotaMB: form.quotaGB ? Math.round(Number(form.quotaGB) * 1024) : null,
        isActive: form.isActive,
      };
      if (form.id) await api.patch(`/api/cards/${form.id}`, payload);
      else await api.post('/api/cards', payload);
      toast.success(form.id ? 'تم تحديث منتج الكروت' : 'تمت إضافة منتج الكروت');
      setForm(null);
      list.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="منتجات الكروت"
      actions={
        <Button onClick={() => setForm({ id: null, name: '', validityDays: '30', quotaGB: '', isActive: true })}>
          منتج كروت جديد
        </Button>
      }
    >
      <ErrorBanner message={list.error} onRetry={list.reload} />
      <Table
        loading={list.loading}
        rows={list.data ?? []}
        rowKey={(p) => p.id}
        empty="لا توجد منتجات كروت"
        columns={[
          { key: 'name', header: 'الاسم', render: (p) => <strong>{p.name}</strong> },
          { key: 'validity', header: 'الصلاحية', render: (p) => `${p.validityDays} يوم` },
          {
            key: 'quota',
            header: 'الحصة',
            render: (p) => (p.quotaMB === null ? 'غير محدودة' : `${(p.quotaMB / 1024).toFixed(2)} جيجا`),
          },
          {
            key: 'status',
            header: 'الحالة',
            render: (p) => (p.isActive ? <Badge tone="success">مفعّل</Badge> : <Badge tone="danger">معطّل</Badge>),
          },
          {
            key: 'actions',
            header: '',
            render: (p) => (
              <Button
                small
                variant="subtle"
                onClick={() =>
                  setForm({
                    id: p.id,
                    name: p.name,
                    validityDays: String(p.validityDays),
                    quotaGB: p.quotaMB === null ? '' : String(p.quotaMB / 1024),
                    isActive: p.isActive,
                  })
                }
              >
                تعديل
              </Button>
            ),
          },
        ]}
      />
      <Modal
        open={Boolean(form)}
        title={form?.id ? 'تعديل منتج كروت' : 'منتج كروت جديد'}
        onClose={() => setForm(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              إلغاء
            </Button>
            <Button loading={busy} onClick={save} disabled={!form?.name.trim()}>
              حفظ
            </Button>
          </>
        }
      >
        {form ? (
          <div className="form-grid">
            <Field label="الاسم" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="الصلاحية (أيام)" required>
              <Input
                type="number"
                min={1}
                value={form.validityDays}
                onChange={(e) => setForm({ ...form, validityDays: e.target.value })}
              />
            </Field>
            <Field label="الحصة (جيجابايت)">
              <Input
                type="number"
                min={0}
                value={form.quotaGB}
                onChange={(e) => setForm({ ...form, quotaGB: e.target.value })}
              />
            </Field>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              مفعّل
            </label>
            {error ? <div className="error-banner span-2">{error}</div> : null}
          </div>
        ) : null}
      </Modal>
    </Card>
  );
}

function Services(): React.JSX.Element {
  const toast = useToast();
  const list = useFetch(async () => (await api.get<{ items: ServiceItemDto[] }>('/api/services')).items);
  const [form, setForm] = useState<null | { id: string | null; kind: string; name: string; isActive: boolean }>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const payload = { kind: form.kind, name: form.name.trim(), isActive: form.isActive };
      if (form.id) await api.patch(`/api/services/${form.id}`, payload);
      else await api.post('/api/services', payload);
      toast.success(form.id ? 'تم تحديث بند الخدمة' : 'تمت إضافة بند الخدمة');
      setForm(null);
      list.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="خدمات وأجور"
      actions={
        <Button onClick={() => setForm({ id: null, kind: 'INSTALLATION', name: '', isActive: true })}>بند جديد</Button>
      }
    >
      <ErrorBanner message={list.error} onRetry={list.reload} />
      <Table
        loading={list.loading}
        rows={list.data ?? []}
        rowKey={(p) => p.id}
        empty="لا توجد بنود خدمة (تركيب، صيانة، غرامات…)"
        columns={[
          { key: 'name', header: 'البند', render: (p) => <strong>{p.name}</strong> },
          { key: 'kind', header: 'النوع', render: (p) => SERVICE_KINDS[p.kind] ?? p.kind },
          {
            key: 'status',
            header: 'الحالة',
            render: (p) => (p.isActive ? <Badge tone="success">مفعّل</Badge> : <Badge tone="danger">معطّل</Badge>),
          },
          {
            key: 'actions',
            header: '',
            render: (p) => (
              <Button small variant="subtle" onClick={() => setForm({ id: p.id, kind: p.kind, name: p.name, isActive: p.isActive })}>
                تعديل
              </Button>
            ),
          },
        ]}
      />
      <Modal
        open={Boolean(form)}
        title={form?.id ? 'تعديل بند' : 'بند خدمة جديد'}
        onClose={() => setForm(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              إلغاء
            </Button>
            <Button loading={busy} onClick={save} disabled={!form?.name.trim()}>
              حفظ
            </Button>
          </>
        }
      >
        {form ? (
          <div className="form-grid">
            <Field label="النوع" required>
              <select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                {Object.entries(SERVICE_KINDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="الاسم" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              مفعّل
            </label>
            {error ? <div className="error-banner span-2">{error}</div> : null}
          </div>
        ) : null}
      </Modal>
    </Card>
  );
}
