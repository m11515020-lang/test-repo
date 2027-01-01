import React, { useState } from 'react';
import { api, ApiError } from '../lib/bridge';
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, Table, useFetch, useToast } from '../components/ui';
import { bpToPercent, formatDateTime, microRateToDisplay } from '../lib/format';
import type { CurrencyDto, ExchangeRateDto, TaxRateDto } from '@shared/types';

export function MoneyScreen(): React.JSX.Element {
  return (
    <div className="stack">
      <Currencies />
      <Taxes />
    </div>
  );
}

function Currencies(): React.JSX.Element {
  const toast = useToast();
  const list = useFetch(async () => (await api.get<{ items: CurrencyDto[] }>('/api/currencies')).items);
  const [form, setForm] = useState<null | { id: string | null; code: string; name: string; symbol: string; minorUnit: string; isBase: boolean }>(null);
  const [rateFor, setRateFor] = useState<CurrencyDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      if (form.id) {
        await api.patch(`/api/currencies/${form.id}`, {
          name: form.name.trim(),
          symbol: form.symbol.trim() || null,
          minorUnit: Number(form.minorUnit),
          isBase: form.isBase,
        });
      } else {
        await api.post('/api/currencies', {
          code: form.code.trim().toUpperCase(),
          name: form.name.trim(),
          symbol: form.symbol.trim() || null,
          minorUnit: Number(form.minorUnit),
          isBase: form.isBase,
        });
      }
      toast.success('تم حفظ العملة');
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
      title="العملات وأسعار الصرف"
      actions={<Button onClick={() => setForm({ id: null, code: '', name: '', symbol: '', minorUnit: '2', isBase: false })}>عملة جديدة</Button>}
    >
      <p className="muted">
        كل فاتورة تحفظ سعر الصرف الساري وقت الإصدار. تعديل سعر الصرف لا يؤثر على الفواتير السابقة.
      </p>
      <ErrorBanner message={list.error} onRetry={list.reload} />
      <Table
        loading={list.loading}
        rows={list.data ?? []}
        rowKey={(c) => c.id}
        empty="لا توجد عملات"
        columns={[
          { key: 'code', header: 'الرمز', render: (c) => <strong dir="ltr">{c.code}</strong> },
          { key: 'name', header: 'الاسم', render: (c) => c.name },
          { key: 'symbol', header: 'الرمز المختصر', render: (c) => c.symbol ?? '—' },
          { key: 'minor', header: 'عدد المنازل', render: (c) => String(c.minorUnit) },
          {
            key: 'base',
            header: 'النوع',
            render: (c) => (c.isBase ? <Badge tone="success">عملة الأساس</Badge> : <Badge tone="neutral">عملة أجنبية</Badge>),
          },
          {
            key: 'actions',
            header: '',
            render: (c) => (
              <div className="row-gap">
                {!c.isBase ? (
                  <Button small onClick={() => setRateFor(c)}>
                    إضافة سعر صرف
                  </Button>
                ) : null}
                <Button
                  small
                  variant="subtle"
                  onClick={() => setForm({ id: c.id, code: c.code, name: c.name, symbol: c.symbol ?? '', minorUnit: String(c.minorUnit), isBase: c.isBase })}
                >
                  تعديل
                </Button>
              </div>
            ),
          },
        ]}
      />

      <Modal
        open={Boolean(form)}
        title={form?.id ? 'تعديل عملة' : 'عملة جديدة'}
        onClose={() => setForm(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>إلغاء</Button>
            <Button loading={busy} onClick={save} disabled={!form?.name.trim() || (!form?.id && form?.code.trim().length !== 3)}>حفظ</Button>
          </>
        }
      >
        {form ? (
          <div className="form-grid">
            <Field label="رمز ISO" required hint="3 أحرف، مثل SAR أو YER">
              <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} maxLength={3} disabled={Boolean(form.id)} />
            </Field>
            <Field label="الاسم" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="الرمز المختصر">
              <Input value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} />
            </Field>
            <Field label="عدد المنازل العشرية" hint="0 لليمني والريال الإيراني، 2 للدولار">
              <Input type="number" min={0} max={3} value={form.minorUnit} onChange={(e) => setForm({ ...form, minorUnit: e.target.value })} />
            </Field>
            <label className="checkbox">
              <input type="checkbox" checked={form.isBase} onChange={(e) => setForm({ ...form, isBase: e.target.checked })} />
              عملة الأساس (تُحسب بها التقارير)
            </label>
            {error ? <div className="error-banner span-2">{error}</div> : null}
          </div>
        ) : null}
      </Modal>

      {rateFor ? (
        <RateModal currency={rateFor} onClose={() => setRateFor(null)} onSaved={() => { setRateFor(null); list.reload(); toast.success('تمت إضافة سعر الصرف'); }} />
      ) : null}
    </Card>
  );
}

