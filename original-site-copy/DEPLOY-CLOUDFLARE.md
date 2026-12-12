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
| Cron | `*/15 * * * *` UTC — إعادة محاولات Push كل 15 دقيقة، مع التذكيرات والتنظيف اليومي عند 06:00 UTC (08:00 شتاءً و09:00 صيفًا بتوقيت القاهرة) |

بيانات التطبيق (عملاء، فواتير، حسابات) في Supabase وليس في D1. لا تضع مفتاح **service role** في متغيرات `VITE_*` أو في Git.

## المتغيرات العامة (Vars)

مضبوطة في `wrangler.toml` ومُدمجة في البناء:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`

## إعدادات Supabase Edge Functions منفصلة عن أسرار Cloudflare

الدوال `approve-tenant-application` و`delete-tenant-account` و`register-application-push` تعملان داخل Supabase Edge Runtime، ولا تقرآن أسرار Cloudflare Worker. تأكد من ضبط إعدادات المشروع المستهدف `jinagoojhznhrnsxexvb` في Supabase Dashboard → Edge Functions → Secrets، وفق أسماء المتغيرات التي يقرأها الكود:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEYS` بصيغة JSON تحتوي المفتاح الافتراضي `default`، أو متغير التوافق القديم `SUPABASE_ANON_KEY`.
- `SUPABASE_SECRET_KEYS` بصيغة JSON تحتوي المفتاح الافتراضي `default`، أو متغير التوافق القديم `SUPABASE_SERVICE_ROLE_KEY`.

لا تضع أي قيمة سرية في Git أو في ملف إعدادات عام، ولا تنسخ أسرار مشروع آخر. يجب أن تشير هذه القيم إلى مشروع النسخة نفسه. لا نملك من فحص المستودع وحده دليلًا على أن الأسرار الحالية مضبوطة في لوحة Supabase؛ يلزم التحقق منها هناك دون كشف قيمها.

متغير `LOVABLE_DB_MIGRATION_URL` الموجود في `drizzle.config.ts` مخصص فقط عند تشغيل Drizzle Kit يدويًا/في CI، وليس مطلوبًا لتشغيل Worker أو ترحيلات Supabase الحالية؛ لا تضفه إلى أسرار Worker. أما `LOVABLE_CRON_SECRET` و`LOVABLE_CRON_SECRET_PREVIOUS` في `cron-auth.ts` فالمساعد غير مستخدم في مسارات التطبيق، ولا يلزم ضبطهما للـCron Trigger الحالي.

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

### المهام المجدولة على Cloudflare

Cloudflare Cron Trigger يعمل كل 15 دقيقة (`*/15 * * * *`) لإعادة محاولات إشعارات Push المهمة فقط. المهام اليومية (تذكيرات الاشتراك وتنظيف اشتراكات طلبات الانضمام المنتهية) تظل عند `06:00 UTC`؛ أي 08:00 صباحًا بتوقيت القاهرة خلال التوقيت الشتوي و09:00 صباحًا خلال التوقيت الصيفي. الجدولة ثابتة على UTC ولا تتغير تلقائيًا مع التوقيت المحلي. لا تستقبل هذه المهمة طلب HTTP واردًا، ولذلك لا تحتاج إلى `LOVABLE_CRON_SECRET`. ملف `cron-auth.ts` مساعد توافق مولّد لكنه غير مستخدم في مسارات التطبيق الحالية؛ لا تضف أسراره لمجرد وجود الملف.
### سياسة إعادة محاولة إشعارات Push

