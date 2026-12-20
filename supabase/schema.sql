-- Clube de leitura: esquema da base de dados.
-- Corre isto uma vez no SQL Editor do Supabase, depois seed.sql,
-- e por fim: select set_club_code('o-vosso-codigo');

create extension if not exists pgcrypto with schema extensions;

-- Sócias ---------------------------------------------------------------
create table members (
  name   text primary key,
  active boolean not null default true
);

-- Sessões de votação ao vivo ------------------------------------------
create table rounds (
  id               bigserial primary key,
  year             int  not null,
  month            int  not null check (month between 1 and 12),
  proposed_by      text,
  votes_per_person int  not null default 1 check (votes_per_person between 1 and 5),
  status           text not null default 'aberta' check (status in ('aberta','fechada')),
  created_at       timestamptz not null default now()
);

-- Livros (lidos, nomeados e escolhas livres) ---------------------------
create table books (
  id            bigserial primary key,
  year          int  not null,
  month         int  not null check (month between 1 and 12),
  title         text not null,
  author        text,
  proposed_by   text,
  votes         int,
  status        text not null default 'nomeado' check (status in ('lido','nomeado','livre')),
  club_score    numeric(3,2) check (club_score between 0 and 5),
  goodreads     numeric(3,2) check (goodreads between 0 and 5),
  goodreads_url text,
  cover_url     text,
  notes         text,
  round_id      bigint references rounds(id) on delete set null,
  updated_at    timestamptz not null default now()
);
create index on books (year, month);

-- Pontuação de cada sócia por livro -------------------------------------
create table scores (
  book_id bigint not null references books(id) on delete cascade,
  member  text   not null,
  score   numeric(2,1) not null check (score between 0 and 5),
  primary key (book_id, member)
);

-- Votos ao vivo ---------------------------------------------------------
create table live_votes (
  round_id   bigint not null references rounds(id) on delete cascade,
  book_id    bigint not null references books(id) on delete cascade,
  voter      text   not null,
  created_at timestamptz not null default now(),
  primary key (round_id, voter, book_id)
);

-- Código do clube (nunca legível de fora) -------------------------------
create table settings (key text primary key, value text not null);

-- Leitura pública, escrita só através das funções abaixo ---------------
alter table members    enable row level security;
alter table rounds     enable row level security;
alter table books      enable row level security;
alter table scores     enable row level security;
alter table live_votes enable row level security;
alter table settings   enable row level security;

create policy "leitura" on members    for select using (true);
create policy "leitura" on rounds     for select using (true);
create policy "leitura" on books      for select using (true);
create policy "leitura" on scores     for select using (true);
create policy "leitura" on live_votes for select using (true);
-- settings: sem política, ninguém lê.

-- Funções ---------------------------------------------------------------
create or replace function set_club_code(code text) returns void
language sql security definer set search_path = public, extensions as $$
  insert into settings values ('club_code', encode(digest(code, 'sha256'), 'hex'))
  on conflict (key) do update set value = excluded.value;
$$;
revoke execute on function set_club_code(text) from public, anon, authenticated;

create or replace function check_code(code text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from settings
                 where key = 'club_code' and value = encode(digest(coalesce(code,''), 'sha256'), 'hex'));
$$;

