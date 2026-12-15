import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { KeyRound, Save, RefreshCw, CheckCircle2, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { getAssistantSettings, saveAssistantSettings } from '@/lib/assistant/settings.functions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/app/native-select';
export function AssistantSettings(){
  const get=useServerFn(getAssistantSettings);const save=useServerFn(saveAssistantSettings);const qc=useQueryClient();
  const query=useQuery({queryKey:['assistant-settings'],queryFn:()=>get()});
  const [key,setKey]=useState('');const [model,setModel]=useState('');const [busy,setBusy]=useState(false);
  async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);try{await save({data:{model:model||query.data?.model||'gemini-2.5-flash',...(key?{apiKey:key}:{})}});setKey('');await qc.invalidateQueries({queryKey:['assistant-settings']});toast.success('تم حفظ إعدادات المساعد بأمان');}catch(e){toast.error(e instanceof Error?e.message:'تعذر حفظ الإعدادات');}finally{setBusy(false);}}
  return <form onSubmit={submit} className="space-y-6 py-4"><h2 className="flex items-center gap-2 text-lg font-bold"><KeyRound className="size-5"/>Gemini</h2>
    <div className="flex items-center gap-2 text-sm">{query.data?.hasKey?<><CheckCircle2 className="size-4 text-success"/>المفتاح محفوظ</>:'لم يتم إضافة المفتاح'}<Button type="button" variant="ghost" size="icon" title="فحص الاتصال" aria-label="فحص اتصال Gemini" disabled={query.isFetching} onClick={()=>void query.refetch()}><RefreshCw className={query.isFetching?'animate-spin':''}/></Button></div>
    <div className="space-y-2"><label htmlFor="gemini-key" className="text-sm font-medium">مفتاح Gemini جديد</label><Input id="gemini-key" type="password" autoComplete="new-password" value={key} onChange={e=>setKey(e.target.value)} placeholder="Google AI Studio" dir="ltr"/><p className="text-xs text-muted-foreground">اتركه فارغًا للاحتفاظ بالمفتاح المحفوظ.</p></div>
    <div className="space-y-3 rounded-lg border p-3">
      <h3 className="text-sm font-semibold">إزاي تجيب مفتاح Gemini؟</h3>
      <ol className="list-decimal space-y-1.5 pr-5 text-sm text-muted-foreground">
        <li>افتح صفحة Google AI Studio من الرابط الموجود بالأسفل.</li>
        <li>سجّل الدخول بحساب Google الخاص بيك.</li>
        <li>اضغط على <span className="font-medium text-foreground">Create API key</span> لإنشاء مفتاح جديد، واختار مشروع Google لو طُلب منك.</li>
        <li>انسخ المفتاح اللي اتعمل، وارجع لنت لايت والصقه في خانة «مفتاح Gemini جديد».</li>
        <li>اضغط «حفظ الإعدادات» وبعدها استخدم زر فحص الاتصال للتأكد إن المفتاح شغال.</li>
      </ol>
      <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm font-medium text-primary underline underline-offset-4">
        <ExternalLink className="size-4"/>افتح صفحة إنشاء مفتاح Gemini
      </a>
      <p className="text-xs text-muted-foreground">مهم: المفتاح خاص بيك، ما تبعتوش لأي شخص وما تشاركوش في رسائل أو صور. استخدام Gemini بيكون مرتبط بحسابك وحدود الاستخدام الخاصة بيك.</p>
    </div>
    <div className="space-y-2"><label htmlFor="gemini-model" className="text-sm font-medium">الموديل</label><NativeSelect id="gemini-model" value={model||query.data?.model||'gemini-2.5-flash'} onChange={e=>setModel(e.target.value)}>{!(query.data?.models||[]).some(m=>m.id===(model||query.data?.model||'gemini-2.5-flash'))&&<option value={model||query.data?.model||'gemini-2.5-flash'}>{model||query.data?.model||'gemini-2.5-flash'}</option>}{query.data?.models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</NativeSelect></div>
    {query.data?.error&&<p role="alert" className="text-sm text-destructive">{query.data.error}</p>}{query.error&&<p role="alert" className="text-sm text-destructive">تعذر قراءة الإعدادات</p>}
    <Button disabled={busy||query.isLoading} type="submit"><Save/>{busy?'جارٍ الحفظ':'حفظ الإعدادات'}</Button>
  </form>;
}
