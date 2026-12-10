# Net Lite

النسخة الحالية من Net Lite مبنية على React وTanStack Start وتستخدم Supabase للمصادقة والبيانات، وتُشغّل على Cloudflare Workers.

## هيكل المشروع
- `original-site-copy/`: التطبيق الفعلي الذي يتم بناؤه ونشره.
- `original-site-copy/src/`: صفحات التطبيق ومكوناته ومنطق العمل.
- `original-site-copy/src/integrations/supabase/`: اتصال Supabase وأنواع قاعدة البيانات.
- `wrangler.toml`: إعداد Cloudflare Worker وربط متغيرات Supabase العامة.

## أوامر التطوير
- `npm run dev`: تشغيل التطبيق محليًا.
- `npm run build`: بناء التطبيق.
- `npm run typecheck`: فحص TypeScript.
- `npm run deploy`: بناء التطبيق ثم نشر Worker (بعد إعداد صلاحيات Cloudflare اللازمة).

## مبدأ التطوير
كل التعديلات الخاصة بالتطوير تتم على هذه النسخة. قاعدة البيانات الحالية في Supabase هي مصدر البيانات الفعلي. يجب تنفيذ أي تغيير في مخطط قاعدة البيانات عبر ترحيل موثق، مع الحفاظ على بيانات المالك الحالية واختبار سياسات RLS قبل النشر.
