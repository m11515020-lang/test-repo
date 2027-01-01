# ISP-in-a-Box

تطبيق سطح مكتب (Windows 10/11 64-bit) لإدارة شركات ومزودي خدمات الإنترنت — يعمل دون إنترنت، ببيانات محلية على الجهاز.

- **الواجهة:** Electron + React 19 + TypeScript، عربية RTL.
- **الخدمة:** Node.js/TypeScript محلية على `127.0.0.1` فقط، محمية برمز جلسة، مع WebSocket.
- **البيانات:** SQLite (وضع WAL) + Prisma + هجرات.
- **الأمان:** `contextIsolation=true`، `nodeIntegration=false`، Argon2، سجل تدقيق غير قابل للتعديل من الواجهة.

## التشغيل السريع (تطوير)

```bash
npm install
npm run build
npm run db:seed          # admin / Admin@123 — يجب تغييرها عند أول دخول
npm run dev:service      # يطبع: ISP_SERVICE_LISTENING <port>
npm run dev:desktop      # يشغّل Electron + Vite
```

معاينة الواجهة في المتصفح (بدون Electron)، بعد تشغيل الخدمة على المنفذ 8787:

```bash
cd apps/desktop && npx vite --host 0.0.0.0 --port 5173
```

## الاختبارات

```bash
npm test          # نواة + خدمة (37 اختباراً، لا يحتاج تشغيل الخدمة)
npm run test:ui   # واجهة DOM حقيقية ضد خدمة قيد التشغيل (2 اختباران)
```

معيار قبول المرحلة 1 (تغيير السعر لا يغيّر الفواتير السابقة) مُثبت في:
`packages/core/test/phase1.acceptance.test.ts` و`apps/service/test/api.test.ts`.

## البنية

```
apps/service     خدمة Fastify المحلية (REST + WebSocket)
apps/desktop     شل Electron + واجهة React
packages/shared  العقود والمخططات (Zod) والصلاحيات
packages/db      مخطط Prisma + الهجرات + مشغّل الهجرات + البذرة
packages/core    منطق الأعمال (مستقل عن الواجهة)
```

الحالة والخطة والقرارات في [PROGRESS.md](PROGRESS.md).