function RateModal({ currency, onClose, onSaved }: { currency: CurrencyDto; onClose: () => void; onSaved: () => void }): React.JSX.Element {
  const rates = useFetch(async () => (await api.get<{ items: ExchangeRateDto[] }>(`/api/currencies/${currency.id}/rates`)).items, [currency.id]);
  const [rate, setRate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      // "0.5" meaning 1 unit of this currency = 0.5 base units → 500000 micro
      const normalized = rate.trim().replace(/,/g, '');
      if (!/^\d+(\.\d{1,6})?$/.test(normalized)) throw new Error('أدخل سعر الصرف بصيغة رقمية (حتى 6 منازل)');
      const [whole, frac = ''] = normalized.split('.');
      const micro = `${whole}${frac.padEnd(6, '0')}`.replace(/^0+(?=\d)/, '');
      await api.post(`/api/currencies/${currency.id}/rates`, { rateMicro: micro });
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
      title={`سعر صرف ${currency.code}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>إلغاء</Button>
          <Button loading={busy} onClick={submit} disabled={!rate.trim()}>حفظ سعر الصرف</Button>
        </>
      }
    >
      <p className="muted">قيمة الوحدة الواحدة من {currency.code} مقابل عملة الأساس. مثال: 0.5 يعني أن 1 {currency.code} = 0.5 من عملة الأساس.</p>
      <Field label="سعر الصرف" required>
        <Input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" placeholder="0.500000" />
      </Field>
      {error ? <div className="error-banner">{error}</div> : null}
      <h4>السجل</h4>
      <ErrorBanner message={rates.error} onRetry={rates.reload} />
      <Table
        loading={rates.loading}
        rows={rates.data ?? []}
        rowKey={(r) => r.id}
        empty="لا يوجد سجل أسعار بعد"
        columns={[
          { key: 'rate', header: 'السعر', render: (r) => <span dir="ltr">{microRateToDisplay(r.rateMicro)}</span> },
          { key: 'from', header: 'من', render: (r) => formatDateTime(r.effectiveFrom) },
          { key: 'to', header: 'إلى', render: (r) => (r.effectiveTo ? formatDateTime(r.effectiveTo) : <Badge tone="success">ساري</Badge>) },
        ]}
      />
    </Modal>
  );
}

function Taxes(): React.JSX.Element {
  const toast = useToast();
  const list = useFetch(async () => (await api.get<{ items: TaxRateDto[] }>('/api/taxes')).items);
  const [form, setForm] = useState<null | { id: string | null; name: string; percent: string; isActive: boolean }>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const rateBp = Math.round(Number(form.percent) * 100);
      if (!Number.isFinite(rateBp) || rateBp < 0 || rateBp > 10000) throw new Error('النسبة بين 0 و 100');
      const payload = { name: form.name.trim(), rateBp, isActive: form.isActive };
      if (form.id) await api.patch(`/api/taxes/${form.id}`, payload);
      else await api.post('/api/taxes', payload);
      toast.success('تم حفظ الضريبة');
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
      title="الضرائب"
      actions={<Button onClick={() => setForm({ id: null, name: '', percent: '5', isActive: true })}>ضريبة جديدة</Button>}
    >
      <ErrorBanner message={list.error} onRetry={list.reload} />
      <Table
        loading={list.loading}
        rows={list.data ?? []}
        rowKey={(t) => t.id}
        empty="لا توجد نسب ضريبة"
        columns={[
          { key: 'name', header: 'الاسم', render: (t) => <strong>{t.name}</strong> },
          { key: 'rate', header: 'النسبة', render: (t) => bpToPercent(t.rateBp) },
          { key: 'status', header: 'الحالة', render: (t) => (t.isActive ? <Badge tone="success">مفعّلة</Badge> : <Badge tone="danger">معطّلة</Badge>) },
          {
            key: 'actions',
            header: '',
            render: (t) => (
              <Button small variant="subtle" onClick={() => setForm({ id: t.id, name: t.name, percent: String(t.rateBp / 100), isActive: t.isActive })}>
                تعديل
              </Button>
            ),
          },
        ]}
      />
      <Modal
        open={Boolean(form)}
        title={form?.id ? 'تعديل ضريبة' : 'ضريبة جديدة'}
        onClose={() => setForm(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>إلغاء</Button>
            <Button loading={busy} onClick={save} disabled={!form?.name.trim()}>حفظ</Button>
          </>
        }
      >
        {form ? (
          <div className="form-grid">
            <Field label="الاسم" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="النسبة %" required>
              <Input value={form.percent} onChange={(e) => setForm({ ...form, percent: e.target.value })} inputMode="decimal" />
            </Field>
            <label className="checkbox">
              <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
              مفعّلة
            </label>
            {error ? <div className="error-banner span-2">{error}</div> : null}
          </div>
        ) : null}
      </Modal>
    </Card>
  );
}
