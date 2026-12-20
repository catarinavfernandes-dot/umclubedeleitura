-- Nome: Migração 01 - prazo das votações e fichas dos livros
-- Migração 1: hora de fecho das urnas e ficha completa de cada livro.
-- Corre uma vez no SQL Editor do Supabase.

alter table rounds add column if not exists closes_at timestamptz;

drop function if exists open_round(text, int, int, text, int);
create or replace function open_round(code text, y int, m int, who text, per_person int, closes timestamptz default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare rid bigint;
begin
  perform require_code(code);
  insert into rounds (year, month, proposed_by, votes_per_person, closes_at)
  values (y, m, nullif(who,''), coalesce(per_person,1), closes) returning id into rid;
  return rid;
end $$;

create or replace function set_round_deadline(code text, rid bigint, closes timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_code(code);
  update rounds set closes_at = closes where id = rid;
end $$;

create or replace function cast_votes(code text, rid bigint, who text, picks bigint[]) returns void
language plpgsql security definer set search_path = public as $$
declare r rounds;
begin
  perform require_code(code);
  select * into r from rounds where id = rid;
  if r.status is distinct from 'aberta' then raise exception 'A votação já fechou'; end if;
  if r.closes_at is not null and now() > r.closes_at then raise exception 'As urnas já fecharam'; end if;
  if coalesce(array_length(picks,1),0) > r.votes_per_person then
    raise exception 'Só podes votar em % livro(s)', r.votes_per_person;
  end if;
  if exists (select 1 from unnest(picks) p where p not in (select id from books where round_id = rid)) then
    raise exception 'Livro fora desta votação';
  end if;
  delete from live_votes where round_id = rid and voter = who;
  insert into live_votes (round_id, book_id, voter) select rid, p, who from unnest(picks) p;
end $$;

grant execute on function open_round(text, int, int, text, int, timestamptz),
  set_round_deadline(text, bigint, timestamptz) to anon, authenticated;

-- Ficha do livro (como na lista de sugestões) ------------------------
alter table books add column if not exists original_title text;
alter table books add column if not exists genre   text;
alter table books add column if not exists pages   text;
alter table books add column if not exists summary text;
alter table books add column if not exists readers text;
alter table books add column if not exists why     text;
alter table books add column if not exists buy_pt  text;
alter table books add column if not exists buy_en  text;

create or replace function save_book(code text, b jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare new_id bigint;
begin
  perform require_code(code);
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

notify pgrst, 'reload schema';
