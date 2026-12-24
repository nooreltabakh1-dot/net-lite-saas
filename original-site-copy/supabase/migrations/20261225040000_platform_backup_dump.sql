-- One call, one response: the whole platform backup as a single jsonb value.
-- Building it table by table from the Worker exceeded the subrequest limit, so
-- the database assembles it instead.
--
-- Credential tables are never read, and the credential columns are stripped from
-- any table that is read. Service role only: this is the export path, not a
-- merchant-facing function.

create or replace function public.platform_backup_dump()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
set statement_timeout = '60s'
as $function$
declare
  v_tables constant text[] := array['subscriptions', 'invoices', 'customers', 'tenant_assistant_threads', 'package_history', 'tenant_applications', 'tenant_settings', 'user_notifications', 'platform_subscription_requests', 'tenant_section_requests', 'platform_whatsapp_sends', 'tenant_account_deletion_jobs', 'assistant_recipients', 'packages', 'platform_audit_log', 'tenants', 'family_groups', 'whatsapp_incoming_messages', 'user_notification_event_keys', 'tenant_memberships', 'merchant_issue_reports', 'tenant_application_onboarding', 'invoice_skips', 'platform_revenue_entries', 'platform_feature_rollouts', 'platform_announcements', 'assistant_actions', 'platform_tenant_presence', 'notification_preferences', 'tenant_account_deletion_storage_items', 'user_roles', 'platform_plans', 'platform_subscriptions', 'merchant_price_links', 'platform_assistant_settings', 'platform_maintenance_settings', 'tenant_assistant_preferences', 'platform_payment_methods', 'platform_settings', 'platform_billing_settings', 'account_access_support_messages', 'platform_whatsapp_templates', 'account_assistant_settings', 'assistant_settings', 'allowed_emails', 'platform_card_payments', 'app_settings', 'invoice_image_cleanup_queue', 'platform_maintenance_exemptions', 'platform_release_settings', 'platform_assistant_logs', 'tenant_backup_state', 'tenant_access_epoch'];
  v_excluded constant text[] := array['push_subscriptions', 'pending_application_push_subscriptions', 'fcm_tokens', 'family_discount_push_tokens', 'push_registration_attempts', 'tenant_whatsapp_sessions', 'account_whatsapp_connections', 'tenant_whatsapp_connection_assignments', 'platform_whatsapp_settings', 'platform_account_links', 'family_discount_push_subscriptions', 'family_discount_push_deliveries', 'whatsapp_booking_send_claims', 'whatsapp_ignored_sessions', 'whatsapp_ai_limits', 'whatsapp_ai_handovers', 'tenant_whatsapp_ai_settings', 'tenant_user_context', 'dashboard_stats_cache', 'dashboard_stats_stamp'];
  v_secret_columns constant text[] := array['encrypted_api_key', 'omdaa_session_id', 'claim_token', 'push_registration_token_hash', 'token'];
  v_payload jsonb := '{}'::jsonb;
  v_counts jsonb := '{}'::jsonb;
  v_name text;
  v_rows jsonb;
  v_total bigint := 0;
  v_n bigint;
  v_accounts jsonb;
begin
  foreach v_name in array v_tables loop
    execute format(
      'select coalesce(jsonb_agg(to_jsonb(t) - $1), ''[]''::jsonb) from public.%I t',
      v_name
    ) into v_rows using v_secret_columns;
    v_n := jsonb_array_length(v_rows);
    v_payload := jsonb_set(v_payload, array[v_name], v_rows);
    v_counts := jsonb_set(v_counts, array[v_name], to_jsonb(v_n));
    v_total := v_total + v_n;
  end loop;

  select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb) into v_accounts
  from public.platform_merchant_accounts() a;

  return jsonb_build_object(
    'meta', jsonb_build_object(
      'format', 'net-lite-platform-backup',
      'schema_version', 1,
      'exported_at', to_jsonb(now()),
      'tables', v_counts,
      'total_rows', v_total,
      'merchant_accounts', jsonb_array_length(v_accounts)
    ),
    'merchant_accounts', v_accounts,
    'excluded', jsonb_build_object('tables', to_jsonb(v_excluded), 'columns', to_jsonb(v_secret_columns)),
    'tables', v_payload
  );
end;
$function$;

revoke all on function public.platform_backup_dump() from public;
grant execute on function public.platform_backup_dump() to service_role;