create or replace function require_code(code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not check_code(code) then
    raise exception 'Código do clube errado' using errcode = '28000';
  end if;
end $$;

create or replace function save_book(code text, b jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare new_id bigint;
begin
  perform require_code(code);
  if (b->>'id') is null then
    insert into books (year, month, title, author, proposed_by, votes, status,
                       club_score, goodreads, goodreads_url, cover_url, notes)
    values ((b->>'year')::int, (b->>'month')::int, b->>'title', nullif(b->>'author',''),
            nullif(b->>'proposed_by',''), (b->>'votes')::int, coalesce(b->>'status','nomeado'),
            (b->>'club_score')::numeric, (b->>'goodreads')::numeric,
            nullif(b->>'goodreads_url',''), nullif(b->>'cover_url',''), nullif(b->>'notes',''))
    returning id into new_id;
  else
    update books set
      year = (b->>'year')::int, month = (b->>'month')::int, title = b->>'title',
      author = nullif(b->>'author',''), proposed_by = nullif(b->>'proposed_by',''),
      votes = (b->>'votes')::int, status = b->>'status',
      club_score = (b->>'club_score')::numeric, goodreads = (b->>'goodreads')::numeric,
      goodreads_url = nullif(b->>'goodreads_url',''), cover_url = nullif(b->>'cover_url',''),
      notes = nullif(b->>'notes',''), updated_at = now()
    where id = (b->>'id')::bigint
    returning id into new_id;
  end if;
  return new_id;
end $$;

create or replace function delete_book(code text, book bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_code(code);
  delete from books where id = book;
end $$;

create or replace function save_score(code text, book bigint, who text, val numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_code(code);
  if val is null then
    delete from scores where book_id = book and member = who;
  else
    insert into scores values (book, who, val)
    on conflict (book_id, member) do update set score = excluded.score;
  end if;
end $$;

create or replace function save_member(code text, who text, is_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_code(code);
  insert into members values (who, is_active)
  on conflict (name) do update set active = excluded.active;
end $$;

create or replace function open_round(code text, y int, m int, who text, per_person int) returns bigint
language plpgsql security definer set search_path = public as $$
declare rid bigint;
begin
  perform require_code(code);
  insert into rounds (year, month, proposed_by, votes_per_person)
  values (y, m, nullif(who,''), coalesce(per_person,1)) returning id into rid;
  return rid;
end $$;

create or replace function add_round_book(code text, rid bigint, t text, a text) returns bigint
language plpgsql security definer set search_path = public as $$
declare r rounds; new_id bigint;
begin
  perform require_code(code);
  select * into r from rounds where id = rid;
  if r.status is distinct from 'aberta' then raise exception 'A votação já fechou'; end if;
  insert into books (year, month, title, author, proposed_by, status, round_id)
  values (r.year, r.month, t, nullif(a,''), r.proposed_by, 'nomeado', rid)
  returning id into new_id;
  return new_id;
end $$;

create or replace function cast_votes(code text, rid bigint, who text, picks bigint[]) returns void
language plpgsql security definer set search_path = public as $$
declare r rounds;
begin
  perform require_code(code);
  select * into r from rounds where id = rid;
  if r.status is distinct from 'aberta' then raise exception 'A votação já fechou'; end if;
  if coalesce(array_length(picks,1),0) > r.votes_per_person then
    raise exception 'Só podes votar em % livro(s)', r.votes_per_person;
  end if;
  if exists (select 1 from unnest(picks) p where p not in (select id from books where round_id = rid)) then
    raise exception 'Livro fora desta votação';
  end if;
  delete from live_votes where round_id = rid and voter = who;
  insert into live_votes (round_id, book_id, voter) select rid, p, who from unnest(picks) p;
end $$;

create or replace function close_round(code text, rid bigint, winner bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_code(code);
  update books b set votes = (select count(*) from live_votes v where v.round_id = rid and v.book_id = b.id),
                     status = case when b.id = winner then 'lido' else 'nomeado' end,
                     updated_at = now()
  where b.round_id = rid;
  update rounds set status = 'fechada' where id = rid;
end $$;

create or replace function reopen_round(code text, rid bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_code(code);
  update rounds set status = 'aberta' where id = rid;
end $$;

-- Permissões explícitas (funcionam com ou sem as permissões automáticas) --
grant usage on schema public to anon, authenticated;
grant select on members, rounds, books, scores, live_votes to anon, authenticated;
revoke insert, update, delete, truncate on members, rounds, books, scores, live_votes, settings from anon, authenticated;
revoke all on settings from anon, authenticated;
grant execute on function check_code(text), require_code(text), save_book(text, jsonb),
  delete_book(text, bigint), save_score(text, bigint, text, numeric), save_member(text, text, boolean),
  open_round(text, int, int, text, int), add_round_book(text, bigint, text, text),
  cast_votes(text, bigint, text, bigint[]), close_round(text, bigint, bigint), reopen_round(text, bigint)
  to anon, authenticated;
revoke execute on function set_club_code(text) from public, anon, authenticated;

-- Atualizações ao vivo no modo reunião ----------------------------------
alter publication supabase_realtime add table live_votes, books, rounds, scores;
