import { beforeEach,describe,it,expect } from 'vitest';
import {ensureThread,loadThreads,saveThreads,createThread} from './storage';
describe('browser conversation records',()=>{beforeEach(()=>localStorage.clear());
  it('creates only one initial conversation across repeated bootstrap calls',()=>{const a=ensureThread('owner');const b=ensureThread('owner');expect(a.thread.id).toBe(b.thread.id);expect(loadThreads('owner')).toHaveLength(1);});
  it('restores independent histories by URL-derived thread id',()=>{const a=ensureThread('owner').thread;const b=createThread();a.messages=[{id:'a-message',role:'user',parts:[{type:'text',text:'العميل الأول'}]}];b.messages=[{id:'b-message',role:'user',parts:[{type:'text',text:'العميل الثاني'}]}];saveThreads('owner',[a,b]);expect(ensureThread('owner',a.id).thread.messages[0]?.id).toBe('a-message');expect(ensureThread('owner',b.id).thread.messages[0]?.id).toBe('b-message');});
  it('does not share conversations between authenticated accounts',()=>{ensureThread('owner-a');expect(loadThreads('owner-b')).toHaveLength(0);});
});
