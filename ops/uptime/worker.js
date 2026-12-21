// net-lite-uptime
// Checks https://net.lite1.workers.dev on a cron schedule and messages Noor on
// Telegram when the site goes down and when it comes back.
//
//   GET /status            current state as JSON (small, no key needed)
//   GET /check?key=KEY     run a check now, store it, send a message if the state changed
//   GET /check?key=KEY&target=https://...   same, but check another address (for testing)
//   GET /test?key=KEY      send a test Telegram message without touching the state
//
// Bindings and variables:
//   STATE                KV namespace, one key "current" plus "chat_id"
//   TELEGRAM_BOT_TOKEN   secret, the token @BotFather gives him
//   TELEGRAM_CHAT_ID     optional secret; when it is missing the Worker finds it
//                        itself from getUpdates after he sends the bot one message
//   TARGET               plain variable, defaults to the production site
//   KEY                  plain variable, guards /check and /test
//
// Down means: no answer in 20 seconds, a status that is not 2xx, a page under
// 500 bytes, or a page that does not contain "Net Lite". The maintenance screen
// is drawn in the browser, so it cannot be seen over plain HTTP and is not checked.

const DEFAULT_TARGET = "https://net.lite1.workers.dev";
const TIMEOUT_MS = 20000;
const STATE_KEY = "current";
const CHAT_KEY = "chat_id";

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

async function probe(target) {
  const started = Date.now();
  try {
    const res = await fetch(target, {
      redirect: "follow",
      headers: { "user-agent": "net-lite-uptime/1.0" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    const ms = Date.now() - started;
    const base = { status: res.status, ms, bytes: body.length, checkedAt: nowIso() };
    if (res.status < 200 || res.status > 299) {
      return Object.assign(base, { ok: false, reason: "HTTP " + res.status + " instead of 2xx" });
    }
    if (body.length < 500) {
      return Object.assign(base, { ok: false, reason: "page almost empty (" + body.length + " bytes)" });
    }
    if (body.indexOf("Net Lite") === -1) {
      return Object.assign(base, { ok: false, reason: "page is not the Net Lite app" });
    }
    return Object.assign(base, { ok: true, reason: null });
  } catch (err) {
    const ms = Date.now() - started;
    const message = err && err.message ? err.message : String(err);
    return { ok: false, reason: "no answer within " + (TIMEOUT_MS / 1000) + "s (" + message + ")", ms, checkedAt: nowIso() };
  }
}

async function loadState(env) {
  const raw = await env.STATE.get(STATE_KEY);
  if (!raw) {
    return { state: "unknown", since: null, changedAt: null, reason: null, lastCheckAt: null, lastOkAt: null, consecutiveFailures: 0, totalChecks: 0, lastNotify: null };
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    return { state: "unknown", since: null, changedAt: null, reason: null, lastCheckAt: null, lastOkAt: null, consecutiveFailures: 0, totalChecks: 0, lastNotify: null };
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
  if (!chatId) return { sent: false, reason: "no chat id yet: send the bot any message, then run /check again" };
  try {
    const res = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: text, disable_web_page_preview: true }),
    });
    const data = await res.json().catch(function () { return {}; });
    return { sent: res.ok && data && data.ok === true, status: res.status, error: (data && data.description) || null, chatId: chatId };
  } catch (e) {
    return { sent: false, reason: "telegram request failed: " + (e && e.message ? e.message : String(e)) };
  }
}

async function runAndStore(env, targetOverride) {
  const target = targetOverride || env.TARGET || DEFAULT_TARGET;
  const prev = await loadState(env);
  const r = await probe(target);
  const newState = r.ok ? "up" : "down";
  const changed = prev.state !== newState;
  const at = nowIso();

  let notify = null;
  if (changed && newState === "down") {
    notify = await sendTelegram(env, "🔴 الموقع وقع\n" + target + "\nالسبب: " + r.reason + "\nالوقت: " + fmt(at));
  } else if (changed && newState === "up" && prev.state === "down") {
    notify = await sendTelegram(env, "✅ الموقع رجع يشتغل\n" + target + "\nكان واقف من " + fmt(prev.since || prev.changedAt || at) + " لحد " + fmt(at));
  }

  const next = {
    state: newState,
    since: changed ? at : (prev.since || at),
    changedAt: changed ? at : (prev.changedAt || null),
    previousState: changed ? (prev.state || "unknown") : (prev.previousState || null),
    reason: r.ok ? null : r.reason,
    lastCheckAt: r.checkedAt,
    lastOkAt: r.ok ? r.checkedAt : (prev.lastOkAt || null),
    lastStatus: r.status || null,
    lastMs: r.ms,
    lastBytes: r.bytes || null,
    consecutiveFailures: r.ok ? 0 : (prev.consecutiveFailures || 0) + 1,
    totalChecks: (prev.totalChecks || 0) + 1,
    target: target,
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
    ctx.waitUntil(runAndStore(env, null));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const key = url.searchParams.get("key") || "";
    const guarded = Boolean(env.KEY) && key !== env.KEY;

    if (url.pathname === "/status") {
      const state = await loadState(env);
      return json(Object.assign({}, state, {
        now: nowIso(),
        telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN),
      }));
    }

    if (url.pathname === "/check") {
      if (guarded) return json({ error: "forbidden" }, 403);
      const state = await runAndStore(env, url.searchParams.get("target"));
      return json(state);
    }

    if (url.pathname === "/test") {
      if (guarded) return json({ error: "forbidden" }, 403);
      const result = await sendTelegram(env, "🔔 تجربة تنبيه من نت لايت: القناة شغالة. الموقع نفسه مش واقف.");
      return json(result);
    }

    return new Response("net-lite-uptime: GET /status for the current state.\n", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
