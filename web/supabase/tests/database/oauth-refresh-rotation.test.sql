-- Run on an isolated database with the OAuth migrations applied.
begin;
create extension if not exists pgtap with schema extensions;
select plan(1);
set local plpgsql.check_asserts = on;

insert into auth.users(id) values ('f0281111-1111-4111-8111-111111111111');
update public.user_profiles
set is_active = true
where id = 'f0281111-1111-4111-8111-111111111111';
insert into public.oauth_clients(client_id, client_name, redirect_uris)
  values ('wqn_refresh_sql_test', 'Refresh Test', array['https://client.example/callback']),
         ('wqn_refresh_other_test', 'Other Client', array['https://client.example/callback']);
insert into public.oauth_tokens(
  user_id, client_id, resource, access_token_hash, refresh_token_hash,
  access_token_expires_at, refresh_token_expires_at
) values
  ('f0281111-1111-4111-8111-111111111111', 'wqn_refresh_sql_test',
   'https://wqn.example/api/mcp', repeat('a',64), repeat('b',64),
   now() + interval '1 hour', now() + interval '1 day'),
  ('f0281111-1111-4111-8111-111111111111', 'wqn_refresh_other_test',
   'https://wqn.example/api/mcp', repeat('c',64), repeat('d',64),
   now() + interval '1 hour', now() + interval '1 day');

do $$
declare target text := 'public.oauth_rotate_refresh_token(text,text,text,text,text,integer,integer)';
begin
  assert not has_function_privilege('anon', target, 'EXECUTE');
  assert not has_function_privilege('authenticated', target, 'EXECUTE');
  assert has_function_privilege('service_role', target, 'EXECUTE');
end $$;

set local role service_role;
do $$
declare
  outcome jsonb;
  resource text := 'https://wqn.example/api/mcp';
begin
  outcome := public.oauth_rotate_refresh_token(repeat('b',64), 'wqn_refresh_sql_test',
    'https://other.example/api/mcp', repeat('e',64), repeat('f',64), 3600, 7776000);
  assert outcome->>'status' = 'audience_mismatch';

  begin
    perform public.oauth_rotate_refresh_token(repeat('b',64), 'wqn_refresh_sql_test',
      resource, repeat('a',64), repeat('f',64), 3600, 7776000);
    raise exception 'Duplicate token hash was accepted';
  exception when unique_violation then null;
  end;
  assert (select revoked_at is null from public.oauth_tokens where refresh_token_hash = repeat('b',64)),
    'Failed replacement insertion consumed the old token';

  outcome := public.oauth_rotate_refresh_token(repeat('b',64), 'wqn_refresh_sql_test',
    resource, repeat('e',64), repeat('f',64), 3600, 7776000);
  assert outcome = '{"status":"rotated","scope":"mcp:all"}'::jsonb;
  assert (select revoked_at is not null from public.oauth_tokens where refresh_token_hash = repeat('b',64));
  assert (select revoked_at is null and oauth_tokens.resource = 'https://wqn.example/api/mcp'
    and access_token_expires_at >= now() + interval '1 hour'
    and refresh_token_expires_at >= now() + interval '90 days'
    from public.oauth_tokens where refresh_token_hash = repeat('f',64));

  outcome := public.oauth_rotate_refresh_token(repeat('b',64), 'wqn_refresh_sql_test',
    resource, repeat('1',64), repeat('2',64), 3600, 7776000);
  assert outcome->>'status' = 'reused';
  assert not exists(select 1 from public.oauth_tokens where client_id = 'wqn_refresh_sql_test' and revoked_at is null);
  assert (select revoked_at is null from public.oauth_tokens where client_id = 'wqn_refresh_other_test'),
    'Replay revoked another client';
end $$;
select pass('OAuth refresh rotation assertions completed');
select * from finish();
rollback;
