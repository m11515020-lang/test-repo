import React, { useMemo, useState } from 'react';
import { api, ApiError } from '../lib/bridge';
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, Table, useFetch, useToast } from '../components/ui';
import { formatDateTime, formatMinor, money, toMinor } from '../lib/format';
import type { BranchDto, CurrencyDto, ItemKind, PriceDto, PricingOverviewRow } from '@shared/types';

const KIND_LABEL: Record<string, string> = {
  PACKAGE: 'باقة',
  PRODUCT: 'منتج',
  CARD_PRODUCT: 'كرت',
  SERVICE: 'خدمة',
};

interface BulkRow {
  itemId: string;
  itemName: string;
  oldAmountMinor: string;
  newAmountMinor: string;
  currencyId: string | null;
  changed: boolean;
  skipReason?: string;
}

export function PricingScreen(): React.JSX.Element {
  const toast = useToast();
  const overview = useFetch(async () => (await api.get<{ items: PricingOverviewRow[] }>('/api/pricing/overview')).items);
  const currencies = useFetch(async () => (await api.get<{ items: CurrencyDto[] }>('/api/currencies')).items);
  const branches = useFetch(async () => (await api.get<{ items: BranchDto[] }>('/api/branches')).items);

  const [editing, setEditing] = useState<PricingOverviewRow | null>(null);
  const [historyFor, setHistoryFor] = useState<PricingOverviewRow | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [search, setSearch] = useState('');

  const currencyOf = (id: string | null | undefined): CurrencyDto | undefined =>
    currencies.data?.find((c) => c.id === id);

  const rows = useMemo(() => {
    const all = overview.data ?? [];
    const q = search.trim().toLowerCase();
    return q ? all.filter((r) => r.name.toLowerCase().includes(q)) : all;
  }, [overview.data, search]);

  const missing = rows.filter((r) => !r.price).length;

  return (
    <div className="stack">
      <Card
        title="الأسعار"
        actions={
          <div className="row-gap">
            <Input placeholder="بحث بالاسم…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 220 }} />
            <Button variant="subtle" onClick={() => setBulkOpen(true)}>
              تعديل جماعي
            </Button>
            <Button variant="ghost" onClick={overview.reload}>
              تحديث
            </Button>
          </div>
        }
      >
        <p className="muted">
          السعر العام افتراضي، ويمكن تخصيصه لفرع (وأكثر تحديداً لوكيل في المراحل التالية). تغيير السعر يغلق السعر
          السابق بتاريخ سريان ويبدأ سعراً جديداً — الفواتير السابقة لا تتغير أبداً، وكل تغيير يُسجَّل في سجل التدقيق.
        </p>
        {missing > 0 ? (
          <div className="error-banner">
            {missing} صنف مفعّل بلا سعر — لن يتمكن الكاشير من بيعه حتى تحدّد سعره.
          </div>
        ) : null}
        <ErrorBanner message={overview.error} onRetry={overview.reload} />
        <Table
          loading={overview.loading}
          rows={rows}
          rowKey={(r) => `${r.itemKind}-${r.id}`}
          empty="لا توجد أصناف — أضف باقة أو منتجاً أولاً"
          columns={[
            { key: 'kind', header: 'النوع', render: (r) => <Badge tone="info">{KIND_LABEL[r.itemKind] ?? r.itemKind}</Badge> },
            { key: 'name', header: 'الصنف', render: (r) => <strong>{r.name}</strong> },
            {
              key: 'price',
              header: 'السعر الساري',
              render: (r) =>
                r.price ? (
                  <span>
                    {money(r.price.amountMinor, currencyOf(r.price.currencyId)?.code, currencyOf(r.price.currencyId)?.minorUnit ?? 2)}
                    {r.price.scope !== 'GLOBAL' ? (
                      <span className="muted small"> ({r.price.scope === 'BRANCH' ? 'فرع' : 'وكيل'})</span>
                    ) : null}
                  </span>
                ) : (
                  <Badge tone="warn">بدون سعر</Badge>
                ),
            },
            {
              key: 'from',
              header: 'ساري من',
              render: (r) => (r.price ? formatDateTime(r.price.effectiveFrom) : '—'),
            },
            {
              key: 'actions',
              header: '',
              render: (r) => (
                <div className="row-gap">
                  <Button small onClick={() => setEditing(r)}>
                    تعديل السعر
                  </Button>
                  <Button small variant="subtle" onClick={() => setHistoryFor(r)}>
                    السجل
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Card>

      {editing ? (
        <SetPriceModal
          item={editing}
          currencies={currencies.data ?? []}
          branches={branches.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            overview.reload();
            toast.success('تم تحديث السعر وتسجيله في سجل التدقيق');
          }}
        />
      ) : null}

      {historyFor ? (
        <PriceHistoryModal item={historyFor} currencies={currencies.data ?? []} onClose={() => setHistoryFor(null)} />
      ) : null}

      {bulkOpen ? (
        <BulkEditModal
          currencies={currencies.data ?? []}
          onClose={() => setBulkOpen(false)}
          onApplied={() => {
            setBulkOpen(false);
            overview.reload();
            toast.success('تم تطبيق التعديل الجماعي بعد المعاينة');
          }}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------- set price modal */

function SetPriceModal({
  item,
  currencies,
  branches,
  onClose,
  onSaved,
}: {
  item: PricingOverviewRow;
  currencies: CurrencyDto[];
  branches: BranchDto[];
  onClose: () => void;
  onSaved: () => void;
}): React.JSX.Element {
  const current = item.price;
  const currentCurrency = currencies.find((c) => c.id === current?.currencyId) ?? currencies.find((c) => c.isBase) ?? currencies[0];
  const [currencyId, setCurrencyId] = useState(currentCurrency?.id ?? '');
  const [amount, setAmount] = useState(
    current ? formatMinor(current.amountMinor, currentCurrency?.minorUnit ?? 2).replace(/,/g, '') : '',
  );
  const [scope, setScope] = useState<'GLOBAL' | 'BRANCH'>('GLOBAL');
  const [scopeId, setScopeId] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(() => new Date().toISOString().slice(0, 16));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currency = currencies.find((c) => c.id === currencyId);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const amountMinor = toMinor(amount, currency?.minorUnit ?? 2);
      await api.post('/api/pricing/set', {
        itemKind: item.itemKind,
        itemId: item.id,
        scope,
        scopeId: scope === 'GLOBAL' ? null : scopeId || null,
        currencyId,
        amountMinor,
        effectiveFrom: new Date(effectiveFrom).toISOString(),
      });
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
      title={`تعديل سعر: ${item.name}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            إلغاء
          </Button>
          <Button loading={busy} onClick={submit} disabled={!currencyId || !amount}>
            حفظ السعر
          </Button>
        </>
      }
    >
      {current ? (
        <p className="muted">
          السعر الحالي:{' '}
          <strong>
            {money(current.amountMinor, currencies.find((c) => c.id === current.currencyId)?.code, currencies.find((c) => c.id === current.currencyId)?.minorUnit ?? 2)}
          </strong>{' '}
          ساري من {formatDateTime(current.effectiveFrom)}
        </p>
      ) : (
        <p className="muted">لا يوجد سعر ساري لهذا الصنف بعد.</p>
      )}
      <div className="form-grid">
        <Field label="العملة" required>
          <select className="input" value={currencyId} onChange={(e) => setCurrencyId(e.target.value)}>
            {currencies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="السعر" required hint={`مثال: ${currency?.minorUnit === 0 ? '1500' : '15.00'}`}>
          <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </Field>
        <Field label="نطاق التطبيق">
          <select
            className="input"
            value={scope}
            onChange={(e) => setScope(e.target.value as 'GLOBAL' | 'BRANCH')}
          >
            <option value="GLOBAL">سعر عام (كل الفروع)</option>
            <option value="BRANCH">سعر خاص بفرع</option>
          </select>
        </Field>
        {scope === 'BRANCH' ? (
          <Field label="الفرع" required>
            <select className="input" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
              <option value="">— اختر الفرع —</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label="تاريخ السريان" required hint="يُغلق السعر السابق في هذه اللحظة">
          <Input type="datetime-local" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
        </Field>
        {error ? <div className="error-banner span-2">{error}</div> : null}
      </div>
    </Modal>
  );
}

/* --------------------------------------------------------- history modal */

function PriceHistoryModal({
  item,
  currencies,
  onClose,
}: {
  item: PricingOverviewRow;
  currencies: CurrencyDto[];
  onClose: () => void;
}): React.JSX.Element {
  const history = useFetch(async () => {
    const res = await api.get<{ items: PriceDto[] }>(
      `/api/pricing/history?itemKind=${item.itemKind}&itemId=${item.id}`,
    );
    return res.items;
  }, [item.id]);

  return (
    <Modal open wide title={`سجل الأسعار: ${item.name}`} onClose={onClose}>
      <p className="muted">
        السجلات لا تُعدّل ولا تُحذف. كل صف يوضح فترة سريانه، والسعر السابق مغلق بتاريخ نهايته.
      </p>
      <ErrorBanner message={history.error} onRetry={history.reload} />
      <Table
        loading={history.loading}
        rows={history.data ?? []}
        rowKey={(p) => p.id}
        empty="لا يوجد سجل بعد"
        columns={[
          {
            key: 'scope',
            header: 'النطاق',
            render: (p) => (p.scope === 'GLOBAL' ? 'عام' : p.scope === 'BRANCH' ? 'فرع' : 'وكيل'),
          },
          {
            key: 'amount',
            header: 'السعر',
            render: (p) => {
              const c = currencies.find((x) => x.id === p.currencyId);
              return money(p.amountMinor, c?.code, c?.minorUnit ?? 2);
            },
          },
          { key: 'from', header: 'من', render: (p) => formatDateTime(p.effectiveFrom) },
          {
            key: 'to',
            header: 'إلى',
            render: (p) => (p.effectiveTo ? formatDateTime(p.effectiveTo) : <Badge tone="success">ساري الآن</Badge>),
          },
        ]}
      />
    </Modal>
  );
}

/* ------------------------------------------------------------ bulk modal */

function BulkEditModal({
  currencies,
  onClose,
  onApplied,
}: {
  currencies: CurrencyDto[];
  onClose: () => void;
  onApplied: () => void;
}): React.JSX.Element {
  const [itemKind, setItemKind] = useState<ItemKind>('PACKAGE');
  const [mode, setMode] = useState<'set' | 'percent'>('percent');
  const [percent, setPercent] = useState('10');
  const [amount, setAmount] = useState('');
  const [currencyId, setCurrencyId] = useState(currencies.find((c) => c.isBase)?.id ?? currencies[0]?.id ?? '');
  const [nameContains, setNameContains] = useState('');
  const [preview, setPreview] = useState<{ rows: BulkRow[]; stateHash: string; changedCount: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currency = currencies.find((c) => c.id === currencyId);

  const buildInput = (): Record<string, unknown> => ({
    itemKind,
    scope: 'GLOBAL',
    ...(nameContains.trim() ? { nameContains: nameContains.trim() } : {}),
    mode,
    ...(mode === 'percent' ? { percentBp: Math.round(Number(percent) * 100) } : { currencyId, amountMinor: toMinor(amount, currency?.minorUnit ?? 2) }),
  });

  const doPreview = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ rows: BulkRow[]; stateHash: string; changedCount: number }>(
        '/api/pricing/bulk/preview',
        buildInput(),
      );
      setPreview(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doApply = async (): Promise<void> => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/pricing/bulk/apply', { ...buildInput(), stateHash: preview.stateHash });
      onApplied();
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
      title="تعديل جماعي للأسعار"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="subtle" loading={busy} onClick={doPreview}>
            معاينة
          </Button>
          <Button loading={busy} onClick={doApply} disabled={!preview || preview.changedCount === 0}>
            تطبيق التغييرات ({preview?.changedCount ?? 0})
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="نوع الصنف">
          <select className="input" value={itemKind} onChange={(e) => { setItemKind(e.target.value as ItemKind); setPreview(null); }}>
            {Object.entries(KIND_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="طريقة التعديل">
          <select className="input" value={mode} onChange={(e) => { setMode(e.target.value as 'set' | 'percent'); setPreview(null); }}>
            <option value="percent">نسبة مئوية على السعر الحالي</option>
            <option value="set">سعر ثابت جديد</option>
          </select>
        </Field>
        {mode === 'percent' ? (
          <Field label="النسبة %" hint="موجب للزيادة، سالب للتخفيض">
            <Input value={percent} onChange={(e) => { setPercent(e.target.value); setPreview(null); }} inputMode="decimal" />
          </Field>
        ) : (
          <>
            <Field label="العملة">
              <select className="input" value={currencyId} onChange={(e) => { setCurrencyId(e.target.value); setPreview(null); }}>
                {currencies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="السعر الجديد">
              <Input value={amount} onChange={(e) => { setAmount(e.target.value); setPreview(null); }} inputMode="decimal" />
            </Field>
          </>
        )}
        <Field label="تصفية بالاسم" hint="اختياري — اتركه فارغاً لتطبيق التعديل على كل الأصناف">
          <Input value={nameContains} onChange={(e) => { setNameContains(e.target.value); setPreview(null); }} />
        </Field>
      </div>

      {error ? <div className="error-banner">{error}</div> : null}

      {preview ? (
        <div className="stack">
          <p className="muted">
            معاينة فقط — لم يُحفظ شيء بعد. عدد التغييرات: {preview.changedCount}. التطبيق يتحقق من أن الأسعار لم تتغير
            بعد المعاينة.
          </p>
          <Table
            rows={preview.rows}
            rowKey={(r) => r.itemId}
            columns={[
              { key: 'name', header: 'الصنف', render: (r) => r.itemName },
              { key: 'old', header: 'السابق', render: (r) => formatMinor(r.oldAmountMinor, currency?.minorUnit ?? 2) },
              {
                key: 'new',
                header: 'الجديد',
                render: (r) => (r.skipReason ? <span className="muted">{r.skipReason}</span> : formatMinor(r.newAmountMinor, currency?.minorUnit ?? 2)),
              },
              {
                key: 'state',
                header: 'الحالة',
                render: (r) => (r.changed ? <Badge tone="info">سيتغير</Badge> : <Badge tone="neutral">بدون تغيير</Badge>),
              },
            ]}
          />
        </div>
      ) : null}
    </Modal>
  );
}
