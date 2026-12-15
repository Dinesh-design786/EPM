begin;
create schema if not exists epm_private;
revoke all on schema epm_private from public, anon, authenticated;
create table if not exists epm_private.server_keys (
  digest bytea primary key
);
revoke all on epm_private.server_keys from public, anon, authenticated;

create or replace function epm_private.is_job_server()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from epm_private.server_keys
    where digest = pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.current_setting('request.headers', true)::jsonb ->> 'x-epm-server', 'UTF8'))
  );
$$;
revoke all on function epm_private.is_job_server() from public;
grant execute on function epm_private.is_job_server() to anon;
grant select, insert, update on public.epm_jobs to anon;
grant usage on sequence public.epm_jobs_id_seq to anon;
create policy epm_server_jobs on public.epm_jobs for all to anon
  using ((select epm_private.is_job_server()))
  with check ((select epm_private.is_job_server()));
commit;
