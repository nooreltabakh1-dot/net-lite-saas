import type { Thread } from './contracts';
const key = (ownerId: string) => `nl-assistant-threads-${ownerId}`;
export function loadThreads(ownerId: string): Thread[] {
  if (typeof window === 'undefined') return [];
  const raw = localStorage.getItem(key(ownerId));
  if (!raw) return [];
  try { const parsed: unknown = JSON.parse(raw); if (!Array.isArray(parsed)) throw new Error('invalid'); return parsed.filter((t): t is Thread => !!t && typeof t === 'object' && typeof t.id === 'string' && Array.isArray(t.messages) && Array.isArray(t.contents)); }
  catch { throw new Error('تعذر قراءة سجل المحادثات المحفوظ؛ لم يتم حذفه.'); }
}
export function saveThreads(ownerId: string, threads: Thread[]) { localStorage.setItem(key(ownerId), JSON.stringify(threads)); window.dispatchEvent(new Event('nl-assistant-change')); }
export function createThread(): Thread { return { id: crypto.randomUUID(), title: 'محادثة جديدة', updatedAt: new Date().toISOString(), messages: [], contents: [] }; }
export function ensureThread(ownerId: string, id?: string): { threads: Thread[]; thread: Thread } {
  const threads = loadThreads(ownerId);
  const existing = id ? threads.find(t => t.id === id) : threads[0];
  if (existing) return { threads, thread: existing };
  const thread = createThread();
  if (id) thread.id = id;
  threads.unshift(thread); saveThreads(ownerId, threads);
  return { threads, thread };
}
