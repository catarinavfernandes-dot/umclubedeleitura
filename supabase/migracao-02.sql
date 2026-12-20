-- Nome: Migration 02
-- Migração 2: código de administração separado e apagar votações.
-- Com o código do clube, as sócias votam, pontuam e juntam livros a uma votação aberta.
-- Só o código de administração edita e apaga livros, abre, fecha, reabre e apaga votações.
-- Corre uma vez no SQL Editor do Supabase.

create or replace function set_admin_code(code text) returns void
language sql security definer set search_path = public, extensions as $$
  insert into settings values ('admin_code', encode(digest(code, 'sha256'), 'hex'))
  on conflict (key) do update set value = excluded.value;
$$;
revoke execute on function set_admin_code(text) from public, anon, authenticated;

create or replace function check_admin(code text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from settings
                 where key = 'admin_code' and value = encode(digest(coalesce(code,''), 'sha256'), 'hex'));
$$;

-- o código de administração também serve para votar e pontuar
create or replace function check_code(code text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from settings
                 where key in ('club_code', 'admin_code') and value = encode(digest(coalesce(code,''), 'sha256'), 'hex'));
$$;

create or replace function require_admin(code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not check_admin(code) then
    raise exception 'Só a administração pode fazer isto' using errcode = '28000';
  end if;
end $$;

-- Funções só para a administração -------------------------------------
create or replace function save_book(code text, b jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare new_id bigint;
begin
  perform require_admin(code);
  if (b->>'id') is null then
    insert into books (year, month, title, author, proposed_by, status) values
      ((b->>'year')::int, (b->>'month')::int, b->>'title', nullif(b->>'author',''),
       nullif(b->>'proposed_by',''), coalesce(b->>'status','nomeado'))
    returning id into new_id;
  else
    new_id := (b->>'id')::bigint;
  end if;
  -- só muda os campos que vêm no pedido
  update books set
    year          = case when b ? 'year'          then (b->>'year')::int            else year end,
    month         = case when b ? 'month'         then (b->>'month')::int           else month end,
    title         = case when b ? 'title'         then b->>'title'                  else title end,
    author        = case when b ? 'author'        then nullif(b->>'author','')      else author end,
    proposed_by   = case when b ? 'proposed_by'   then nullif(b->>'proposed_by','') else proposed_by end,
    votes         = case when b ? 'votes'         then (b->>'votes')::int           else votes end,
    status        = case when b ? 'status'        then b->>'status'                 else status end,
    club_score    = case when b ? 'club_score'    then (b->>'club_score')::numeric  else club_score end,
    goodreads     = case when b ? 'goodreads'     then (b->>'goodreads')::numeric   else goodreads end,
    goodreads_url = case when b ? 'goodreads_url' then nullif(b->>'goodreads_url','') else goodreads_url end,
    cover_url     = case when b ? 'cover_url'     then nullif(b->>'cover_url','')   else cover_url end,
    notes         = case when b ? 'notes'         then nullif(b->>'notes','')       else notes end,
    original_title= case when b ? 'original_title' then nullif(b->>'original_title','') else original_title end,
    genre         = case when b ? 'genre'         then nullif(b->>'genre','')       else genre end,
    pages         = case when b ? 'pages'         then nullif(b->>'pages','')       else pages end,
    summary       = case when b ? 'summary'       then nullif(b->>'summary','')     else summary end,
    readers       = case when b ? 'readers'       then nullif(b->>'readers','')     else readers end,
    why           = case when b ? 'why'           then nullif(b->>'why','')         else why end,
    buy_pt        = case when b ? 'buy_pt'        then nullif(b->>'buy_pt','')      else buy_pt end,
    buy_en        = case when b ? 'buy_en'        then nullif(b->>'buy_en','')      else buy_en end,
    updated_at    = now()
  where id = new_id;
  return new_id;
end $$;

create or replace function delete_book(code text, book bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(code);
  delete from books where id = book;
end $$;

create or replace function save_member(code text, who text, is_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(code);
  insert into members values (who, is_active)
  on conflict (name) do update set active = excluded.active;
end $$;

create or replace function open_round(code text, y int, m int, who text, per_person int, closes timestamptz default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare rid bigint;
begin
  perform require_admin(code);
  insert into rounds (year, month, proposed_by, votes_per_person, closes_at)
  values (y, m, nullif(who,''), coalesce(per_person,1), closes) returning id into rid;
  return rid;
end $$;

create or replace function set_round_deadline(code text, rid bigint, closes timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(code);
  update rounds set closes_at = closes where id = rid;
end $$;

create or replace function close_round(code text, rid bigint, winner bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(code);
  update books b set votes = (select count(*) from live_votes v where v.round_id = rid and v.book_id = b.id),
                     status = case when b.id = winner then 'lido' else 'nomeado' end,
                     updated_at = now()
  where b.round_id = rid;
  update rounds set status = 'fechada' where id = rid;
end $$;

create or replace function reopen_round(code text, rid bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(code);
  update rounds set status = 'aberta' where id = rid;
end $$;

create or replace function delete_round(code text, rid bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(code);
  delete from live_votes where round_id = rid;
  delete from books where round_id = rid;
  delete from rounds where id = rid;
end $$;

grant execute on function check_admin(text), require_admin(text), delete_round(text, bigint) to anon, authenticated;

-- No fim, escolhe o código de administração (troca o texto entre plicas):
-- select set_admin_code('o-teu-codigo');

notify pgrst, 'reload schema';
