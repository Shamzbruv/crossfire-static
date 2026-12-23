-- Crossfire Worship Center: roles, staff, permissions, audit trail.
--
-- Access model
--   * Nobody reaches a table without passing Row Level Security.
--   * Staff requests carry the staff member's own token; policies call has_perm().
--   * The Railway server's own work (public forms, email queue, public site data)
--     carries x-server-key, which is_server() checks against a stored SHA-256.
--   * The public (anon key alone) can read and write nothing.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

create table private.server_keys (
  key_hash   text primary key,
  created_at timestamptz not null default now()
);

create or replace function private.is_server() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.server_keys k
    where k.key_hash = encode(sha256(convert_to(
      coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-server-key', ''), 'UTF8')), 'hex')
  );
$$;

create or replace function public.verify_server_key(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.server_keys k
                 where k.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex'));
$$;
revoke all on function public.verify_server_key(text) from public, anon, authenticated;
grant execute on function public.verify_server_key(text) to service_role;

-- ---------------------------------------------------------------- roles, staff
create table public.roles (
  key           text primary key,
  label         text not null,
  description   text not null default '',
  permissions   text[] not null default '{}',
  is_privileged boolean not null default false,
  sort_order    int not null default 0
);

insert into public.roles (key, label, description, permissions, is_privileged, sort_order) values
 ('super_admin', 'Super Admin', 'Full control, including privileged roles and integrations.',
  '{content,events,media,membership,visitors,messages,communications,users,users.privileged,audit,settings,integrations}', true, 1),
 ('church_admin', 'Church Admin', 'Runs the day-to-day site and church requests, and invites staff.',
  '{content,events,media,membership,visitors,messages,communications,users,audit,settings}', true, 2),
 ('content_editor', 'Content Editor', 'Website content, events and media only.',
  '{content,events,media}', false, 3),
 ('membership_officer', 'Membership Officer', 'Membership requests, visitors and messages only.',
  '{membership,visitors,messages}', false, 4);

create table public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  full_name    text not null,
  email        text not null unique,
  role         text not null references public.roles(key),
  status       text not null default 'active' check (status in ('active','suspended')),
  last_seen_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create or replace function private.has_perm(p_perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p join public.roles r on r.key = p.role
    where p.id = auth.uid() and p.status = 'active' and p_perm = any (r.permissions)
  );
$$;

create or replace function private.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active');
$$;

-- May the caller manage an account holding this role?
create or replace function private.can_manage_role(p_role text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_perm('users') and (
    private.has_perm('users.privileged')
    or not coalesce((select r.is_privileged from public.roles r where r.key = p_role), true)
  );
$$;

create table public.invitations (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  full_name   text not null,
  role        text not null references public.roles(key),
  token_hash  text not null unique,
  invited_by  uuid references public.profiles(id) on delete set null,
  expires_at  timestamptz not null default now() + interval '72 hours',
  accepted_at timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index on public.invitations (lower(email));

create table public.password_resets (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '1 hour',
  used_at    timestamptz,
  created_at timestamptz not null default now()
);

create or replace function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger touch before update on public.profiles
  for each row execute function private.touch_updated_at();

-- Staff cannot change their own role or status, and the last active Super Admin
-- can never be demoted, suspended or deleted.
create or replace function private.guard_profiles() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.id = auth.uid()
     and (new.role <> old.role or new.status <> old.status) then
    raise exception 'You cannot change your own role or status.' using errcode = '42501';
  end if;
  if old.role = 'super_admin' and old.status = 'active'
     and (tg_op = 'DELETE' or new.role <> 'super_admin' or new.status <> 'active') then
    perform pg_advisory_xact_lock(hashtext('last_super_admin'));
    if not exists (select 1 from public.profiles
                   where role = 'super_admin' and status = 'active' and id <> old.id) then
      raise exception 'At least one active Super Admin is required.' using errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger guard before update or delete on public.profiles
  for each row execute function private.guard_profiles();

-- ---------------------------------------------------------------- audit trail
create table public.audit_logs (
  id         bigint generated always as identity primary key,
  actor_id   uuid,
  actor_name text,
  action     text not null,
  entity     text not null,
  entity_id  text,
  summary    text not null default '',
  changed    text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.audit_logs (created_at desc);

-- Records who changed what. Only field names are stored, never the values, so
-- personal details do not leak into a log that more people can read.
create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_new jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  v_row jsonb := case when tg_op = 'DELETE' then v_old else v_new end;
  v_changed text[] := '{}';
  v_actor uuid := auth.uid();
begin
  if tg_op = 'UPDATE' then
    select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
      from jsonb_each(v_new) n
     where n.value is distinct from v_old -> n.key
       and n.key not in ('updated_at', 'updated_by', 'last_seen_at');
    if v_changed = '{}' then return null; end if;
  end if;
  insert into public.audit_logs (actor_id, actor_name, action, entity, entity_id, summary, changed)
  values (
    v_actor,
    coalesce((select p.full_name from public.profiles p where p.id = v_actor), 'System'),
    lower(tg_op), tg_table_name,
    coalesce(v_row ->> 'id', v_row ->> 'key'),
    -- TG_ARGV[0] names the column that is safe to show, if there is one.
    coalesce(case when tg_nargs > 0 then left(v_row ->> tg_argv[0], 120) end, ''),
    v_changed);
  return null;
end $$;

create trigger audit after insert or update or delete on public.profiles
  for each row execute function private.audit('full_name');
create trigger audit after insert or update or delete on public.invitations
  for each row execute function private.audit('full_name');

-- ---------------------------------------------------------------- settings
create table public.site_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
insert into public.site_settings (key, value) values
  ('timezone', '"America/New_York"'),
  ('reply_to', '"crossfireworshipcenter@gmail.com"'),
  ('notify_membership', '[]'),
  ('notify_visitors', '[]'),
  ('notify_messages', '[]'),
  ('reminder_hours', '24');
create trigger touch before update on public.site_settings
  for each row execute function private.touch_updated_at();
create trigger audit after insert or update or delete on public.site_settings
  for each row execute function private.audit('key');
