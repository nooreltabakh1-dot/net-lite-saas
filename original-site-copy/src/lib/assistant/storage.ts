import { nowIsoMinute } from "@/lib/rules";
import type { Thread } from './contracts';
import { supabase } from '@/integrations/supabase/client';

const key = (ownerId: string) => `nl-assistant-threads-${ownerId}`;
const deletedKey = (ownerId: string) => `nl-assistant-threads-deleted-${ownerId}`;
const serverSeenKey = (ownerId: string) => `nl-assistant-threads-server-seen-${ownerId}`;
const TENANT_MAX_THREADS = 2;
const TENANT_THREAD_TTL_MS = 24 * 60 * 60 * 1000;
const TENANT_TOMBSTONE_LIMIT = 300;
const isPlatformStorage = (ownerId: string) => ownerId.endsWith(':platform');

function readDeletedThreadIds(ownerId: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(deletedKey(ownerId)) || '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string').slice(-TENANT_TOMBSTONE_LIMIT) : [];
  } catch {
    return [];
  }
}

function isTenantThreadDeleted(ownerId: string, threadId: string): boolean {
  return readDeletedThreadIds(ownerId).includes(threadId);
}

function recordTenantThreadDeletion(ownerId: string, threadId: string): void {
  const ids = readDeletedThreadIds(ownerId).filter(id => id !== threadId);
  ids.push(threadId);
  localStorage.setItem(deletedKey(ownerId), JSON.stringify(ids.slice(-TENANT_TOMBSTONE_LIMIT)));

  const storageKey = key(ownerId);
  const raw = localStorage.getItem(storageKey);
  if (!raw) return;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const remaining = parsed.filter((thread: unknown) =>
      !!thread && typeof thread === 'object' && (thread as { id?: unknown }).id !== threadId
    );
    localStorage.setItem(storageKey, JSON.stringify(remaining));
  } catch {
    // The tombstone is authoritative even if an old local cache is malformed.
  }
}

function hasSeenTenantServerThreads(ownerId: string): boolean {
  try {
    return window.sessionStorage.getItem(serverSeenKey(ownerId)) === '1';
  } catch {
    return true;
  }
}

export function markTenantServerThreadsSeen(ownerId: string): void {
  try {
    window.sessionStorage.setItem(serverSeenKey(ownerId), '1');
  } catch {
    // Fail closed: if session storage is unavailable, do not run legacy migration.
  }
}

function retainTenantThreads(threads: Thread[]): Thread[] {
  const cutoff = Date.now() - TENANT_THREAD_TTL_MS;
  return threads.filter(t => {
    const updatedAt = Date.parse(t.updatedAt);
    return Number.isFinite(updatedAt) && updatedAt > cutoff;
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, TENANT_MAX_THREADS);
}

export function loadThreads(ownerId: string): Thread[] {
  if (typeof window === 'undefined') return [];
  const storageKey = key(ownerId);
  const raw = localStorage.getItem(storageKey);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('invalid');
    const threads = parsed.filter((t): t is Thread => !!t && typeof t === 'object' && typeof t.id === 'string' && typeof t.updatedAt === 'string' && Array.isArray(t.messages) && Array.isArray(t.contents));
    if (isPlatformStorage(ownerId)) return threads;
    const retained = retainTenantThreads(threads);
    if (retained.length !== threads.length || retained.some((t, i) => t.id !== threads[i]?.id)) localStorage.setItem(storageKey, JSON.stringify(retained));
    return retained;
  } catch {
    throw new Error('تعذر قراءة سجل المحادثات المحفوظ؛ لم يتم حذفه.');
  }
}

export function saveThreads(ownerId: string, threads: Thread[]) {
  const retained = isPlatformStorage(ownerId) ? threads : retainTenantThreads(threads);
  localStorage.setItem(key(ownerId), JSON.stringify(retained));
  window.dispatchEvent(new Event('nl-assistant-change'));
}

