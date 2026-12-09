# Net Lite SaaS

منصة عربية متعددة التجار لإدارة مقدمي خدمات الإنترنت.

## الحالة الحالية
النسخة الحالية تأسيسية: واجهة دخول، جلسات موقعة، مدير منصة أولي، إدارة التجار، ولوحة تاجر لإدارة العملاء والباقات. لم تُختبر بعد على بيئة إنتاج أو أحمال حقيقية.

## المتطلبات
- Node.js 22 أو أحدث
- حساب Cloudflare مع Workers وD1
- GitHub repository متصل

## إعداد Cloudflare
1. أنشئ قاعدة D1 باسم `net-lite-saas`.
2. انسخ معرّف قاعدة البيانات إلى `database_id` في `wrangler.toml`.
3. أنشئ Worker secrets باسم `SESSION_SECRET` و`BOOTSTRAP_SECRET`. يجب أن تكون القيم عشوائية قوية، ويفضل ألا تقل عن 32 حرفًا.
4. نفّذ ترحيل قاعدة البيانات: `npx wrangler d1 migrations apply net-lite-saas --remote`.
5. اضبط GitHub Actions secrets: `CLOUDFLARE_API_TOKEN` و`CLOUDFLARE_ACCOUNT_ID`.
6. بعد ضبط الأسرار، ادفع التغييرات إلى فرع `main` أو شغّل workflow يدويًا.

## إنشاء مدير المنصة الأول
بعد النشر والترحيل، أرسل طلب POST إلى `/api/setup/bootstrap` مرة واحدة فقط، مع JSON:
```json
{
  "bootstrapSecret": "YOUR_BOOTSTRAP_SECRET",
  "fullName": "Platform Admin",
  "email": "admin@example.com",
  "password": "Use-A-Long-Random-Password"
}
```
بعد إنشاء المدير الأول، أزل `BOOTSTRAP_SECRET` من إعدادات Worker فورًا. لا تضع الأسرار في GitHub أو في ملفات الواجهة.

## مسارات API الحالية
- `GET /api/health`
- `POST /api/setup/bootstrap` (مرة واحدة)
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `GET|POST /api/admin/tenants` (مدير المنصة فقط)
- `GET /api/dashboard`
- `GET|POST /api/customers`
- `GET|POST /api/plans`

## ملاحظات أمان قبل الإنتاج
- أضف Cloudflare Turnstile أو rate limiting لمحاولات الدخول والتهيئة.
- أضف استعادة كلمة المرور، MFA، وإدارة جلسات قابلة للإلغاء.
- راجع كل صلاحيات الأدوار وسجل التدقيق.
- نفّذ اختبارات عزل بين التجار واختبارات اختراق واختبارات حمل.
- لا تستخدم بيانات عملاء حقيقية قبل إتمام المراجعة الأمنية.
- تكامل واتساب والذكاء الاصطناعي غير منفذ حتى الآن.
