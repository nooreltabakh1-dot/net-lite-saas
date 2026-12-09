export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SESSION_SECRET: string;
  BOOTSTRAP_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
}

type Role = "platform_admin" | "owner" | "manager" | "staff";
type Session = { sub: string; role: Role; tenantId: string | null; exp: number };
type UserRow = { id: string; tenant_id: string | null; full_name: string; email: string; password_hash: string; role: Role; is_active: number };

const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const id = () => crypto.randomUUID();
const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const unb64url = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));

async function passwordHash(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" }, key, 256);
  return `pbkdf2$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
}
async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltText, hashText] = stored.split("$");
  if (scheme !== "pbkdf2" || !saltText || !hashText) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: unb64url(saltText), iterations: 310000, hash: "SHA-256" }, key, 256);
  const actual = new Uint8Array(bits), expected = unb64url(hashText);
  return actual.length === expected.length && actual.every((v, i) => v === expected[i]);
}
async function sign(payload: unknown, secret: string): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return body + "." + b64url(new Uint8Array(sig));
}
async function readSession(request: Request, secret: string): Promise<Session | null> {
  const cookie = request.headers.get("cookie") || "";
  const token = cookie.split(";").map(v => v.trim()).find(v => v.startsWith("nl_session="))?.slice(11);
  if (!token || !secret) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  try {
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, unb64url(signature), enc.encode(body));
    if (!valid) return null;
    const session = JSON.parse(new TextDecoder().decode(unb64url(body))) as Session;
    if (!session.sub || session.exp < Date.now() || !session.role) return null;
    return session;
  } catch { return null; }
}
const cookie = (value: string, maxAge: number) => `nl_session=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
const readCookie = (request: Request, name: string) => (request.headers.get("cookie") || "").split(";").map(v => v.trim()).find(v => v.startsWith(name + "="))?.slice(name.length + 1) || "";
const googleStateCookie = (value: string, maxAge: number) => `nl_google_state=${value}; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/google; Max-Age=${maxAge}`;
const redirectWithCookies = (location: string, cookies: string[] = []) => { const headers = new Headers({ location, "cache-control": "no-store" }); for (const value of cookies) headers.append("set-cookie", value); return new Response(null, { status: 302, headers }); };
async function bodyJson(request: Request): Promise<Record<string, unknown> | null> {
  try { const value = await request.json(); return value && typeof value === "object" ? value as Record<string, unknown> : null; } catch { return null; }
}
const text = (value: unknown, max = 200) => typeof value === "string" ? value.trim().slice(0, max) : "";
const emailValid = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const slugify = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health" && request.method === "GET") {
      try { await env.DB.prepare("SELECT 1").first(); return json({ ok: true, service: "net-lite-saas", database: "connected" }); }
      catch { return json({ ok: false, service: "net-lite-saas", database: "unavailable" }, 503); }
    }
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return json({ error: "Server session configuration is incomplete" }, 503);

    if (request.method !== "GET" && request.headers.get("origin") && request.headers.get("origin") !== url.origin) return json({ error: "Origin not allowed" }, 403);

    if (url.pathname === "/api/setup/bootstrap" && request.method === "POST") {
      const input = await bodyJson(request);
      if (!input || !env.BOOTSTRAP_SECRET || text(input.bootstrapSecret, 300) !== env.BOOTSTRAP_SECRET) return json({ error: "Invalid setup authorization" }, 403);
      const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'platform_admin'").first<{count:number}>();
      if ((count?.count || 0) > 0) return json({ error: "Initial administrator already exists" }, 409);
      const name = text(input.fullName, 100), email = text(input.email, 190).toLowerCase(), password = text(input.password, 200);
      if (!name || !emailValid(email) || password.length < 12) return json({ error: "Enter a name, valid email, and password of at least 12 characters" }, 400);
      const userId = id(), hash = await passwordHash(password);
      await env.DB.prepare("INSERT INTO users (id, tenant_id, full_name, email, password_hash, role) VALUES (?, NULL, ?, ?, ?, 'platform_admin')").bind(userId, name, email, hash).run();
      return json({ ok: true, message: "Platform administrator created. Remove the bootstrap secret after setup." }, 201);
    }

    if (url.pathname === "/api/auth/google/start" && request.method === "GET") {
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return json({ error: "Google sign-in is not configured yet" }, 503);
      const state = b64url(crypto.getRandomValues(new Uint8Array(32)));
      const nonce = b64url(crypto.getRandomValues(new Uint8Array(32)));
      const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))));
      const stateCookie = await sign({ state, nonce, verifier, exp: Date.now() + 10 * 60 * 1000 }, env.SESSION_SECRET);
      const redirectUri = url.origin + "/api/auth/google/callback";
      const googleUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      googleUrl.search = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        nonce,
        state, nonce, code_challenge: challenge, code_challenge_method: "S256",
        prompt: "select_account"
      }).toString();
      return redirectWithCookies(googleUrl.toString(), [googleStateCookie(stateCookie, 600)]);
    }

    if (url.pathname === "/api/auth/google/callback" && request.method === "GET") {
      const fail = (reason: string) => redirectWithCookies(url.origin + "/?google_error=" + encodeURIComponent(reason), [googleStateCookie("", 0)]);
      const state = url.searchParams.get("state") || "";
      const savedState = readCookie(request, "nl_google_state");
      const code = url.searchParams.get("code") || "";
      let oauth: {state:string;nonce:string;verifier:string;exp:number}|null = null;
      try {
        const [payload, signature] = savedState.split(".");
        const key = await crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
        if (payload && signature && await crypto.subtle.verify("HMAC", key, unb64url(signature), enc.encode(payload))) oauth = JSON.parse(new TextDecoder().decode(unb64url(payload)));
      } catch {}
      if (!state || !oauth || state !== oauth.state || oauth.exp < Date.now()) return fail("state");
      if (url.searchParams.get("error")) return fail("cancelled");
      if (!code || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return fail("config");
      try {
        const redirectUri = url.origin + "/api/auth/google/callback";
        const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: redirectUri,
            grant_type: "authorization_code",
            code_verifier: oauth.verifier
          })
        });
        if (!tokenResponse.ok) return fail("token");
        const tokenData = await tokenResponse.json() as { id_token?: string };
        if (!tokenData.id_token) return fail("token");
        const verifyResponse = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(tokenData.id_token));
        if (!verifyResponse.ok) return fail("verify");
        const claims = await verifyResponse.json() as { aud?: string; iss?: string; exp?: string; email?: string; email_verified?: string; name?: string; nonce?: string };
        if (claims.aud !== env.GOOGLE_CLIENT_ID || !["accounts.google.com", "https://accounts.google.com"].includes(claims.iss || "") ||
            Number(claims.exp || 0) * 1000 <= Date.now() || claims.email_verified !== "true" || claims.nonce !== oauth.nonce || !claims.email || !emailValid(claims.email)) return fail("verify");
        const email = claims.email.toLowerCase();
        const user = await env.DB.prepare("SELECT id, tenant_id, full_name, email, password_hash, role, is_active FROM users WHERE email = ?").bind(email).first<UserRow>();
        if (!user || !user.is_active) return fail("unauthorized");
        if (user.tenant_id) {
          const tenant = await env.DB.prepare("SELECT status FROM tenants WHERE id = ?").bind(user.tenant_id).first<{status:string}>();
          if (!tenant || tenant.status === "suspended") return fail("suspended");
        }
        const session: Session = { sub: user.id, role: user.role, tenantId: user.tenant_id, exp: Date.now() + 8 * 60 * 60 * 1000 };
        const token = await sign(session, env.SESSION_SECRET);
        return redirectWithCookies(url.origin + "/", [cookie(token, 8 * 60 * 60), googleStateCookie("", 0)]);
      } catch { return fail("server"); }
    }

    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      const input = await bodyJson(request);
      const email = text(input?.email, 190).toLowerCase(), password = text(input?.password, 200);
      const user = await env.DB.prepare("SELECT id, tenant_id, full_name, email, password_hash, role, is_active FROM users WHERE email = ?").bind(email).first<UserRow>();
      if (!user || !user.is_active || !(await verifyPassword(password, user.password_hash))) return json({ error: "البريد الإلكتروني أو كلمة المرور غير صحيحة" }, 401);
      if (user.tenant_id) {
        const tenant = await env.DB.prepare("SELECT status FROM tenants WHERE id = ?").bind(user.tenant_id).first<{status:string}>();
        if (!tenant || tenant.status === "suspended") return json({ error: "الحساب موقوف حاليًا" }, 403);
      }
      const session: Session = { sub: user.id, role: user.role, tenantId: user.tenant_id, exp: Date.now() + 8 * 60 * 60 * 1000 };
      const token = await sign(session, env.SESSION_SECRET);
      return json({ ok: true, user: { id: user.id, name: user.full_name, email: user.email, role: user.role, tenantId: user.tenant_id } }, 200, { "set-cookie": cookie(token, 8 * 60 * 60) });
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });

    const session = await readSession(request, env.SESSION_SECRET);
    if (url.pathname === "/api/auth/me" && request.method === "GET") {
      if (!session) return json({ user: null }, 200);
      const user = await env.DB.prepare("SELECT id, full_name, email, role, tenant_id FROM users WHERE id = ? AND is_active = 1").bind(session.sub).first<{id:string;full_name:string;email:string;role:Role;tenant_id:string|null}>();
      return user ? json({ user: { id:user.id, name:user.full_name, email:user.email, role:user.role, tenantId:user.tenant_id } }) : json({ user:null });
    }
    if (!session) return json({ error: "Authentication required" }, 401);

    if (url.pathname === "/api/admin/tenants" && request.method === "GET") {
      if (session.role !== "platform_admin") return json({ error: "Forbidden" }, 403);
      const result = await env.DB.prepare("SELECT t.id, t.name, t.slug, t.status, t.created_at, COUNT(DISTINCT c.id) AS customers_count FROM tenants t LEFT JOIN customers c ON c.tenant_id = t.id GROUP BY t.id ORDER BY t.created_at DESC LIMIT 200").all();
      return json({ tenants: result.results });
    }
    if (url.pathname === "/api/admin/tenants" && request.method === "POST") {
      if (session.role !== "platform_admin") return json({ error: "Forbidden" }, 403);
      const input = await bodyJson(request);
      const name = text(input?.name, 120), ownerName = text(input?.ownerName, 100), email = text(input?.ownerEmail, 190).toLowerCase(), password = text(input?.ownerPassword, 200);
      if (!name || !ownerName || !emailValid(email) || password.length < 12) return json({ error: "بيانات التاجر غير مكتملة أو كلمة المرور أقل من 12 حرفًا" }, 400);
      const slug = slugify(text(input?.slug, 80) || name);
      if (!slug) return json({ error: "اسم التاجر غير صالح" }, 400);
      const tenantId = id(), userId = id(), hash = await passwordHash(password);
      try {
        await env.DB.batch([
          env.DB.prepare("INSERT INTO tenants (id,name,slug,status) VALUES (?,?,?,'trial')").bind(tenantId,name,slug),
          env.DB.prepare("INSERT INTO users (id,tenant_id,full_name,email,password_hash,role) VALUES (?,?,?,?,?,'owner')").bind(userId,tenantId,ownerName,email,hash)
        ]);
      } catch { return json({ error: "تعذر إنشاء التاجر. تأكد أن اسم الرابط والبريد غير مستخدمين." }, 409); }
      return json({ ok:true, tenant:{id:tenantId,name,slug,status:"trial"}, owner:{id:userId,name:ownerName,email} },201);
    }

    if (!session.tenantId || !["owner","manager","staff"].includes(session.role)) return json({ error: "Tenant account required" }, 403);
    const tenantId = session.tenantId;
    if (url.pathname === "/api/dashboard" && request.method === "GET") {
      const [customers, active, due, plans] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS n FROM customers WHERE tenant_id = ?").bind(tenantId).first<{n:number}>(),
        env.DB.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE tenant_id = ? AND status = 'active'").bind(tenantId).first<{n:number}>(),
        env.DB.prepare("SELECT COUNT(*) AS n FROM invoices WHERE tenant_id = ? AND status IN ('unpaid','partial')").bind(tenantId).first<{n:number}>(),
        env.DB.prepare("SELECT COUNT(*) AS n FROM plans WHERE tenant_id = ? AND is_active = 1").bind(tenantId).first<{n:number}>()
      ]);
      return json({ stats:{customers:customers?.n||0,activeSubscriptions:active?.n||0,unpaidInvoices:due?.n||0,activePlans:plans?.n||0} });
    }
    if (url.pathname === "/api/customers" && request.method === "GET") {
      const q = text(url.searchParams.get("q"), 80);
      const result = q
        ? await env.DB.prepare("SELECT id,customer_code,full_name,phone,address,status,created_at FROM customers WHERE tenant_id = ? AND (full_name LIKE ? OR phone LIKE ?) ORDER BY created_at DESC LIMIT 100").bind(tenantId, `%${q}%`, `%${q}%`).all()
        : await env.DB.prepare("SELECT id,customer_code,full_name,phone,address,status,created_at FROM customers WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100").bind(tenantId).all();
      return json({ customers:result.results });
    }
    if (url.pathname === "/api/customers" && request.method === "POST") {
      if (session.role === "staff") return json({ error:"صلاحية إضافة العملاء غير متاحة" },403);
      const input = await bodyJson(request);
      const name = text(input?.fullName,120), phone = text(input?.phone,30), code = text(input?.customerCode,50), address = text(input?.address,250), notes = text(input?.notes,1000);
      if (!name || !phone) return json({ error:"اسم العميل ورقم الهاتف مطلوبان" },400);
      const customerId = id();
      try {
        await env.DB.prepare("INSERT INTO customers (id,tenant_id,customer_code,full_name,phone,address,notes) VALUES (?,?,?,?,?,?,?)").bind(customerId,tenantId,code||null,name,phone,address||null,notes||null).run();
      } catch { return json({ error:"تعذر إضافة العميل. قد يكون كود العميل مستخدمًا بالفعل." },409); }
      return json({ ok:true, customer:{id:customerId,fullName:name,phone} },201);
    }
    if (url.pathname === "/api/plans" && request.method === "GET") {
      const result = await env.DB.prepare("SELECT id,name,speed_label,price_minor,billing_period,is_active FROM plans WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100").bind(tenantId).all();
      return json({ plans:result.results });
    }
    if (url.pathname === "/api/plans" && request.method === "POST") {
      if (session.role === "staff") return json({ error:"صلاحية إدارة الباقات غير متاحة" },403);
      const input = await bodyJson(request);
      const name = text(input?.name,100), speed = text(input?.speedLabel,50);
      const price = Number(input?.priceMinor), period = text(input?.billingPeriod,20) || "monthly";
      if (!name || !Number.isSafeInteger(price) || price < 0 || !["monthly","quarterly","yearly"].includes(period)) return json({ error:"بيانات الباقة غير صحيحة" },400);
      const planId = id();
      await env.DB.prepare("INSERT INTO plans (id,tenant_id,name,speed_label,price_minor,billing_period) VALUES (?,?,?,?,?,?)").bind(planId,tenantId,name,speed||null,price,period).run();
      return json({ ok:true,plan:{id:planId,name,speedLabel:speed,priceMinor:price,billingPeriod:period} },201);
    }
    return json({ error:"Not found" },404);
  }
} satisfies ExportedHandler<Env>;
