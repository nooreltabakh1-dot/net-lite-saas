<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Net Lite architecture rules
- Multi-tenant app: operational rows carry `tenant_id` and are isolated by `current_tenant_id()` plus active tenant membership. Platform-only tables and actions (tenant applications, tenant membership administration, legacy import) remain restricted to `is_owner()`. New traders enter only through a platform-owner-approved invitation; public signup stays closed. Why: each business has an independent workspace while the platform owner controls admission.
- The browser reads/writes through the generated Supabase client with RLS; bulk/atomic logic lives in SQL functions (`generate_invoices`, `generate_due_invoices`, `import_backup`, `dashboard_stats`). Why: keeps rules enforced server-side and fast.
- Renewal cycles are only day 1 or 15; each cycle's invoice is issued on its issue day (12th for the 15th, 28th of the previous month for the 1st) via SQL `invoice_issue_date` mirrored by `invoiceIssueDate` in rules.ts. Cycle invoices are unique per (subscription_id, billing_period = renewal date) and deleted ones are remembered in `invoice_skips`. Why: issue day and renewal day differ, and invoices must never duplicate or resurrect.
- Package edits propagate to subscriptions via the `packages_propagate` trigger; never update prices client-side per customer. Why: single source of truth.
- Legacy backup import is platform-owner-only and matches existing records strictly within the current tenant; it is idempotent via `legacy_id` (or own `id`), and VIP child records become extra lines under the parent. Why: imports must never collide with or modify another tenant's records.
- Pure business rules live in `src/lib/rules.ts` with tests in `src/lib/rules.test.ts`. Why: testable without UI/backend.
- Image uploads are intentionally disabled throughout the app, including invoice receipts and the private `invoice-images` bucket's INSERT policy. Existing receipt images may still be viewed through short-lived signed URLs; do not reintroduce any image upload control or permission unless the platform owner explicitly requests a specific location.
- WhatsApp sending goes through Omdaa only from `src/lib/whatsapp.functions.ts` (tenant-admin-checked server functions, key/session in server secrets); settings and message logs are tenant-scoped, and the browser falls back to a wa.me link when direct sending is off or fails. Why: credentials never reach the browser and each tenant's activity stays separate.
- The app registers `public/sw.js` from `src/routes/__root.tsx` for Push notifications. The service worker may cache static assets for online performance and the minimal `/offline.html` connection notice. Navigations must always try the network first and may show only that notice when the network is unavailable; never cache or serve the application shell offline. API responses and mutation requests must never be cached. Why: the site requires an internet connection to use, while users receive a clear minimal notice and Push notifications remain available.

- Snapshot payment_deadline_at on invoices with a SQL trigger; compute overdue from status and clock on read, mirrored in pure rules. Why: deadlines remain stable across later subscription edits without polling or destructive transitions.
- Use a shared client clock and RenewalInvoice document for customer-facing invoice views; paymentMessage formats each invoice separately. Why: live deadline display and no mixed deadlines across multi-line customers.
- Schedule SQL-only invoice generation twice monthly through a service-role-only function; preserve owner RPCs and invoice skips. Why: issue invoices while the app is closed without exposing a public write function.
- Assistant threads are route-addressed and stored per authenticated account in browser storage; native provider tool history travels with each thread. Why: complete context without server-persisted conversation history.
- Assistant capabilities use a fixed validated tool registry, authenticated tenant-admin reads, tenant-tagged staged actions/recipients, and a row-locked SQL confirmation executor that checks tenant ownership for every target record. Why: no arbitrary model SQL, cross-tenant writes, stale writes, or duplicate confirmed mutations.
- Assistant provider configuration is encrypted with AES-GCM server-side; only owner-checked handlers access privileged configuration and staging rows. Why: editable private credentials must never be readable from browser database calls.
- Existing and assistant WhatsApp sends share the same server-only provider helper; assistant recipients are claimed once and ambiguous outcomes are never automatically replayed. Why: keep the existing integration while preventing batch duplicates.
- Every query rendered on a page goes through `src/components/app/query-state.tsx` (`<QueryState query={q}>{(data) => ...}</QueryState>`). Why: an empty state must only ever mean a successful empty result; when a query fails it shows the error with a retry, never "لا يوجد ...". A page that skips this can hide a broken query for days.
