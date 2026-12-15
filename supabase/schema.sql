-- Music Atril — esquema PostgreSQL para Supabase
-- Multi-iglesia con Row Level Security: cada consulta se filtra por la
-- membresía del usuario autenticado (auth.uid()). Ejecutar en el SQL Editor
-- de Supabase. Las pruebas (tests/schema.test.mjs) lo corren en PGlite.


-- ---------- Perfiles ----------
create table if not exists public.profiles (
  id uuid primary key,                       -- = auth.users.id
  email text not null unique,
  name text not null check (length(trim(name)) > 0),
  photo_url text,
  instruments text[] not null default '{}',
  prefs jsonb not null default '{"theme":"dark","notation":"american","accidentals":"auto"}',
  created_at timestamptz not null default now()
);

-- ---------- Iglesias y membresías ----------
create table if not exists public.churches (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) >= 2),
  city text not null default '',
  permissions jsonb not null default '{}',   -- sobrescribe la matriz por defecto
  categories text[] not null default array['Adoración','Alabanza','Congregacional','Especial','Navidad','Santa Cena'],
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.memberships (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  roles text[] not null check (
    cardinality(roles) > 0 and
    roles <@ array['admin','director','lider','musico','vocalista','audio','proyeccion','invitado']
  ),
  instruments text[] not null default '{}',
  status text not null default 'active' check (status in ('active','removed')),
  joined_at timestamptz not null default now(),
  unique (church_id, user_id)
);
create index if not exists memberships_user on public.memberships(user_id);

