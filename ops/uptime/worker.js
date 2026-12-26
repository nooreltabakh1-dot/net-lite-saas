// net-lite-uptime
// Checks the Net Lite site on a cron schedule and messages Noor on Telegram when
// it goes down and when it comes back.
//
//   GET /status          current state as JSON (small, no key needed)
//   GET /check?key=KEY   run a check now, store it, message if the state changed
//   GET /test?key=KEY    send a test Telegram message without touching the state
//   GET /usage?key=KEY   read the database usage level now and alert if needed
//   GET /slow?key=KEY    read the slow-query level now and alert if needed
//
// Bindings:
//   STATE                KV namespace: "current" state, the discovered "chat_id"
//                        and the last database usage reading
//   SITE                 service binding to the net worker (same account)
//   TELEGRAM_BOT_TOKEN   secret from @BotFather
//   TELEGRAM_CHAT_ID     optional; found automatically from getUpdates
//   TARGET               plain variable, the public address to check
//   SUPABASE_URL         plain variable, the project's REST address
//   SUPABASE_PUBLISHABLE_KEY
//                        plain variable, the public key the site already ships;
//                        it can only call the usage-level function, which
//                        answers ok, half or near and nothing else
//   KEY                  admin key for the manual endpoints /check, /test,
//                        /usage and /backup. When it is not set, those
//                        endpoints refuse
//                        every request instead of running unguarded.
//
// Why three ways to check: a Worker may not fetch another Worker on the same
// workers.dev zone (Cloudflare answers 404 "error code: 1042"), so the public
// address is read through a small public proxy, and the app itself is asked
// directly through the service binding. If the proxy is unreachable the binding
// still answers, so a proxy outage never looks like a site outage.
//
// Down means: no answer in 20 seconds, a status that is not 2xx, a page under
// 500 bytes, or a page that does not contain "Net Lite".

const DEFAULT_TARGET = "https://net.lite1.workers.dev";
const TIMEOUT_MS = 20000;
const STATE_KEY = "current";
const CHAT_KEY = "chat_id";
// Public-path probes, tried in order. The worker cannot fetch its own
// workers.dev zone directly (Cloudflare answers 1042), so the public address is
// read through an outside reader. More than one, because a single reader going
// down is exactly what left this probe dead while the site itself was fine.
const PUBLIC_PROBES = [
  { name: "jina", url: function (target) { return "https://r.jina.ai/" + target; } },
  { name: "allorigins", url: function (target) { return "https://api.allorigins.win/raw?url=" + encodeURIComponent(target); } },
];
const BACKUP_CRON = "17 2 * * *";
const BACKUP_WORKFLOW = "database-backup.yml";
const RATE_KEY = "rate-limits";
const BACKUP_MIN_GAP_MS = 30 * 60 * 1000;   // one backup request every 30 minutes
const BACKUP_PER_DAY = 2;                    // and at most two a day
const TEST_PER_HOUR = 3;                     // test messages: three an hour
const REPO = "nooreltabakh1-dot/net-lite-saas";
const PROXY_TIMEOUT_MS = 8000;

function nowIso() {
  return new Date().toISOString();
}

