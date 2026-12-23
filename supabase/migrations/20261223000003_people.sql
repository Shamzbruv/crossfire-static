-- Membership applications, visitors, messages, follow-ups, email, notifications.

create table public.visitor_enquiries (
  id             uuid primary key default gen_random_uuid(),
  full_name      text not null,
  email          text not null,
  phone          text not null default '',
  visit_date     date,
  guests         int not null default 1 check (guests between 1 and 100),
  questions      text not null default '',
  consent_at     timestamptz not null,
  status         text not null default 'new'
                 check (status in ('new','contacted','confirmed','visited','no_show','closed')),
  outcome        text not null default '',
  assigned_to    uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index on public.visitor_enquiries (created_at desc);
create index on public.visitor_enquiries (lower(email));

create table public.membership_applications (
  id                 uuid primary key default gen_random_uuid(),
  full_name          text not null,
  email              text not null,
  phone              text not null,
  preferred_contact  text not null check (preferred_contact in ('email','phone','text')),
  visited_before     boolean,
  reason             text not null default '',
  ministry_interests text[] not null default '{}',
  additional_info    text not null default '',
  consent_at         timestamptz not null,
  source             text not null default 'website' check (source in ('website','visitor','staff')),
  visitor_id         uuid references public.visitor_enquiries(id) on delete set null,
  status             text not null default 'pending'
                     check (status in ('pending','contacted','in_review','accepted','declined','withdrawn')),
  assigned_to        uuid references public.profiles(id) on delete set null,
  resolved_at        timestamptz,
  resolved_by        uuid references public.profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index on public.membership_applications (status, created_at desc);
create index on public.membership_applications (lower(email));

-- Contact form and prayer requests.
create table public.contact_messages (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('contact','prayer')),
  full_name   text not null,
  email       text not null,
  phone       text not null default '',
  subject     text not null default '',
  message     text not null,
  status      text not null default 'new' check (status in ('new','in_progress','closed')),
  assigned_to uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.contact_messages (status, created_at desc);

-- Confidential notes and contact attempts on any of the three records above.
create table public.application_notes (
  id            uuid primary key default gen_random_uuid(),
  membership_id uuid references public.membership_applications(id) on delete cascade,
  visitor_id    uuid references public.visitor_enquiries(id) on delete cascade,
  message_id    uuid references public.contact_messages(id) on delete cascade,
  kind          text not null default 'note' check (kind in ('note','call','email','text','meeting','status')),
  body          text not null,
  author_id     uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  check (num_nonnulls(membership_id, visitor_id, message_id) = 1)
);
create table public.follow_up_tasks (
  id            uuid primary key default gen_random_uuid(),
  membership_id uuid references public.membership_applications(id) on delete cascade,
  visitor_id    uuid references public.visitor_enquiries(id) on delete cascade,
  message_id    uuid references public.contact_messages(id) on delete cascade,
  title         text not null,
  due_at        timestamptz not null,
  assigned_to   uuid references public.profiles(id) on delete set null,
  completed_at  timestamptz,
  notified_at   timestamptz,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  check (num_nonnulls(membership_id, visitor_id, message_id) = 1)
);
create index on public.follow_up_tasks (due_at) where completed_at is null;
create index on public.application_notes (membership_id);
create index on public.application_notes (visitor_id);
create index on public.application_notes (message_id);

-- Moving an application to an outcome is always a named person's decision.
create or replace function private.stamp_membership() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    if new.status in ('accepted','declined','withdrawn') then
      if auth.uid() is null then
        raise exception 'Only a signed-in staff member can resolve an application.' using errcode = '42501';
      end if;
      new.resolved_at := now(); new.resolved_by := auth.uid();
    else
      new.resolved_at := null; new.resolved_by := null;
    end if;
  end if;
  return new;
end $$;
create trigger stamp before update on public.membership_applications
  for each row execute function private.stamp_membership();

-- Join a new application to an earlier visit by the same person.
create or replace function private.link_visitor() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.visitor_id is null then
    select v.id into new.visitor_id from public.visitor_enquiries v
     where lower(v.email) = lower(new.email) order by v.created_at desc limit 1;
  end if;
  return new;
end $$;
create trigger link before insert on public.membership_applications
  for each row execute function private.link_visitor();

-- ---------------------------------------------------------------- notifications
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  title      text not null,
  body       text not null default '',
  link       text not null default '',
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications (profile_id, created_at desc);

create or replace function private.notify_perm(p_perm text, p_title text, p_link text) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (profile_id, title, link)
  select p.id, p_title, p_link from public.profiles p join public.roles r on r.key = p.role
   where p.status = 'active' and p_perm = any (r.permissions);
$$;
create or replace function private.on_new_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'membership_applications' then
    perform private.notify_perm('membership', 'New membership application', '/membership/' || new.id);
  elsif tg_table_name = 'visitor_enquiries' then
    perform private.notify_perm('visitors', 'New visitor planning to attend', '/visitors/' || new.id);
  else
    perform private.notify_perm('messages', case to_jsonb(new) ->> 'kind' when 'prayer' then 'New prayer request' else 'New message' end,
                                '/messages/' || new.id);
  end if;
  return null;
end $$;
create trigger notify after insert on public.membership_applications for each row execute function private.on_new_request();
create trigger notify after insert on public.visitor_enquiries for each row execute function private.on_new_request();
create trigger notify after insert on public.contact_messages for each row execute function private.on_new_request();

-- ---------------------------------------------------------------- email
create table public.email_templates (
  key         text primary key,
  label       text not null,
  description text not null default '',
  subject     text not null,
  heading     text not null,
  body        text not null,
  button_label text not null default '',
  variables   text[] not null default '{}',
  updated_at  timestamptz not null default now()
);
insert into public.email_templates (key, label, description, subject, heading, body, button_label, variables) values
('staff_invitation','Staff invitation','Sent when someone is invited to the portal.',
 'You''re invited to the Crossfire Administration Portal','Welcome to the Crossfire Administration Portal',
 E'Hello {{name}},\n\n{{inviter}} has invited you to help manage the Crossfire Worship Center website as {{role}}.\n\nChoose your password to get started. This link works once and expires in 72 hours.',
 'Accept invitation','{name,inviter,role}'),
('password_reset','Password reset','Sent when a staff member forgets their password.',
 'Reset your Crossfire portal password','Reset your password',
 E'Hello {{name}},\n\nUse the button below to choose a new password. This link works once and expires in 1 hour.\n\nIf you did not ask for this, you can ignore this email.',
 'Choose a new password','{name}'),
('membership_acknowledgement','Membership acknowledgement','Sent to someone who applies to join.',
 'Thank you for your interest in joining Crossfire','Thank you for reaching out',
 E'Hello {{name}},\n\nThank you for your interest in joining Crossfire Worship Center. We have received your request, and a member of our team will contact you soon.\n\nIf you have a question in the meantime, simply reply to this email.',
 '','{name}'),
('membership_notification','New membership notification','Sent to staff when an application arrives.',
 'New membership application: {{name}}','A new application needs your attention',
 E'{{name}} has asked to join Crossfire Worship Center.\n\nTheir details are in the administration portal.',
 'Review application','{name}'),
('visitor_confirmation','Visitor confirmation','Sent to someone who plans a visit.',
 'We look forward to welcoming you','We look forward to welcoming you',
 E'Hello {{name}},\n\nThank you for planning a visit to Crossfire Worship Center{{visit_date}}. We are at 13010 8th Street, Bowie, MD 20720.\n\nIf your plans change or you have a question, simply reply to this email.',
 '','{name,visit_date}'),
('visitor_notification','Visitor enquiry notification','Sent to staff when someone plans a visit.',
 'New visitor: {{name}}','A new visitor is planning to attend',
 E'{{name}} is planning to visit{{visit_date}} ({{guests}} attending).\n\nTheir details are in the administration portal.',
 'View visitor','{name,visit_date,guests}'),
('message_acknowledgement','Message acknowledgement','Sent to someone who uses the contact or prayer form.',
 'We received your {{kind}}','Thank you, {{name}}',
 E'We received your {{kind}} and will be in touch if a reply is needed. God bless you.',
 '','{name,kind}'),
('message_notification','New message notification','Sent to staff when a message or prayer request arrives.',
 'New {{kind}} from {{name}}','A new {{kind}} has arrived',
 E'{{name}} sent a {{kind}} through the website. For privacy, it can only be read in the administration portal.',
 'Read it','{name,kind}'),
('event_reminder','Event reminder','Sent before an event that has reminders turned on.',
 'Reminder: {{event}}','{{event}}',
 E'This is a reminder that {{event}} takes place {{when}}{{location}}.\n\nWe hope to see you there.',
 '','{event,when,location}'),
('follow_up_due','Follow-up due','Sent to the assigned officer when a follow-up is due.',
 'Follow-up due: {{title}}','A follow-up is due',
 E'Hello {{name}},\n\nThis follow-up is now due: {{title}}',
 'Open record','{name,title}');

-- Doubles as the send queue and the delivery history. Secret links are blanked
-- once a message has been sent.
create table public.email_logs (
  id           uuid primary key default gen_random_uuid(),
  template_key text not null,
  recipient    text not null,
  subject      text not null default '',
  data         jsonb not null default '{}',
  link         text,
  status       text not null default 'queued'
               check (status in ('queued','sending','sent','delivered','failed','bounced','complained')),
  attempts     int not null default 0,
  next_attempt_at timestamptz not null default now(),
  provider_id  text unique,
  error        text,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);
create index on public.email_logs (next_attempt_at) where status in ('queued','sending');
create index on public.email_logs (created_at desc);

do $$ declare t text; begin
  foreach t in array array['visitor_enquiries','membership_applications','contact_messages','email_templates'] loop
    execute format('create trigger touch before update on public.%I for each row execute function private.touch_updated_at()', t);
  end loop;
  -- No name column here on purpose: the log must not reveal who applied.
  foreach t in array array['visitor_enquiries','membership_applications','contact_messages','follow_up_tasks','application_notes'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;
create trigger audit after update on public.email_templates for each row execute function private.audit('label');
