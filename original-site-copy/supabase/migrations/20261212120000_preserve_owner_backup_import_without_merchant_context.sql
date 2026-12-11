-- current_tenant_id() is intentionally NULL for the platform owner.
-- The legacy importer is platform-owner-only, so it must write explicitly to
-- the owner's protected platform mapping instead of relying on merchant
-- tenant_id column defaults.
DO $migration$
DECLARE
  v_definition text := pg_get_functiondef('public.import_backup_internal(jsonb)'::regprocedure);
  v_old text;
  v_new text;
BEGIN
  v_old := 'INSERT INTO public.packages(code, name, type, size_gb, price, is_active, notes, legacy_id, created_at)
      values (';
  v_new := 'INSERT INTO public.packages(tenant_id, code, name, type, size_gb, price, is_active, notes, legacy_id, created_at)
      values (tenant, ';
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Backup packages insert pattern not found'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := 'insert into public.family_groups(group_number, name, kind, expiry_date, notes, legacy_id)
      values (';
  v_new := 'insert into public.family_groups(tenant_id, group_number, name, kind, expiry_date, notes, legacy_id)
      values (tenant, ';
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Backup family groups insert pattern not found'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := 'insert into public.customers(name, whatsapp_number, renewal_number, notes, status, is_vip, auto_invoice,
        archived_at, legacy_id, created_at)
      values (';
  v_new := 'insert into public.customers(tenant_id, name, whatsapp_number, renewal_number, notes, status, is_vip, auto_invoice,
        archived_at, legacy_id, created_at)
      values (tenant, ';
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Backup customers insert pattern not found'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := 'insert into public.subscriptions(customer_id, package_id, package_type, package_name, size_gb, price, label,
        activation_number, line_number, imei, family_number, activation_date, renewal_day, status, notes, legacy_id, created_at)
      values (';
  v_new := 'insert into public.subscriptions(tenant_id, customer_id, package_id, package_type, package_name, size_gb, price, label,
        activation_number, line_number, imei, family_number, activation_date, renewal_day, status, notes, legacy_id, created_at)
      values (tenant, ';
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Backup subscriptions insert pattern not found'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := 'insert into public.invoices(invoice_number, customer_id, subscription_id, amount, billing_period, invoice_date, due_date,
      status, paid_at, payment_notes, transfer_from, image_url, payment_request_sent_at, reminder_sent_at, legacy_id, created_at)
    values (';
  v_new := 'insert into public.invoices(tenant_id, invoice_number, customer_id, subscription_id, amount, billing_period, invoice_date, due_date,
      status, paid_at, payment_notes, transfer_from, image_url, payment_request_sent_at, reminder_sent_at, legacy_id, created_at)
    values (tenant, ';
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Backup invoices insert pattern not found'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  EXECUTE v_definition;
END;
$migration$;
