# Net Lite SaaS

منصة **Net Lite** متعددة المستأجرين: اشتراكات، فواتير، عملاء، واتساب (Omdaa)، ومساعد ذكي. الواجهة مبنية بـ **React 19** و **TanStack Start**، والبيانات والمصادقة عبر **Supabase**، والتشغيل على **Cloudflare Workers**.

## هيكل المستودع

| المسار | الوصف |
|--------|--------|
| [`original-site-copy/`](./original-site-copy/) | التطبيق الكامل (المصدر الذي يُبنى ويُنشر) |
| [`original-site-copy/src/`](./original-site-copy/src/) | الصفحات، المكوّنات، ومنطق العمل |
| [`original-site-copy/src/integrations/supabase/`](./original-site-copy/src/integrations/supabase/) | عميل Supabase وأنواع قاعدة البيانات |
| [`original-site-copy/supabase/`](./original-site-copy/supabase/) | ترحيلات SQL و Edge Functions (يُدار مخطط DB عبر Lovable عند الربط — راجع `AGENTS.md`) |
| [`wrangler.toml`](./wrangler.toml) | اسم الـ Worker `net-lite-saas` ومتغيرات Supabase العامة |
| [`.github/workflows/build.yml`](./.github/workflows/build.yml) | CI: اختبارات، بناء، تحقق Wrangler، و smoke للويبهوك |

مخرجات البناء: `original-site-copy/dist/` (ملف النشر: `original-site-copy/dist/server/wrangler.json`).

## المتطلبات

- **Node.js 22** (مطابق لـ CI)
- **npm** (يُفضّل 11+)
- حساب **Cloudflare** لنشر الـ Worker
- مشروع **Supabase** مربوط بالتطبيق

## التثبيت والأوامر (من جذر المستودع)

```bash
npm install
npm run dev          # Vite dev — التطبيق في original-site-copy
npm run build        # بناء إنتاج
npm run typecheck    # فحص TypeScript (مجلد التطبيق)
npm run deploy       # build ثم wrangler deploy
```

أوامر داخل workspace التطبيق:

```bash
npm --workspace original-site-copy run test        # Vitest
npm --workspace original-site-copy run lint
npm --workspace original-site-copy run format
```

## النشر والأسرار

راجع التفاصيل في [`original-site-copy/DEPLOY-CLOUDFLARE.md`](./original-site-copy/DEPLOY-CLOUDFLARE.md).

**متغيرات عامة (مثال في `wrangler.toml`):** `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`

**أسرار Worker (لا تُرفع إلى Git):**

- `SUPABASE_SERVICE_ROLE_KEY`
- `ASSISTANT_KEY_ENCRYPTION_SECRET` — تشفير مفاتيح Gemini لكل تاجر
- `OMDAA_API_KEY` — إرسال واتساب
- `OMDAA_WEBHOOK_URL` — عنوان عام لـ `https://<دومين>/api/webhooks/omdaa-v2`
- `OMDAA_WEBHOOK_SECRET` — توقيع HMAC للويبهوك ([توثيق Omdaa](https://omdaa.net/en/docs/webhooks))
- `VAPID_*` — إشعارات الويب (اختياري)

**Cron:** كل 5 دقائق (`wrangler.toml`) لإعادة محاولات Push واستعادة أحداث Omdaa العالقة، مع المهام اليومية عند 06:00 UTC.

## ويبهوك Omdaa (ردود واتساب الواردة)

- **المسار:** `POST /api/webhooks/omdaa-v2`
- **التحقق:** `X-Webhook-Signature: sha256=<hmac>` على جسم JSON الخام
- **التسجيل:** عند طلب QR واتساب من الإعدادات، التطبيق يسجّل ويبهوك الحساب عبر `POST /api/v1/webhooks/set`؛ ويظهر تحذير واضح إذا فشل التسجيل
- **الرد الآلي:** يحتاج تفعيل «الرد التلقائي بالذكاء الاصطناعي» + مفتاح Gemini للتاجر + اشتراك منصة نشط

اختبار من Omdaa: `GET https://omdaa.com/api/v1/webhooks/test` مع `Authorization: Bearer <OMDAA_API_KEY>`.

## مبادئ التطوير

- التعديل على التطبيق في `original-site-copy/`؛ الجذر workspace للنشر و Wrangler فقط.
- قواعد العمل الخالصة في `original-site-copy/src/lib/rules.ts` مع اختبارات.
- متعدد المستأجرين: `tenant_id` + RLS؛ إدخال تجار جدد بدعوة مالك المنصة.
- المشروع مربوط أحيانًا بـ [Lovable](https://lovable.dev): راجع [`original-site-copy/AGENTS.md`](./original-site-copy/AGENTS.md) قبل تعديل الترحيلات أو الملفات المولّدة.

## وثائق إضافية

- [`original-site-copy/README.md`](./original-site-copy/README.md) — نظرة على التطبيق والمسارات المهمة
- [`original-site-copy/roadmap.md`](./original-site-copy/roadmap.md) — خارطة طريق الميزات