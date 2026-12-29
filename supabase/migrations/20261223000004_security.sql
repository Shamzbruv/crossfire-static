-- Row Level Security for every table, plus the few functions the API calls.

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
  end loop;
end $$;
grant usage on all sequences in schema public to anon, authenticated;

-- The Railway server. "anon" here means "no staff token"; without the server key
-- this policy is false and nothing else applies to anon. The audit log is left
-- out: only the triggers can write it, and nobody can change it.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'audit_logs' loop
    execute format('create policy server on public.%I for all to anon using ((select private.is_server())) with check ((select private.is_server()))', t);
  end loop;
end $$;
revoke insert, update, delete on public.audit_logs from anon, authenticated;
create policy read on public.audit_logs for select to authenticated using ((select private.has_perm('audit')));

-- Columns staff may never read: token hashes, and the links and data inside
-- queued email, because a reset link would let one admin take over another.
revoke select on public.invitations from authenticated;
grant select (id, email, full_name, role, invited_by, expires_at, accepted_at, revoked_at, created_at)
  on public.invitations to authenticated;
revoke all on public.password_resets from authenticated;
revoke all on public.email_logs from authenticated;
grant select (id, template_key, recipient, subject, status, attempts, error, created_at, sent_at)
  on public.email_logs to authenticated;

-- Staff and roles
create policy read on public.roles for select to authenticated using ((select private.is_staff()));
create policy read on public.profiles for select to authenticated using ((select private.is_staff()));
revoke insert, update on public.profiles from authenticated;
grant update (full_name, role, status) on public.profiles to authenticated;
create policy manage on public.profiles for update to authenticated
  using (private.can_manage_role(role)) with check (private.can_manage_role(role));

create policy read on public.invitations for select to authenticated using ((select private.has_perm('users')));
create policy invite on public.invitations for insert to authenticated
  with check (private.can_manage_role(role) and invited_by = (select auth.uid()));
revoke update, delete on public.invitations from authenticated;
grant update (revoked_at) on public.invitations to authenticated;
create policy revoke_invite on public.invitations for update to authenticated
  using (private.can_manage_role(role)) with check (private.can_manage_role(role));

-- Settings
create policy read on public.site_settings for select to authenticated using ((select private.is_staff()));
create policy manage on public.site_settings for update to authenticated
  using ((select private.has_perm('settings'))) with check ((select private.has_perm('settings')));

-- Website content
create policy manage on public.content_sections for all to authenticated
  using ((select private.has_perm('content'))) with check ((select private.has_perm('content')));
create policy read on public.content_revisions for select to authenticated using ((select private.has_perm('content')));
create policy manage on public.announcements for all to authenticated
  using ((select private.has_perm('content'))) with check ((select private.has_perm('content')));

-- Media
create policy read on public.media_assets for select to authenticated
  using ((select private.has_perm('media')) or (select private.has_perm('content')) or (select private.has_perm('events')));
create policy manage on public.media_assets for all to authenticated
  using ((select private.has_perm('media'))) with check ((select private.has_perm('media')));
create policy manage on public.gallery_albums for all to authenticated
  using ((select private.has_perm('media'))) with check ((select private.has_perm('media')));
create policy manage on public.gallery_items for all to authenticated
  using ((select private.has_perm('media'))) with check ((select private.has_perm('media')));

-- Events
create policy read on public.event_categories for select to authenticated using ((select private.is_staff()));
create policy manage on public.events for all to authenticated
  using ((select private.has_perm('events'))) with check ((select private.has_perm('events')));
create policy manage on public.event_exceptions for all to authenticated
  using ((select private.has_perm('events'))) with check ((select private.has_perm('events')));
create policy manage on public.event_media for all to authenticated
  using ((select private.has_perm('events'))) with check ((select private.has_perm('events')));

-- People. Deleting a record (for example on a privacy request) needs an admin.
do $$ declare r record; begin
  for r in select * from (values ('membership_applications','membership'), ('visitor_enquiries','visitors'), ('contact_messages','messages')) v(t, perm) loop
    execute format('create policy read on public.%I for select to authenticated using ((select private.has_perm(%L)))', r.t, r.perm);
    execute format('create policy add on public.%I for insert to authenticated with check ((select private.has_perm(%L)))', r.t, r.perm);
    execute format('create policy edit on public.%I for update to authenticated using ((select private.has_perm(%L))) with check ((select private.has_perm(%L)))', r.t, r.perm, r.perm);
    execute format('create policy remove on public.%I for delete to authenticated using ((select private.has_perm(%L)) and (select private.has_perm(''settings'')))', r.t, r.perm);
  end loop;
end $$;

create or replace function private.can_see_record(p_membership uuid, p_visitor uuid, p_message uuid) returns boolean
language sql stable set search_path = '' as $$
  select case when p_membership is not null then private.has_perm('membership')
              when p_visitor is not null then private.has_perm('visitors')
              when p_message is not null then private.has_perm('messages') else false end;
$$;
create policy read on public.application_notes for select to authenticated
  using (private.can_see_record(membership_id, visitor_id, message_id));
create policy add on public.application_notes for insert to authenticated
  with check (private.can_see_record(membership_id, visitor_id, message_id) and author_id = (select auth.uid()));
create policy manage on public.follow_up_tasks for all to authenticated
  using (private.can_see_record(membership_id, visitor_id, message_id))
  with check (private.can_see_record(membership_id, visitor_id, message_id));

