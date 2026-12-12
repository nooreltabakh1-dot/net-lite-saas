import { z } from 'zod';
import type { OwnerContext } from './auth.server';
import { assertAssistantOwner } from './auth.server';
import { customerFilterSchema, recordSchema, operationSchema, whatsappSchema, deduplicateRecipients, missingCustomerCreationFields, type ActionPreview, type Operation } from './contracts';
import { normalizeEgyptPhone, isOverdue, todayCairo, money } from '@/lib/rules';
import { bookingMessage, paymentMessage } from '@/lib/messages';
import type { CustomerWithLines, InvoiceWithRefs } from '@/lib/data';
import type { Json } from '@/integrations/supabase/types';

function checked<T>(result:{data:T;error:{message:string}|null}):NonNullable<T> { if(result.error) throw new Error(result.error.message);if(result.data===null||result.data===undefined)throw new Error("السجل غير موجود");return result.data; }
function json(value:unknown):NonNullable<Json> { const result:Json=JSON.parse(JSON.stringify(value));if(result===null)throw new Error('بيانات العملية غير صالحة');return result; }
async function allRows<T>(page:(from:number,to:number)=>PromiseLike<{data:T[]|null;error:{message:string}|null}>):Promise<T[]> { const out:T[]=[]; for(let from=0;;from+=500){const rows=checked(await page(from,from+499))||[];out.push(...rows);if(rows.length<500)return out;} }
export async function matchingCustomers(context:OwnerContext, input:unknown) {
  const f=customerFilterSchema.parse(input);
  let customers=await allRows<CustomerWithLines>((from,to)=>context.supabase.from('customers').select('*,subscriptions!subscriptions_tenant_customer_fkey(*)').order('id').range(from,to));
  if(f.status&&f.status!=='all') customers=customers.filter(c=>c.status===f.status);
  if(f.search){const q=f.search.toLowerCase().trim();const digits=q.replace(/[^\d]/g,'');customers=customers.filter(c=>c.name.toLowerCase().includes(q)||[c.whatsapp_number,c.renewal_number,...c.subscriptions.flatMap(s=>[s.activation_number,s.line_number,s.family_number,s.imei])].some(n=>n.includes(q)||(digits.length>=3&&normalizeEgyptPhone(n).includes(digits))));}
  if(f.audience==='renewals'){const date=f.date||todayCairo();const day=Number(date.slice(8,10));customers=customers.filter(c=>c.status==='active'&&c.subscriptions.some(s=>s.status==='active'&&s.renewal_day===day&&(!s.activation_date||s.activation_date<=date)));}
  if(f.audience==='unpaid'||f.audience==='overdue'){
    const invoices=await allRows((from,to)=>context.supabase.from('invoices').select('customer_id,status,due_date,billing_period,payment_deadline_at').eq('status','pending').order('id').range(from,to));
    const ids=new Set(invoices.filter(i=>f.audience!=='overdue'||isOverdue(i)).map(i=>i.customer_id));customers=customers.filter(c=>c.status!=='archived'&&ids.has(c.id));
  }
  return customers;
}
const labels:Record<string,string>={create_customer:'إضافة عميل',update_customer:'تعديل بيانات عميل',archive_customer:'أرشفة عميل',restore_customer:'استعادة عميل',delete_customer:'حذف عميل نهائيًا وفواتيره واشتراكاته',change_package:'تغيير باقة اشتراك',create_invoice:'إنشاء فاتورة',mark_paid:'تأكيد سداد فاتورة',delete_invoice:'حذف فاتورة نهائيًا',update_package:'تعديل باقة وتحديث الاشتراكات المرتبطة',generate_invoices:'إصدار فواتير دورة',send_whatsapp:'إرسال رسائل واتساب'};
const fieldLabels:Record<string,string>={name:'الاسم',whatsapp_number:'رقم واتساب',renewal_number:'رقم التجديد',notes:'الملاحظات',status:'الحالة',package_id:'معرّف الباقة',renewal_day:'موعد التجديد',activation_number:'رقم التفعيل',family_number:'رقم المجموعة العائلية / Emerald',amount:'المبلغ',price:'السعر',size_gb:'الجيجابايت',due_date:'موعد الفاتورة',billing_period:'دورة التجديد',payment_notes:'ملاحظات الدفع',transfer_from:'رقم التحويل'};
export async function prepareOperation(context:OwnerContext, threadId:string, input:unknown):Promise<ActionPreview> {
  const p=operationSchema.parse(input);let detail='';const payload:Record<string,unknown>={...p};
  if(p.kind==='create_customer'){
    if(!p.name)throw new Error('اسم العميل مطلوب');
    const missing=missingCustomerCreationFields(p);
    if(missing.length){
      const labels:Record<string,string>={package_id:'اختر الباقة قبل إضافة العميل',activation_number:'رقم التفعيل مطلوب قبل إضافة العميل',family_number:'رقم المجموعة العائلية / Emerald مطلوب قبل إضافة العميل',renewal_day:'حدد موعد التجديد يوم 1 أو 15'};
      throw new Error(labels[missing[0]]||'بيانات الخط والباقة مطلوبة قبل إضافة العميل');
    }
    if(p.package_id){const pkg=checked(await context.supabase.from('packages').select('*').eq('id',p.package_id).single());detail=`${pkg.name} · ${pkg.size_gb} جيجا · ${money(pkg.price)}\n`;}
  }else if(['update_customer','archive_customer','restore_customer','delete_customer'].includes(p.kind)){
    if(!p.id)throw new Error('حدد العميل أولًا');const c=checked(await context.supabase.from('customers').select('id,name,status,updated_at').eq('id',p.id).single());payload['expected_updated_at']=c.updated_at;detail=`العميل: ${c.name}\nالحالة الحالية: ${c.status}\n`;
    if(p.kind==='delete_customer'){const count=await context.supabase.from('invoices').select('id',{count:'exact',head:true}).eq('customer_id',p.id);if(count.error)throw new Error(count.error.message);detail+=`سيتم حذف العميل وكل اشتراكاته و${count.count||0} فاتورة مرتبطة، بما فيها سجل السداد.\n`;}
    if(p.kind==='update_customer'&&![p.name,p.whatsapp_number,p.renewal_number,p.notes].some(v=>v!==undefined))throw new Error('حدد البيانات المطلوب تعديلها');
  }else if(p.kind==='change_package'){
    if(!p.id||!p.package_id)throw new Error('حدد الاشتراك والباقة الجديدة');const s=checked(await context.supabase.from('subscriptions').select('*,customers:customers!subscriptions_tenant_customer_fkey(name)').eq('id',p.id).single());const pkg=checked(await context.supabase.from('packages').select('*').eq('id',p.package_id).eq('is_active',true).single());payload['expected_updated_at']=s.updated_at;detail=`${s.customers?.name||''}\nالباقة الحالية: ${s.package_name} · ${money(s.price)}\nالباقة الجديدة: ${pkg.name} · ${pkg.size_gb} جيجا · ${money(pkg.price)}\n`;
  }else if(p.kind==='create_invoice'){
    if(!p.customer_id||p.amount===undefined||!p.due_date)throw new Error('حدد العميل والمبلغ والتاريخ');const c=checked(await context.supabase.from('customers').select('name').eq('id',p.customer_id).single());detail=`العميل: ${c.name}\n`;
    if(p.subscription_id){checked(await context.supabase.from('subscriptions').select('id').eq('id',p.subscription_id).eq('customer_id',p.customer_id).single());}
  }else if(['mark_paid','delete_invoice'].includes(p.kind)){
    if(!p.id)throw new Error('حدد الفاتورة');const i=checked(await context.supabase.from('invoices').select('*,customers:customers!invoices_tenant_customer_fkey(name)').eq('id',p.id).single());payload['expected_updated_at']=i.updated_at;detail=`العميل: ${i.customers?.name||''}\nالفاتورة: ${i.invoice_number}\nالمبلغ: ${money(i.amount)}\nالحالة الحالية: ${i.status}\n`;
  }else if(p.kind==='update_package'){
    if(!p.id)throw new Error('حدد الباقة');if(p.price===undefined&&p.size_gb===undefined&&!p.name)throw new Error('حدد التعديل المطلوب');const pkg=checked(await context.supabase.from('packages').select('*').eq('id',p.id).single());payload['expected_updated_at']=pkg.updated_at;const count=await context.supabase.from('subscriptions').select('id',{count:'exact',head:true}).eq('package_id',p.id);if(count.error)throw new Error(count.error.message);detail=`الباقة: ${pkg.name}\nالسعر الحالي: ${money(pkg.price)}\nالتعديل يسري على ${count.count||0} اشتراك، والفواتير المعلقة المؤهلة وفق النظام الحالي.\n`;
  }else if(p.kind==='generate_invoices'&&!p.billing_period)throw new Error('حدد دورة يوم 1 أو 15');
  const allowed:Record<Operation['kind'],string[]>={create_customer:['name','whatsapp_number','renewal_number','notes','status','package_id','renewal_day','activation_number','family_number'],update_customer:['id','name','whatsapp_number','renewal_number','notes'],archive_customer:['id'],restore_customer:['id'],delete_customer:['id'],change_package:['id','package_id'],create_invoice:['customer_id','subscription_id','amount','due_date','billing_period','payment_notes'],mark_paid:['id','payment_notes','transfer_from'],delete_invoice:['id'],update_package:['id','price','size_gb','name'],generate_invoices:['billing_period']};
  for(const key of Object.keys(p))if(key!=='kind'&&!allowed[p.kind].includes(key))throw new Error(`الحقل ${key} غير مسموح في هذه العملية`);
  detail+=Object.entries(p).filter(([k])=>fieldLabels[k]).map(([k,v])=>`${fieldLabels[k]}: ${v}`).join('\n');
  return persistAction(context,threadId,p.kind,payload,{title:labels[p.kind]||p.kind,detail});
}
async function persistAction(context:OwnerContext,threadId:string,kind:string,payload:unknown,preview:{title:string;detail:string;recipients?:{name:string;phone:string;text:string}[];count?:number},tenantId?:string):Promise<ActionPreview>{
  await assertAssistantOwner(context);
  const tenantResult = tenantId ? { data: tenantId, error: null } : await context.supabase.rpc('current_tenant_id');
  if (tenantResult.error || !tenantResult.data) throw new Error('تعذر تحديد مساحة النشاط الحالية');
  const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
  const r=checked(await supabaseAdmin.from('assistant_actions').insert({tenant_id:tenantResult.data,owner_id:context.userId,thread_id:threadId,kind,payload:json(payload),preview:json(preview)}).select('id,state').single());return {...preview,id:r.id,kind,state:r.state};
}
export async function prepareWhatsapp(context:OwnerContext,threadId:string,input:unknown):Promise<ActionPreview>{
  const p=whatsappSchema.parse(input);if(!p.filter&&!p.customer_ids?.length)throw new Error('حدد المستلمين أولًا');
  if(p.kind==='custom'&&!p.text)throw new Error('نص الرسالة مطلوب');
  const settings=checked(await context.supabase.from('tenant_settings').select('*').single());
  if(!settings.whatsapp_direct)throw new Error('الإرسال المباشر مغلق في إعدادات واتساب؛ لن يتم إرسال الرسائل أو فتح واتساب تلقائيًا');
  let customers=await matchingCustomers(context,p.filter||{});if(p.customer_ids){const ids=new Set(p.customer_ids);customers=customers.filter(c=>ids.has(c.id));if(customers.length!==ids.size)throw new Error('أحد العملاء المحددين غير موجود؛ جهز المستلمين مجددًا');}
  const invoices=p.kind==='payment_request'?await allRows<InvoiceWithRefs>((from,to)=>context.supabase.from('invoices').select('*,customer:customers!invoices_tenant_customer_fkey(id,name,whatsapp_number,renewal_number,status,is_vip),subscription:subscriptions!invoices_tenant_subscription_fkey(id,package_name,package_type,size_gb,renewal_day,activation_number,line_number,label,family_number)').eq('status','pending').order('id').range(from,to)):[];
  const rows=customers.map(c=>{const own=invoices.filter(i=>i.customer_id===c.id);if(p.kind==='payment_request'&&!own.length)return null;return {customer_id:c.id,customer_name:c.name,phone:normalizeEgyptPhone(c.whatsapp_number),body:p.kind==='payment_request'?paymentMessage(settings,c.name,own):p.kind==='booking'?bookingMessage(c,c.subscriptions,settings):p.text||'',kind:p.kind,invoice_ids:own.map(i=>i.id)};}).filter((r):r is NonNullable<typeof r>=>r!==null);
  const invalid=rows.filter(r=>!/^\d{10,15}$/.test(r.phone));if(invalid.length)throw new Error(`لم يتم تجهيز الإرسال: ${invalid.length} عميل بدون رقم واتساب صحيح (${invalid.map(r=>r.customer_name).slice(0,10).join('، ')})`);
  if(rows.some(r=>r.body.length>4000))throw new Error('رسالة أحد العملاء تتجاوز طول الرسالة المسموح؛ حدد فواتير أقل');
  const recipients=deduplicateRecipients(rows);if(!recipients.length)throw new Error('لا يوجد مستلمون مطابقون');
  const tenantResult = await context.supabase.rpc('current_tenant_id');
  if (tenantResult.error || !tenantResult.data) throw new Error('تعذر تحديد مساحة النشاط الحالية');
  const tenantId = tenantResult.data;
  const action=await persistAction(context,threadId,'send_whatsapp',{}, {title:'إرسال رسائل واتساب',detail:'لن تُرسل أي رسالة قبل التأكيد. النجاح هنا يعني قبول Omdaa للرسالة، وليس إثبات وصولها.',count:recipients.length,recipients:recipients.map(r=>({name:r.customer_name,phone:r.phone,text:r.body}))},tenantId);
  const {supabaseAdmin}=await import('@/integrations/supabase/client.server');const r=await supabaseAdmin.from('assistant_recipients').insert(recipients.map(row=>({...row,action_id:action.id,tenant_id:tenantId})));if(r.error){await supabaseAdmin.from('assistant_actions').update({state:'failed',error:'تعذر حفظ المستلمين'}).eq('id',action.id);throw new Error('تعذر حفظ قائمة المستلمين؛ لم يتم الإرسال');}return action;
}
export async function readRecords(context:OwnerContext,input:unknown){
  const p=recordSchema.parse(input);const sb=context.supabase;const from=p.page*50;const to=from+49;
  if(p.entity==='tenant_settings')return checked(await sb.from('tenant_settings').select('business_name,business_phone,payment_numbers,auto_generate_invoices,whatsapp_direct,whatsapp_auto_booking,whatsapp_auto_paid').single());
  let query=sb.from(p.entity).select('*',{count:'exact'});
  const columns:Record<string,string>={customers:'name',packages:'name',family_groups:'group_number',subscriptions:'activation_number',invoices:'invoice_number',whatsapp_messages:'to_number',package_history:'package_name'};
  if(p.id&&p.entity!=='invoice_skips')query=query.filter('id','eq',p.id);
  if(p.customer_id&&['subscriptions','invoices','package_history','whatsapp_messages'].includes(p.entity))query=query.filter('customer_id','eq',p.customer_id);
  if(p.status&&['customers','subscriptions','invoices','whatsapp_messages'].includes(p.entity))query=query.filter('status','eq',p.status);
  if(p.search){const col=columns[p.entity];if(!col)throw new Error('البحث النصي غير متاح لهذا القسم');query=query.ilike(col,`%${p.search.replace(/[%_]/g,'')}%`);}
  if(p.month&&p.entity==='invoices'){const start=`${p.month}-01`;const end=new Date(`${start}T00:00:00Z`);end.setUTCMonth(end.getUTCMonth()+1);query=query.gte('due_date',start).lt('due_date',end.toISOString().slice(0,10));}
  if(p.entity==='assistant_actions')query=query.filter('owner_id','eq',context.userId);
  const r=await query.order(p.entity==='invoice_skips'?'billing_period':'created_at',{ascending:false}).range(from,to);if(r.error)throw new Error(r.error.message);
  return {records:r.data,total:r.count,page:p.page,hasMore:(r.count||0)>to+1};
}
export const toolDeclarations=[
  {name:'dashboard_summary',description:'الأعداد الدقيقة للعملاء والفواتير غير المسددة والمدفوعات هذا الشهر وتاريخ القاهرة.'},
  {name:'find_customers',description:'بحث العملاء بالأسماء وكل أرقامهم؛ audience unpaid للمديونين وoverdue للمتأخرين وrenewals للمستحقين في date. يعيد معرّفات المجموعة كاملة لدعم لهم.',parametersJsonSchema:{type:'object',properties:{search:{type:'string'},status:{type:'string',enum:['active','reserved','archived','all']},audience:{type:'string',enum:['all','unpaid','overdue','renewals']},date:{type:'string'}}}},
  {name:'read_records',description:'قراءة محددة آمنة لأقسام النظام مع إجمالي دقيق وصفحات حجم 50. ليست SQL. invoices.month يرشح تاريخ الفاتورة؛ summary يعطي المدفوعات.',parametersJsonSchema:{type:'object',required:['entity'],properties:{entity:{type:'string',enum:recordSchema.shape.entity.options},id:{type:'string'},customer_id:{type:'string'},status:{type:'string'},month:{type:'string'},search:{type:'string'},page:{type:'integer'}}}},
  {name:'prepare_operation',description:'تجهيز عملية للمراجعة فقط، لا ينفذها. كل تغيير يحتاج زر تأكيد المستخدم. id معرّف العميل/الفاتورة/الاشتراك حسب kind. create_customer ينشئ محجوزًا افتراضيًا ويتطلب package_id وactivation_number وfamily_number وrenewal_day (1 أو 15). change_package يطبق السعر الفعلي للباقة.',parametersJsonSchema:{type:'object',required:['kind'],properties:Object.fromEntries(Object.entries(operationSchema.shape).map(([key])=>[key,key==='kind'?{type:'string',enum:[...operationSchema.shape.kind.options]}:key==='renewal_day'?{type:'integer',enum:[1,15]}:['amount','price','size_gb'].includes(key)?{type:'number'}:key==='status'?{type:'string',enum:['active','reserved']}:{type:'string'}]))}},
  {name:'prepare_whatsapp',description:'تجهيز قائمة ورسالة لكل عميل دون إرسال. customer_ids تأتي من نتيجة بحث فعلية؛ أو filter audience لجميع المديونين/التجديدات. payment_request يبني الفواتير الفعلية؛ booking رسالة الحجز؛ custom يحتاج text. تأكيد واحد يغطي القائمة كاملة.',parametersJsonSchema:{type:'object',required:['kind'],properties:{customer_ids:{type:'array',items:{type:'string'}},filter:{type:'object',properties:{search:{type:'string'},status:{type:'string',enum:['active','reserved','archived','all']},audience:{type:'string',enum:['all','unpaid','overdue','renewals']},date:{type:'string'}}},kind:{type:'string',enum:['payment_request','booking','custom']},text:{type:'string'}}}},
];
export const platformToolDeclarations=[
  {name:'platform_overview',description:'ملخص إدارة المنصة: أعداد التجار وحالات الحسابات وطلبات الانضمام حسب الحالة.'},
  {name:'platform_list_tenants',description:'عرض قائمة حسابات التجار مع الاسم والحالة وتاريخ الإنشاء. للقراءة فقط.'},
  {name:'platform_list_applications',description:'عرض طلبات انضمام التجار وحالاتها وبيانات التواصل اللازمة للمتابعة. للقراءة فقط.'},
];
async function runPlatformAssistantTool(context:OwnerContext,name:string):Promise<unknown>{
  const {assertPlatformOwner}=await import('./auth.server');await assertPlatformOwner(context);
  if(name==='platform_overview'){
    const [ownerTenantResult, releaseSettings]=await Promise.all([
      context.supabase.rpc('platform_owner_tenant_id'),
      (context.supabase as any).from('platform_release_settings').select('test_tenant_id,test_application_id').eq('id',true).maybeSingle()
    ]);
    if(ownerTenantResult.error||releaseSettings.error)throw new Error('تعذر تحديد حسابات المنصة المستثناة');
    const ownerTenantId=ownerTenantResult.data;
    if(typeof ownerTenantId!=='string'||!ownerTenantId.trim())throw new Error('تعذر تحديد مساحة مالك المنصة؛ أوقفنا ملخص التجار لحماية فصل حساب المالك');
    const excludedTenantIds=[...new Set([ownerTenantId,releaseSettings.data?.test_tenant_id].filter((id):id is string=>typeof id==='string'&&!!id.trim()))];
    const merchantCount=(status?:'active'|'suspended'|'trial'|'cancelled')=>{
      let query=context.supabase.from('tenants').select('id',{count:'exact',head:true});
      for(const excludedId of excludedTenantIds)query=query.neq('id',excludedId);
      if(status)query=query.eq('status',status);
      return query;
    };
    const excludedApplicationIds = [releaseSettings.data?.test_application_id].filter((id):id is string=>typeof id==='string'&&!!id.trim());
    const applicationCount = (status?:string) => {
      let query=context.supabase.from('tenant_applications').select('id',{count:'exact',head:true});
      if(status)query=query.eq('status',status);
      for(const id of excludedApplicationIds)query=query.neq('id',id);
      return query;
    };
    const [total,active,suspended,trial,cancelled,apps,pending,inviting,approved,rejected]=await Promise.all([
      merchantCount(),
      merchantCount('active'),
      merchantCount('suspended'),
      merchantCount('trial'),
      merchantCount('cancelled'),
      applicationCount(),
      applicationCount('pending'),
      applicationCount('inviting'),
      applicationCount('approved'),
      applicationCount('rejected')
    ]);
    for(const result of [total,active,suspended,trial,cancelled,apps,pending,inviting,approved,rejected])if(result.error)throw new Error('تعذر قراءة ملخص المنصة');
    return {tenants:{total:total.count||0,active:active.count||0,suspended:suspended.count||0,trial:trial.count||0,cancelled:cancelled.count||0},applications:{total:apps.count||0,pending:pending.count||0,inviting:inviting.count||0,approved:approved.count||0,rejected:rejected.count||0}};
  }
  if(name==='platform_list_tenants'){
    const [ownerTenantResult, releaseSettings]=await Promise.all([
      context.supabase.rpc('platform_owner_tenant_id'),
      (context.supabase as any).from('platform_release_settings').select('test_tenant_id').eq('id',true).maybeSingle()
    ]);
    if(ownerTenantResult.error||releaseSettings.error||typeof ownerTenantResult.data!=='string'||!ownerTenantResult.data.trim())throw new Error('تعذر تحديد حسابات المنصة المستثناة؛ أوقفنا قائمة التجار لحماية فصل الحسابات');
    const excludedTenantIds=[...new Set([ownerTenantResult.data,releaseSettings.data?.test_tenant_id].filter((id):id is string=>typeof id==='string'&&!!id.trim()))];
    let query=context.supabase.from('tenants').select('name,slug,status,created_at').order('created_at',{ascending:false});
    for(const excludedId of excludedTenantIds)query=query.neq('id',excludedId);
    const r=await query.limit(100);
    if(r.error)throw new Error('تعذر قراءة حسابات التجار');return {total:r.data.length,tenants:r.data};
  }
  if(name==='platform_list_applications'){
    const settings=await (context.supabase as any).from('platform_release_settings').select('test_application_id').eq('id',true).maybeSingle();
    if(settings.error)throw new Error('تعذر تحديد طلب حساب الاختبار المستثنى');
    let query=context.supabase.from('tenant_applications').select('business_name,contact_name,email,phone,status,created_at,reviewed_at').order('created_at',{ascending:false});
    if(typeof settings.data?.test_application_id==='string')query=query.neq('id',settings.data.test_application_id);
    const r=await query.limit(100);
    if(r.error)throw new Error('تعذر قراءة طلبات الانضمام');return {total:r.data.length,applications:r.data};
  }
  throw new Error('الأداة غير متاحة لمساعد المنصة');
}
export const toolTitles:Record<string,string>={platform_overview:'ملخص إدارة المنصة',platform_list_tenants:'قائمة حسابات التجار',platform_list_applications:'طلبات انضمام التجار',dashboard_summary:'ملخص NET LITE',find_customers:'البحث عن العملاء',read_records:'قراءة بيانات النظام',prepare_operation:'تجهيز عملية للمراجعة',prepare_whatsapp:'تجهيز رسائل واتساب'};
export async function runAssistantTool(context:OwnerContext,threadId:string,name:string,args:unknown):Promise<unknown>{
  if(context.scope==='platform')return runPlatformAssistantTool(context,name);
  await assertAssistantOwner(context);
  if(name==='dashboard_summary')return checked(await context.supabase.rpc('dashboard_stats'));
  if(name==='find_customers'){const customers=await matchingCustomers(context,args);return {total:customers.length,customer_ids:customers.map(c=>c.id),customers:customers.slice(0,50),shown:Math.min(50,customers.length)};}
  if(name==='read_records')return readRecords(context,args);
  if(name==='prepare_operation')return prepareOperation(context,threadId,args);
  if(name==='prepare_whatsapp')return prepareWhatsapp(context,threadId,args);
  throw new Error('أداة غير مسموح بها');
}
export async function auditTool(_context:OwnerContext,_threadId:string,_name:string,_args:unknown,_result:unknown,_error?:string){
  // Tool reads are intentionally not retained as a separate activity log.
}