function fmt(value) {
  try {
    return new Date(value).toLocaleString("en-GB", {
      timeZone: "Africa/Cairo",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (e) {
    return String(value);
  }
}

function verdict(res, body, started, minBytes) {
  const min = typeof minBytes === "number" ? minBytes : 500;
  const ms = Date.now() - started;
  const out = { status: res ? res.status : null, ms: ms, bytes: body ? body.length : 0, checkedAt: nowIso() };
  if (!res) return Object.assign(out, { ok: false, reason: "no answer within " + (TIMEOUT_MS / 1000) + "s" });
  if (res.status < 200 || res.status > 299) {
    return Object.assign(out, { ok: false, reason: "HTTP " + res.status + " instead of 2xx", sample: (body || "").slice(0, 120) });
  }
  if (!body || body.length < min) {
    return Object.assign(out, { ok: false, reason: "page almost empty (" + (body ? body.length : 0) + " bytes)", sample: (body || "").slice(0, 120) });
  }
  if (body.indexOf("Net Lite") === -1) {
    return Object.assign(out, { ok: false, reason: "page is not the Net Lite app", sample: body.slice(0, 120) });
  }
  return Object.assign(out, { ok: true, reason: null });
}

async function probeUrl(url, label) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": "net-lite-uptime/1.1" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    return Object.assign(verdict(res, body, started), { via: label, available: true });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    return { ok: false, available: false, via: label, reason: "check failed: " + message, checkedAt: nowIso() };
  }
}

// The outside view comes from GitHub's own run of public-uptime-check.yml,
// which fetches the real public address with no proxy in between. Reading the
// run through GitHub's public API removes the rate-limited readers from the
// critical path, and a stalled check shows up as stale instead of passing
// silently.
const OUTSIDE_WORKFLOW = "public-uptime-check.yml";
const OUTSIDE_MAX_AGE_MS = 20 * 60 * 1000;

// GitHub allows 60 unauthenticated requests an hour per address, and a Worker
// shares its address with everyone else on Cloudflare, which is why the probe
// came back 403. The token the worker already holds for the backup dispatch
// lifts that to 5,000 an hour.
function githubHeaders(env) {
  const headers = { accept: "application/vnd.github+json", "user-agent": "net-lite-uptime/1.4" };
  if (env && env.GITHUB_TOKEN) headers.authorization = "Bearer " + env.GITHUB_TOKEN;
  return headers;
}

// GitHub's own scheduler has never fired public-uptime-check.yml on this
// repository, so the worker asks for a run itself whenever the newest one is
// missing or old. The token the worker already holds does the dispatch.
async function dispatchOutside(env) {
  if (!env || !env.GITHUB_TOKEN) return { dispatched: false, reason: "no token" };
  try {
    const r = await fetch("https://api.github.com/repos/" + REPO + "/actions/workflows/" + OUTSIDE_WORKFLOW + "/dispatches", {
      method: "POST",
      headers: { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "user-agent": "net-lite-uptime/1.5", "content-type": "application/json" },
      body: JSON.stringify({ ref: "main" }),
    });
    return { dispatched: r.status === 204, status: r.status };
  } catch (err) {
    return { dispatched: false, reason: err && err.message ? err.message : String(err) };
  }
}

async function probeGithub(env) {
  try {
    const res = await fetch("https://api.github.com/repos/" + REPO + "/actions/workflows/" + OUTSIDE_WORKFLOW + "/runs?per_page=1", {
      headers: githubHeaders(env),
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, available: false, via: "public", reason: "GitHub API answered HTTP " + res.status, checkedAt: nowIso() };
    }
    const data = await res.json();
    const run = data && data.workflow_runs && data.workflow_runs[0];
    if (!run) {
      await dispatchOutside(env);
      return { ok: false, available: false, via: "public", reason: "no public check run yet, asked GitHub for one", checkedAt: nowIso() };
    }
    const ageMs = Date.now() - Date.parse(run.created_at);
    const base = {
      via: "public", reader: "github", runId: run.id, runAt: run.created_at,
      ageMinutes: Math.round(ageMs / 60000), checkedAt: nowIso(), status: null, ms: null, bytes: null,
    };
    if (run.status !== "completed") {
      return Object.assign(base, { ok: false, available: false, reason: "the public check is still running" });
    }
    if (!(ageMs <= OUTSIDE_MAX_AGE_MS)) {
      await dispatchOutside(env);
      return Object.assign(base, { ok: false, available: false, reason: "the public check was stale (" + Math.round(ageMs / 60000) + " minutes old), asked GitHub for a fresh one" });
    }
    if (run.conclusion === "success") {
      return Object.assign(base, { ok: true, available: true, reason: null });
    }
    return Object.assign(base, { ok: false, available: true, reason: "the public check failed (" + run.conclusion + ")" });
  } catch (err) {
    return { ok: false, available: false, via: "public", reason: "GitHub API unreachable: " + (err && err.message ? err.message : String(err)), checkedAt: nowIso() };
  }
}

async function probeProxy(target, env) {
  const github = await probeGithub(env);
  if (github.available) return github;
  const failures = [github.reason || "github: no answer"];
  for (const probe of PUBLIC_PROBES) {
    const started = Date.now();
    try {
      const res = await fetch(probe.url(target), {
        redirect: "follow",
        headers: { "user-agent": "net-lite-uptime/1.2" },
        signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
      });
      const body = await res.text();
      // A reader returns text, which is shorter than the app HTML, so the
      // public path is judged on a smaller floor than the direct call.
      const out = verdict(res, body, started, 120);
      if (out.ok) return Object.assign(out, { via: "public", reader: probe.name, available: true });
      failures.push(probe.name + ": " + (out.reason || "not the app"));
    } catch (err) {
      failures.push(probe.name + ": " + (err && err.message ? err.message : String(err)));
    }
  }
  return { ok: false, available: false, via: "public", reason: "no public reader answered (" + failures.join("; ") + ")", checkedAt: nowIso() };
}
async function probeBinding(env, target) {
  if (!env.SITE || typeof env.SITE.fetch !== "function") {
    return { ok: false, available: false, via: "worker", reason: "no service binding", checkedAt: nowIso() };
  }
  const started = Date.now();
  try {
    const res = await env.SITE.fetch(new Request(target, { headers: { "user-agent": "net-lite-uptime/1.1" } }));
    const body = await res.text();
    return Object.assign(verdict(res, body, started), { via: "worker", available: true });
  } catch (err) {
    return { ok: false, available: false, via: "worker", reason: "worker call failed: " + (err && err.message ? err.message : String(err)), checkedAt: nowIso() };
  }
}

async function dispatchBackup(env, source) {
  if (!env.GITHUB_TOKEN) return { dispatched: false, reason: "GITHUB_TOKEN is not set" };
  const origin = source || "cloudflare-cron";
  try {
    const res = await fetch("https://api.github.com/repos/" + REPO + "/actions/workflows/" + BACKUP_WORKFLOW + "/dispatches", {
      method: "POST",
      headers: {
        authorization: "Bearer " + env.GITHUB_TOKEN,
        accept: "application/vnd.github+json",
        "user-agent": "net-lite-uptime/1.2",
        "content-type": "application/json",
      },
      body: JSON.stringify({ ref: "main", inputs: { source: origin } }),
    });
    const text = await res.text();
    return { dispatched: res.status === 204, status: res.status, source: origin, at: nowIso(), detail: text.slice(0, 200) };
  } catch (e) {
    return { dispatched: false, reason: "github request failed: " + (e && e.message ? e.message : String(e)) };
  }
}

// Rate limits for the manual endpoints, kept in KV so they survive restarts.
// The cron never passes through here: the nightly check and the nightly backup
// dispatch are not limited, only the endpoints a key holder can call by hand.
async function loadRate(env) {
  try {
    return JSON.parse((await env.STATE.get(RATE_KEY)) || "{}") || {};
  } catch (e) {
    return {};
  }
}

async function saveRate(env, r) {
  await env.STATE.put(RATE_KEY, JSON.stringify(r));
}

function utcDay(at) {
  return String(at).slice(0, 10);
}

async function takeBackupSlot(env) {
  const at = nowIso();
  const now = Date.now();
  const r = await loadRate(env);
  const last = r.backupLastAt ? Date.parse(r.backupLastAt) : 0;
  const day = utcDay(at);
  const usedToday = r.backupDay === day ? (r.backupCount || 0) : 0;
  // The daily cap is checked first: when the day is spent, waiting 30 minutes
  // would not help, so saying so is the useful answer.
  if (usedToday >= BACKUP_PER_DAY) {
    return {
      allowed: false,
      reason: "the daily limit of " + BACKUP_PER_DAY + " backup requests is already used",
      retryAfterSeconds: 0,
    };
  }
  if (last && now - last < BACKUP_MIN_GAP_MS) {
    return {
      allowed: false,
      reason: "a backup was already requested less than 30 minutes ago",
      retryAfterSeconds: Math.ceil((BACKUP_MIN_GAP_MS - (now - last)) / 1000),
    };
  }
  r.backupLastAt = at;
  r.backupDay = day;
  r.backupCount = usedToday + 1;
  await saveRate(env, r);
  return { allowed: true, usedToday: r.backupCount };
}

async function takeTestSlot(env) {
  const now = Date.now();
  const r = await loadRate(env);
  const recent = (Array.isArray(r.testAt) ? r.testAt : []).filter(function (t) {
    const ms = Date.parse(t);
    return !isNaN(ms) && now - ms < 60 * 60 * 1000;
  });
  if (recent.length >= TEST_PER_HOUR) {
    const oldest = Date.parse(recent[0]);
    return {
      allowed: false,
      reason: "the hourly limit of " + TEST_PER_HOUR + " test messages is already used",
      retryAfterSeconds: Math.max(1, Math.ceil((60 * 60 * 1000 - (now - oldest)) / 1000)),
    };
  }
  recent.push(new Date(now).toISOString());
  r.testAt = recent;
  await saveRate(env, r);
  return { allowed: true, usedThisHour: recent.length };
}

async function loadState(env) {
  const raw = await env.STATE.get(STATE_KEY);
  const empty = { state: "unknown", since: null, changedAt: null, reason: null, lastCheckAt: null, lastOkAt: null, consecutiveFailures: 0, totalChecks: 0, lastNotify: null, probes: [] };
  if (!raw) return empty;
  try {
    return Object.assign(empty, JSON.parse(raw));
  } catch (e) {
    return empty;
  }
}

async function resolveChatId(env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  if (env.TELEGRAM_CHAT_ID) return String(env.TELEGRAM_CHAT_ID);
  const saved = await env.STATE.get(CHAT_KEY);
  if (saved) return saved;
  try {
    const res = await fetch("https://api.telegram.org/bot" + token + "/getUpdates?limit=50");
    const data = await res.json();
    const updates = (data && data.result) || [];
    for (let i = updates.length - 1; i >= 0; i--) {
      const u = updates[i] || {};
      const chat = (u.message && u.message.chat) || (u.edited_message && u.edited_message.chat) || (u.channel_post && u.channel_post.chat) || (u.my_chat_member && u.my_chat_member.chat);
      if (chat && chat.id) {
        const id = String(chat.id);
        await env.STATE.put(CHAT_KEY, id);
        return id;
      }
    }
  } catch (e) {
    return null;
  }
  return null;
}

async function sendTelegram(env, text) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return { sent: false, reason: "TELEGRAM_BOT_TOKEN is not set" };
  const chatId = await resolveChatId(env);
  if (!chatId) return { sent: false, reason: "no chat id yet: send the bot any message, then run /check" };
  try {
    const res = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: text, disable_web_page_preview: true }),
    });
    const data = await res.json().catch(function () { return {}; });
    return { sent: res.ok && data && data.ok === true, status: res.status, error: (data && data.description) || null };
  } catch (e) {
    return { sent: false, reason: "telegram request failed: " + (e && e.message ? e.message : String(e)) };
  }
}

