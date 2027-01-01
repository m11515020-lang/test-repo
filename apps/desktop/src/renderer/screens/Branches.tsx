import React, { useState } from 'react';
import { api, ApiError, pickImage } from '../lib/bridge';
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, Table, useFetch, useToast } from '../components/ui';
import { formatDateTime } from '../lib/format';
import type { BranchDto, CurrencyDto } from '@shared/types';

interface FormState {
  id: string | null;
  code: string;
  name: string;
  address: string;
  phones: string;
  managerName: string;
  currencyId: string;
  logoPath: string | null;
  isActive: boolean;
}

const emptyForm = (): FormState => ({
  id: null,
  code: '',
  name: '',
  address: '',
  phones: '',
  managerName: '',
  currencyId: '',
  logoPath: null,
  isActive: true,
});

export function BranchesScreen(): React.JSX.Element {
  const toast = useToast();
  const [form, setForm] = useState<FormState | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const branches = useFetch(async () => (await api.get<{ items: BranchDto[] }>('/api/branches')).items);
  const currencies = useFetch(async () => (await api.get<{ items: CurrencyDto[] }>('/api/currencies')).items);

  const save = async (): Promise<void> => {
    if (!form) return;
    setBusy(true);
    setFormError(null);
    const payload = {
      code: form.code.trim(),
      name: form.name.trim(),
      address: form.address.trim() || null,
      supportPhones: form.phones
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean),
      managerName: form.managerName.trim() || null,
      currencyId: form.currencyId || null,
      logoPath: form.logoPath,
      isActive: form.isActive,
    };
    try {
      if (form.id) {
        await api.patch(`/api/branches/${form.id}`, payload);
        toast.success('تم تحديث الفرع وسُجّل التغيير في سجل التدقيق');
      } else {
        await api.post('/api/branches', payload);
        toast.success('تم إنشاء الفرع');
      }
      setForm(null);
      branches.reload();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const chooseLogo = async (): Promise<void> => {
    try {
      const picked = await pickImage();
      if (picked && form) setForm({ ...form, logoPath: picked.dataUrl });
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <div className="stack">
      <Card
        title="الفروع"
        actions={
          <Button onClick={() => setForm(emptyForm())}>فرع جديد</Button>
        }
      >
        <ErrorBanner message={branches.error} onRetry={branches.reload} />
        <Table
          loading={branches.loading}
          rows={branches.data ?? []}
          rowKey={(b) => b.id}
          empty="لا توجد فروع بعد — أضف أول فرع"
          columns={[
            {
              key: 'name',
              header: 'الفرع',
              render: (b) => (
                <div className="cell-title">
                  {b.logoPath ? <img src={b.logoPath} alt="" className="cell-logo" /> : null}
                  <div>
                    <strong>{b.name}</strong>
                    <div className="muted small">{b.code}</div>
                  </div>
                </div>
              ),
            },
            { key: 'manager', header: 'المسؤول', render: (b) => b.managerName ?? '—' },
            { key: 'address', header: 'العنوان', render: (b) => b.address ?? '—' },
            {
              key: 'phones',
              header: 'أرقام الدعم',
              render: (b) => (b.supportPhones.length ? b.supportPhones.join('، ') : '—'),
            },
            {
              key: 'currency',
              header: 'العملة',
              render: (b) =>
                currencies.data?.find((c) => c.id === b.currencyId)?.code ?? 'عملة الشركة',
            },
            {
              key: 'status',
              header: 'الحالة',
              render: (b) => (b.isActive ? <Badge tone="success">مفعّل</Badge> : <Badge tone="danger">معطّل</Badge>),
            },
            { key: 'updated', header: 'آخر تحديث', render: (b) => formatDateTime(b.updatedAt) },
            {
              key: 'actions',
              header: '',
              render: (b) => (
                <Button
                  small
                  variant="subtle"
                  onClick={() =>
                    setForm({
                      id: b.id,
                      code: b.code,
                      name: b.name,
                      address: b.address ?? '',
                      phones: b.supportPhones.join(', '),
                      managerName: b.managerName ?? '',
                      currencyId: b.currencyId ?? '',
                      logoPath: b.logoPath,
                      isActive: b.isActive,
                    })
                  }
                >
                  تعديل
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={Boolean(form)}
        title={form?.id ? 'تعديل فرع' : 'فرع جديد'}
        onClose={() => setForm(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              إلغاء
            </Button>
            <Button loading={busy} onClick={save} disabled={!form?.code.trim() || !form?.name.trim()}>
              حفظ
            </Button>
          </>
        }
      >
        {form ? (
          <div className="form-grid">
            <Field label="رمز الفرع" required hint="مثال: ADN — لا يتكرر">
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                disabled={Boolean(form.id)}
              />
            </Field>
            <Field label="اسم الفرع" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="المسؤول">
              <Input value={form.managerName} onChange={(e) => setForm({ ...form, managerName: e.target.value })} />
            </Field>
            <Field label="العنوان">
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
            <Field label="أرقام الدعم" hint="افصل بين الأرقام بفاصلة">
              <Input value={form.phones} onChange={(e) => setForm({ ...form, phones: e.target.value })} />
            </Field>
            <Field label="عملة الفرع" hint="اتركها فارغة لاستخدام عملة الشركة">
              <select
                className="input"
                value={form.currencyId}
                onChange={(e) => setForm({ ...form, currencyId: e.target.value })}
              >
                <option value="">— عملة الشركة —</option>
                {(currencies.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="الشعار">
              <div className="row-gap">
                {form.logoPath ? <img src={form.logoPath} alt="الشعار" className="logo-preview" /> : null}
                <Button small variant="subtle" onClick={chooseLogo}>
                  اختيار صورة
                </Button>
                {form.logoPath ? (
                  <Button small variant="ghost" onClick={() => setForm({ ...form, logoPath: null })}>
                    إزالة
                  </Button>
                ) : null}
              </div>
            </Field>
            <Field label="الحالة">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                فرع مفعّل
              </label>
            </Field>
            {formError ? <div className="error-banner span-2">{formError}</div> : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