- يُعاد استخدام سجل `user_notifications` نفسه، مع قائمة معرّفات الأجهزة التي أكدت الاستلام داخل `payload`; لا تُحفظ endpoint URLs أو مفاتيح الأجهزة في payload.
- إعادة المحاولة تقتصر على الإشعارات المهمة التي يسمح بها `push-policy.ts`; الأنشطة الروتينية تظل داخل التطبيق فقط.
- لكل إشعار خمس محاولات كحد أقصى إجمالًا خلال نافذة 24 ساعة، مع تأخير تصاعدي بعد المحاولات: 15 دقيقة، ساعة، 4 ساعات، ثم 12 ساعة. بعد المحاولة الخامسة يتوقف الإرسال التلقائي.
- عامل Cloudflare يعالج حتى 25 إشعارًا في كل تشغيل، وبالتوازي المحدود إلى خمسة إشعارات؛ ويستمر في التشغيل كل 15 دقيقة.
- يُسجل موعد أولي للمحاولة عند حفظ الإشعار حتى يمكن استعادته إذا توقف العامل قبل أول حجز. وعند توقفه بعد الحجز، يتيح انتهاء مهلة الحجز (5 دقائق) استعادته تلقائيًا. إذا لم توجد أجهزة فعالة أو عطّل المستخدم الفئة، تتوقف إعادة المحاولة؛ ونقص مفاتيح VAPID يؤجلها ساعة.
- أضيفت حقول صغيرة إلى `user_notifications` وفهرس جزئي لحالة إعادة المحاولة، ودالة حجز ذرية بصلاحية `service_role` فقط. الترحيلات `20261212180000_bounded_push_delivery_retries.sql` و`20261212181000_recover_crashed_push_delivery_claims.sql` و`20261212182000_include_deferred_first_push_attempts.sql` و`20261212183000_clarify_push_completion_timestamp.sql` مطبّقة على قاعدة الاختبار المعزولة فقط، ولم يُطبّقا على قاعدة الإنتاج.
- لا يمكن جعل إرسال Push الخارجي ومعاملة قاعدة البيانات عملية ذرية واحدة؛ إذا قبل مزود Push الإرسال ثم انقطع الاتصال قبل حفظ نجاح الجهاز، قد تحدث إعادة إرسال نادرة لنفس الجهاز. يستخدم الإشعار نفس tag لتقليل التكرار المرئي.

### حدود النسخ الاحتياطي والاستيراد الحالية

- تنزيل التاجر الحالي من الإعدادات يُنشئ تقرير PDF للطباعة عن العملاء والخطوط والفواتير والباقات وخطوط العائلة. هذا التقرير ليس ملف استعادة آليًا، ولا يحتوي ملفات صور الفواتير في Storage أو إعدادات النشاط والتكاملات.
- استيراد JSON/CSV الحالي مخصص لبيانات قديمة ويظهر لمالك المنصة فقط؛ دالة `import_backup` تتحقق من `is_owner()` وتستهدف مساحة مالك المنصة، بينما `import_backup_internal` لا ينفذها إلا `service_role`. لا يُعد هذا مسار استعادة ذاتية لنسخة تاجر إلى مساحة تاجر.
- فحص دوال الاستيراد على قاعدة الاختبار أكد أن `anon` لا يستطيع تنفيذ أي منهما، و`authenticated` لا يستطيع تنفيذ الدالة الداخلية، والدالة العامة لا تقبل إلا مالك المنصة.
- إذا كان المطلوب لاحقًا نسخًا احتياطيًا كاملًا قابلًا للاستعادة لكل تاجر، فهذا تطوير منفصل يحتاج صيغة export/import معزولة لكل tenant تشمل Storage وتتحقق من الحجم والتوافق؛ لم أغيّر السلوك الحالي أو أفتح استيراد التجار تلقائيًا.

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

## بوابة أمان قاعدة البيانات قبل الدمج والنشر — 12 ديسمبر 2026

قاعدة البيانات التي يشير إليها إعداد هذا المستودع هي مشروع Supabase `net-lite-main` بالمرجع `jinagoojhznhrnsxexvb`. المشروع موجود وحالته `ACTIVE_HEALTHY`؛ لا تنشئ مشروعًا بديلًا لمجرد أن ملفات الترحيلات غير متطابقة.

آخر فحص قراءة فقط بتاريخ 12 ديسمبر 2026 أظهر:
- 36 جدولًا في مخطط `public`، وجميعها مفعّل عليها RLS.
- 95 إصدار ترحيل مسجلًا في قاعدة البيانات.
- 90 ملف ترحيل محليًا في المستودع: 82 إصدارًا مشتركًا بين الملفات والقاعدة، و13 إصدارًا تاريخيًا موجودًا في سجل القاعدة دون ملف محلي، و8 ملفات محلية غير مسجلة بعد في قاعدة الإنتاج: `20261210062000_remove_assistant_activity_history.sql` (no-op عمدًا لحماية سجل المساعد القديم)، و`20261212170000_resumable_tenant_account_deletion.sql`، و`20261212171000_recover_tenant_account_deletion_from_shell.sql`، و`20261212172000_serialize_writes_during_tenant_deletion.sql`، و`20261212180000_bounded_push_delivery_retries.sql`، و`20261212181000_recover_crashed_push_delivery_claims.sql`، و`20261212182000_include_deferred_first_push_attempts.sql`، و`20261212183000_clarify_push_completion_timestamp.sql` (ترحيلات الحذف المرحلي وإعادة محاولات Push وتوضيح اكتمال المعالجة؛ طُبقت على قاعدة الاختبار المعزولة فقط). صلاحية مالك المنصة لتحديث حالة بلاغ الدعم موجودة بالفعل في الترحيلين `20261210190000_owner_support_report_status_updates.sql` و`20261211170000_harden_merchant_issue_report_privileges.sql`؛ لا حاجة إلى ترحيل إضافي مكرر.

