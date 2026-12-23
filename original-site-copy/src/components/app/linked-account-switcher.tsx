import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { ArrowLeftRight, Check, Loader2, Plus, ShieldCheck, Store, Unlink, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { saveLinkedAccountSession, removeLinkedAccountSession, switchLinkedAccount, LinkedAccountSwitchError, linkedAccountRpcDiagnostic, hasLinkedAccountSession } from "@/lib/linked-accounts";
import { TenantSectionSwitcher } from "@/components/app/tenant-section-switcher";

const TURNSTILE_SITE_KEY = "0x4AAAAAAGyByskg8ezU1k2P";

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: {
        sitekey: string;
        action: string;
        callback: (token: string) => void;
        "expired-callback": () => void;
        "error-callback": () => void;
      }) => string;
      remove: (widgetId: string) => void;
      reset: (widgetId?: string) => void;
    };
  }
}

function linkedAccountAuthErrorMessage(error: unknown) {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  const code = typeof candidate?.code === "string" ? candidate.code.toLowerCase() : "";
  const message = typeof candidate?.message === "string" ? candidate.message.toLowerCase() : "";
  if (code.includes("captcha") || /captcha/.test(message)) {
    return "اختبار الحماية لم يكتمل أو انتهت صلاحيته. أعد الاختبار وحاول مرة أخرى.";
  }
  if (/invalid login credentials|invalid_credentials/.test(`${code} ${message}`)) {
    return "البريد الإلكتروني أو كلمة مرور الحساب الثاني غير صحيحة.";
  }
  if (/email not confirmed|email_not_confirmed/.test(`${code} ${message}`)) {
    return "البريد الإلكتروني للحساب الثاني غير مؤكد. أكّد البريد ثم حاول مرة أخرى.";
  }
  if (/rate limit|too many requests|over_request_rate_limit/.test(`${code} ${message}`)) {
    return "محاولات التحقق كثيرة. انتظر قليلًا ثم حاول مرة أخرى.";
  }
  if (/fetch|network|offline|timeout/.test(message)) {
    return "تعذر الاتصال بخدمة تسجيل الدخول. افحص الإنترنت وحاول مرة أخرى.";
  }
  return "تعذر التحقق من الحساب الثاني حاليًا. حاول مرة أخرى.";
}

type LinkedAccount = {
  user_id: string;
  email: string;
  display_name: string;
  account_type: "platform_owner" | "merchant";
  business_name: string | null;
  can_switch: boolean;
  can_unlink: boolean;
};

