import React, { useState } from 'react';
import { api } from '../lib/bridge';
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, Table, useFetch } from '../components/ui';
import { formatDateTime } from '../lib/format';
import type { AuditLogDto, UserDto } from '@shared/types';

const ACTION_LABEL: Record<string, string> = {
  PRICE_SET: 'تغيير سعر',
  PRICE_BULK_APPLY: 'تعديل جماعي للأسعار',
  INVOICE_CREATE: 'إنشاء فاتورة',
  INVOICE_VOID: 'إلغاء فاتورة',
  INVOICE_STATUS_CHANGE: 'تغيير حالة فاتورة',
  LOGIN_SUCCESS: 'دخول ناجح',
  LOGIN_FAILED: 'محاولة دخول فاشلة',
  LOGIN_LOCKED: 'قفل حساب',
  LOGOUT: 'خروج',
  PASSWORD_CHANGE: 'تغيير كلمة المرور',
  USER_CREATE: 'إنشاء مستخدم',
  USER_UPDATE: 'تعديل مستخدم',
  USER_PASSWORD_RESET: 'إعادة تعيين كلمة مرور',
  USER_UNLOCK: 'فتح قفل مستخدم',
  BRANCH_CREATE: 'إنشاء فرع',
  BRANCH_UPDATE: 'تعديل فرع',
  CURRENCY_CREATE: 'إضافة عملة',
  CURRENCY_UPDATE: 'تعديل عملة',
  EXCHANGE_RATE_ADD: 'إضافة سعر صرف',
  TAX_CREATE: 'إضافة ضريبة',
  TAX_UPDATE: 'تعديل ضريبة',
  PACKAGE_CREATE: 'إنشاء باقة',
  PACKAGE_UPDATE: 'تعديل باقة',
  PRODUCT_CREATE: 'إنشاء منتج',
  PRODUCT_UPDATE: 'تعديل منتج',
  CARD_PRODUCT_CREATE: 'إنشاء منتج كروت',
  CARD_PRODUCT_UPDATE: 'تعديل منتج كروت',
  SERVICE_ITEM_CREATE: 'إنشاء بند خدمة',
  SERVICE_ITEM_UPDATE: 'تعديل بند خدمة',
  ROLE_CREATE: 'إنشاء دور',
  ROLE_UPDATE: 'تعديل دور',
  COMPANY_CREATE: 'إعداد الشركة',
  COMPANY_UPDATE: 'تعديل بيانات الشركة',
};

export function AuditScreen(): React.JSX.Element {
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AuditLogDto | null>(null);

  const users = useFetch(async () => (await api.get<{ items: UserDto[] }>('/api/users')).items);
  const audit = useFetch(async () => {
    const params = new URLSearchParams({ page: String(page), pageSize: '50' });
    if (action) params.set('action', action);
    if (entityType) params.set('entityType', entityType);
    return api.get<{ items: AuditLogDto[]; total: number; page: number; pageSize: number }>(`/api/audit?${params}`);
  }, [action, entityType, page]);

  const userLabel = (id: string | null): string =>
    id ? (users.data?.find((u) => u.id === id)?.username ?? id.slice(0, 8)) : 'النظام';

  const totalPages = audit.data ? Math.max(1, Math.ceil(audit.data.total / audit.data.pageSize)) : 1;

  return (
    <div className="stack">
      <Card
        title="سجل التدقيق"
        actions={
          <div className="row-gap">
            <select className="input" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} style={{ width: 190 }}>
              <option value="">كل الإجراءات</option>
              {Object.entries(ACTION_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select className="input" value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }} style={{ width: 150 }}>
              <option value="">كل الأنواع</option>
              {['Price', 'Invoice', 'Branch', 'User', 'Role', 'Currency', 'ExchangeRate', 'Package', 'Product', 'CardProduct', 'ServiceItem', 'TaxRate', 'Company', 'Session'].map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
        }
      >
        <p className="muted">
          السجل للقراءة فقط: لا توجد واجهة أو مسار لتعديل أو حذف أي سجل تدقيق. كل صف يحفظ من نفّذ، ومتى، والقيمة قبل
          وبعد.
        </p>
        <ErrorBanner message={audit.error} onRetry={audit.reload} />
        <Table
          loading={audit.loading}
          rows={audit.data?.items ?? []}
          rowKey={(a) => a.id}
          empty="لا توجد سجلات"
          columns={[
            { key: 'when', header: 'التاريخ', render: (a) => formatDateTime(a.createdAt) },
            { key: 'action', header: 'الإجراء', render: (a) => <Badge tone="info">{ACTION_LABEL[a.action] ?? a.action}</Badge> },
            { key: 'entity', header: 'النوع', render: (a) => a.entityType },
            { key: 'user', header: 'المستخدم', render: (a) => <span dir="ltr">{userLabel(a.userId)}</span> },
            {
              key: 'details',
              header: '',
              render: (a) => (
                <Button small variant="subtle" onClick={() => setSelected(a)}>
                  التفاصيل
                </Button>
              ),
            },
          ]}
        />
        <div className="pager">
          <Button small variant="subtle" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            السابق
          </Button>
          <span className="muted">
            صفحة {page} من {totalPages} — {audit.data?.total ?? 0} سجل
          </span>
          <Button small variant="subtle" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            التالي
          </Button>
        </div>
      </Card>

      {selected ? (
        <Modal open wide title={`تفاصيل السجل: ${ACTION_LABEL[selected.action] ?? selected.action}`} onClose={() => setSelected(null)}>
          <div className="form-grid">
            <Field label="المستخدم">
              <div dir="ltr">{userLabel(selected.userId)}</div>
            </Field>
            <Field label="التاريخ">
              <div>{formatDateTime(selected.createdAt)}</div>
            </Field>
            <Field label="العنصر">
              <div dir="ltr" className="small">{selected.entityType} / {selected.entityId ?? '—'}</div>
            </Field>
            <Field label="IP">
              <div dir="ltr">{selected.ip ?? '—'}</div>
            </Field>
          </div>
          <div className="json-grid">
            <div>
              <h4>قبل</h4>
              <pre>{selected.before ? JSON.stringify(selected.before, null, 2) : '—'}</pre>
            </div>
            <div>
              <h4>بعد</h4>
              <pre>{selected.after ? JSON.stringify(selected.after, null, 2) : '—'}</pre>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
