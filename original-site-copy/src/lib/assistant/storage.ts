import type { Thread } from './contracts';

const key = (ownerId: string) => `nl-assistant-threads-${ownerId}`;
const TENANT_MAX_THREADS = 2;
const TENANT_THREAD_TTL_MS = 24 * 60 * 60 * 1000;
const isPlatformStorage = (ownerId: string) => ownerId.endsWith(':platform');

function retainTenantThreads(threads: Thread[]): Thread[] {
  const cutoff = Date.now() - TENANT_THREAD_TTL_MS;
  return threads
    .filter(t => {
      const updatedAt = Date.parse(t.updatedAt);
      return Number.isFinite(updatedAt) && updatedAt > cutoff;
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, TENANT_MAX_THREADS);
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
    if (retained.length !== threads.length || retained.some((t, i) => t.id !== threads[i]?.id)) {
      localStorage.setItem(storageKey, JSON.stringify(retained));
    }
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

export function createThread(): Thread {
  return { id: crypto.randomUUID(), title: 'محادثة جديدة', updatedAt: new Date().toISOString(), messages: [], contents: [] };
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