export function LinkedAccountSwitcher({ tenantSectionsEnabled = true }: { tenantSectionsEnabled?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [canUseFeature, setCanUseFeature] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [diagnosticReport, setDiagnosticReport] = useState<string | null>(null);
  const switchingRef = useRef(false);
  const [adding, setAdding] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [activatingAccount, setActivatingAccount] = useState<LinkedAccount | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetRef = useRef<string | null>(null);

  async function loadAccounts() {
    setLoading(true);
    try {
      const { data: access, error: accessError } = await (supabase as any).rpc("can_use_linked_accounts");
      if (accessError) throw accessError;
      setCanUseFeature(access === true);
      const { data, error } = await (supabase as any).rpc("list_linked_accounts");
      if (error) throw error;
      // Every account returned by list_linked_accounts belongs to the
      // current account's linked group. Allow unlinking any listed member;
      // the server RPC safely removes the selected member from the group.
      setAccounts(((data ?? []) as Omit<LinkedAccount, "can_unlink">[]).map((account) => ({
        ...account,
        can_unlink: true,
      })));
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

  useEffect(() => {
    if (!showAdd) {
      setTurnstileToken("");
      return;
    }

    let cancelled = false;
    const renderWidget = () => {
      if (cancelled || !turnstileContainerRef.current || !window.turnstile || turnstileWidgetRef.current) return;
      turnstileWidgetRef.current = window.turnstile.render(turnstileContainerRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        action: "linked_account_login",
        callback: (token) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(""),
        "error-callback": () => setTurnstileToken(""),
      });
    };

    let script = document.querySelector<HTMLScriptElement>('script[src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"]');
    if (window.turnstile) {
      renderWidget();
    } else {
      if (!script) {
        script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", renderWidget);
      script.addEventListener("error", onScriptError);
      // Cover the case where the shared script finishes loading just before
      // the listeners are attached.
      if (window.turnstile) renderWidget();
    }

    function onScriptError() {
      if (!cancelled) toast.error("تعذر تحميل اختبار الحماية. حدّث الصفحة وحاول مرة أخرى.");
    }

    return () => {
      cancelled = true;
      script?.removeEventListener("load", renderWidget);
      script?.removeEventListener("error", onScriptError);
      if (turnstileWidgetRef.current && window.turnstile) {
        window.turnstile.remove(turnstileWidgetRef.current);
        turnstileWidgetRef.current = null;
      }
      setTurnstileToken("");
    };
  }, [showAdd]);

  function resetTurnstile() {
    setTurnstileToken("");
    if (turnstileWidgetRef.current && window.turnstile) {
      window.turnstile.reset(turnstileWidgetRef.current);
    }
  }

  async function addAccount() {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) return toast.error("اكتب البريد الإلكتروني وكلمة المرور للحساب الثاني.");
    if (!turnstileToken) return toast.error("أكمل اختبار الحماية أولًا.");
    setAdding(true);
    const temporaryClient = createClient(supabase.supabaseUrl, supabase.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    try {
      const { data, error } = await temporaryClient.auth.signInWithPassword({
        email: normalizedEmail,
        password,
        options: { captchaToken: turnstileToken },
      }).finally(() => {
        // Turnstile tokens are single-use, including failed authentication attempts.
        resetTurnstile();
      });
      if (error) throw new Error(linkedAccountAuthErrorMessage(error));
      if (!data.session) throw new Error("لم تُرجع خدمة تسجيل الدخول جلسة للحساب الثاني. حاول مرة أخرى.");
      const { data: current } = await supabase.auth.getUser();
      if (current.user?.id === data.user.id) throw new Error("ده نفس الحساب المفتوح حاليًا.");

      if (activatingAccount) {
        if (data.user.id !== activatingAccount.user_id) {
          throw new Error("البريد المدخل لا يخص الحساب المرتبط المحدد. راجع البريد وحاول مرة أخرى.");
        }
        saveLinkedAccountSession(data.session);
        setEmail("");
        setPassword("");
        setShowAdd(false);
        setActivatingAccount(null);
        toast.success("تم تفعيل الحساب على هذا الجهاز. يمكنك التبديل إليه الآن.");
        await loadAccounts();
        return;
      }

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
      // This client is intentionally non-persistent. Do not sign it out:
      // the session returned above is saved for later switching, and a local
      // signOut would revoke that very session on the Auth server.
      setAdding(false);
    }
  }

  async function switchAccount(account: LinkedAccount) {
    if (switchingRef.current) return;
    if (!account.can_switch) {
      toast.error("الحساب الآخر يحتاج إلى تجربة مجانية سارية أو اشتراك مدفوع لاستخدام التبديل.");
      return;
    }

    switchingRef.current = true;
    setDiagnosticReport(null);
    setSwitching(account.user_id);
    try {
      const { data: canSwitch, error: accessError } = await (supabase as any).rpc("can_switch_linked_account", {
        p_other_user_id: account.user_id,
      });

      if (accessError) {
        setDiagnosticReport(linkedAccountRpcDiagnostic("التحقق من أهلية الحساب قبل التبديل", accessError));
        throw new Error("تعذر التحقق من أهلية الحساب. انسخ تقرير الخطأ وأرسله للدعم؛ لم يتم تغيير الحساب.");
      }
      if (canSwitch !== true) {
        toast.error("الحساب الآخر غير مؤهل حاليًا لاستخدام التبديل. تحقق من الاشتراك أو التجربة المجانية.");
        await loadAccounts();
        return;
      }

      await switchLinkedAccount(account.user_id);
    } catch (error) {
      if (error instanceof LinkedAccountSwitchError) setDiagnosticReport(error.diagnosticReport);
      toast.error(error instanceof Error ? error.message : "تعذر تبديل الحساب. تحقق من الاتصال وحاول مرة أخرى.");
    } finally {
      switchingRef.current = false;
      setSwitching(null);
    }
  }

  async function unlinkAccount(account: LinkedAccount) {
    if (!window.confirm("هل تريد فك ارتباط حسابك بهذا الحساب فقط؟ لن يتم حذف أي حساب أو بيانات، ولن تتأثر روابط الحسابات الأخرى.")) return;
    const { data, error } = await (supabase as any).rpc("unlink_linked_account", { p_other_user_id: account.user_id });
    if (error || data !== true) return toast.error("تعذر فك ربط الحساب.");
    removeLinkedAccountSession(account.user_id);
    toast.success("تمت إزالة الحساب من المجموعة.");
    await loadAccounts();
  }

  return (
    <TenantSectionSwitcher
      trigger={<UsersRound className="size-[18px] stroke-[2.25]" />}
      buttonClassName="nl-linked-account-trigger inline-flex size-10 shrink-0 items-center justify-center gap-2 rounded-full border border-input bg-background text-sm font-medium text-primary shadow-sm transition-all hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
      onOpenLinkedAccounts={() => { setOpen(true); void loadAccounts(); }}
      enabled={tenantSectionsEnabled}
    >
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="nl-linked-account-sheet !bottom-auto !top-3 !h-auto !max-h-[calc(100dvh-1.5rem)] flex w-[min(86vw,20rem)] flex-col gap-0 overflow-hidden rounded-[1.6rem] border p-0 sm:max-w-[20rem]">
          <SheetHeader className="nl-linked-account-header shrink-0 border-b px-4 py-3.5 text-right">
            <SheetTitle className="flex items-center gap-2 text-sm font-semibold"><span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary"><ArrowLeftRight className="size-4" /></span> الحسابات المرتبطة</SheetTitle>
            <SheetDescription className="text-[11px] leading-4">يمكنك التبديل بين حسابات المجموعة أو فك ارتباط أي حساب منها.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 py-3">
            {diagnosticReport && (
              <div className="nl-linked-account-alert space-y-2 rounded-2xl border border-destructive/30 bg-destructive/5 p-3" role="alert">
                <p className="text-xs font-semibold">تقرير تشخيص فشل التبديل</p>
                <p className="text-[11px] leading-5 text-muted-foreground">التقرير يحتوي على مرحلة الخطأ ورمزه فقط، ولا يحتوي على كلمة المرور أو رموز الجلسات أو البريد أو معرفات الحسابات.</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 w-full rounded-lg text-xs"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(diagnosticReport);
                      toast.success("تم نسخ تقرير الخطأ. أرسله هنا في المحادثة.");
                    } catch {
                      toast.error("تعذر النسخ تلقائيًا. حاول مرة أخرى أو افتح الموقع في متصفح يسمح بالنسخ.");
                    }
                  }}
                >
                  نسخ تقرير الخطأ
                </Button>
              </div>
            )}
            {canUseFeature === false && (
              <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-5">
                <p className="font-semibold">ميزة ربط الحسابات متاحة في الخطة المدفوعة أو خلال التجربة المجانية لأول 5 أيام.</p>
                <p className="text-muted-foreground">انتهت صلاحية الميزة لهذا الحساب. الحسابات المرتبطة وبياناتها محفوظة، ويمكنك الاشتراك لاستعادة الاستخدام.</p>
                <Link to="/subscription" className="inline-flex font-semibold text-primary underline underline-offset-4">عرض الاشتراك</Link>
              </div>
            )}
            {loading ? <div className="flex justify-center py-5"><Loader2 className="size-5 animate-spin" /></div> :
              accounts.map((account) => (
                <div key={account.user_id} className="nl-linked-account-card group rounded-2xl border p-3 shadow-sm transition-colors">
                  <div className="flex items-center gap-2">
                    <span className="nl-linked-account-icon flex size-9 shrink-0 items-center justify-center rounded-xl text-primary">
                      {account.account_type === "platform_owner" ? <ShieldCheck className="size-4" /> : <Store className="size-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold leading-4">{account.business_name || account.display_name}</p>
                      <p className="truncate text-[10px] leading-4 text-muted-foreground" dir="ltr">{account.email}</p>
                      <p className="nl-linked-account-type mt-1 inline-flex rounded-full px-2 py-0.5 text-[9px] text-muted-foreground">{account.account_type === "platform_owner" ? "مالك المنصة" : "حساب تاجر"}</p>
                    </div>
                  </div>
                  <div className="nl-linked-account-actions mt-3 flex gap-2 border-t pt-2.5">
                    {hasLinkedAccountSession(account.user_id) ? (
                      <Button className="h-8 flex-1 rounded-lg px-2 text-[11px] shadow-none" size="sm" disabled={!!switching || canUseFeature !== true || !account.can_switch} onClick={() => void switchAccount(account)}>
                        {switching === account.user_id ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-3.5" />}
                        {account.can_switch ? "تبديل" : "الاشتراك مطلوب"}
                      </Button>
                    ) : (
                      <Button
                        className="h-8 flex-1 rounded-lg px-2 text-[11px] shadow-none"
                        size="sm"
                        variant="outline"
                        disabled={canUseFeature !== true || !account.can_switch}
                        onClick={() => {
                          setActivatingAccount(account);
                          setEmail(account.email);
                          setPassword("");
                          setShowAdd(true);
                        }}
                      >
                        <Plus className="size-3.5" /> تفعيل على هذا الجهاز
                      </Button>
                    )}
                    {account.can_unlink && (
                      <Button className="h-8 shrink-0 rounded-lg px-2 text-[11px]" size="sm" variant="outline" aria-label="فك ارتباط الحساب" title="فك ارتباط هذا الحساب فقط" onClick={() => void unlinkAccount(account)}>
                        <Unlink className="size-3.5" /> فك الربط
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            {showAdd && canUseFeature === true ? (
              <div className="nl-linked-account-add space-y-2 rounded-2xl border p-3">
                <p className="text-xs font-semibold">{activatingAccount ? "تفعيل الحساب المرتبط على هذا الجهاز" : "إضافة حساب تملكه"}</p>
                <label className="block space-y-1 text-sm">البريد الإلكتروني للحساب الثاني
                  <Input type="email" dir="ltr" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
                </label>
                <label className="block space-y-1 text-sm">كلمة مرور الحساب الثاني
                  <Input type="password" dir="ltr" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </label>
                <div ref={turnstileContainerRef} className="flex min-h-16 justify-center" />
                <p className="text-xs leading-5 text-muted-foreground">{activatingAccount ? "أدخل كلمة مرور هذا الحساب لحفظ جلسة آمنة على هذا الجهاز فقط. لن يتكرر ربط الحساب ولن يتم فك أي ربط." : "يتم التحقق من الحساب الثاني مباشرة عبر تسجيل الدخول الآمن. لا نحفظ كلمة المرور."}</p>
                <Button className="h-9 w-full rounded-lg text-xs" disabled={adding || !turnstileToken} onClick={() => void addAccount()}>
                  {adding ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                  {activatingAccount ? "تفعيل الحساب على هذا الجهاز" : "تأكيد وربط الحساب"}
                </Button>
                <Button variant="ghost" className="h-8 w-full rounded-lg text-xs" disabled={adding} onClick={() => { setShowAdd(false); setPassword(""); setActivatingAccount(null); setTurnstileToken(""); }}>إلغاء</Button>
              </div>
            ) : (
              <Button className="h-9 w-full rounded-lg border-dashed text-xs" variant="outline" disabled={loading || canUseFeature !== true} onClick={() => setShowAdd(true)}>
                <Plus className="size-4" /> {accounts.length === 0 ? "إضافة حساب" : "إضافة حساب آخر"}
              </Button>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </TenantSectionSwitcher>
  );
}
