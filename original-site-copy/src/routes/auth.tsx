import { useCallback, useEffect, useRef, useState } from "react";
import { ETISALAT_LOGO_URL, WE_LOGO_URL } from "@/lib/brand-logos";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { toast } from "sonner";
import { Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/app/common";
import { Logo } from "@/components/app/logo";
import { getPushPublicKey, notifyMerchantOfApplicationReceived, notifyOwnerOfNewApplication } from "@/lib/push.functions";
import { markAppReady } from "@/lib/app-ready";
import { AccountAccessSupportForm } from "@/components/app/account-access-support-form";
import { refreshPlatformOwnerAccess } from "@/lib/platform-access";
import { clearLoginFailures } from "@/lib/login-lock.functions";
import { getPlatformMaintenanceStatus, resetPlatformMaintenanceCache } from "@/lib/platform-maintenance";
import { validateMerchantContact } from "@/lib/merchant-contact";

const TURNSTILE_SITE_KEY = "0x4AAAAAAGyByskg8ezU1k2P";

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: {
        sitekey: string;
        action: string;
        appearance?: "always" | "execute" | "interaction-only";
        execution?: "render" | "execute";
        callback: (token: string) => void;
        "expired-callback": () => void;
        "error-callback": () => void;
      }) => string;
      execute: (widgetId: string) => void;
      remove: (widgetId: string) => void;
      reset: (widgetId?: string) => void;
    };
  }
}

const search = z.object({ redirect: z.string().optional(), maintenance_owner: z.enum(["1"]).optional() });

