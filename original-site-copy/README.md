# Net Lite — التطبيق

واجهة وتشغيل خادم **Net Lite** (TanStack Start + Vite). المستودع الجذر [`net-lite-saas`](../README.md) يضم workspace النشر و `wrangler.toml`.

## التقنيات

- React 19, TanStack Router / Start, TanStack Query
- Supabase (Auth, Postgres, RLS, Edge Functions)
- Tailwind CSS 4, Radix UI
- Cloudflare Workers (نشر الإنتاج)
- Omdaa — واتساب للأعمال (إرسال + ويبهوك وارد)
- Gemini — مساعد ذكي وردود واتساب الآلية (مفتاح مشفّر لكل تاجر)

## التشغيل المحلي

من **جذر** المستودع:

```bash
npm install
npm run dev
```

أو من هذا المجلد:

```bash
npm run dev
npm run build
npm run test
npm run lint
npm run format
```

المتصفح الافتراضي لـ Vite (غالبًا `http://localhost:5173`). لاختبار مسار الـ Worker بعد البناء:

```bash
npm run build
npm exec -- wrangler dev --local --config dist/server/wrangler.json
```

## بنية `src/` (مختصرة)

| المسار | الغرض |
|--------|--------|
| `routes/` | صفحات TanStack Router (بما فيها `_authenticated/` و `api/webhooks/omdaa-v2`) |
| `components/` | واجهة المستخدم (تطبيق + shadcn/ui) |
| `lib/` | قواعد العمل (`rules.ts`)، واتساب، مساعد، `omdaa-webhook.server.ts` |
| `integrations/supabase/` | عميل المتصفح/الخادم وأنواع DB |

ملفات مولّدة: `routeTree.gen.ts` — لا تُعدَّل يدويًا.

## مسارات API مهمة

| المسار | الوصف |
|--------|--------|
| `POST /api/webhooks/omdaa-v2` | ويبهوك Omdaa — رسائل واردة وحالة الجلسة |
| `POST /api/public/assistant/chat` | نقطة مساعد عامة (محمية بالإعداد) |

## واتساب و Omdaa

1. ضبط `OMDAA_API_KEY` و `OMDAA_WEBHOOK_URL` (ينتهي بـ `/api/webhooks/omdaa-v2`) و `OMDAA_WEBHOOK_SECRET` على Worker (انظر [DEPLOY-CLOUDFLARE.md](./DEPLOY-CLOUDFLARE.md)).
2. التاجر: **الإعدادات → ربط واتساب** — مسح QR (يُنشئ جلسة ويسجّل الويبهوك عند Omdaa).
3. اختياري: تفعيل **الرد التلقائي بالذكاء الاصطناعي** ومفتاح Gemini في إعدادات المساعد.

توثيق Omdaa: [omdaa.net/docs/webhooks](https://omdaa.net/en/docs/webhooks)

## الاختبارات

```bash
npm run test
```

تشمل قواعد الفواتير/التجديد، عقود المساعد، التوجيه، و**تحقق توقيع ويبهوك Omdaa** (`lib/omdaa-webhook.server.test.ts`).

## Lovable

المشروع قد يكون متصلاً بـ [Lovable](https://lovable.dev). قواعد الأتمتة والقيود (قاعدة البيانات، الملفات المولّدة، الأسرار) في [`AGENTS.md`](./AGENTS.md).

## نشر الإنتاج

من جذر المستودع:

```bash
npm run deploy
```

التفاصيل الكاملة: [DEPLOY-CLOUDFLARE.md](./DEPLOY-CLOUDFLARE.md)