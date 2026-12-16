-- Defense in depth for internal abuse-control state.
-- The private schema remains inaccessible to anon/authenticated through schema grants.
-- Server-side SECURITY DEFINER routines and service_role continue to manage these tables.
ALTER TABLE private.tenant_application_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.tenant_application_global_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.assistant_chat_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.owner_email_invite_rate_limits ENABLE ROW LEVEL SECURITY;
