-- The login lock's IP fingerprint took the FIRST entry of X-Forwarded-For. That is
-- the part the caller writes itself, so a script that rotated the header got a new
-- fingerprint on every attempt and the five-failure lock never fired. Measured on
-- the live project before this change: six failures with a rotating first entry
-- left failed_count at 1 every time, while six with a fixed header locked at 5.
--
-- Take the address the trusted edge appended instead: the LAST entry of the
-- forwarding chain, which the proxy adds after whatever the caller sent. Measured
-- on the live project, a request that sends no forwarding header at all arrives
-- with the real client address as the only entry, and a request that sends its own
-- entries keeps them in front, so the tail is the hop the caller cannot choose.
-- Cloudflare's cf-connecting-ip is used only when there is no chain at all. That is
-- the same source the tenant-application, support and password-recovery edge
-- functions already use for their IP rate limits.

create or replace function private.login_request_ip_fingerprint()
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_headers jsonb;
  v_chain text[];
  v_ip text;
begin
  begin
    v_headers := pg_catalog.current_setting('request.headers', true)::jsonb;
  exception when others then
    v_headers := null;
  end;

  -- The last hop of the forwarding chain: the caller can prepend entries, but the
  -- address the proxy appended sits at the end.
  v_chain := pg_catalog.string_to_array(coalesce(v_headers ->> 'x-forwarded-for', ''), ',');
  v_ip := pg_catalog.btrim(coalesce(v_chain[pg_catalog.array_length(v_chain, 1)], ''));

  -- Only when there is no chain at all, fall back to Cloudflare's own header.
  if v_ip = '' then
    v_ip := pg_catalog.btrim(coalesce(v_headers ->> 'cf-connecting-ip', ''));
  end if;

  -- Strip an IPv6 bracket and an optional port ("[::1]:443", "1.2.3.4:5678").
  v_ip := pg_catalog.regexp_replace(v_ip, '^\[([0-9a-fA-F:.]*)\](:[0-9]+)?$', '\1');
  v_ip := pg_catalog.regexp_replace(v_ip, '^([0-9.]+):[0-9]+$', '\1');

  if v_ip = '' or v_ip !~ '^[0-9a-fA-F:.]+$' then
    v_ip := 'unknown';
  end if;

  return pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_ip, 'utf8')), 'hex');
end;
$function$;
