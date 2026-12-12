import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { ArrowLeftRight, Check, Loader2, Plus, ShieldCheck, Store, Unlink, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { saveLinkedAccountSession, removeLinkedAccountSession, switchLinkedAccount } from "@/lib/linked-accounts";

type LinkedAccount = {
  user_id: string;
  email: string;
  display_name: string;
  account_type: "platform_owner" | "merchant";
  business_name: string | null;
};

export function LinkedAccountSwitcher() {
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  async function loadAccounts() {
    setLoading(true);
    try {
      const { data, error } = await (supabase as any).rpc("list_linked_accounts");
      if (error) throw error;
      setAccounts((data ?? []) as LinkedAccount[]);
    } catch {
      toast.error("تعذر تحميل الحسابات المرتبطة.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (active && data.session) {
        try { saveLinkedAccountSession(data.session); } catch { /* current Supabase session remains usable */ }
      }
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        try { saveLinkedAccountSession(session); } catch { /* do not interrupt auth transitions */ }
      }
    });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, []);

  async function addAccount() {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) return toast.error("اكتب البريد الإلكتروني وكلمة المرور للحساب الثاني.");
    setAdding(true);
    const temporaryClient = createClient(supabase.supabaseUrl, supabase.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    try {
      const { data, error } = await temporaryClient.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      if (error || !data.session) throw new Error("بيانات الحساب الثاني غير صحيحة أو البريد غير مؤكد.");
      const { data: current } = await supabase.auth.getUser();
      if (current.user?.id === data.user.id) throw new Error("ده نفس الحساب المفتوح حاليًا.");
      const { error: linkError } = await supabase.functions.invoke("link-accounts", {
        body: { secondaryAccessToken: data.session.access_token },
      });
      if (linkError) {
        let serverMessage = "";
        if ("context" in linkError && linkError.context instanceof Response) {
          try {
            const payload = await linkError.context.clone().json() as { error?: unknown };
            if (typeof payload.error === "string") serverMessage = payload.error;
          } catch { /* retain the actionable fallback below */ }
        }
        if (serverMessage) throw new Error(serverMessage);
        if (linkError.name === "FunctionsFetchError") {
          throw new Error("تعذر الوصول إلى خدمة ربط الحسابات. تحقق من تحديث الموقع وحاول مرة أخرى.");
        }
        throw new Error("فشل طلب ربط الحسابات من الخادم. حاول مرة أخرى، وإذا تكرر الخطأ أرسل رسالة الخطأ للدعم.");
      }
      saveLinkedAccountSession(data.session);
      setEmail("");
      setPassword("");
      setShowAdd(false);
      toast.success("تم ربط الحساب بنجاح.");
      await loadAccounts();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر ربط الحساب.");
    } finally {
      await temporaryClient.auth.signOut({ scope: "local" }).catch(() => undefined);
      setAdding(false);
    }
  }

  async function switchAccount(account: LinkedAccount) {
    setSwitching(account.user_id);
    try {
      await switchLinkedAccount(account.user_id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تبديل الحساب.");
      setSwitching(null);
    }
  }

  async function unlinkAccount(account: LinkedAccount) {
    if (!window.confirm("هل تريد فك ربط هذا الحساب؟ لن يتم حذف الحساب أو أي بيانات منه.")) return;
    const { data, error } = await (supabase as any).rpc("unlink_linked_account", { p_other_user_id: account.user_id });
    if (error || data !== true) return toast.error("تعذر فك ربط الحساب.");
    removeLinkedAccountSession(account.user_id);
    toast.success("تم فك ربط الحساب.");
    await loadAccounts();
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="icon"
        onClick={() => { setOpen(true); void loadAccounts(); }}
        aria-label="الحسابات المرتبطة والتبديل بينها"
        title="تبديل الحسابات"
        className="size-12 shrink-0 rounded-full border-2 border-primary/60 bg-primary/10 text-primary shadow-md ring-2 ring-primary/10 hover:bg-primary/15"
      >
        <UsersRound className="size-6 stroke-[2.5]" />
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-[min(92vw,25rem)] overflow-y-auto">
          <SheetHeader className="text-right">
            <SheetTitle className="flex items-center gap-2"><ArrowLeftRight className="size-5 text-primary" /> الحسابات المرتبطة</SheetTitle>
            <SheetDescription>اربط حساباتك وبدّل بينها دون دمج بياناتها أو صلاحياتها.</SheetDescription>
          </SheetHeader>
          <div className="mt-6 space-y-3">
            {loading ? <div className="flex justify-center py-8"><Loader2 className="size-6 animate-spin" /></div> :
              accounts.length === 0 ? <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">لا توجد حسابات مرتبطة حتى الآن.</p> :
              accounts.map((account) => (
                <div key={account.user_id} className="rounded-xl border p-3">
                  <div className="flex items-start gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      {account.account_type === "platform_owner" ? <ShieldCheck className="size-5" /> : <Store className="size-5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{account.business_name || account.display_name}</p>
                      <p className="truncate text-xs text-muted-foreground" dir="ltr">{account.email}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{account.account_type === "platform_owner" ? "مالك المنصة" : "حساب تاجر"}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button className="flex-1" size="sm" disabled={!!switching} onClick={() => void switchAccount(account)}>
                      {switching === account.user_id ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                      التبديل لهذا الحساب
                    </Button>
                    <Button size="icon" variant="outline" aria-label="فك ربط الحساب" title="فك الربط" onClick={() => void unlinkAccount(account)}>
                      <Unlink className="size-4" />
                    </Button>
                  </div>
                </div>
              ))}
          </div>
          {showAdd ? (
            <div className="mt-6 space-y-3 rounded-xl border p-4">
              <p className="font-semibold">إضافة حساب تملكه</p>
              <label className="block space-y-1 text-sm">البريد الإلكتروني للحساب الثاني
                <Input type="email" dir="ltr" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label className="block space-y-1 text-sm">كلمة مرور الحساب الثاني
                <Input type="password" dir="ltr" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <p className="text-xs leading-5 text-muted-foreground">يتم التحقق من الحساب الثاني مباشرة عبر تسجيل الدخول الآمن. لا نحفظ كلمة المرور.</p>
              <Button className="w-full" disabled={adding} onClick={() => void addAccount()}>
                {adding ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                تأكيد وربط الحساب
              </Button>
              <Button variant="ghost" className="w-full" disabled={adding} onClick={() => { setShowAdd(false); setPassword(""); }}>إلغاء</Button>
            </div>
          ) : (
            <Button className="mt-6 w-full" variant="outline" onClick={() => setShowAdd(true)}>
              <Plus className="size-4" /> إضافة حساب آخر
            </Button>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
