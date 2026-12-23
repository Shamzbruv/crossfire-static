-- Website content, announcements, media, gallery, events.

-- ---------------------------------------------------------------- media
create table public.media_assets (
  id           uuid primary key default gen_random_uuid(),
  title        text not null,
  alt_text     text not null default '',
  category     text not null default 'general'
               check (category in ('general','poster','gallery','people','ministry','hero')),
  url          text not null,
  thumb_url    text not null,
  storage_path text,                       -- null for images bundled with the website
  width        int, height int, size_bytes int,
  -- Poster scheduling: when it is shown in "Posters & Flyers".
  is_featured  boolean not null default false,
  show_from    timestamptz,
  expires_at   timestamptz,
  archived_at  timestamptz,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.media_assets (category, created_at desc);

create table public.gallery_albums (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  description text not null default '',
  status      text not null default 'draft' check (status in ('draft','published','archived')),
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table public.gallery_items (
  id         uuid primary key default gen_random_uuid(),
  album_id   uuid not null references public.gallery_albums(id) on delete cascade,
  media_id   uuid not null references public.media_assets(id) on delete cascade,
  caption    text not null default '',
  sort_order int not null default 0,
  unique (album_id, media_id)
);
insert into public.gallery_albums (title, sort_order) values
  ('Worship Services', 1), ('Special Events', 2), ('Community', 3), ('Youth Ministry', 4);

-- ---------------------------------------------------------------- page content
-- A row exists only once a section has been edited. Until then the page shows
-- the wording that ships in its HTML, which is also the fallback in an outage.
create table public.content_sections (
  key          text primary key,
  draft        jsonb,
  published    jsonb,
  publish_at   timestamptz,               -- set: the draft goes live at this time
  published_at timestamptz,
  updated_at   timestamptz not null default now(),
  updated_by   uuid default auth.uid()
);
create table public.content_revisions (
  id           bigint generated always as identity primary key,
  section_key  text not null references public.content_sections(key) on delete cascade,
  content      jsonb,                     -- null: section returned to its original wording
  published_by uuid,
  published_by_name text,
  created_at   timestamptz not null default now()
);
create index on public.content_revisions (section_key, created_at desc);

create or replace function private.record_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.published is null then return null; end if;
  if tg_op = 'INSERT' or new.published is distinct from old.published then
    insert into public.content_revisions (section_key, content, published_by, published_by_name)
    values (new.key, new.published, new.updated_by,
            coalesce((select full_name from public.profiles where id = new.updated_by), 'System'));
  end if;
  return null;
end $$;
create trigger revision after insert or update on public.content_sections
  for each row execute function private.record_revision();

create table public.announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  body        text not null default '',
  link_url    text, link_label text,
  status      text not null default 'draft' check (status in ('draft','published','archived')),
  publish_at  timestamptz,                -- published + future publish_at = scheduled
  expires_at  timestamptz,
  is_pinned   boolean not null default false,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- events
create table public.event_categories (
  key text primary key, label text not null, color text not null default '#173262', sort_order int not null default 0
);
insert into public.event_categories values
  ('worship','Worship Service','#173262',1), ('bible_study','Bible Study','#0f766e',2),
  ('prayer','Prayer Meeting','#7c3aed',3), ('youth','Youth','#c2410c',4),
  ('outreach','Outreach','#15803d',5), ('special','Special Event','#b07d16',6), ('other','Other','#475569',7);

create table public.events (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  description      text not null default '',
  category         text not null default 'other' references public.event_categories(key),
  location         text not null default '',
  starts_at        timestamptz not null,
  ends_at          timestamptz,
  all_day          boolean not null default false,
  status           text not null default 'draft' check (status in ('draft','published','cancelled','archived')),
  publish_at       timestamptz,
  is_public        boolean not null default true,
  is_featured      boolean not null default false,
  link_url         text, link_label text,
  recurrence       text not null default 'none'
                   check (recurrence in ('none','daily','weekly','monthly_date','monthly_weekday')),
  recur_interval   int not null default 1 check (recur_interval between 1 and 12),
  recur_until      date,
  reminder_enabled boolean not null default false,
  reminder_emails  text[] not null default '{}',
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at)
);
create index on public.events (starts_at);

-- One date of a recurring event that is cancelled or moved.
create table public.event_exceptions (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.events(id) on delete cascade,
  occurrence_date date not null,          -- the original date, church local time
  is_cancelled    boolean not null default true,
  new_starts_at   timestamptz,
  new_ends_at     timestamptz,
  note            text not null default '',
  unique (event_id, occurrence_date),
  check (is_cancelled or new_starts_at is not null)
);
create table public.event_media (
  event_id   uuid not null references public.events(id) on delete cascade,
  media_id   uuid not null references public.media_assets(id) on delete cascade,
  sort_order int not null default 0,
  primary key (event_id, media_id)
);
create table public.event_reminders_sent (
  event_id   uuid not null references public.events(id) on delete cascade,
  occurs_at  timestamptz not null,
  primary key (event_id, occurs_at)
);

-- Triggers shared by the tables above.
do $$ declare t text; begin
  foreach t in array array['media_assets','gallery_albums','content_sections','announcements','events'] loop
    execute format('create trigger touch before update on public.%I for each row execute function private.touch_updated_at()', t);
  end loop;
end $$;
create trigger audit after insert or update or delete on public.media_assets for each row execute function private.audit('title');
create trigger audit after insert or update or delete on public.gallery_albums for each row execute function private.audit('title');
create trigger audit after insert or update or delete on public.content_sections for each row execute function private.audit('key');
create trigger audit after insert or update or delete on public.announcements for each row execute function private.audit('title');
create trigger audit after insert or update or delete on public.events for each row execute function private.audit('title');
create trigger audit after insert or update or delete on public.event_exceptions for each row execute function private.audit('occurrence_date');