create table if not exists public.invites (
  code text primary key,
  church_id uuid not null references public.churches(id) on delete cascade,
  role text not null check (role in ('admin','director','lider','musico','vocalista','audio','proyeccion','invitado')),
  uses_left int not null check (uses_left >= 0),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- ---------- Biblioteca ----------
create table if not exists public.songs (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  author text not null default '',
  composer text not null default '',
  artist text not null default '',
  album text not null default '',
  duration_sec int check (duration_sec >= 0),
  original_key text not null default '' check (original_key ~ '^([A-G](#|b)?m?)?$'),
  bpm numeric(5,1) check (bpm between 20 and 320),
  time_sig text not null default '4/4' check (time_sig ~ '^(\d{1,2}/(2|4|8|16))?$'),  -- '' = sin indicar
  category text not null default '',
  tags text[] not null default '{}',
  description text not null default '',
  lyrics text not null default '',
  director_notes text not null default '',
  ccli text not null default '',
  version int not null default 1,
  created_by uuid not null default auth.uid(),
  updated_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists songs_church on public.songs(church_id);
create index if not exists songs_tags on public.songs using gin(tags);

create table if not exists public.arrangements (
  id uuid primary key default gen_random_uuid(),
  song_id uuid not null references public.songs(id) on delete cascade,
  church_id uuid not null references public.churches(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  key text not null default '' check (key ~ '^([A-G](#|b)?m?)?$'),
  bpm numeric(5,1) check (bpm between 20 and 320),
  time_sig text not null default '4/4' check (time_sig ~ '^(\d{1,2}/(2|4|8|16))?$'),
  structure text[] not null default '{}',
  notes text not null default '',
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists arrangements_song on public.arrangements(song_id);

create table if not exists public.files (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches(id) on delete cascade,
  song_id uuid not null references public.songs(id) on delete cascade,
  arrangement_id uuid references public.arrangements(id) on delete cascade,
  kind text not null check (kind in ('pdf','midi','musicxml','audio','video','image','document')),
  name text not null,
  mime text not null default '',
  size bigint not null check (size > 0),
  storage_path text not null,               -- {church_id}/{song_id}/{id}-{name} en el bucket "library"
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists files_song on public.files(song_id);

-- ---------- Actividad y notificaciones ----------
create table if not exists public.activity (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  action text not null,
  entity text not null,
  entity_id text,
  label text not null default '',
  at timestamptz not null default now()
);
create index if not exists activity_church on public.activity(church_id, at desc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  church_id uuid not null references public.churches(id) on delete cascade,
  text text not null,
  link text,
  kind text not null default 'songs',
  read boolean not null default false,
  at timestamptz not null default now()
);
create index if not exists notifications_user on public.notifications(user_id, at desc);

-- ---------- Permisos ----------
-- Niveles: 0 sin acceso, 1 ver, 2 editar, 3 administrar (igual que js/core/permissions.js).
create or replace function public.default_level(role text, module text) returns int
language sql immutable as $$
  select (('{
    "admin":      {"library":3,"stand":3,"planning":3,"rehearsal":3,"teams":3,"production":3,"projection":3,"settings":3},
    "director":   {"library":3,"stand":3,"planning":3,"rehearsal":3,"teams":2,"production":2,"projection":2,"settings":0},
    "lider":      {"library":2,"stand":2,"planning":2,"rehearsal":2,"teams":2,"production":1,"projection":1,"settings":0},
    "musico":     {"library":1,"stand":1,"planning":1,"rehearsal":1,"teams":1,"production":0,"projection":0,"settings":0},
    "vocalista":  {"library":1,"stand":1,"planning":1,"rehearsal":1,"teams":1,"production":0,"projection":0,"settings":0},
    "audio":      {"library":1,"stand":1,"planning":1,"rehearsal":1,"teams":1,"production":2,"projection":1,"settings":0},
    "proyeccion": {"library":1,"stand":0,"planning":1,"rehearsal":0,"teams":1,"production":0,"projection":2,"settings":0},
    "invitado":   {"library":1,"stand":1,"planning":0,"rehearsal":0,"teams":0,"production":0,"projection":0,"settings":0}
  }'::jsonb) -> role ->> module)::int
$$;

create or replace function public.level(p_church uuid, p_module text) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(max(
    case when r = 'admin' and p_module = 'settings' then 3
         else coalesce((c.permissions -> r ->> p_module)::int, public.default_level(r, p_module), 0) end
  ), 0)
  from public.memberships m
  join public.churches c on c.id = m.church_id
  cross join lateral unnest(m.roles) as r
  where m.church_id = p_church and m.user_id = auth.uid() and m.status = 'active'
$$;

create or replace function public.is_member(p_church uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships
                 where church_id = p_church and user_id = auth.uid() and status = 'active')
$$;

-- ---------- Reglas de integridad ----------
-- Al crear una iglesia, el creador queda como administrador.
create or replace function public.on_church_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.memberships (church_id, user_id, roles) values (new.id, new.created_by, array['admin']);
  return new;
end $$;
drop trigger if exists church_created on public.churches;
create trigger church_created after insert on public.churches
  for each row execute function public.on_church_created();

-- Nunca dejar una iglesia sin administrador activo.
create or replace function public.keep_one_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if 'admin' = any(old.roles) and old.status = 'active'
     and exists (select 1 from public.churches where id = old.church_id)  -- permite borrar la iglesia completa
     and (tg_op = 'DELETE' or not ('admin' = any(new.roles)) or new.status <> 'active')
     and (select count(*) from public.memberships
          where church_id = old.church_id and status = 'active' and 'admin' = any(roles) and id <> old.id) = 0
  then
    raise exception 'La iglesia debe tener al menos un administrador.';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists keep_admin on public.memberships;
create trigger keep_admin before update or delete on public.memberships
  for each row execute function public.keep_one_admin();

-- Solo un administrador puede dar o quitar el rol de administrador.
create or replace function public.guard_admin_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if ('admin' = any(new.roles)) <> ('admin' = any(old.roles))
     and not exists (select 1 from public.memberships where church_id = new.church_id
                     and user_id = auth.uid() and status = 'active' and 'admin' = any(roles)) then
    raise exception 'Solo un administrador puede cambiar el rol de administrador.';
  end if;
  return new;
end $$;
drop trigger if exists guard_admin on public.memberships;
create trigger guard_admin before update on public.memberships
  for each row execute function public.guard_admin_role();

-- Control de versiones optimista: el cliente envía version = la que leyó + 1.
create or replace function public.bump_version() returns trigger language plpgsql as $$
begin
  if new.version <> old.version + 1 then
    raise exception 'conflict: la fila cambió (versión actual %)', old.version using errcode = '40001';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists songs_version on public.songs;
create trigger songs_version before update on public.songs for each row execute function public.bump_version();
drop trigger if exists arrangements_version on public.arrangements;
create trigger arrangements_version before update on public.arrangements for each row execute function public.bump_version();

-- Unirse con código (la única forma de crear una membresía que no sea la del creador).
create or replace function public.join_with_code(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare inv public.invites; mid uuid;
begin
  select * into inv from public.invites where code = upper(trim(p_code)) for update;
  if inv is null or inv.uses_left < 1 or inv.expires_at < now() then
    raise exception 'El código no es válido o ya venció.';
  end if;
  insert into public.memberships (church_id, user_id, roles)
  values (inv.church_id, auth.uid(), array[inv.role])
  on conflict (church_id, user_id) do update set status = 'active', roles = array[inv.role]
    where public.memberships.status <> 'active'
  returning id into mid;
  if mid is null then raise exception 'Ya perteneces a esa iglesia.'; end if;
  update public.invites set uses_left = uses_left - 1 where code = inv.code;
  return mid;
end $$;

-- ---------- Row Level Security ----------
alter table public.profiles enable row level security;
alter table public.churches enable row level security;
alter table public.memberships enable row level security;
alter table public.invites enable row level security;
alter table public.songs enable row level security;
alter table public.arrangements enable row level security;
alter table public.files enable row level security;
alter table public.activity enable row level security;
alter table public.notifications enable row level security;

-- Perfiles: cada quien edita el suyo; ve los de sus compañeros de iglesia.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select using (
  id = auth.uid() or exists (
    select 1 from public.memberships a join public.memberships b on a.church_id = b.church_id
    where a.user_id = auth.uid() and a.status = 'active' and b.user_id = profiles.id and b.status = 'active'));
drop policy if exists profiles_upsert on public.profiles;
create policy profiles_upsert on public.profiles for insert with check (id = auth.uid());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update using (id = auth.uid());

drop policy if exists churches_select on public.churches;
create policy churches_select on public.churches for select using (public.is_member(id) or created_by = auth.uid());
drop policy if exists churches_insert on public.churches;
create policy churches_insert on public.churches for insert with check (created_by = auth.uid());
drop policy if exists churches_update on public.churches;
create policy churches_update on public.churches for update using (public.level(id, 'settings') >= 3);
drop policy if exists churches_delete on public.churches;
create policy churches_delete on public.churches for delete using (public.level(id, 'settings') >= 3);

drop policy if exists memberships_select on public.memberships;
create policy memberships_select on public.memberships for select using (public.is_member(church_id) or user_id = auth.uid());
drop policy if exists memberships_update on public.memberships;
create policy memberships_update on public.memberships for update
  using (public.level(church_id, 'teams') >= 3 or user_id = auth.uid());
-- Un integrante que no administra solo puede cambiar sus instrumentos o salir, no sus roles.
create or replace function public.guard_self_roles() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.roles is distinct from old.roles and public.level(new.church_id, 'teams') < 3 then
    raise exception 'No tienes permiso para cambiar roles.';
  end if;
  return new;
end $$;
drop trigger if exists guard_self on public.memberships;
create trigger guard_self before update on public.memberships
  for each row execute function public.guard_self_roles();

drop policy if exists invites_all on public.invites;
create policy invites_all on public.invites for all
  using (public.level(church_id, 'teams') >= 2)
  with check (public.level(church_id, 'teams') >= 2 and (role <> 'admin' or public.level(church_id, 'settings') >= 3));

-- Biblioteca: ver ≥1, crear/editar ≥2, borrar canciones ≥3.
drop policy if exists songs_select on public.songs;
create policy songs_select on public.songs for select using (public.level(church_id, 'library') >= 1);
drop policy if exists songs_insert on public.songs;
create policy songs_insert on public.songs for insert with check (public.level(church_id, 'library') >= 2);
drop policy if exists songs_update on public.songs;
create policy songs_update on public.songs for update using (public.level(church_id, 'library') >= 2)
  with check (public.level(church_id, 'library') >= 2);
drop policy if exists songs_delete on public.songs;
create policy songs_delete on public.songs for delete using (public.level(church_id, 'library') >= 3);

drop policy if exists arrangements_select on public.arrangements;
create policy arrangements_select on public.arrangements for select using (public.level(church_id, 'library') >= 1);
drop policy if exists arrangements_write on public.arrangements;
create policy arrangements_write on public.arrangements for all using (public.level(church_id, 'library') >= 2)
  with check (public.level(church_id, 'library') >= 2
              and church_id = (select s.church_id from public.songs s where s.id = song_id));

drop policy if exists files_select on public.files;
create policy files_select on public.files for select using (public.level(church_id, 'library') >= 1);
drop policy if exists files_write on public.files;
create policy files_write on public.files for all using (public.level(church_id, 'library') >= 2)
  with check (public.level(church_id, 'library') >= 2
              and church_id = (select s.church_id from public.songs s where s.id = song_id));

drop policy if exists activity_select on public.activity;
create policy activity_select on public.activity for select using (public.is_member(church_id));
drop policy if exists activity_insert on public.activity;
create policy activity_insert on public.activity for insert with check (public.is_member(church_id) and user_id = auth.uid());

drop policy if exists notifications_own on public.notifications;
create policy notifications_own on public.notifications for select using (user_id = auth.uid());
drop policy if exists notifications_read on public.notifications;
create policy notifications_read on public.notifications for update using (user_id = auth.uid());
drop policy if exists notifications_insert on public.notifications;
create policy notifications_insert on public.notifications for insert with check (
  public.is_member(church_id) and exists (select 1 from public.memberships m
    where m.church_id = notifications.church_id and m.user_id = notifications.user_id and m.status = 'active'));

-- ---------- Music Stand (fase 3) ----------
-- Documentos del atril: lista ordenada de páginas (PDF, imagen, en blanco, pautada).
-- El documento predeterminado de cada archivo usa id 'file:<file_id>'.
create table if not exists public.stand_docs (
  id text primary key,
  church_id uuid not null references public.churches(id) on delete cascade,
  song_id uuid references public.songs(id) on delete cascade,
  file_id uuid references public.files(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  pages jsonb not null check (jsonb_typeof(pages) = 'array' and jsonb_array_length(pages) between 1 and 2000),
  duplicated_from text,
  version int not null default 1,
  created_by uuid not null default auth.uid(),
  updated_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists stand_docs_church on public.stand_docs(church_id);

-- Anotaciones: una fila por documento + página + capa + dueño.
create table if not exists public.annotations (
  id text primary key,                      -- doc|page|scope|user (o * si es compartida)
  doc_id text not null,
  page_id text not null,
  church_id uuid not null references public.churches(id) on delete cascade,
  scope text not null check (scope in ('personal','shared')),
  user_id uuid references public.profiles(id) on delete cascade,
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 5000),
  version int not null default 1,
  updated_by uuid not null default auth.uid(),
  updated_at timestamptz not null default now(),
  check ((scope = 'personal') = (user_id is not null))
);
create index if not exists annotations_doc on public.annotations(doc_id);

drop trigger if exists stand_docs_version on public.stand_docs;
create trigger stand_docs_version before update on public.stand_docs for each row execute function public.bump_version();
drop trigger if exists annotations_version on public.annotations;
create trigger annotations_version before update on public.annotations for each row execute function public.bump_version();

alter table public.stand_docs enable row level security;
alter table public.annotations enable row level security;

drop policy if exists stand_docs_select on public.stand_docs;
create policy stand_docs_select on public.stand_docs for select using (public.level(church_id, 'stand') >= 1);
drop policy if exists stand_docs_write on public.stand_docs;
create policy stand_docs_write on public.stand_docs for all using (public.level(church_id, 'stand') >= 2)
  with check (public.level(church_id, 'stand') >= 2
              and (file_id is null or church_id = (select f.church_id from public.files f where f.id = file_id)));

-- Personales: solo su dueño (con acceso al atril). Compartidas: todos las ven, edita quien tenga nivel ≥ 2.
drop policy if exists annotations_select on public.annotations;
create policy annotations_select on public.annotations for select using (
  public.level(church_id, 'stand') >= 1 and (scope = 'shared' or user_id = auth.uid()));
drop policy if exists annotations_write on public.annotations;
create policy annotations_write on public.annotations for all
  using ((scope = 'personal' and user_id = auth.uid() and public.level(church_id, 'stand') >= 1)
      or (scope = 'shared' and public.level(church_id, 'stand') >= 2))
  with check ((scope = 'personal' and user_id = auth.uid() and public.level(church_id, 'stand') >= 1)
      or (scope = 'shared' and public.level(church_id, 'stand') >= 2));

-- ---------- Cifrados (fase 4) ----------
-- Un cifrado por arreglo e instrumento. source está en formato ChordPro (ver js/chords/chordpro.js).
-- origin: de qué archivo se importó y cuántos puntos quedaron sin revisar.
create table if not exists public.charts (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches(id) on delete cascade,
  song_id uuid not null references public.songs(id) on delete cascade,
  arrangement_id uuid not null references public.arrangements(id) on delete cascade,
  instrument text not null default '' check (length(instrument) <= 40),
  source text not null default '' check (length(source) <= 200000),
  key text not null default '' check (key ~ '^([A-G](#|b)?m?)?$'),
  style jsonb not null default '{}' check (jsonb_typeof(style) = 'object'),
  origin jsonb check (origin is null or jsonb_typeof(origin) = 'object'),
  version int not null default 1,
  created_by uuid not null default auth.uid(),
  updated_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists charts_song on public.charts(song_id);
create unique index if not exists charts_arrangement_instrument on public.charts(arrangement_id, lower(instrument));

drop trigger if exists charts_version on public.charts;
create trigger charts_version before update on public.charts for each row execute function public.bump_version();

alter table public.charts enable row level security;
drop policy if exists charts_select on public.charts;
create policy charts_select on public.charts for select using (public.level(church_id, 'library') >= 1);
drop policy if exists charts_write on public.charts;
create policy charts_write on public.charts for all using (public.level(church_id, 'library') >= 2)
  with check (public.level(church_id, 'library') >= 2
              and exists (select 1 from public.arrangements a
                          where a.id = arrangement_id and a.song_id = charts.song_id and a.church_id = charts.church_id));

-- Ensayo: secciones marcadas en el audio y metrónomo, uno por arreglo.
create table if not exists public.rehearsal_setups (
  arrangement_id uuid primary key references public.arrangements(id) on delete cascade,
  church_id uuid not null references public.churches(id) on delete cascade,
  song_id uuid not null references public.songs(id) on delete cascade,
  sections jsonb not null default '[]' check (jsonb_typeof(sections) = 'array' and jsonb_array_length(sections) <= 80),
  click_bpm numeric(5,1) check (click_bpm is null or click_bpm between 20 and 320),
  click_offset numeric(8,3) not null default 0 check (click_offset between 0 and 600),
  count_in smallint not null default 0 check (count_in between 0 and 2),
  version int not null default 1,
  updated_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists rehearsal_setups_song on public.rehearsal_setups(song_id);

drop trigger if exists rehearsal_setups_version on public.rehearsal_setups;
create trigger rehearsal_setups_version before update on public.rehearsal_setups for each row execute function public.bump_version();

alter table public.rehearsal_setups enable row level security;
drop policy if exists rehearsal_select on public.rehearsal_setups;
create policy rehearsal_select on public.rehearsal_setups for select using (public.level(church_id, 'rehearsal') >= 1);
drop policy if exists rehearsal_write on public.rehearsal_setups;
create policy rehearsal_write on public.rehearsal_setups for all using (public.level(church_id, 'rehearsal') >= 2)
  with check (public.level(church_id, 'rehearsal') >= 2
              and exists (select 1 from public.arrangements a
                          where a.id = arrangement_id and a.song_id = rehearsal_setups.song_id and a.church_id = rehearsal_setups.church_id));

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