// ---- Database usage against the free plan -------------------------------
// The Supabase free plan stops writes when the database passes 500 MB, and the
// site keeps looking healthy while invoices and customers fail to save. The
// database answers one coarse question through a function that returns only a
// level, never a byte count: ok, half (250 MB) or near (350 MB, 70%). This
// worker asks at most once an hour and messages the owner when the answer
// changes to a level that needs a decision, once a day at most.
const USAGE_KEY = "db-usage";
const USAGE_INTERVAL_MS = 60 * 60 * 1000;        // ask the database at most once an hour
const USAGE_ALERT_GAP_MS = 20 * 60 * 60 * 1000;  // one message per level per day
const USAGE_MESSAGES = {
  half: "📦 قاعدة بيانات نت لايت وصلت نص الحد المجاني (٢٥٠ ميجا من ٥٠٠). لسه فيه مساحة، ومفيش حاجة اتأثرت. المطلوب بس إننا نتابع النمو ونخطط للترقية قبل ما تتملى.",
  near: "⚠️ قاعدة بيانات نت لايت وصلت ٧٠٪ من الحد المجاني (٣٥٠ ميجا من ٥٠٠). لو عدّت ٥٠٠ ميجا الحفظ هيتوقف: الفواتير والعملاء مش هيتسجلوا والموقع هيفضل شكله شغال. ده وقت الترقية لخطة Pro بـ٢٥ دولار في الشهر.",
};

