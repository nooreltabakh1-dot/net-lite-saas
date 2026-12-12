import { z } from 'zod';
import type { UIMessage } from 'ai';

export const operationKinds = ['create_customer','update_customer','archive_customer','restore_customer','delete_customer','change_package','create_invoice','mark_paid','delete_invoice','update_package','generate_invoices'] as const;
export const operationSchema = z.object({
  kind: z.enum(operationKinds), id: z.string().uuid().optional(), name: z.string().trim().min(1).max(200).optional(),
  whatsapp_number: z.string().max(30).optional(), renewal_number: z.string().max(30).optional(), notes: z.string().max(4000).optional(),
  status: z.enum(['active','reserved']).optional(), package_id: z.string().uuid().optional(), renewal_day: z.union([z.literal(1),z.literal(15)]).optional(),
  activation_number: z.string().max(30).optional(), family_number: z.string().max(30).optional(), customer_id: z.string().uuid().optional(),
  subscription_id: z.string().uuid().optional(), amount: z.number().finite().nonnegative().optional(), price: z.number().finite().nonnegative().optional(),
  size_gb: z.number().finite().nonnegative().optional(), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  billing_period: z.string().regex(/^\d{4}-\d{2}-(01|15)$/).optional(), payment_notes: z.string().max(4000).optional(), transfer_from: z.string().max(50).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.kind !== 'create_customer') return;
  const required: [keyof typeof value, string][] = [
    ['package_id', 'الباقة'],
    ['activation_number', 'رقم التفعيل'],
    ['family_number', 'رقم المجموعة العائلية / Emerald'],
    ['renewal_day', 'موعد التجديد'],
  ];
  for (const [key, label] of required) {
    const field = value[key];
    if (field === undefined || field === null || (typeof field === 'string' && !field.trim())) {
      ctx.addIssue({ code: 'custom', path: [key], message: `${label} مطلوب` });
    }
  }
});
export type Operation = z.infer<typeof operationSchema>;
export const customerFilterSchema = z.object({ search: z.string().max(100).optional(), status: z.enum(['active','reserved','archived','all']).optional(), audience: z.enum(['all','unpaid','overdue','renewals']).optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
export const whatsappSchema = z.object({ customer_ids: z.array(z.string().uuid()).max(5000).optional(), filter: customerFilterSchema.optional(), kind: z.enum(['payment_request','booking','custom']), text: z.string().min(1).max(4000).optional() }).strict();
export const recordSchema = z.object({ entity: z.enum(['customers','subscriptions','invoices','packages','family_groups','package_history','tenant_settings','whatsapp_messages','invoice_skips','assistant_actions']), id: z.string().uuid().optional(), customer_id: z.string().uuid().optional(), status: z.string().max(20).optional(), month: z.string().regex(/^\d{4}-\d{2}$/).optional(), search: z.string().max(100).optional(), page: z.number().int().nonnegative().default(0) }).strict();
export const geminiPartSchema = z.object({ text: z.string().optional(), thought: z.boolean().optional(), thoughtSignature: z.string().optional(), functionCall: z.object({ name: z.string(), args: z.record(z.unknown()).default({}), id: z.string().optional() }).optional(), functionResponse: z.object({ name: z.string(), response: z.record(z.unknown()), id: z.string().optional() }).optional() }).strict();
export const contentSchema = z.object({ role: z.enum(['user','model']), parts: z.array(geminiPartSchema) });
export type GeminiContent = z.infer<typeof contentSchema>;
export const chatInputSchema = z.object({ threadId: z.string().uuid(), contents: z.array(contentSchema).min(1) });
export interface ActionPreview { id: string; kind: string; title: string; detail: string; recipients?: { name: string; phone: string; text: string }[]; count?: number; state: string }
export interface ToolRecord { id: string; name: string; title: string; input: unknown; output?: unknown; error?: string; state: 'input-available'|'output-available'|'output-error' }
export type ChatMessage = UIMessage<never, { operation: ToolRecord; approval: ActionPreview }>;
export interface Thread { id: string; title: string; updatedAt: string; messages: ChatMessage[]; contents: GeminiContent[] }
export type ChatEvent = { type: 'text'; text: string } | { type: 'tool'; tool: ToolRecord } | { type: 'approval'; action: ActionPreview } | { type: 'history'; contents: GeminiContent[] } | { type: 'done' } | { type: 'error'; message: string };

export function requiresConfirmation(kind: string) { return operationKinds.some(k => k === kind) || kind === 'send_whatsapp'; }
export function canSendRecipient(actionState: string, recipientState: string) { return ['confirmed','running'].includes(actionState) && recipientState === 'pending'; }
export function deduplicateRecipients<T extends { phone: string }>(rows: T[]): T[] { const seen = new Set<string>(); return rows.filter(row => { if (seen.has(row.phone)) return false; seen.add(row.phone); return true; }); }
export const chatEventSchema=z.discriminatedUnion('type',[
  z.object({type:z.literal('text'),text:z.string()}),
  z.object({type:z.literal('tool'),tool:z.object({id:z.string(),name:z.string(),title:z.string(),input:z.unknown(),output:z.unknown().optional(),error:z.string().optional(),state:z.enum(['input-available','output-available','output-error'])}).transform((t):ToolRecord=>({id:t.id,name:t.name,title:t.title,input:t.input,state:t.state,...(t.output!==undefined?{output:t.output}:{}),...(t.error!==undefined?{error:t.error}:{})}))}),
  z.object({type:z.literal('approval'),action:z.object({id:z.string().uuid(),kind:z.string(),title:z.string(),detail:z.string(),count:z.number().optional(),state:z.string(),recipients:z.array(z.object({name:z.string(),phone:z.string(),text:z.string()})).optional()}).transform((a):ActionPreview=>({id:a.id,kind:a.kind,title:a.title,detail:a.detail,state:a.state,...(a.count!==undefined?{count:a.count}:{}),...(a.recipients!==undefined?{recipients:a.recipients}:{})}))}),
  z.object({type:z.literal('history'),contents:z.array(contentSchema)}),z.object({type:z.literal('done')}),z.object({type:z.literal('error'),message:z.string()}),
]);
export function explicitDecision(text:string):boolean|null { const clean=text.trim().replace(/[.!،؟?]/g,'').trim();if(/^(أيوه|ايوه|نعم|موافق|ابدأ|ابدأ الإرسال|نفذ|نفّذ|أكد|أؤكد)$/.test(clean))return true;if(/^(لا|إلغاء|الغاء|ألغي|الغي)$/.test(clean))return false;return null; }