export const Route = createFileRoute("/auth")({
  validateSearch: search,
  head: () => ({
    meta: [
      { title: "تسجيل الدخول | Net Lite – نت لايت" },
      { name: "description", content: "تسجيل دخول صاحب النشاط إلى لوحة تحكم Net Lite." },
      { property: "og:title", content: "تسجيل الدخول | Net Lite" },
      { property: "og:description", content: "تسجيل دخول صاحب النشاط إلى لوحة تحكم Net Lite." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

// "حاول بعد 12 دقيقة" rather than a bare "locked", so the merchant knows how long to wait.
const lockMessage = (seconds: number) => {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `محاولات دخول كثيرة على البريد ده. حاول تاني بعد ${minutes} ${minutes === 1 ? "دقيقة" : "دقايق"}.`;
};

const authErr = (m: string) => {
  if (/Invalid login credentials/i.test(m)) return "البريد أو كلمة المرور غير صحيحة";
  if (/Email not confirmed/i.test(m)) return "لم يتم تأكيد البريد بعد. افتح رسالة التأكيد في بريدك.";
  if (/Password should be/i.test(m)) return "كلمة المرور ضعيفة، استخدم 8 أحرف على الأقل.";
  if (/rate limit/i.test(m)) return "محاولات كثيرة، انتظر قليلًا ثم حاول.";
  if (/fetch|network|offline|timeout/i.test(m)) return "تعذر الاتصال بخدمة تسجيل الدخول. افحص الإنترنت وحاول مرة أخرى.";
  return "تعذر إتمام العملية، حاول مرة أخرى";
};

function safeRedirect(r?: string) {
  if (!r) return "/dashboard";
  try {
    const u = new URL(r, window.location.origin);
    if (u.origin !== window.location.origin || u.pathname.startsWith("/auth")) return "/dashboard";
    return u.pathname + u.search;
  } catch {
    return "/dashboard";
  }
}

type OwnerMfaState = {
  mode: "enroll" | "challenge";
  factorId: string;
  qrCode?: string;
  secret?: string;
};

async function isOwnerAccount(userId: string): Promise<boolean> {
  // has_role() is a SECURITY DEFINER self-check; unlike querying user_roles
  // directly, it remains available before the owner completes AAL2.
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "owner",
  });
  if (error) throw error;
  return data === true;
}

function AuthPage() {
  const [deletedAccountNotice, setDeletedAccountNotice] = useState<string | null>(null);
  const [showDeletedSupport, setShowDeletedSupport] = useState(false);
  useEffect(() => {
    let active = true;
    void supabase.rpc("public_support_whatsapp").then(({ data }) => {
      if (!active) return;
      setSupportWhatsapp(typeof data === "string" ? data.trim() : "");
    }, () => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    markAppReady();
    try {
      const saved = localStorage.getItem("nl-account-deleted");
      if (saved === "storage_pending" || saved === "auth_pending" || saved === "completed") setDeletedAccountNotice(saved);
    } catch { /* Storage may be unavailable. */ }
  }, []);

  const { redirect, maintenance_owner } = Route.useSearch();
  const maintenanceOwnerEntry = maintenance_owner === "1";
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "request" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [contactName, setContactName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  // Join requests are two steps: pick the section first, then the details.
  const [joinSection, setJoinSection] = useState<"we" | "etisalat" | null>(null);

  // The notes box starts at one line and grows with what is typed, up to the
  // height the form always had. The page moves; the box does not jump.
  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  const NOTES_MAX_HEIGHT = 88;
  /**
   * Roughly the space an Android keyboard takes. The page is given this much
   * room beneath the field while it is focused, because a phone keyboard
   * overlays the page instead of shrinking it, and without the room the end of
   * the document is the keyboard's top edge.
   */
  const NOTES_KEYBOARD_ROOM = 340;
  const [notesFocused, setNotesFocused] = useState(false);
  // The room lives past the end of the page, not inside the form: it lengthens
  // the page so the field can rise above the keyboard, without touching the
  // card's own size, the page's colours, or anything the merchant is looking at.
  const roomRef = useRef<HTMLDivElement | null>(null);
  const roomHeightRef = useRef(0);
  // A tap somewhere else is on its way to a button. The page must not move out
  // from under that finger, so that kind of release does not scroll.
  const pointerReleaseRef = useRef(false);
  // The scroll attempts scheduled when the field takes focus, so they can be
  // cancelled the moment it loses it instead of pulling the page back down.
  const notesTimersRef = useRef<number[]>([]);
  // The tallest the window has been, so a window that comes back to that height
  // can be read as "the keyboard is gone" even when the browser never reports
  // the keyboard in the first place.
  const tallestWindowRef = useRef(0);

  const fitNotes = () => {
    const element = notesRef.current;
    if (!element) return;
    element.style.height = "auto";
    const next = Math.min(element.scrollHeight, NOTES_MAX_HEIGHT);
    element.style.height = `${next}px`;
    element.style.overflowY = element.scrollHeight > NOTES_MAX_HEIGHT ? "auto" : "hidden";
  };

  /**
   * Moves the field into the middle of the part of the screen that is not
   * covered. It reads the visual viewport when the browser provides one, and
   * otherwise assumes the keyboard is over the bottom of the window, which is
   * what actually happens on the phone this was reported from.
   */
  const scrollNotesIntoView = () => {
    const element = notesRef.current;
    // Nothing may move the page for a field that is no longer the one being
    // typed in.
    if (!element || document.activeElement !== element) return;
    const viewport = window.visualViewport;
    // visualViewport does not shrink on the phone this was reported from, so it
    // cannot be trusted to say the keyboard is there. On a touch screen the
    // keyboard is assumed to cover the bottom of the window even when the
    // browser reports the full height.
    const reported = viewport ? Math.max(0, window.innerHeight - viewport.height) : 0;
    const touch = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    const covered = Math.max(reported, touch ? NOTES_KEYBOARD_ROOM : 0);
    const visibleBottom = window.innerHeight - covered;
    const rect = element.getBoundingClientRect();
    const overlap = rect.bottom - (visibleBottom - 24);
    if (overlap > 0) {
      // A page can only scroll as far as its own length allows, and here that
      // is the keyboard's top edge. The room is grown by exactly the shortfall,
      // out of the flow, so growing it moves nothing on the screen.
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const stillScrolling = Math.max(0, maxScroll - window.scrollY);
      const shortfall = Math.round(overlap - stillScrolling);
      if (shortfall > 0) {
        const next = Math.min(NOTES_KEYBOARD_ROOM, roomHeightRef.current + shortfall);
        const room = roomRef.current;
        if (room && next > roomHeightRef.current) {
          roomHeightRef.current = next;
          room.style.height = `${next}px`;
        }
      }
      window.scrollBy({ top: overlap, behavior: "auto" });
    }
    if (rect.top < 8) window.scrollBy({ top: rect.top - 8, behavior: "auto" });
  };

  /**
   * Takes the room away and puts the page back at its top, which is what the
   * merchant sees as "the page went back to normal". A tap on a button is the
   * exception: the page must not move between the finger going down and the
   * click landing.
   */
  const takeRoomAway = (returnToTop: boolean) => {
    stopBringingNotesUp();
    const room = roomRef.current;
    if (room) room.style.height = "0px";
    roomHeightRef.current = 0;
    setNotesFocused(false);
    if (!returnToTop) return;
    // The browser can scroll the page itself a moment after the focus changes,
    // so the top is asked for again on the next frames rather than once.
    const toTop = () => {
      if (document.activeElement === notesRef.current) return;
      window.scrollTo({ top: 0, behavior: "auto" });
    };
    toTop();
    window.requestAnimationFrame(toTop);
    window.setTimeout(toTop, 90);
    window.setTimeout(toTop, 300);
  };

  /**
   * Browsers report the keyboard opening at different moments, and some report
   * it very late. One scroll on focus is not enough, so the page tries again a
   * few times over the following second and a half.
   */
  /**
   * The keyboard closes in more than one way: the field can lose focus, the
   * merchant can tap anywhere else, or the phone can put the keyboard away and
   * leave the field focused. All three take the extra room away, so the page
   * never keeps a screen of empty space under a closed keyboard.
   */
  useEffect(() => {
    if (!notesFocused) return;
    const onPointerDown = (event: Event) => {
      const element = notesRef.current;
      if (element && event.target instanceof Node && element.contains(event.target)) return;
      pointerReleaseRef.current = true;
      // A tap on a button or a link must not move the page out from under the
      // finger; a tap on the page itself is the merchant coming back to the
      // page, and that puts it back at its top.
      const target = event.target instanceof Element ? event.target : null;
      const onControl = Boolean(target?.closest("button, a, input, textarea, select, [role=button]"));
      takeRoomAway(!onControl);
    };
    const onFocusElsewhere = (event: Event) => {
      const element = notesRef.current;
      if (element && event.target instanceof Node && element.contains(event.target)) return;
      takeRoomAway(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") takeRoomAway(true);
    };
    const onViewportChange = () => {
      const viewport = window.visualViewport;
      const reported = viewport ? Math.max(0, window.innerHeight - viewport.height) : 0;
      const tallest = tallestWindowRef.current;
      // Either the browser says the visible area is whole again, or the window
      // is back to the tallest height it has ever had.
      if (reported < 80 || (tallest > 0 && window.innerHeight >= tallest - 40)) {
        takeRoomAway(true);
      }
    };
    const checkFocus = window.setInterval(() => {
      const element = notesRef.current;
      if (element && document.activeElement !== element) takeRoomAway(true);
    }, 400);
    // Newer Android browsers report the keyboard itself, which is the one
    // signal that survives a keyboard closed with the back button.
    const keyboard = (navigator as unknown as {
      virtualKeyboard?: {
        boundingRect?: { height?: number };
        addEventListener?: (type: string, listener: () => void) => void;
        removeEventListener?: (type: string, listener: () => void) => void;
      };
    }).virtualKeyboard;
    const onKeyboardGeometry = () => {
      if ((keyboard?.boundingRect?.height ?? 0) < 40) takeRoomAway(true);
    };
    keyboard?.addEventListener?.("geometrychange", onKeyboardGeometry);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusElsewhere, true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("resize", onViewportChange);
    window.visualViewport?.addEventListener("resize", onViewportChange);
    return () => {
      window.clearInterval(checkFocus);
      keyboard?.removeEventListener?.("geometrychange", onKeyboardGeometry);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusElsewhere, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", onViewportChange);
      window.visualViewport?.removeEventListener("resize", onViewportChange);
    };
  }, [notesFocused]);

  /**
   * When the room goes away the document gets shorter, and a page left scrolled
   * down hangs over the gap that used to be there. Put it back where it was.
   */
  // Nothing scheduled for the keyboard may run once it is gone.
  useEffect(() => {
    if (notesFocused) return;
    stopBringingNotesUp();
  }, [notesFocused]);

  useEffect(() => stopBringingNotesUp, []);

  useEffect(() => {
    const remember = () => {
      tallestWindowRef.current = Math.max(tallestWindowRef.current, window.innerHeight);
    };
    remember();
    window.addEventListener("resize", remember);
    return () => window.removeEventListener("resize", remember);
  }, []);

  const stopBringingNotesUp = () => {
    notesTimersRef.current.forEach((id) => window.clearTimeout(id));
    notesTimersRef.current = [];
  };

  const bringNotesUp = () => {
    stopBringingNotesUp();
    notesTimersRef.current = [0, 120, 260, 420, 620, 850, 1150, 1500].map((delay) =>
      window.setTimeout(scrollNotesIntoView, delay),
    );
  };
  const [supportWhatsapp, setSupportWhatsapp] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  // Join-form errors stay on screen next to the field they belong to: a toast
  // that disappears before it is read leaves the person with no explanation.
  const [joinErrors, setJoinErrors] = useState<{ section?: string; name?: string; business?: string; email?: string; phone?: string; form?: string }>({});
  const [pendingApplicationId, setPendingApplicationId] = useState<string | null>(null);
  const [pendingApplicationToken, setPendingApplicationToken] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [ownerMfa, setOwnerMfa] = useState<OwnerMfaState | null>(null);
  const [ownerMfaCode, setOwnerMfaCode] = useState("");
  const [ownerMfaBusy, setOwnerMfaBusy] = useState(false);
  const [ownerMfaError, setOwnerMfaError] = useState("");
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetRef = useRef<string | null>(null);
  const turnstileWaitersRef = useRef<((token: string) => void)[]>([]);
  // The token lives in a ref, not in state: submit() is a closure created in one render,
  // so a state variable read inside it returns the value from that render for the whole
  // submission, even after a retry produced a new token. That is what made every retry
  // resend the same stale token.
  const turnstileTokenRef = useRef("");


  const beginOwnerMfa = useCallback(async () => {
    setOwnerMfaError("");
    setOwnerMfaCode("");
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) throw error;
    const verifiedFactor = data.totp.find((factor) => factor.status === "verified");
    if (verifiedFactor) {
      setOwnerMfa({ mode: "challenge", factorId: verifiedFactor.id });
      return;
    }

    const pendingFactors = data.all.filter((factor) => factor.factor_type === "totp" && factor.status !== "verified");
    for (const factor of pendingFactors) {
      const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
      if (removeError) throw removeError;
    }

    const { data: enrollment, error: enrollmentError } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "Net Lite Platform Owner",
    });
    if (enrollmentError) throw enrollmentError;
    setOwnerMfa({
      mode: "enroll",
      factorId: enrollment.id,
      qrCode: enrollment.totp.qr_code,
      secret: enrollment.totp.secret,
    });
  }, []);

  async function verifyOwnerMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!ownerMfa || !/^\d{6}$/.test(ownerMfaCode.trim())) {
      setOwnerMfaError("اكتب الرمز المكوّن من 6 أرقام من تطبيق المصادقة.");
      return;
    }
    setOwnerMfaBusy(true);
    setOwnerMfaError("");
    try {
      const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({
        factorId: ownerMfa.factorId,
      });
      if (challengeError) throw challengeError;
      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId: ownerMfa.factorId,
        challengeId: challenge.id,
        code: ownerMfaCode.trim(),
      });
      if (verifyError) throw verifyError;

      const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (assuranceError) throw assuranceError;
      if (assurance.currentLevel !== "aal2" || assurance.nextLevel !== "aal2") {
        throw new Error("لم يكتمل التحقق الإضافي من الحساب.");
      }

      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user || !(await isOwnerAccount(userData.user.id))) {
        await supabase.auth.signOut();
        throw new Error("تعذر تأكيد هوية مالك المنصة.");
      }

      await refreshPlatformOwnerAccess(userData.user.id);
      try { localStorage.removeItem("nl-account-deleted"); } catch { /* Storage may be unavailable. */ }
      setOwnerMfa(null);
      setOwnerMfaCode("");
      navigate({ href: safeRedirect(redirect), replace: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "تعذر التحقق من الرمز.";
      setOwnerMfaError(/invalid|expired|factor|challenge/i.test(message)
        ? "الرمز غير صحيح أو انتهت صلاحيته. راجع تطبيق المصادقة وحاول مرة أخرى."
        : "تعذر إتمام التحقق الإضافي. افحص الاتصال وحاول مرة أخرى.");
    } finally {
      setOwnerMfaBusy(false);
    }
  }

  async function cancelOwnerMfa() {
    await supabase.auth.signOut();
    setOwnerMfa(null);
    setOwnerMfaCode("");
    setOwnerMfaError("");
    setPassword("");
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const session = sessionData.session;
      if (!session) return;
      if (!(await isOwnerAccount(session.user.id)) || !active) return;
      // Check assurance before is_owner(): the latter intentionally rejects
      // password-only sessions, but those sessions still need to see the MFA
      // enrollment/challenge screen rather than silently stopping here.
      const { data: assurance, error: assuranceError } =
        await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (assuranceError) throw assuranceError;

      if (assurance.currentLevel === "aal2" && assurance.nextLevel === "aal2") {
        const { data: ownerVerified, error } = await supabase.rpc("is_owner");
        if (error) throw error;
        if (ownerVerified !== true) {
          throw new Error("Owner AAL2 session did not pass the server-side owner check.");
        }
        await refreshPlatformOwnerAccess(session.user.id);
        navigate({ href: safeRedirect(redirect), replace: true });
        return;
      }

      // A password-only or unfinished-enrollment session must complete MFA.
      await beginOwnerMfa();
    })().catch((error) => {
      if (!active) return;
      console.error("Owner MFA initialization failed", error);
      setOwnerMfaError("تعذر تجهيز التحقق الإضافي. سجّل الخروج وحاول مرة أخرى.");
    });
    return () => { active = false; };
  }, [beginOwnerMfa, navigate, redirect]);

  // The challenge runs when the merchant submits, not while they fill the form in.
  // Render the challenge into the stable mount point. Called from the mode effect and,
  // as a self-heal, from ensureTurnstileToken when the widget is missing on submit.
  const mountTurnstile = useCallback(() => {
    const container = turnstileContainerRef.current;
    if (!container || !window.turnstile || turnstileWidgetRef.current) return turnstileWidgetRef.current;
    try {
      container.innerHTML = "";
      turnstileWidgetRef.current = window.turnstile.render(container, {
        sitekey: TURNSTILE_SITE_KEY,
        action: mode === "request" ? "tenant_application" : mode === "login" ? "login" : "password_recovery",
        appearance: "interaction-only",
        execution: "execute",
        callback: (token) => {
          turnstileTokenRef.current = token;
          const waiters = turnstileWaitersRef.current.splice(0);
          for (const resolve of waiters) resolve(token);
        },
        "expired-callback": () => {
          turnstileTokenRef.current = "";
        },
        "error-callback": () => {
          turnstileTokenRef.current = "";
        },
      });
    } catch {
      turnstileWidgetRef.current = null;
    }
    return turnstileWidgetRef.current;
  }, [mode]);

  // Pre-fetch the challenge token as soon as the form is on screen, so a merchant who
  // taps دخول straight away does not wait for the challenge on submit.
  useEffect(() => {
    if (mode !== "request" && mode !== "forgot" && mode !== "login") {
      return;
    }
    let cancelled = false;
    const start = () => {
      if (cancelled) return;
      const widget = mountTurnstile();
      if (!widget || !window.turnstile) return;
      try {
        window.turnstile.execute(widget);
      } catch {
        // Submitting still retries the challenge, so this stays silent.
      }
    };

    if (window.turnstile) {
      start();
    } else {
      let script = document.querySelector<HTMLScriptElement>('script[src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"]');
      if (!script) {
        script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", start);
      script.addEventListener("error", () => toast.error("تعذر تحميل اختبار الحماية. حدّث الصفحة وحاول مرة أخرى."));
    }

    return () => {
      cancelled = true;
      if (turnstileWidgetRef.current && window.turnstile) {
        window.turnstile.remove(turnstileWidgetRef.current);
        turnstileWidgetRef.current = null;
      }
    };
  }, [mode, mountTurnstile]);

  // Turnstile tokens are single-use and are stamped with the action the widget was
  // rendered for, and the server only accepts "tenant_application" for the join form.
  // A token prefetched while another mode was on screen is therefore worthless here,
  // and reusing one token across retries is what made the first submit fail twice in
  // a row. Every attempt now takes a brand-new token and waits for it.
  const takeFreshTurnstileToken = useCallback((timeoutMs = 45_000): Promise<string> => {
    turnstileTokenRef.current = "";
    const widget = mountTurnstile();
    if (!widget || !window.turnstile) {
      return Promise.reject(new Error("تعذر تحميل اختبار الحماية. حدّث الصفحة وحاول مرة أخرى."));
    }
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      let retryTimer = 0;
      const finish = (token: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(retryTimer);
        window.clearTimeout(deadline);
        resolve(token);
      };
      const deadline = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        window.clearTimeout(retryTimer);
        turnstileWaitersRef.current = turnstileWaitersRef.current.filter((waiter) => waiter !== finish);
        reject(new Error("انتهت مهلة اختبار الحماية. اتأكد من الاتصال بالإنترنت وجرب تاني."));
      }, timeoutMs);
      turnstileWaitersRef.current.push(finish);
      const run = () => {
        if (!window.turnstile) return;
        const live = turnstileWidgetRef.current;
        if (!live) return;
        try {
          window.turnstile.reset(live);
        } catch {
          // A widget that was already reset still accepts execute below.
        }
        try {
          window.turnstile.execute(live);
        } catch {
          // A dead widget id leaves no token; the retry below remounts and runs it.
          turnstileWidgetRef.current = null;
          const remounted = mountTurnstile();
          if (remounted) {
            try { window.turnstile.execute(remounted); } catch { /* the deadline reports it */ }
          }
        }
      };
      run();
      // A widget that was rendered in this same tick ignores the first execute call.
      retryTimer = window.setTimeout(() => { if (!settled) run(); }, 4_000);
    });
  }, [mountTurnstile]);

  // The owner sign-in used to take a single token on a 15-second deadline, so a challenge
  // that took longer than that locked the owner out of his own panel with a timeout he could
  // do nothing about. Take a fresh token on a deadline that fits a real connection, try once
  // more if the first attempt fails, and report the reason that actually stopped it.
  async function ensureTurnstileToken(): Promise<string> {
    try {
      return await takeFreshTurnstileToken(45_000);
    } catch (firstError) {
      try {
        return await takeFreshTurnstileToken(45_000);
      } catch (secondError) {
        const reason = secondError instanceof Error ? secondError.message : "";
        if (reason) throw new Error(reason);
        throw firstError instanceof Error ? firstError : new Error("تعذر التحقق من الحماية. جرب تاني.");
      }
    }
  }

  function refreshTurnstileToken() {
    turnstileTokenRef.current = "";
    if (!turnstileWidgetRef.current || !window.turnstile) return;
    try {
      window.turnstile.reset(turnstileWidgetRef.current);
      window.turnstile.execute(turnstileWidgetRef.current);
    } catch {
      // Nothing to do; the next submit takes a fresh token anyway.
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (maintenanceOwnerEntry && mode !== "login") {
      setMode("login");
      return;
    }
    const em = email.trim().toLowerCase();
    if (!z.string().email().safeParse(em).success) return void toast.error("اكتب بريدًا إلكترونيًا صحيحًا");
    setBusy(true);
    try {
      if (mode === "login") {
        if (!password) return void toast.error("اكتب كلمة المرور");
        // Checked before the auth call, so a locked form never reaches Supabase auth.
        try {
          const { data: lockState } = await supabase.rpc("login_lock_status", { p_email: em });
          const lock = lockState as { locked?: boolean; retry_after_seconds?: number } | null;
          if (lock?.locked) {
            return void toast.error(lockMessage(lock.retry_after_seconds ?? 0));
          }
        } catch { /* A failed check must not block a legitimate sign-in. */ }
        let captchaToken = "";
        try {
          captchaToken = await ensureTurnstileToken();
        } catch (captchaError) {
          return void toast.error(captchaError instanceof Error ? captchaError.message : "تعذر التحقق من الحماية.");
        }
        const { data: loginData, error } = await supabase.auth.signInWithPassword({
          email: em,
          password,
          options: { captchaToken },
        });
        if (error) {
          refreshTurnstileToken();
          const wrongPassword = /invalid login credentials/i.test(error.message);
          if (!wrongPassword) return void toast.error(authErr(error.message));
          // One message for a missing account and a wrong password alike, so the page never
          // confirms whether an email is registered. The failure still counts towards the lock.
          let lock: { locked?: boolean; retry_after_seconds?: number } | null = null;
          try {
            const { data: failure } = await supabase.rpc("register_login_failure", { p_email: em });
            lock = failure as { locked?: boolean; retry_after_seconds?: number } | null;
          } catch { /* The message below still tells the merchant what went wrong. */ }
          if (lock?.locked) return void toast.error(lockMessage(lock.retry_after_seconds ?? 0));
          return void toast.error("البريد الإلكتروني أو كلمة المرور غير صحيحة");
        }
        void clearLoginFailures({ data: { email: em } }).catch(() => undefined);
        if (await isOwnerAccount(loginData.user.id)) {
          await beginOwnerMfa();
          return;
        }
        // A merchant may reach this form through the owner's maintenance
        // sign-in link, but must never enter the application while maintenance is on.
        try {
          if ((await getPlatformMaintenanceStatus()).enabled) {
            resetPlatformMaintenanceCache();
            navigate({ to: "/maintenance", replace: true });
            return;
          }
        } catch {
          resetPlatformMaintenanceCache();
          navigate({ to: "/maintenance", replace: true });
          return;
        }
        try { localStorage.removeItem("nl-account-deleted"); } catch { /* Storage may be unavailable. */ }
        navigate({ href: safeRedirect(redirect), replace: true });
      } else if (mode === "request") {
        const contactCheck = validateMerchantContact(contactName, phone);
        const nextErrors: { section?: string; name?: string; business?: string; email?: string; phone?: string } = {};
        if (!joinSection) nextErrors.section = "اختار القسم اللي عايز تدخل فيه.";
        if (!contactCheck.ok && contactCheck.field === "name") nextErrors.name = contactCheck.message;
        if (!contactCheck.ok && contactCheck.field === "phone") nextErrors.phone = contactCheck.message;
        if (businessName.trim().length < 2) nextErrors.business = "اكتب اسم النشاط التجاري.";
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) nextErrors.email = "اكتب بريد إلكتروني صحيح.";
        if (Object.keys(nextErrors).length > 0) {
          setJoinErrors(nextErrors);
          return;
        }
        setJoinErrors({});
        // A captcha token that is still being verified, or one the verifier rejects,
        // is not a failed submission: both are retried here so the applicant never
        // sees a captcha error on their first try. A duplicate means an earlier
        // attempt already saved the application, so it is reported as received.
        let data: { applicationId?: unknown; pushRegistrationToken?: unknown; error?: unknown } | null = null;
        let lastError: Error | null = null;
        let handledMessage = "";
        for (let attempt = 0; attempt < 3; attempt += 1) {
          let captchaToken = "";
          try {
            captchaToken = await takeFreshTurnstileToken();
          } catch (captchaError) {
            handledMessage = captchaError instanceof Error ? captchaError.message : "تعذر التحقق من الحماية.";
            break;
          }
          const { data: result, error } = await supabase.functions.invoke("submit-tenant-application", {
            body: {
              contactName: contactName.trim(),
              businessName: businessName.trim(),
              email: em,
              phone: contactCheck.phone,
              notes: notes.trim(),
              requestedSection: joinSection,
              turnstileToken: captchaToken,
            },
          });
          if (!error) {
            data = result;
            lastError = null;
            break;
          }
          const response = (error as { context?: Response }).context;
          let serverMessage = "";
          let serverCode = "";
          if (response && typeof response.clone === "function") {
            try {
              const details = await response.clone().json() as { error?: unknown; code?: unknown };
              if (typeof details.error === "string") serverMessage = details.error;
              if (typeof details.code === "string") serverCode = details.code;
            } catch {
              // Keep the generic error when the server response is not JSON.
            }
          }
          if (serverCode === "turnstile_failed" || serverCode === "turnstile_not_ready") {
            // Each pass above already took a brand-new token, so this is the verifier
            // itself saying no. Retry a couple of times with a short backoff and only
            // then tell the applicant, naming the real reason.
            if (attempt < 2) {
              await new Promise((resolve) => window.setTimeout(resolve, 800 + attempt * 900));
              continue;
            }
            handledMessage = serverCode === "turnstile_not_ready"
              ? "اختبار الحماية لسه بيتأكد عند Cloudflare. استنى لحظة واضغط إرسال تاني."
              : "Cloudflare رفض اختبار الحماية (turnstile_failed). اضغط إرسال تاني، ولو اتكرر حدّث الصفحة وجرب.";
            break;
          }
          if (response?.status === 409 || /يوجد طلب سابق/.test(serverMessage)) {
            // The application is already saved from an earlier attempt: say so instead
            // of an error, so the same applicant does not submit it twice.
            handledMessage = "طلبك مسجل عندنا بالفعل بنفس البريد الإلكتروني. مش محتاج تبعته تاني، وهنراجع بياناتك ونتواصل معاك.";
            break;
          }
          lastError = new Error(serverMessage || error.message);
          break;
        }
        if (handledMessage) {
          // A message the loop already prepared is the whole answer; falling through
          // to the missing-application throw replaced it with a generic failure.
          setJoinErrors({ form: handledMessage });
          return;
        }
        if (lastError) throw lastError;
        const applicationId = data?.applicationId;
        const pushRegistrationToken = data?.pushRegistrationToken;
        if (data?.error) throw new Error(String(data.error));
        if (typeof applicationId !== "string" || typeof pushRegistrationToken !== "string") throw new Error("لم يتم استلام بيانات الطلب من الخادم.");
        // The application row exists from here on, so the receipt is shown before
        // anything else. The two notifications used to be awaited first, and a slow
        // WhatsApp send left a saved submission looking like nothing happened.
        setPendingApplicationId(applicationId);
        setPendingApplicationToken(pushRegistrationToken);
        setPushEnabled(false);
        setSent("وصل طلبك بنجاح. هنراجع بياناتك، ولو تمت الموافقة هنتواصل معاك على البريد الإلكتروني.");
        void (async () => {
          try { await notifyOwnerOfNewApplication({ data: { applicationId } }); }
          catch (notificationError) { console.warn("Could not notify platform owner about application", notificationError); }
          try { await notifyMerchantOfApplicationReceived({ data: { applicationId } }); }
          catch (notificationError) { console.warn("Could not send the WhatsApp confirmation to the applicant", notificationError); }
        })();
      } else {
        const recoveryToken = await ensureTurnstileToken();
        const { error } = await supabase.functions.invoke("request-password-recovery", {
          body: { email: em, turnstileToken: recoveryToken },
        });
        if (error) throw error;
        setSent("إذا كان البريد مسجلًا ستصلك رسالة لإعادة تعيين كلمة المرور.");
      }
    } catch (error) {
      if (mode === "request" || mode === "forgot" || mode === "login") {
        refreshTurnstileToken();
      }
      const message = error instanceof Error ? error.message : String(error ?? "");
      const code = typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code ?? "")
        : "";
      console.error("Authentication flow failed", { mode, code, message });
      if (mode === "request") {
        let formError = "";
        if (/تجاوز عدد المحاولات|تجاوز الحد المسموح لمحاولات الانضمام|يوجد طلب سابق بهذا البريد|تعذر التحقق من مصدر الطلب|تعذر التحقق من عدد المحاولات/.test(message)) {
          formError = message;
        } else if (code === "23505") {
          formError = "البريد الإلكتروني ده سبق تقديم طلب انضمام به. مسموح بطلب واحد فقط لكل بريد.";
        } else if (code === "22023") {
          formError = message;
        } else if (code === "PGRST202" || /submit_tenant_application/i.test(message)) {
          formError = "خدمة طلبات الانضمام بتتحدث. حاول مرة أخرى بعد قليل.";
        } else if (/fetch|network|offline|timeout/i.test(message)) {
          formError = "تعذر الاتصال بالخادم. افحص الإنترنت وحاول مرة أخرى.";
        } else {
          formError = "تعذر إرسال الطلب حاليًا. حاول مرة أخرى، ولو استمرت المشكلة تواصل مع الإدارة.";
        }
        setJoinErrors({ form: formError });
      } else if (mode === "forgot" && /تجاوز الحد المسموح|عدد المحاولات|مصدر الطلب/.test(message)) {
        toast.error(message);
      } else {
        toast.error(authErr(message));
      }
    } finally {
      setBusy(false);
    }
  }

  async function enableApplicationPush() {
    if (!pendingApplicationId || !pendingApplicationToken || pushBusy || pushEnabled) return;
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !window.isSecureContext) {
      toast.error("الإشعارات غير مدعومة في المتصفح الحالي. تقدر تكمل طلبك عادي.");
      return;
    }
    setPushBusy(true);
    let pushStage = "طلب إذن الإشعارات";
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.info("لم يتم تفعيل الإشعارات. تقدر تتابع طلبك من البريد الإلكتروني.");
        return;
      }

      pushStage = "تجهيز التطبيق على الجهاز";
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      if (!registration.pushManager) {
        throw new Error("المتصفح لا يدعم إشعارات Push على هذا الجهاز.");
      }

      pushStage = "تحميل مفتاح الإشعارات";
      const publicKey = await getPushPublicKey();
      if (!publicKey) throw new Error("مفتاح الإشعارات العام غير متاح على الخادم.");
      const encodedKey = publicKey.replace(/-/g, "+").replace(/_/g, "/");
      const paddedKey = encodedKey + "=".repeat((4 - encodedKey.length % 4) % 4);
      const applicationServerKey = Uint8Array.from(atob(paddedKey), (character) => character.charCodeAt(0));
      if (applicationServerKey.length !== 65 || applicationServerKey[0] !== 4) {
        throw new Error("إعداد مفتاح الإشعارات غير صحيح على الخادم.");
      }

      pushStage = "إنشاء اشتراك الإشعارات على الجهاز";
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing ?? await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
      const payload = subscription.toJSON();
      if (!payload.endpoint || !payload.keys?.p256dh || !payload.keys?.auth) {
        throw new Error("بيانات اشتراك الإشعارات غير مكتملة.");
      }

      pushStage = "حفظ اشتراك الإشعارات";
      const { data, error } = await supabase.functions.invoke("register-application-push", {
        body: { applicationId: pendingApplicationId, registrationToken: pendingApplicationToken, subscription: payload },
      });
      if (error) {
        const response = (error as { context?: Response }).context;
        let serverMessage = "";
        if (response && typeof response.clone === "function") {
          try {
            const details = await response.clone().json() as { error?: unknown };
            if (typeof details.error === "string") serverMessage = details.error;
          } catch {
            // Keep the generic, user-safe error when the server response is not JSON.
          }
        }
        console.error("Application push registration request failed", {
          status: response?.status,
          message: error.message,
          serverMessage,
        });
        throw new Error(serverMessage || "تعذر حفظ اشتراك الإشعارات على الخادم. جرّب مرة أخرى.");
      }
      if (data?.error) throw new Error(String(data.error));
      setPushEnabled(true);
      setPendingApplicationToken(null);
      toast.success("تم تفعيل إشعارات قبول الطلب على هذا الجهاز.");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "خطأ غير معروف";
      console.warn("Could not enable application push notifications", { stage: pushStage, detail });
      toast.error(`تعذر ${pushStage}: ${detail}. تقدر تكمل طلبك عادي.`);
    } finally {
      setPushBusy(false);
    }
  }

  if (deletedAccountNotice && !maintenanceOwnerEntry) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-white px-4 py-8 text-slate-900" dir="rtl">
        <div className="w-full max-w-lg">
          <div className="mb-5 flex justify-center"><Logo size="lg" /></div>
          <div className="rounded-3xl border border-slate-200 bg-white p-5 text-center shadow-sm sm:p-7">
            <h1 className="text-xl font-bold">{deletedAccountNotice === "completed" ? "تم حذف حسابك نهائيًا" : "الحذف النهائي للحساب قيد التنفيذ"}</h1>
            <p className="mt-2 text-sm leading-7 text-slate-600">{deletedAccountNotice === "completed" ? "الحساب ده لم يعد متاحًا لتسجيل الدخول. لو محتاج استفسار أو مراجعة، ابعت رسالة لإدارة المنصة من خلال الدعم المستقل." : "بدأت عملية حذف الحساب وتم إيقاف مساحة النشاط. تقدر تتواصل مع إدارة المنصة من خلال الدعم المستقل."}</p>
            {showDeletedSupport ? (
              <AccountAccessSupportForm accountStatus="deleted" onBack={() => setShowDeletedSupport(false)} />
            ) : (
              <>
                <Button className="mt-5 w-full" onClick={() => setShowDeletedSupport(true)}>الدعم الفني</Button>
                <Button className="mt-2 w-full" variant="outline" onClick={() => {
                  try { localStorage.removeItem("nl-account-deleted"); } catch { /* Storage may be unavailable. */ }
                  setDeletedAccountNotice(null);
                }}>
                  تسجيل الدخول بحساب آخر
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const isRequest = mode === "request";
  return (
    <>
    <div className="relative flex min-h-dvh flex-col overflow-x-hidden bg-background px-4 py-6">
      <div aria-hidden="true" className="pointer-events-none absolute -top-24 -end-24 size-72 rounded-full bg-[#e30613]/12 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -start-24 size-80 rounded-full bg-[#6f2c91]/14 blur-3xl" />
      {isRequest && joinSection && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 transition-colors duration-500 ${joinSection === "we" ? "bg-gradient-to-b from-[#6f2c91]/22 via-[#6f2c91]/10 to-[#6f2c91]/5" : "bg-gradient-to-b from-[#e30613]/22 via-[#e30613]/10 to-[#e30613]/5"}`}
        />
      )}
      <div className="relative z-10 flex flex-1 flex-col items-center justify-center">
        <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <span className="text-4xl font-bold tracking-tight text-foreground" dir="ltr">Net Lite</span>
          <div className="flex items-center gap-3" aria-hidden="true">
            <img src={ETISALAT_LOGO_URL} alt="" className="h-7 object-contain" loading="eager" decoding="async" />
            <span className="h-6 w-px bg-border" />
            <img src={WE_LOGO_URL} alt="" className="h-7 object-contain" loading="eager" decoding="async" />
          </div>
        </div>
        <div className="rounded-3xl border bg-card p-6 shadow-sm">
          <h1 className="mb-5 text-xl font-bold">
            {ownerMfa ? "تأكيد هوية مالك المنصة" : mode === "login" ? "تسجيل الدخول" : isRequest ? "طلب الانضمام إلى Net Lite" : "نسيت كلمة المرور"}
          </h1>
          {ownerMfaError && !ownerMfa && <p className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{ownerMfaError}</p>}
          {ownerMfa ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                <ShieldCheck className="size-5 shrink-0" />
                <p>كلمة المرور صحيحة. أكمل التحقق الإضافي قبل فتح لوحة المالك.</p>
              </div>
              {ownerMfa.mode === "enroll" && (
                <div className="space-y-3 text-center">
                  <p className="text-sm leading-6 text-muted-foreground">امسح رمز QR بتطبيق Google Authenticator أو أي تطبيق TOTP، وبعدها اكتب الرمز الظاهر في التطبيق.</p>
                  {ownerMfa.qrCode && <img src={ownerMfa.qrCode} alt="رمز إعداد تطبيق المصادقة" className="mx-auto h-44 w-44 rounded-xl border bg-white p-2" />}
                  {ownerMfa.secret && <div className="rounded-xl bg-muted p-3 text-start"><p className="mb-1 text-xs text-muted-foreground">المفتاح اليدوي للاحتفاظ بنسخة احتياطية</p><code dir="ltr" className="break-all text-sm">{ownerMfa.secret}</code></div>}
                </div>
              )}
              {ownerMfa.mode === "challenge" && <p className="text-sm text-muted-foreground">افتح تطبيق المصادقة المرتبط بحساب المالك واكتب الرمز الحالي المكوّن من 6 أرقام.</p>}
              <form onSubmit={verifyOwnerMfa} className="space-y-3">
                <Field label="رمز التحقق">
                  <Input dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" className="text-center text-lg tracking-[0.35em]" value={ownerMfaCode} onChange={(event) => setOwnerMfaCode(event.target.value.replace(/\\D/g, "").slice(0, 6))} />
                </Field>
                {ownerMfaError && <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{ownerMfaError}</p>}
                <Button type="submit" className="w-full" disabled={ownerMfaBusy || ownerMfaCode.length !== 6}>
                  {ownerMfaBusy ? <Loader2 className="animate-spin" /> : <ShieldCheck className="size-4" />}
                  تأكيد وفتح لوحة المالك
                </Button>
              </form>
              <Button type="button" variant="outline" className="w-full" onClick={() => void cancelOwnerMfa()}>إلغاء وتسجيل الخروج</Button>
            </div>
          ) : sent ? (
            <div className="space-y-4">
              <p className="rounded-xl bg-success-soft p-3 text-sm text-success">{sent}</p>
              {pendingApplicationId && (
                <div className="space-y-2">
                  <Button className="w-full" variant="outline" disabled={pushBusy || pushEnabled} onClick={() => void enableApplicationPush()}>
                    {pushBusy ? "جارٍ تفعيل الإشعارات..." : pushEnabled ? "تم تفعيل إشعارات قبول الطلب" : "تفعيل إشعارات قبول الطلب"}
                  </Button>
                  <p className="text-xs text-muted-foreground">اضغط للسماح بإشعارات الموقع. لو رفضت، هنفضل نتواصل معاك على البريد الإلكتروني.</p>
                </div>
              )}
              <Button className="w-full" variant="outline" onClick={() => { setSent(null); setPendingApplicationId(null); setPendingApplicationToken(null); setPushEnabled(false); setMode("login"); }}>
                العودة لتسجيل الدخول
              </Button>
            </div>
          ) : isRequest && !joinSection ? (
            <div className="space-y-3">
              <p className="text-center text-sm font-medium">اختار القسم اللي عايز تدخل فيه</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setJoinSection("etisalat")}
                  className="flex flex-col items-center gap-2 rounded-2xl border-2 border-transparent bg-[#e30613]/5 p-5 transition hover:border-[#e30613] hover:bg-[#e30613]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e30613]"
                >
                  <img src={ETISALAT_LOGO_URL} alt="اتصالات" className="h-10 object-contain" loading="eager" decoding="async" />
                </button>
                <button
                  type="button"
                  onClick={() => setJoinSection("we")}
                  className="flex flex-col items-center gap-2 rounded-2xl border-2 border-transparent bg-[#6f2c91]/5 p-5 transition hover:border-[#6f2c91] hover:bg-[#6f2c91]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6f2c91]"
                >
                  <img src={WE_LOGO_URL} alt="WE" className="h-10 object-contain" loading="eager" decoding="async" />
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              {isRequest && (
                <>
                  <div className={`flex items-center justify-between gap-2 rounded-xl border p-2 ${joinSection === "we" ? "border-[#6f2c91]/40 bg-[#6f2c91]/5" : "border-[#e30613]/40 bg-[#e30613]/5"}`}>
                    <img src={joinSection === "we" ? WE_LOGO_URL : ETISALAT_LOGO_URL} alt={joinSection === "we" ? "شعار WE" : "شعار اتصالات"} className="h-7 object-contain" />
                    <button type="button" className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" onClick={() => setJoinSection(null)}>
                      تغيير القسم
                    </button>
                  </div>
                  <Field label="اسمك">
                    <Input autoComplete="name" value={contactName} onChange={(e) => { setContactName(e.target.value); setJoinErrors((prev) => ({ ...prev, name: undefined })); }} />
                    {joinErrors.name ? <p className="mt-1 text-xs text-destructive">{joinErrors.name}</p> : null}
                  </Field>
                  <Field label="اسم النشاط التجاري">
                    <Input value={businessName} onChange={(e) => { setBusinessName(e.target.value); setJoinErrors((prev) => ({ ...prev, business: undefined })); }} />
                    {joinErrors.business ? <p className="mt-1 text-xs text-destructive">{joinErrors.business}</p> : null}
                  </Field>
                </>
              )}
              <Field label="البريد الإلكتروني">
                <Input type="email" dir="ltr" className="text-start" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setJoinErrors((prev) => ({ ...prev, email: undefined, form: undefined })); }} />
                {isRequest && joinErrors.email ? <p className="mt-1 text-xs text-destructive">{joinErrors.email}</p> : null}
              </Field>
              {isRequest && (
                <>
                  <Field label="رقم الواتساب الخاص بك">
                    <Input type="tel" dir="ltr" inputMode="tel" autoComplete="tel" className="text-start" value={phone} onChange={(e) => { setPhone(e.target.value); setJoinErrors((prev) => ({ ...prev, phone: undefined })); }} placeholder="01xxxxxxxxx" />
                    {joinErrors.phone ? <p className="mt-1 text-xs text-destructive">{joinErrors.phone}</p> : null}
                  </Field>
                  <Field label="ملاحظات إضافية (اختياري)">
                    <Textarea
                      ref={notesRef}
                      rows={1}
                      value={notes}
                      onChange={(e) => {
                        setNotes(e.target.value);
                        fitNotes();
                      }}
                      onInput={() => {
                        fitNotes();
                        scrollNotesIntoView();
                      }}
                      onFocus={() => {
                        // A fresh focus starts clean: a tap that released the
                        // room earlier must not silence this one.
                        pointerReleaseRef.current = false;
                        setNotesFocused(true);
                        fitNotes();
                        bringNotesUp();
                      }}
                      onBlur={() => {
                        takeRoomAway(!pointerReleaseRef.current);
                        pointerReleaseRef.current = false;
                      }}
                      className="min-h-[42px] max-h-[88px] resize-none overflow-hidden"
                      placeholder="عرفنا باختصار طبيعة نشاطك..."
                    />
                  </Field>
                  <p className="text-xs text-muted-foreground">إرسال الطلب لا ينشئ حسابًا تلقائيًا. دخول المنصة متاح بعد مراجعة الطلب والموافقة عليه.</p>
                </>
              )}
              {mode !== "forgot" && !isRequest && (
                <div>
                  <Field label="كلمة المرور">
                    <div className="flex items-center gap-2">
                      <Input
                        type={showPassword ? "text" : "password"}
                        dir="ltr"
                        className="text-start"
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => { setPassword(e.target.value); setLoginError(""); }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((value) => !value)}
                        className="flex size-10 shrink-0 items-center justify-center rounded-md border border-input bg-background text-muted-foreground transition-colors hover:text-foreground"
                        aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                        title={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                      >
                        {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                  </Field>
                  {mode === "login" && (
                    <button type="button" onClick={() => setMode("forgot")} className="mt-1 block text-start text-xs text-muted-foreground hover:text-foreground">
                      نسيت كلمة المرور؟
                    </button>
                  )}
                </div>
              )}
              {loginError && <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{loginError}</p>}
              {/* One stable mount point for the challenge, so switching modes never leaves it unmounted. */}
              <div ref={turnstileContainerRef} className="flex justify-center" />
              {isRequest && joinErrors.form ? (
                <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">{joinErrors.form}</p>
              ) : null}
              <Button type="submit" size="lg" className="w-full bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />}
                {mode === "login" ? "دخول" : isRequest ? "إرسال طلب الانضمام" : "إرسال رابط الاستعادة"}
              </Button>
              {/* Scrollable room beneath the whole form while the notes field is
                  focused, so the field can sit above the keyboard even when it
                  is the last thing on the page. It sits below the button, so
                  nothing on the form moves when it appears or disappears. */}
            </form>
          )}
          {!maintenanceOwnerEntry && !sent && !ownerMfa && (
            <div className="mt-5 flex flex-col items-center gap-2 text-sm">
              {mode === "login" ? (
                <button className="font-medium hover:underline" onClick={() => setMode("request")}>طلب الانضمام كتاجر جديد</button>
              ) : (
                <button className="font-medium hover:underline" onClick={() => setMode("login")}>لديك حساب؟ تسجيل الدخول</button>
              )}
            </div>
          )}
        </div>
        </div>
      </div>
      {supportWhatsapp ? (
        <p className="relative z-10 pt-6 pb-2 text-center text-sm text-muted-foreground">
          مش عارف تدخل؟{" "}
          <a
            href={`https://wa.me/${supportWhatsapp.replace(/\D/g, "")}?text=${encodeURIComponent("مش عارف أدخل على Net Lite")}`}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            كلمنا واتساب
          </a>
        </p>
      ) : null}
    </div>
    {/* Room for the phone keyboard, in the page below everything the merchant
        sees. It only ever lengthens the page so the notes field can rise above
        the keyboard: it has no colour of its own, it sits outside the card and
        outside the page's own background, and it is put back to zero height the
        moment the keyboard closes. */}
    <div ref={roomRef} aria-hidden style={{ height: 0 }} />
    </>
  );
}