تم فحص سجل GitHub للملفات التاريخية الثلاثة عشر بالمسارات والأسماء الدقيقة، ولم يُعثر على commits سابقة تحتويها؛ كما أن قائمة ترحيلات فرع `main` الحالية لا تتضمنها. لذلك لا يوجد مصدر SQL موثوق لاستعادتها من المستودع، ويجب إبقاؤها كإصدارات legacy مسجلة في قاعدة البيانات دون إنشاء ملفات تخمينية لها. هذه حالة اختلاف تاريخي محدد في سجل الترحيلات، وليست غيابًا لقاعدة البيانات. لا تنفذ أيًا من الأوامر التالية لتجاوز الاختلاف: `supabase db push` أو `supabase db reset --linked` أو `supabase migration repair`. لا تنشئ ملفات SQL فارغة أو تخمينية لتعويض الترحيلات التاريخية.

### إعدادات Auth والتنبيهات الأمنية الحالية

فحص Supabase read-only بتاريخ 12 ديسمبر 2026 على مشروع `net-lite-main` أظهر تحذيرًا واحدًا على مستوى Auth: **Leaked Password Protection Disabled**. هذا إعداد مشروع Auth وليس ترحيل SQL، لذلك لا تحاول تغييره عبر migration أو SQL. راجعه من Supabase Dashboard → Authentication → Settings، وفعّله إذا كان متاحًا ضمن خطة المشروع الحالية. لا ترفع الخطة أو تنشئ تكلفة لهذا الغرض دون موافقة صريحة. كما ظهرت 10 تحذيرات lint لدوال `SECURITY DEFINER`؛ تمت مراجعة الدوال وصلاحياتها في نطاق المشروع، ولا تُلغَ صلاحياتها جماعيًا لمجرد إسكات التحذير.

### خطوات الإغلاق المطلوبة

1. استخراج schema-only dump موثوق من مشروع `net-lite-main` نفسه، دون بيانات صفوف أو أسرار، مع حفظه خارج Git إلى أن تتم مراجعته.
2. مطابقة الـdump مع الجرد الحالي بدقة: 82 ملف ترحيل محليًا له إصدار مسجل في القاعدة، و13 إصدارًا تاريخيًا مسجلًا بلا ملف SQL محلي، وملف محلي واحد غير مسجل بعد (ترحيل no-op لحماية سجل المساعد). صلاحيات دعم المالك موجودة في الترحيلات المسجلة بالفعل. لا تستخدم أرقامًا أقدم من هذا الجرد، ولا تنشئ ملفات بديلة تخمينية للـ13 إصدارًا.
3. قاعدة الاختبار الحالية مبنية من مخطط القاعدة الحالي (current-state baseline)، وليست قاعدة فارغة؛ لذلك لا تُعِد تشغيل جميع ملفات الترحيل الـ82 فوقها، لأنها مطبقة بالفعل في حالة المخطط المنسوخة وقد تسبب تعارضات. اختبر فقط أي ترحيلات جديدة ثبت أنها غير مطبقة بعد، أو أنشئ بيئة replay فارغة منفصلة إذا توفرت ملفات التاريخ الـ13 المفقودة ومصدر موثوق لباقي تاريخ التأسيس. اختبر RLS وGRANT/REVOKE وtriggers والقيود وسلوك المالك والتاجر دون بيانات حقيقية.
4. بعد نجاح الاختبارات ومراجعة خطة التنفيذ، اعتماد خطة تطبيق محددة على قاعدة النسخة الحالية. لا تُطبّق الترحيلات تلقائيًا أثناء الدمج أو نشر Worker.
5. تأكيد أن متغيرات Cloudflare السرية تخص بيئة النسخة المستنسخة، وعدم نقل أو تدوير أسرار المشروع الأصلي.

حتى اكتمال هذه الخطوات، يظل بناء Worker واختباره محليًا دليلًا على سلامة البناء فقط، وليس تصريحًا بدمج تغييرات قاعدة البيانات أو نشرها إنتاجيًا.