-- Notifications belong to one person.
revoke insert, update, delete on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy own_read on public.notifications for select to authenticated using (profile_id = (select auth.uid()));
create policy own_update on public.notifications for update to authenticated
  using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()));

-- Email
create policy read on public.email_templates for select to authenticated using ((select private.has_perm('communications')));
revoke insert, update, delete on public.email_templates from authenticated;
grant update (subject, heading, body, button_label) on public.email_templates to authenticated;
create policy edit on public.email_templates for update to authenticated
  using ((select private.has_perm('communications'))) with check ((select private.has_perm('communications')));
create policy read on public.email_logs for select to authenticated using ((select private.has_perm('communications')));

-- ---------------------------------------------------------------- functions
create or replace function public.publish_section(p_key text) returns void
language plpgsql set search_path = '' as $$
begin
  update public.content_sections
     set published = draft, draft = null, publish_at = null, published_at = now(), updated_by = auth.uid()
   where key = p_key and draft is not null;
  if not found then raise exception 'There is no draft to publish.' using errcode = 'P0002'; end if;
end $$;

create or replace function private.require_server() returns void
language plpgsql stable set search_path = '' as $$
begin
  if not private.is_server() then raise exception 'forbidden' using errcode = '42501'; end if;
end $$;

-- First account only. The lock stops two people racing for it.
create or replace function public.create_first_admin(p_id uuid, p_name text, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_server();
  perform pg_advisory_xact_lock(hashtext('create_first_admin'));
  if exists (select 1 from public.profiles) then
    raise exception 'Setup has already been completed.' using errcode = '42501';
  end if;
  insert into public.profiles (id, full_name, email, role) values (p_id, p_name, lower(p_email), 'super_admin');
end $$;

-- Hands each queued email to exactly one worker. A message left in "sending" by
-- a crash is picked up again after ten minutes.
create or replace function public.claim_emails(p_limit int default 10) returns setof public.email_logs
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_server();
  return query
  update public.email_logs e
     set status = 'sending', attempts = e.attempts + 1, next_attempt_at = now() + interval '10 minutes'
   where e.id in (select q.id from public.email_logs q
                   where q.status in ('queued','sending') and q.next_attempt_at <= now()
                   order by q.created_at limit p_limit for update skip locked)
  returning e.*;
end $$;

create or replace function public.publish_due_sections() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_server();
  update public.content_sections
     set published = draft, draft = null, publish_at = null, published_at = now()
   where publish_at <= now() and draft is not null;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.claim_due_follow_ups() returns setof public.follow_up_tasks
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_server();
  return query update public.follow_up_tasks t set notified_at = now()
   where t.completed_at is null and t.notified_at is null and t.due_at <= now() returning t.*;
end $$;

do $$ declare f text; begin
  foreach f in array array['create_first_admin(uuid,text,text)','claim_emails(int)','publish_due_sections()','claim_due_follow_ups()'] loop
    execute 'revoke all on function public.' || f || ' from public, authenticated';
    execute 'grant execute on function public.' || f || ' to anon';
  end loop;
end $$;
revoke all on function public.publish_section(text) from public, anon;
grant execute on function public.publish_section(text) to authenticated;
revoke all on all functions in schema private from public;
grant execute on function private.is_server(), private.has_perm(text), private.is_staff(), private.can_manage_role(text),
  private.can_see_record(uuid, uuid, uuid), private.require_server() to anon, authenticated;

-- ---------------------------------------------------------------- storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 15728640, '{image/webp,image/png,image/jpeg,image/gif}')
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy "media staff read"   on storage.objects for select to authenticated using (bucket_id = 'media' and (select private.has_perm('media')));
create policy "media staff add"    on storage.objects for insert to authenticated with check (bucket_id = 'media' and (select private.has_perm('media')));
create policy "media staff change" on storage.objects for update to authenticated using (bucket_id = 'media' and (select private.has_perm('media')));
create policy "media staff remove" on storage.objects for delete to authenticated using (bucket_id = 'media' and (select private.has_perm('media')));

-- Points every page that uses an image at its replacement. Runs as the caller,
-- so it needs the same rights as editing the content by hand.
create or replace function public.replace_media_url(p_old text, p_new text) returns void
language sql set search_path = '' as $$
  update public.content_sections
     set published = replace(published::text, to_json(p_old)::text, to_json(p_new)::text)::jsonb,
         draft     = replace(draft::text,     to_json(p_old)::text, to_json(p_new)::text)::jsonb,
         updated_by = auth.uid()
   where position(to_json(p_old)::text in coalesce(published::text, '') || coalesce(draft::text, '')) > 0;
$$;
revoke all on function public.replace_media_url(text, text) from public, anon;
grant execute on function public.replace_media_url(text, text) to authenticated;

-- Signs a person out everywhere: after a password change or a suspension.
create or replace function public.end_sessions(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_server();
  delete from auth.sessions where user_id = p_user;
end $$;
revoke all on function public.end_sessions(uuid) from public, authenticated;
grant execute on function public.end_sessions(uuid) to anon;

insert into public.email_templates (key, label, description, subject, heading, body) values
('test_message', 'Test message', 'Sent from Settings to check that email works.', 'Test email from the Crossfire portal', 'Email is working',
 E'This test shows that the Crossfire portal can send email.\n\nReply to it to check that replies reach the right mailbox.');
