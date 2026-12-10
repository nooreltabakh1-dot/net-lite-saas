alter function public.prepare_platform_subscription_request() security invoker;
revoke execute on function public.prepare_platform_subscription_request() from public, anon, authenticated;
revoke execute on function public.apply_platform_subscription_request() from public, anon, authenticated;
revoke execute on function public.guard_tenant_writes_for_platform_subscription() from public, anon, authenticated;
