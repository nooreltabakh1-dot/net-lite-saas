# Net Lite – Roadmap

- [x] Phase 1: Database schema, roles (owner only), RLS, storage, import function
- [x] Phase 2: Auth (login, owner-only signup lock, password reset)
- [x] Phase 3: App shell (RTL, mobile bottom nav, desktop sidebar, dark mode) in Net Lite identity (black/white + WhatsApp green)
- [x] Phase 4: Dashboard, Customers (+details, lines, invoices, package history), Bookings/activation
- [x] Phase 5: Subscriptions, Renewals (1 & 15 cycles, invoice generation), Invoices (download/print, receipt images, delete)
- [x] Phase 6: Debts + WhatsApp payment requests, Archive, Family/Emerald groups (copy active activation numbers, exclude Air), Advanced search
- [x] Phase 7: Package settings (auto-propagate price/size), App settings (templates, import old backup JSON/CSV without duplicates, export)
- [x] Verify end-to-end and tests for business rules

## New requests
- [x] WhatsApp automatic sending via Omdaa (payment requests, booking, payment confirmation, test)
- [x] Installable on phone (home-screen app icon)

## Latest request
- [x] Invoice issue days (12 / 28) separate from renewal days (1 / 15)
- [x] Booking confirmation message shows the chosen renewal day
- [x] Wipe all customer data (customers, lines, invoices, groups, messages) to start fresh; keep packages & settings; backup saved first
- [x] Earlier immediate-overdue rule replaced by the approved payment grace periods below
- [x] Payment confirmation message uses the owner's 'فاتورة دفع' receipt layout
- [x] Renewal invoice layout and individual real-data WhatsApp text
- [x] Cairo 16:00 deadlines (14th / month-end), derived overdue state across all screens
- [x] Automatic invoice issue on 12th / 28th without removing clients or losing history
- [x] Verify real-data flow, deadline tests and mobile/desktop invoice rendering
- [x] Booking confirmation layout, real saved data, activation/invoice group mapping, duplicate prevention and failure retry
- [x] Verify booking tests, build and signed-in booking flow without changing customer data
- [x] Live WhatsApp booking send and duplicate-prevention test to the owner-approved test number; temporary booking and test logs removed

## AI assistant
- [x] Review current app, business functions and WhatsApp connection
- [x] Secure own Gemini key settings and selectable model
- [x] Threaded Arabic assistant with browser-only conversation history
- [ ] Owner-scoped real data tools and audited, confirmed operations
- [ ] Confirmed WhatsApp batches with durable duplicate prevention and results
- [x] Verify real Gemini read queries and conversation reload on desktop/mobile
- [ ] Verify confirmed mutations and two independent thread histories end-to-end
- [ ] Implement and verify Omdaa incoming messages; publish receiver before provider setup
- [ ] Verify assistant WhatsApp batch sending: blocked until new session is connected and an exact test send is approved
- [ ] Reuse existing Omdaa connection for assistant batches (owner approved); inspect inbound support separately
- [x] Replace existing Omdaa key/session through secure form and verify new session status
- [ ] Connect new Omdaa session: provider reports connected=false / close; owner must scan its QR, then publish to update the live site
