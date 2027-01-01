import React from 'react';
import { api } from '../lib/bridge';
import { Card, ErrorBanner, Spinner, useFetch } from '../components/ui';
import { money } from '../lib/format';
import type { DashboardSummary } from '@shared/types';

export function DashboardScreen({ onNavigate }: { onNavigate: (screen: string) => void }): React.JSX.Element {
  const { data, loading, error, reload } = useFetch(async () => {
    const res = await api.get<{ item: DashboardSummary }>('/api/dashboard');
    return res.item;
  });

  if (loading) return <Spinner />;
  if (error) return <ErrorBanner message={error} onRetry={reload} />;
  if (!data) return <ErrorBanner message="لا توجد بيانات" onRetry={reload} />;

  const base = data.baseCurrency;

  return (
    <div className="stack">
      <div className="stat-grid">
        <Stat label="مبيعات اليوم" value={money(data.todayTotalBaseMinor, base?.code ?? '', base?.minorUnit ?? 2)} tone="accent" />
        <Stat label="فواتير اليوم" value={String(data.todayInvoices)} />
        <Stat label="إجمالي الفواتير" value={String(data.invoices)} />
        <Stat label="تغييرات الأسعار المسجلة" value={String(data.priceChanges)} />
        <Stat label="الفروع" value={String(data.branches)} onClick={() => onNavigate('branches')} />
        <Stat label="الباقات" value={String(data.packages)} onClick={() => onNavigate('catalog')} />
        <Stat label="المستخدمون" value={String(data.users)} onClick={() => onNavigate('users')} />
      </div>

      {!data.baseCurrency ? (
        <Card title="تنبيه إعداد">
          <p>
            لم يتم تعيين عملة أساس بعد. أضف عملة وفعّل خيار «عملة أساس» من شاشة{' '}
            <button className="link" onClick={() => onNavigate('money')}>
              العملات والضرائب
            </button>{' '}
            قبل إصدار الفواتير.
          </p>
        </Card>
      ) : null}

      <Card
        title={`أصناف بلا سعر (${data.missingPrices.length})`}
        actions={
          data.missingPrices.length > 0 ? (
            <button className="link" onClick={() => onNavigate('pricing')}>
              فتح شاشة الأسعار
            </button>
          ) : null
        }
      >
        {data.missingPrices.length === 0 ? (
          <p className="muted">كل الأصناف المفعّلة لها سعر ساري. لا يوجد ما يعطّل البيع.</p>
        ) : (
          <ul className="plain-list">
            {data.missingPrices.map((item) => (
              <li key={`${item.itemKind}-${item.itemId}`}>
                <span className="badge badge-warn">{kindLabel(item.itemKind)}</span> {item.itemName}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="ملاحظات تشغيلية">
        <ul className="plain-list">
          <li>البيانات محفوظة في قاعدة SQLite محلية بوضع WAL على هذا الجهاز.</li>
          <li>إغلاق البرنامج لا يؤثر على دخول المشتركين أو اتصال الراوتر.</li>
          <li>كل تغيير سعر أو فاتورة يُسجَّل في سجل تدقيق غير قابل للتعديل من الواجهة.</li>
        </ul>
      </Card>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
  onClick,
}: {
  label: string;
  value: string;
  tone?: 'accent';
  onClick?: () => void;
}): React.JSX.Element {
  return (
    <button
      className={`stat${tone === 'accent' ? ' stat-accent' : ''}${onClick ? ' stat-clickable' : ''}`}
      onClick={onClick}
      type="button"
      disabled={!onClick}
    >
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </button>
  );
}

function kindLabel(kind: string): string {
  switch (kind) {
    case 'PACKAGE':
      return 'باقة';
    case 'PRODUCT':
      return 'منتج';
    case 'CARD_PRODUCT':
      return 'كرت';
    case 'SERVICE':
      return 'خدمة';
    default:
      return kind;
  }
}
