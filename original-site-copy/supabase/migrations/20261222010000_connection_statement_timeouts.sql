-- Bound how long a single API statement may hold a connection. The screens that used to read
-- whole tables now page through RPCs, so anything still running past a few seconds is either a
-- runaway loop or a query the indexes do not serve, and it should fail fast instead of pinning a
-- pooled connection until the client gives up.
--
-- authenticated: one interactive screen request may take 8s.
ALTER ROLE authenticated SET statement_timeout = '8s';
-- service_role: server functions and edge jobs legitimately take longer, 20s.
ALTER ROLE service_role SET statement_timeout = '20s';