export async function loadTenantThreads(ownerId?: string): Promise<Thread[]> {
  const expiredBefore = new Date(Date.now() - TENANT_THREAD_TTL_MS).toISOString();
  // Expired-thread cleanup is housekeeping: do not block opening the assistant on it.
  void (supabase as any).from('tenant_assistant_threads').delete().lt('updated_at', expiredBefore)
    .then(({ error }: { error: unknown }) => { if (error) console.warn('Assistant thread cleanup failed'); });
  const { data, error } = await (supabase as any).from('tenant_assistant_threads')
    .select('thread_id,title,messages,contents,updated_at').gt('updated_at', expiredBefore).order('updated_at', { ascending: false }).limit(2);
  if (error) throw new Error('تعذر تحميل سجل المحادثات من الخادم');
  const serverHadThreads = (data || []).length > 0;
  const saved = (data || []).map((row: any) => ({
    id: row.thread_id, title: row.title, messages: row.messages || [], contents: row.contents || [], updatedAt: row.updated_at,
  })).filter((thread: Thread) => !ownerId || !isTenantThreadDeleted(ownerId, thread.id)) as Thread[];
  if (serverHadThreads && ownerId) markTenantServerThreadsSeen(ownerId);
  if (saved.length || !ownerId) return saved;

  // Legacy migration is allowed only before this tenant has returned any server
  // threads in this browser session. loadThreads also enforces the existing 24h TTL.
  const legacy = loadThreads(ownerId).filter(t => t.messages.length <= 20 && !isTenantThreadDeleted(ownerId, t.id)).slice(0, 2);
  if (hasSeenTenantServerThreads(ownerId)) return legacy;
  for (const thread of legacy) await saveTenantThread(thread, ownerId);
  return legacy;
}

export async function saveTenantThread(thread: Thread, ownerId?: string): Promise<void> {
  if (thread.messages.length > 20) throw new Error('وصلت للحد الأقصى وهو 20 رسالة في هذه المحادثة.');
  let storageOwnerId = ownerId;
  if (!storageOwnerId) {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) throw new Error('انتهت جلسة الدخول؛ سجل الدخول مرة أخرى ثم حاول حفظ المحادثة.');
    const { data: tenantId, error: tenantError } = await supabase.rpc('current_tenant_id');
    if (tenantError || !tenantId) throw new Error('تعذر تحديد النشاط الحالي؛ أعد تحميل الصفحة وحاول مرة أخرى.');
    storageOwnerId = `${authData.user.id}:tenant:${tenantId}`;
  }
  if (isTenantThreadDeleted(storageOwnerId, thread.id)) return;
  const { error } = await (supabase as any).rpc('save_tenant_assistant_thread', {
    p_thread_id: thread.id, p_title: thread.title, p_messages: thread.messages, p_contents: thread.contents,
  });
  if (error) throw new Error(error.message?.includes('message limit') ? 'وصلت للحد الأقصى وهو 20 رسالة في هذه المحادثة.' : 'تعذر حفظ المحادثة على الخادم');
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('nl-assistant-change'));
}

export async function deleteTenantThread(threadId: string): Promise<void> {
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) throw new Error('انتهت جلسة الدخول؛ سجل الدخول مرة أخرى ثم حاول حذف المحادثة.');
  const { data: tenantId, error: tenantError } = await supabase.rpc('current_tenant_id');
  if (tenantError || !tenantId) throw new Error('تعذر تحديد النشاط الحالي؛ أعد تحميل الصفحة وحاول مرة أخرى.');
  const { data, error } = await (supabase as any)
    .from('tenant_assistant_threads')
    .delete()
    .eq('thread_id', threadId)
    .eq('owner_id', authData.user.id)
    .eq('tenant_id', tenantId)
    .select('thread_id');
  if (error) throw new Error(error.message || 'تعذر حذف المحادثة من الخادم');
  if (!data?.length) throw new Error('لم يتم العثور على المحادثة ضمن حسابك الحالي؛ حدّث الصفحة وحاول مرة أخرى.');
  if (typeof window !== 'undefined') {
    recordTenantThreadDeletion(`${authData.user.id}:tenant:${tenantId}`, threadId);
    window.dispatchEvent(new Event('nl-assistant-change'));
  }
}

export function createThread(): Thread {
  return { id: crypto.randomUUID(), title: 'محادثة جديدة', updatedAt: nowIsoMinute(), messages: [], contents: [] };
}

export function ensureThread(ownerId: string, id?: string): { threads: Thread[]; thread: Thread } {
  const threads = loadThreads(ownerId);
  const existing = id ? threads.find(t => t.id === id) : threads[0];
  if (existing) return { threads, thread: existing };
  const thread = createThread();
  if (id) thread.id = id;
  threads.unshift(thread);
  saveThreads(ownerId, threads);
  return { threads: loadThreads(ownerId), thread };
}
