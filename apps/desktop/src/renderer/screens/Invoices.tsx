import React, { useMemo, useState } from 'react';
import { api, ApiError } from '../lib/bridge';
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, Table, useFetch, useToast } from '../components/ui';
import { formatDateTime, money, toMinor } from '../lib/format';
import type { BranchDto, CurrencyDto, InvoiceDto, ItemKind, PricingOverviewRow, TaxRateDto } from '@shared/types';

const STATUS_LABEL: Record<string, { label: string; tone: 'success' | 'warn' | 'danger' | 'neutral' }> = {
  DRAFT: { label: 'مسودة', tone: 'warn' },
  PAID: { label: 'مدفوعة', tone: 'success' },
  REFUNDED: { label: 'مرتجعة', tone: 'neutral' },
  VOID: { label: 'ملغاة', tone: 'danger' },
};

const KIND_LABEL: Record<string, string> = {
  PACKAGE: 'باقة',
  PRODUCT: 'منتج',
  CARD_PRODUCT: 'كرت',
  SERVICE: 'خدمة',
};

export function InvoicesScreen(): React.JSX.Element {
  const toast = useToast();
  const [statusFilter, setStatusFilter] = useState('');
  const invoices = useFetch(async () => {
    const query = statusFilter ? `?status=${statusFilter}` : '';
    return api.get<{ items: InvoiceDto[]; total: number }>(`/api/invoices${query}`);
  }, [statusFilter]);

  const currencies = useFetch(async () => (await api.get<{ items: CurrencyDto[] }>('/api/currencies')).items);
  const branches = useFetch(async () => (await api.get<{ items: BranchDto[] }>('/api/branches')).items);
  const pricing = useFetch(async () => (await api.get<{ items: PricingOverviewRow[] }>('/api/pricing/overview')).items);
  const taxes = useFetch(async () => (await api.get<{ items: TaxRateDto[] }>('/api/taxes')).items);

  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<InvoiceDto | null>(null);

  const currencyOf = (id: string | null | undefined): CurrencyDto | undefined => currencies.data?.find((c) => c.id === id);

  const setStatus = async (invoice: InvoiceDto, status: 'PAID' | 'VOID'): Promise<void> => {
    const label = STATUS_LABEL[status]?.label ?? status;
    if (!window.confirm(`سيتم تغيير حالة الفاتورة ${invoice.number} إلى «${label}». الفاتورة لا تُحذف أبداً. متابعة؟`)) return;
    try {
      await api.post(`/api/invoices/${invoice.id}/status`, { status });
      toast.success(`تم تحديث حالة الفاتورة إلى «${label}»`);
      invoices.reload();
      setViewing(null);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : (err as Error).message);
    }
  };

  return (
    <div className="stack">
      <Card
        title="الفواتير"
        actions={
          <div className="row-gap">
            <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ width: 160 }}>
              <option value="">كل الحالات</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
            <Button onClick={() => setCreating(true)} disabled={(pricing.data ?? []).length === 0}>
              فاتورة جديدة
            </Button>
          </div>
        }
      >
        {(pricing.data ?? []).length === 0 ? (
          <p className="muted">أضف باقة أو منتجاً أولاً لتصدر فاتورة.</p>
        ) : null}
        <ErrorBanner message={invoices.error} onRetry={invoices.reload} />
        <Table
          loading={invoices.loading}
          rows={invoices.data?.items ?? []}
          rowKey={(i) => i.id}
          empty="لا توجد فواتير بعد"
          columns={[
            { key: 'number', header: 'الرقم', render: (i) => <strong dir="ltr">{i.number}</strong> },
            {
              key: 'branch',
              header: 'الفرع',
              render: (i) => branches.data?.find((b) => b.id === i.branchId)?.name ?? 'الشركة',
            },
            {
              key: 'total',
              header: 'الإجمالي',
              render: (i) => {
                const c = currencyOf(i.currencyId);
                return money(i.totalMinor, c?.code, c?.minorUnit ?? 2);
              },
            },
            {
              key: 'status',
              header: 'الحالة',
              render: (i) => {
                const s = STATUS_LABEL[i.status] ?? { label: i.status, tone: 'neutral' as const };
                return <Badge tone={s.tone}>{s.label}</Badge>;
              },
            },
            { key: 'date', header: 'التاريخ', render: (i) => formatDateTime(i.createdAt) },
            {
              key: 'actions',
              header: '',
              render: (i) => (
                <div className="row-gap">
                  <Button small variant="subtle" onClick={() => setViewing(i)}>
                    عرض
                  </Button>
                  {i.status === 'DRAFT' ? (
                    <Button small onClick={() => setStatus(i, 'PAID')}>
                      تحصيل
                    </Button>
                  ) : null}
                  {i.status !== 'VOID' ? (
                    <Button small variant="danger" onClick={() => setStatus(i, 'VOID')}>
                      إلغاء
                    </Button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      </Card>

      {creating ? (
        <CreateInvoiceModal
          currencies={currencies.data ?? []}
          branches={branches.data ?? []}
          pricing={pricing.data ?? []}
          taxes={taxes.data ?? []}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            invoices.reload();
            toast.success('تم إصدار الفاتورة');
          }}
        />
      ) : null}

      {viewing ? (
        <Modal open wide title={`فاتورة ${viewing.number}`} onClose={() => setViewing(null)}>
          <div className="invoice-head">
            <div>
              <div className="muted small">التاريخ</div>
              <div>{formatDateTime(viewing.createdAt)}</div>
            </div>
            <div>
              <div className="muted small">العملة وسعر الصرف وقت الإصدار</div>
              <div>
                {currencyOf(viewing.currencyId)?.code ?? '—'} — {viewing.exchangeRateMicro} × 10⁻⁶
              </div>
            </div>
            <div>
              <div className="muted small">الحالة</div>
              <Badge tone={(STATUS_LABEL[viewing.status] ?? { tone: 'neutral' as const }).tone}>
                {(STATUS_LABEL[viewing.status] ?? { label: viewing.status }).label}
              </Badge>
            </div>
          </div>
          <Table
            rows={viewing.lines}
            rowKey={(l) => l.id}
            columns={[
              { key: 'kind', header: 'النوع', render: (l) => KIND_LABEL[l.itemKind] ?? l.itemKind },
              { key: 'name', header: 'الصنف', render: (l) => l.itemName },
              { key: 'qty', header: 'الكمية', render: (l) => String(l.qty) },
              {
                key: 'unit',
                header: 'سعر الوحدة (وقت الإصدار)',
                render: (l) => {
                  const c = currencyOf(l.currencyId);
                  return money(l.amountMinor, c?.code, c?.minorUnit ?? 2);
                },
              },
              {
                key: 'original',
                header: 'السعر الأصلي',
                render: (l) =>
                  l.originalAmountMinor
                    ? money(l.originalAmountMinor, currencyOf(l.originalCurrencyId)?.code, currencyOf(l.originalCurrencyId)?.minorUnit ?? 2)
                    : '—',
              },
            ]}
          />
          <div className="totals">
            <div>
              <span>المجموع</span>
              <strong>{money(viewing.subtotalMinor, currencyOf(viewing.currencyId)?.code, currencyOf(viewing.currencyId)?.minorUnit ?? 2)}</strong>
            </div>
            <div>
              <span>الضريبة</span>
              <strong>{money(viewing.taxMinor, currencyOf(viewing.currencyId)?.code, currencyOf(viewing.currencyId)?.minorUnit ?? 2)}</strong>
            </div>
            <div>
              <span>الخصم</span>
              <strong>{money(viewing.discountMinor, currencyOf(viewing.currencyId)?.code, currencyOf(viewing.currencyId)?.minorUnit ?? 2)}</strong>
            </div>
            <div className="totals-grand">
              <span>الإجمالي</span>
              <strong>{money(viewing.totalMinor, currencyOf(viewing.currencyId)?.code, currencyOf(viewing.currencyId)?.minorUnit ?? 2)}</strong>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function CreateInvoiceModal({
  currencies,
  branches,
  pricing,
  taxes,
  onClose,
  onCreated,
}: {
  currencies: CurrencyDto[];
  branches: BranchDto[];
  pricing: PricingOverviewRow[];
  taxes: TaxRateDto[];
  onClose: () => void;
  onCreated: () => void;
}): React.JSX.Element {
  const baseCurrency = currencies.find((c) => c.isBase) ?? currencies[0];
  const [currencyId, setCurrencyId] = useState(baseCurrency?.id ?? '');
  const [branchId, setBranchId] = useState('');
  const [taxRateId, setTaxRateId] = useState('');
  const [discount, setDiscount] = useState('');
  const [status, setStatus] = useState<'PAID' | 'DRAFT'>('PAID');
  const [lines, setLines] = useState<Array<{ itemKind: ItemKind; itemId: string; qty: number }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currency = currencies.find((c) => c.id === currencyId);
  const sellable = useMemo(() => pricing.filter((p) => p.price), [pricing]);

  const addLine = (): void => {
    const first = sellable[0];
    if (!first) return;
    setLines([...lines, { itemKind: first.itemKind, itemId: first.id, qty: 1 }]);
  };

  const estimate = useMemo(() => {
    let subtotal = 0n;
    for (const line of lines) {
      const item = pricing.find((p) => p.id === line.itemId);
      if (!item?.price) continue;
      // Display-only estimate in the price currency; the service recomputes with
      // the exact snapshot rules (conversion, rounding) on submit.
      subtotal += BigInt(item.price.amountMinor) * BigInt(line.qty);
    }
    return subtotal.toString();
  }, [lines, pricing]);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/invoices', {
        currencyId,
        branchId: branchId || null,
        lines,
        taxRateId: taxRateId || null,
        discountMinor: discount ? toMinor(discount, currency?.minorUnit ?? 2) : undefined,
        status,
      });
      onCreated();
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
      title="فاتورة جديدة"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            إلغاء
          </Button>
          <Button loading={busy} onClick={submit} disabled={lines.length === 0 || !currencyId}>
            إصدار الفاتورة
          </Button>
        </>
      }
    >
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
        <Field label="الفرع">
          <select className="input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">— الشركة —</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="الضريبة">
          <select className="input" value={taxRateId} onChange={(e) => setTaxRateId(e.target.value)}>
            <option value="">بدون ضريبة</option>
            {taxes.filter((t) => t.isActive).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({(t.rateBp / 100).toFixed(2)}%)
              </option>
            ))}
          </select>
        </Field>
        <Field label="الخصم" hint="مبلغ ثابت بعملة الفاتورة">
          <Input value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" />
        </Field>
        <Field label="الحالة">
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value as 'PAID' | 'DRAFT')}>
            <option value="PAID">مدفوعة</option>
            <option value="DRAFT">مسودة</option>
          </select>
        </Field>
      </div>

      <div className="lines-editor">
        <div className="row-between">
          <h4>بنود الفاتورة</h4>
          <Button small variant="subtle" onClick={addLine} disabled={sellable.length === 0}>
            إضافة بند
          </Button>
        </div>
        {sellable.length === 0 ? (
          <p className="muted">لا توجد أصناف مسعّرة. حدّد الأسعار أولاً.</p>
        ) : null}
        {lines.map((line, index) => (
          <div className="line-row" key={index}>
            <select
              className="input"
              value={line.itemId}
              onChange={(e) => {
                const item = pricing.find((p) => p.id === e.target.value)!;
                const next = [...lines];
                next[index] = { ...line, itemId: item.id, itemKind: item.itemKind };
                setLines(next);
              }}
            >
              {sellable.map((p) => (
                <option key={p.id} value={p.id}>
                  {KIND_LABEL[p.itemKind]} — {p.name}
                </option>
              ))}
            </select>
            <Input
              type="number"
              min={1}
              value={line.qty}
              onChange={(e) => {
                const next = [...lines];
                next[index] = { ...line, qty: Math.max(1, Number(e.target.value) || 1) };
                setLines(next);
              }}
              style={{ width: 90 }}
            />
            <Button small variant="ghost" onClick={() => setLines(lines.filter((_, i) => i !== index))}>
              حذف
            </Button>
          </div>
        ))}
        {lines.length > 0 ? (
          <p className="muted">
            إجمالي تقديري بأسعار الباقات الحالية: {money(estimate, currency?.code, currency?.minorUnit ?? 2)} — الخدمة
            تعيد الحساب بدقة عند الإصدار (تحويل العملة والضريبة والخصم).
          </p>
        ) : null}
      </div>

      {error ? <div className="error-banner">{error}</div> : null}
    </Modal>
  );
}
