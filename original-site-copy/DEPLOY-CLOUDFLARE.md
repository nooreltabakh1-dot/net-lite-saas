# نشر Net Lite على Cloudflare Workers

دليل نشر التطبيق على الـ Worker الموجود باسم **`net-lite-saas`**. أوامر النشر تُنفَّذ من **جذر** مستودع `net-lite-saas` (workspace npm).

## البنية

| العنصر | القيمة |
|--------|--------|
| Worker | `net-lite-saas` — إعداد الجذر [`wrangler.toml`](../wrangler.toml) |
| مصدر التطبيق | `original-site-copy/` (TanStack Start + Vite) |
| مخرجات البناء | `original-site-copy/dist/client` و `original-site-copy/dist/server` |
| إعداد النشر المُولَّد | `original-site-copy/dist/server/wrangler.json` |
| قاعدة البيانات | Supabase — مشروع `net-lite-main` (`jinagoojhznhrnsxexvb`)، المنطقة `eu-central-1` |
| Cron | `0 6 * * *` UTC (08:00 القاهرة) — تذكيرات اشتراك |

بيانات التطبيق (عملاء، فواتير، حسابات) في Supabase وليس في D1. لا تضع مفتاح **service role** في متغيرات `VITE_*` أو في Git.

## المتغيرات العامة (Vars)

مضبوطة في `wrangler.toml` ومُدمجة في البناء:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`

## أسرار Worker (Secrets)

أضفها من Cloudflare Dashboard → Worker `net-lite-saas` → Settings → Variables and Secrets. **لا تلصق القيم في Git أو المحادثات.**

### مطلوبة للتشغيل الأساسي

| السر | الاستخدام |
|------|-----------|
| `SUPABASE_SERVICE_ROLE_KEY` | عمليات الخادم (ويبهوك، مساعد، إدارة تجاوز RLS) |

### المساعد الذكي (Gemini لكل تاجر)

| السر | الاستخدام |
|------|-----------|
| `ASSISTANT_KEY_ENCRYPTION_SECRET` | **مطلوب** لتشفير مفتاح Gemini لكل مالك نشاط (≥ 32 بايت عشوائي). بدونها لا يُحفظ المفتاح الشخصي. لا يُستخدم `GOOGLE_API_KEY` كبديل للتجار. |

### واتساب — Omdaa

| السر / المتغير | الاستخدام |
|----------------|-----------|
| `OMDAA_API_KEY` | إنشاء الجلسات، إرسال الرسائل، تسجيل الويبهوك |
| `OMDAA_WEBHOOK_URL` | عنوان HTTPS عام، مثال: `https://<دومينك>/api/webhooks/omdaa` |
| `OMDAA_WEBHOOK_SECRET` | **Secret** — HMAC مع Omdaa ([التوثيق](https://omdaa.net/en/docs/webhooks)) |

عند طلب QR من **الإعدادات → ربط واتساب**، التطبيق يستدعي Omdaa لتسجيل الويبهوك (أولًا `POST /api/v1/webhooks` لكل `sessionId`، ثم fallback `POST /webhooks/set`). أحداث مدعومة: `message.incoming` / `message.received` وحالة الجلسة.

**اختبار من Omdaa:**

```bash
curl -s -H "Authorization: Bearer $OMDAA_API_KEY" \
  https://omdaa.com/api/v1/webhooks/test
```

**تحقق توقيع الويبهوك:** `X-Webhook-Signature: sha256=<hmac>` على جسم JSON الخام؛ اختياريًا `X-Webhook-Timestamp`.

### إشعارات الويب (Web Push)

| الاسم | النوع | الاستخدام |
|-------|--------|-----------|
| `VAPID_PUBLIC_KEY` | Var | يُعاد للمتصفح عند الاشتراك |
| `VAPID_PRIVATE_KEY` | Secret | توقيع الإشعارات |
| `VAPID_SUBJECT` | Var | مثل `mailto:admin@example.com` |

أنشئ زوج مفاتيح VAPID واحد واستخدم النصفين معًا.

### Cron (إن وُجدت مهام Lovable المجدولة)

| السر | الاستخدام |
|------|-----------|
| `LOVABLE_CRON_SECRET` | مصادقة طلبات cron الواردة |
| `LOVABLE_CRON_SECRET_PREVIOUS` | تدوير اختياري |

## البناء والنشر

```bash
# من جذر net-lite-saas
npm install
npm run build
npm run deploy
```

`npm run deploy` = `npm run build` ثم:

`wrangler deploy --config original-site-copy/dist/server/wrangler.json`

### تحقق بعد البناء

يجب أن يوجد:

- `original-site-copy/dist/server/wrangler.json`
- `original-site-copy/dist/server/` (حزمة Worker)
- `original-site-copy/dist/client/` (أصول ثابتة)

```bash
npm exec -- wrangler deploy --dry-run --config original-site-copy/dist/server/wrangler.json
```

### معاينة محلية (بعد build)

```bash
npm exec -- wrangler dev --local --config original-site-copy/dist/server/wrangler.json --ip 127.0.0.1 --port 4173
```

لتجربة الويبهوك محليًا مع توقيع HMAC، أنشئ ملف `original-site-copy/.dev.vars` (غير مُتتبّع في Git):

```env
OMDAA_WEBHOOK_SECRET=your-local-test-secret
SUPABASE_SERVICE_ROLE_KEY=...
```

## قائمة تحقق قبل تفعيل الدومين الحي

- [ ] تسجيل الدخول ومسارات `_authenticated`
- [ ] عملاء، باقات، فواتير، تجديدات
- [ ] مساعد ذكي + حفظ مفتاح Gemini
- [ ] واتساب: QR، إرسال، ويبهوك `POST /api/webhooks/omdaa` (401/503 بدون توقيع؛ GET → 405)
- [ ] تفعيل «الرد التلقائي» للتاجر + رسالة واردة اختبار
- [ ] إشعارات push (إن مُفعّلة)

## CI

GitHub Actions (`.github/workflows/build.yml`): `npm test` → `npm run build` → `wrangler deploy --dry-run` → smoke على `/` و `/auth` وويبهوك Omdaa.

## مراجع

- [README الجذر](../README.md)
- [README التطبيق](./README.md)
- [Omdaa Webhooks](https://omdaa.net/en/docs/webhooks)