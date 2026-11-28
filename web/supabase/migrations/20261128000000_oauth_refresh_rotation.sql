-- Refresh retries and rotations for one user/client pair share a transaction
-- lock. Replay revocation sees a committed replacement, and a failed insert
-- rolls back consumption of the original token.
create function public.oauth_rotate_refresh_token(
  p_current_refresh_token_hash text,
  p_client_id text,
  p_resource text,
  p_access_token_hash text,
  p_refresh_token_hash text,
  p_access_ttl_seconds integer,
  p_refresh_ttl_seconds integer
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_token public.oauth_tokens%rowtype;
  v_now timestamptz;
  v_scope text;
begin
  select user_id into v_user_id from public.oauth_tokens
    where refresh_token_hash = p_current_refresh_token_hash and client_id = p_client_id;
  if not found then
    return jsonb_build_object('status', 'unknown');
  end if;

  -- The account deactivation trigger locks the profile before revoking tokens.
  -- Use the same order as the credential owner check on insertion.
  perform 1 from public.user_profiles
    where id = v_user_id and is_active for share;
  if not found then
    return jsonb_build_object('status', 'inactive');
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('wqn:oauth-refresh:' || v_user_id::text || ':' || p_client_id, 0)
  );
  select * into v_token from public.oauth_tokens
    where user_id = v_user_id and client_id = p_client_id
      and refresh_token_hash = p_current_refresh_token_hash
    for update;
  if not found then
    return jsonb_build_object('status', 'unknown');
  end if;

  v_now := clock_timestamp();
  if v_token.revoked_at is not null then
    update public.oauth_tokens set revoked_at = v_now
      where user_id = v_user_id and client_id = p_client_id and revoked_at is null;
    return jsonb_build_object('status', 'reused');
  end if;
  if v_token.refresh_token_expires_at <= v_now then
    return jsonb_build_object('status', 'expired');
  end if;
  if v_token.resource is not null and v_token.resource is distinct from p_resource then
    return jsonb_build_object('status', 'audience_mismatch');
  end if;

  v_scope := coalesce(nullif(v_token.scope, ''), 'mcp:all');
  update public.oauth_tokens set revoked_at = v_now where id = v_token.id;
  insert into public.oauth_tokens (
    user_id, client_id, resource, scope, access_token_hash, refresh_token_hash,
    access_token_expires_at, refresh_token_expires_at
  ) values (
    v_user_id, p_client_id, p_resource, v_scope, p_access_token_hash, p_refresh_token_hash,
    v_now + make_interval(secs => p_access_ttl_seconds),
    v_now + make_interval(secs => p_refresh_ttl_seconds)
  );
  return jsonb_build_object('status', 'rotated', 'scope', v_scope);
end;
$$;

revoke all on function public.oauth_rotate_refresh_token(text,text,text,text,text,integer,integer)
  from public, anon, authenticated;
grant execute on function public.oauth_rotate_refresh_token(text,text,text,text,text,integer,integer)
  to service_role;
