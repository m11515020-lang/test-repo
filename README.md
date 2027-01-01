# ISP-in-a-Box

تطبيق سطح مكتب (Windows 10/11 64-bit) لإدارة شركات ومزودي خدمات الإنترنت — يعمل دون إنترنت، ببيانات محلية على الجهاز.

- **الواجهة:** Electron + React 19 + TypeScript، عربية RTL.
- **الخدمة:** Node.js/TypeScript محلية على `127.0.0.1` فقط، محمية برمز جلسة، مع WebSocket.
- **البيانات:** SQLite (وضع WAL) + Prisma + هجرات.
- **الأمان:** `contextIsolation=true`، `nodeIntegration=false`، Argon2، سجل تدقيق غير قابل للتعديل من الواجهة.

## التثبيت على ويندوز (المستخدم النهائي)

1. نزّل المثبت من صفحة الإصدارات: <https://github.com/m11515020-lang/test-repo/releases>
   (`ISP-in-a-Box-<version>-x64-setup.exe`، أو النسخة المحمولة `…-portable.exe`).
2. الملفات غير موقّعة رقمياً: اضغط **More info → Run anyway** عند تحذير SmartScreen.
3. أول تشغيل: شاشة إعداد أول (شركة + مدير نظام + كلمة مرور + عملة أساس) — تعمل مرة واحدة ثم تُقفل.
4. البيانات في `%APPDATA%\ISP-in-a-Box\data\isp.db`، وإلغاء التثبيت لا يمسحها.

التفاصيل والتحذيرات: [docs/RELEASE-NOTES-windows.md](docs/RELEASE-NOTES-windows.md).

## بناء المثبت

على Windows (أو عبر سير العمل `.github/workflows/build-windows.yml`):

```bash
npm ci
npm run prisma:generate     # يولّد عميل Prisma (مرة واحدة بعد التثبيت)
npm run dist:win            # build + icon + runtime + electron-builder → release/*.exe
```

سير العمل يبني المثبت على `windows-latest`، ثم **يشغّل الخدمة المغلّفة فعلياً** من
`release/win-unpacked/resources/service` على قاعدة بيانات جديدة ويتحقق من ٢٠ فحصاً
(إعداد أول → دخول → باقة → سعر → فاتورة → لوحة تحكم) قبل نشر الملفات في Releases.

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
npm test          # نواة + خدمة (41 اختباراً، لا يحتاج تشغيل الخدمة)
npm run test:ui   # واجهة DOM حقيقية ضد خدمة قيد التشغيل (3 اختبارات)
node scripts/smoke-packaged-service.mjs --service build/service/index.js   # 20 فحصاً شاملاً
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
