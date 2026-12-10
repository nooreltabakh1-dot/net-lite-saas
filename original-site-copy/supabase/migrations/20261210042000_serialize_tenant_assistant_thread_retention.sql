create or replace function public.save_tenant_assistant_thread(p_thread_id uuid, p_title text, p_messages jsonb, p_contents jsonb)
returns void language plpgsql security invoker set search_path = public as $func$
declare v_tenant_id uuid;
begin
  if auth.uid() is null or not public.is_tenant_admin() then raise exception 'not authorized'; end if;
  v_tenant_id := public.current_tenant_id();
  if v_tenant_id is null then raise exception 'tenant unavailable'; end if;
  if jsonb_typeof(p_messages) <> 'array' or jsonb_array_length(p_messages) > 20 then raise exception 'conversation message limit exceeded'; end if;
  if jsonb_typeof(p_contents) <> 'array' then raise exception 'invalid conversation contents'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_tenant_id::text || auth.uid()::text, 0));
  insert into public.tenant_assistant_threads (tenant_id, owner_id, thread_id, title, messages, contents, updated_at)
  values (v_tenant_id, auth.uid(), p_thread_id, left(coalesce(nullif(p_title,''),'محادثة جديدة'), 200), p_messages, p_contents, now())
  on conflict (tenant_id, owner_id, thread_id) do update set title=excluded.title, messages=excluded.messages, contents=excluded.contents, updated_at=now();
  delete from public.tenant_assistant_threads where tenant_id=v_tenant_id and owner_id=auth.uid()
    and id not in (select id from public.tenant_assistant_threads where tenant_id=v_tenant_id and owner_id=auth.uid() order by updated_at desc, id desc limit 2);
end;
$func$;