async function readDatabaseUsageLevel(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    return { ok: false, reason: "usage check is not configured: SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY is missing" };
  }
  try {
    const res = await fetch(env.SUPABASE_URL + "/rest/v1/rpc/platform_database_usage_level", {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        authorization: "Bearer " + env.SUPABASE_PUBLISHABLE_KEY,
        "content-type": "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, reason: "usage query answered HTTP " + res.status };
    const level = (await res.text()).replace(/"/g, "").trim();
    if (level !== "ok" && level !== "half" && level !== "near") {
      return { ok: false, reason: "unexpected usage level: " + level.slice(0, 40) };
    }
    return { ok: true, level: level };
  } catch (err) {
    return { ok: false, reason: "usage query failed: " + (err && err.message ? err.message : String(err)) };
  }
}

async function loadUsage(env) {
  const raw = await env.STATE.get(USAGE_KEY);
  const empty = { checkedAt: null, checkedAtMs: null, level: null, ok: null, reason: null, alertedLevel: null, alertedAt: null, alertedAtMs: null, alertResult: null };
  if (!raw) return empty;
  try {
    return Object.assign(empty, JSON.parse(raw));
  } catch (e) {
    return empty;
  }
}

// A failed reading never raises an alert and never replaces the last known
// level: a probe that cannot reach the database is not evidence that the
// database is full.
async function checkDatabaseUsage(env, force) {
  const prev = await loadUsage(env);
  const at = Date.now();
  if (!force && prev.checkedAtMs && at - prev.checkedAtMs < USAGE_INTERVAL_MS) return prev;

  const read = await readDatabaseUsageLevel(env);
  const next = {
    checkedAt: nowIso(),
    checkedAtMs: at,
    ok: read.ok,
    level: read.ok ? read.level : prev.level,
    reason: read.ok ? null : read.reason,
    alertedLevel: prev.alertedLevel || null,
    alertedAt: prev.alertedAt || null,
    alertedAtMs: prev.alertedAtMs || null,
    alertResult: prev.alertResult || null,
  };

  if (!read.ok) {
    await env.STATE.put(USAGE_KEY, JSON.stringify(next));
    return next;
  }

  if (read.level === "ok") {
    next.alertedLevel = null;
    next.alertedAt = null;
    next.alertedAtMs = null;
    next.alertResult = null;
    await env.STATE.put(USAGE_KEY, JSON.stringify(next));
    return next;
  }

  const alreadySent = prev.alertedLevel === read.level && prev.alertedAtMs && at - prev.alertedAtMs < USAGE_ALERT_GAP_MS;
  if (!alreadySent) {
    const sent = await sendTelegram(env, USAGE_MESSAGES[read.level]);
    next.alertedLevel = read.level;
    next.alertedAt = nowIso();
    next.alertedAtMs = at;
    next.alertResult = sent && sent.sent ? "sent" : ("not sent: " + ((sent && (sent.reason || sent.error)) || "unknown"));
  }
  await env.STATE.put(USAGE_KEY, JSON.stringify(next));
  return next;
}

// ---- The site's own failures --------------------------------------------
// The uptime check notices a site that stops answering. It cannot see the
// quieter failure: pages that answer with an error, or a background job that
// stopped running. The app worker counts those into this same KV namespace, one
// counter per kind per hour (health:server-error:2026-12-25T17), and this check
// turns a high count into a Telegram message. A count that is missing means no
// failure was recorded, which is the normal case, not a fault.
const HEALTH_ALERT_KEY = "health-alert";
const HEALTH_GAP_MS = 60 * 60 * 1000;            // at most one message an hour per kind
const HEALTH_RULES = {
  "server-error": { threshold: 5, text: "⚠️ نت لايت رجّع أخطاء للمستخدمين في آخر ساعة (٥ مرات أو أكتر). الموقع بيرد، بس فيه صفحات بتفشل. محتاج نبص على السجلات." },
  "background-job": { threshold: 3, text: "⚠️ مهام نت لايت الخلفية فشلت في آخر ساعة (٣ مرات أو أكتر): الفواتير المجدولة أو الإشعارات ممكن تكون بتتأخر. محتاج نبص على السجلات." },
};

function healthHourKey(now) {
  return new Date(now).toISOString().slice(0, 13);
}

async function loadHealthAlerts(env) {
  const raw = await env.STATE.get(HEALTH_ALERT_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

async function checkPlatformHealth(env, force) {
  const at = Date.now();
  const hour = healthHourKey(at);
  const sent = await loadHealthAlerts(env);
  const result = { checkedAt: nowIso(), hour: hour, counts: {}, alerts: [] };

  for (const kind of Object.keys(HEALTH_RULES)) {
    const rule = HEALTH_RULES[kind];
    let count = 0;
    try {
      count = Number(await env.STATE.get("health:" + kind + ":" + hour)) || 0;
    } catch (e) {
      count = 0;
    }
    result.counts[kind] = count;
    if (count < rule.threshold) continue;

    const last = sent[kind] && sent[kind].atMs ? sent[kind].atMs : 0;
    if (!force && at - last < HEALTH_GAP_MS) {
      result.alerts.push({ kind: kind, count: count, sent: false, reason: "already sent this hour" });
      continue;
    }
    const message = await sendTelegram(env, rule.text + " (" + count + " في الساعة " + hour + ")");
    sent[kind] = { at: nowIso(), atMs: at, count: count };
    result.alerts.push({ kind: kind, count: count, sent: Boolean(message && message.sent), reason: (message && (message.reason || message.error)) || null });
  }

  await env.STATE.put(HEALTH_ALERT_KEY, JSON.stringify(sent));
  return result;
}

// ---- Slow queries -------------------------------------------------------
// The database answers one coarse question about its own statements: is any
// query against the app's tables averaging half a second or more over at least
// five calls. It returns a word, never a query text, a timing or a table name.
// This worker asks at most once an hour on the cron it already runs and
// messages the owner when the answer first turns slow, then once a day at
// most. A failed reading never alerts.
const SLOW_KEY = "slow-query";
const SLOW_INTERVAL_MS = 60 * 60 * 1000;
const SLOW_ALERT_GAP_MS = 20 * 60 * 60 * 1000;
const SLOW_MESSAGE = "🐢 في استعلام في قاعدة بيانات نت لايت بقى بطيء: متوسطه نص ثانية أو أكتر على ٥ مرات على الأقل. الموقع لسه شغال، بس ده أول حاجة بتتعب لما التجار يكتروا. محتاج نبص على الاستعلام ده قبل ما حد يحس بالبطء.";

async function readSlowQueryLevel(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    return { ok: false, reason: "slow-query check is not configured: SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY is missing" };
  }
  try {
    const res = await fetch(env.SUPABASE_URL + "/rest/v1/rpc/platform_slow_query_level", {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        authorization: "Bearer " + env.SUPABASE_PUBLISHABLE_KEY,
        "content-type": "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, reason: "slow-query check answered HTTP " + res.status };
    const level = (await res.text()).replace(/"/g, "").trim();
    if (level !== "ok" && level !== "slow") {
      return { ok: false, reason: "unexpected slow-query level: " + level.slice(0, 40) };
    }
    return { ok: true, level: level };
  } catch (err) {
    return { ok: false, reason: "slow-query check failed: " + (err && err.message ? err.message : String(err)) };
  }
}

async function loadSlowQuery(env) {
  const raw = await env.STATE.get(SLOW_KEY);
  const empty = { checkedAt: null, checkedAtMs: null, level: null, ok: null, reason: null, alertedAt: null, alertedAtMs: null, alertResult: null };
  if (!raw) return empty;
  try {
    return Object.assign(empty, JSON.parse(raw));
  } catch (e) {
    return empty;
  }
}

async function checkSlowQueries(env, force) {
  const prev = await loadSlowQuery(env);
  const at = Date.now();
  if (!force && prev.checkedAtMs && at - prev.checkedAtMs < SLOW_INTERVAL_MS) return prev;

  const read = await readSlowQueryLevel(env);
  const next = {
    checkedAt: nowIso(),
    checkedAtMs: at,
    ok: read.ok,
    level: read.ok ? read.level : prev.level,
    reason: read.ok ? null : read.reason,
    alertedAt: prev.alertedAt || null,
    alertedAtMs: prev.alertedAtMs || null,
    alertResult: prev.alertResult || null,
  };

  if (!read.ok) {
    await env.STATE.put(SLOW_KEY, JSON.stringify(next));
    return next;
  }

  if (read.level === "ok") {
    next.alertedAt = null;
    next.alertedAtMs = null;
    next.alertResult = null;
    await env.STATE.put(SLOW_KEY, JSON.stringify(next));
    return next;
  }

  const alreadySent = prev.alertedAtMs && at - prev.alertedAtMs < SLOW_ALERT_GAP_MS;
  if (!alreadySent) {
    const sent = await sendTelegram(env, SLOW_MESSAGE);
    next.alertedAt = nowIso();
    next.alertedAtMs = at;
    next.alertResult = sent && sent.sent ? "sent" : ("not sent: " + ((sent && (sent.reason || sent.error)) || "unknown"));
  }
  await env.STATE.put(SLOW_KEY, JSON.stringify(next));
  return next;
}

async function runAndStore(env, targetOverride, force) {
  const target = targetOverride || env.TARGET || DEFAULT_TARGET;
  const prev = await loadState(env);
  const at = nowIso();

  let probes;
  if (force === "down") {
    probes = [{ ok: false, available: true, via: "forced", reason: "forced failure for testing", status: null, ms: 0, bytes: 0, checkedAt: at }];
  } else {
    probes = await Promise.all([probeProxy(target, env), probeBinding(env, target)]);
  }

  // The app itself answers through the service binding, so that verdict wins.
  // The public leg goes through a third-party proxy and may fail for its own
  // reasons (a 429 from the proxy is not the site being down), so it is only
  // used when the binding cannot answer at all.
  const bound = probes.find(function (p) { return p.via === "worker" && p.available; });
  const proxied = probes.find(function (p) { return p.via === "public" && p.available; });
  const forcedProbe = probes.find(function (p) { return p.via === "forced"; });
  const chosen = forcedProbe || bound || proxied || null;

  if (!chosen) {
    const next = Object.assign({}, prev, {
      lastCheckAt: at,
      totalChecks: (prev.totalChecks || 0) + 1,
      unverified: true,
      probes: probes,
      target: target,
    });
    await env.STATE.put(STATE_KEY, JSON.stringify(next));
    return next;
  }

  const newState = chosen.ok ? "up" : "down";
  const changed = prev.state !== newState;

  let notify = null;
  if (changed && newState === "down") {
    notify = await sendTelegram(env, "🔴 الموقع وقع\n" + target + "\nالسبب: " + chosen.reason + "\nالوقت: " + fmt(at));
  } else if (changed && newState === "up" && prev.state === "down") {
    notify = await sendTelegram(env, "✅ الموقع رجع يشتغل\n" + target + "\nكان واقف من " + fmt(prev.since || prev.changedAt || at) + " لحد " + fmt(at));
  }

  const next = {
    state: newState,
    since: changed ? at : (prev.since || at),
    changedAt: changed ? at : (prev.changedAt || null),
    previousState: changed ? (prev.state || "unknown") : (prev.previousState || null),
    reason: chosen.ok ? null : chosen.reason,
    lastCheckAt: at,
    lastOkAt: chosen.ok ? at : (prev.lastOkAt || null),
    lastStatus: chosen.status || null,
    lastMs: chosen.ms || null,
    lastBytes: chosen.bytes || null,
    via: chosen.via,
    consecutiveFailures: chosen.ok ? 0 : (prev.consecutiveFailures || 0) + 1,
    totalChecks: (prev.totalChecks || 0) + 1,
    target: target,
    unverified: false,
    probes: probes,
    lastNotify: notify,
  };
  await env.STATE.put(STATE_KEY, JSON.stringify(next));
  return next;
}

function json(obj, status) {
  return new Response(JSON.stringify(obj, null, 2), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export default {
  async scheduled(event, env, ctx) {
    if (event.cron === BACKUP_CRON) {
      ctx.waitUntil(dispatchBackup(env, "cloudflare-cron"));
      return;
    }
    ctx.waitUntil(runAndStore(env, null));
    // Same cron, one more question: how full the database is. It asks the
    // database at most once an hour, so most of these calls only read KV.
    ctx.waitUntil(checkDatabaseUsage(env, false));
    // The same hour, one more question: has any of the app's queries got slow.
    ctx.waitUntil(checkSlowQueries(env, false));
    // And the failures the site counted for itself in the last hour.
    ctx.waitUntil(checkPlatformHealth(env, false));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const key = url.searchParams.get("key") || "";
    // Fail closed. If no admin key is configured, the manual endpoints stay shut:
    // only the cron runs checks, and only the cron dispatches a backup.
    const guarded = !env.KEY || key !== env.KEY;

    if (url.pathname === "/status") {
      const state = await loadState(env);
      const rate = await loadRate(env);
      const usage = await loadUsage(env);
      const slowQueries = await loadSlowQuery(env);
      const hour = healthHourKey(Date.now());
      const platformFailures = {};
      for (const kind of Object.keys(HEALTH_RULES)) {
        platformFailures[kind] = Number(await env.STATE.get("health:" + kind + ":" + hour)) || 0;
      }
      return json(Object.assign({}, state, { databaseUsage: usage, slowQueries: slowQueries, platformFailures: platformFailures, now: nowIso(), telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN), backupTriggerConfigured: Boolean(env.GITHUB_TOKEN), manualEndpointsEnabled: Boolean(env.KEY), rateLimits: { backupPerRunMinutes: 30, backupPerDay: BACKUP_PER_DAY, testPerHour: TEST_PER_HOUR, backupLastAt: rate.backupLastAt || null, backupCountToday: rate.backupDay === utcDay(nowIso()) ? (rate.backupCount || 0) : 0 } }));
    }

    if (url.pathname === "/check") {
      if (guarded) return json({ error: "forbidden" }, 403);
      const state = await runAndStore(env, url.searchParams.get("target"), url.searchParams.get("force"));
      return json(state);
    }

    if (url.pathname === "/usage") {
      if (guarded) return json({ error: "forbidden" }, 403);
      const usage = await checkDatabaseUsage(env, true);
      return json(usage);
    }

    if (url.pathname === "/health") {
      if (guarded) return json({ error: "forbidden" }, 403);
      const health = await checkPlatformHealth(env, true);
      return json(health);
    }

    if (url.pathname === "/slow") {
      if (guarded) return json({ error: "forbidden" }, 403);
      const slow = await checkSlowQueries(env, true);
      return json(slow);
    }

    if (url.pathname === "/backup") {
      if (guarded) return json({ error: "forbidden" }, 403);
      const slot = await takeBackupSlot(env);
      if (!slot.allowed) {
        return json({ error: "rate_limited", reason: slot.reason, retryAfterSeconds: slot.retryAfterSeconds, limits: { perRunMinutes: 30, perDay: BACKUP_PER_DAY } }, 429);
      }
      const result = await dispatchBackup(env, url.searchParams.get("source") || "cloudflare-cron");
      return json(Object.assign({}, result, { rateLimits: { usedToday: slot.usedToday, perDay: BACKUP_PER_DAY, perRunMinutes: 30 } }));
    }

    if (url.pathname === "/test") {
      if (guarded) return json({ error: "forbidden" }, 403);
      const slot = await takeTestSlot(env);
      if (!slot.allowed) {
        return json({ error: "rate_limited", reason: slot.reason, retryAfterSeconds: slot.retryAfterSeconds, limits: { perHour: TEST_PER_HOUR } }, 429);
      }
      // ?dry=1 spends a slot without sending, for checking the limit itself.
      if (url.searchParams.get("dry") === "1") {
        return json({ dry: true, sent: false, rateLimits: { usedThisHour: slot.usedThisHour, perHour: TEST_PER_HOUR } });
      }
      const result = await sendTelegram(env, "🔔 تجربة تنبيه من نت لايت: القناة شغالة. الموقع نفسه مش واقف.");
      return json(Object.assign({}, result, { rateLimits: { usedThisHour: slot.usedThisHour, perHour: TEST_PER_HOUR } }));
    }

    return new Response("net-lite-uptime: GET /status for the current state.\n", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};




