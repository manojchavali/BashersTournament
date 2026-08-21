-- Rollback safety net for the UI artifact.
--
-- The app UI lives in frontend_artifacts_runtime and a bad write takes the
-- whole site down, so keep a known-good copy under a separate key and make
-- promoting it a single call. Copying happens inside the database, so no
-- payload crosses the wire and cannot be corrupted in transit.

-- Save the currently-live artifact as the known-good backup.
create or replace function public.backup_app_artifact(
  p_key text default 'bashers_revised_gzip_b64'
) returns table(parts integer, digest text)
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  backup_key text := p_key || '_backup';
begin
  if not exists (select 1 from frontend_artifacts_runtime where artifact_key = p_key) then
    raise exception 'no artifact found under key %', p_key;
  end if;

  delete from frontend_artifacts_runtime where artifact_key = backup_key;
  insert into frontend_artifacts_runtime(artifact_key, part_no, payload)
  select backup_key, part_no, payload
  from frontend_artifacts_runtime where artifact_key = p_key;

  return query
    select count(*)::integer, md5(string_agg(payload, '' order by part_no))
    from frontend_artifacts_runtime where artifact_key = backup_key;
end;
$$;

-- Promote the backup back into the live key.
create or replace function public.restore_app_artifact(
  p_key text default 'bashers_revised_gzip_b64'
) returns table(parts integer, digest text)
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  backup_key text := p_key || '_backup';
begin
  if not exists (select 1 from frontend_artifacts_runtime where artifact_key = backup_key) then
    raise exception 'no backup found under key %', backup_key;
  end if;

  delete from frontend_artifacts_runtime where artifact_key = p_key;
  insert into frontend_artifacts_runtime(artifact_key, part_no, payload)
  select p_key, part_no, payload
  from frontend_artifacts_runtime where artifact_key = backup_key;

  return query
    select count(*)::integer, md5(string_agg(payload, '' order by part_no))
    from frontend_artifacts_runtime where artifact_key = p_key;
end;
$$;

-- Digest of both copies, for confirming a deploy or a rollback landed.
create or replace function public.app_artifact_status()
returns table(artifact_key text, parts integer, b64_len integer, digest text)
language sql
stable
set search_path to 'public'
as $$
  select artifact_key,
         count(*)::integer,
         sum(length(payload))::integer,
         md5(string_agg(payload, '' order by part_no))
  from frontend_artifacts_runtime
  group by artifact_key
  order by artifact_key;
$$;
