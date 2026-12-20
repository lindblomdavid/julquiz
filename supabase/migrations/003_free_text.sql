-- questions: facit + accepted alternatives instead of options
alter table public.questions add column answer text, add column accepted_answers text[] not null default '{}';
update public.questions set answer = options[correct_index+1];
update public.questions set answer = split_part(answer, ' – ', 1), accepted_answers = array[options[correct_index+1]] where kind = 'song';
update public.questions set answer = 'Palestina', accepted_answers = array['Västbanken','Palestina (Västbanken)'] where position = 50;
update public.questions set answer = '16.10', accepted_answers = array['kl 16.10','16:10','tio över fyra'] where position = 100;
update public.questions set accepted_answers = array['Sicilien','Syrakusa'] where position = 110;
update public.questions set answer = 'Polarexpressen', accepted_answers = array['The Polar Express','Polar Express'] where position in (30, 210);
update public.questions set answer = 'Ett päron till farsa firar jul', accepted_answers = array['Christmas Vacation','National Lampoon''s Christmas Vacation'] where position = 200;
update public.questions set answer = 'Black Jack' where position = 130;
update public.questions set answer = 'Grinchen', accepted_answers = array['The Grinch','How the Grinch Stole Christmas'] where position = 260;
update public.questions set time_limit_seconds = 30;
alter table public.questions alter column answer set not null, alter column time_limit_seconds set default 30;
alter table public.questions drop constraint if exists questions_check;
alter table public.questions drop constraint if exists questions_options_check;
alter table public.questions drop column options, drop column correct_index;

delete from public.games;
alter table public.game_questions add column answer text not null, add column accepted_answers text[] not null default '{}';
alter table public.game_questions drop column options, drop column correct_index;

alter table public.answers drop column choice;
alter table public.answers add column text_answer text not null default '',
  add column grade_source text not null default 'pending' check (grade_source in ('pending','auto','ai','host'));
alter table public.answers alter column is_correct drop not null, alter column points drop not null;

drop function if exists public.submit_answer(uuid, uuid, int, int);
drop function if exists public.admin_list_questions(text);
drop function if exists public.admin_save_question(text, uuid, int, text, text, text[], int, int);
drop function if exists public.get_current_question(uuid);
drop function if exists public.get_my_answer(uuid, uuid, int);
drop function if exists public.get_player_stats(uuid, uuid);

create or replace function public._norm(t text) returns text language sql immutable as $$
  select regexp_replace(lower(trim(coalesce(t,''))), '[[:punct:]\s]+', ' ', 'g')
$$;

create function public.admin_list_questions(p_password text) returns setof questions
language plpgsql security definer set search_path = public as $$
begin perform _check_admin(p_password); return query select * from questions order by position, created_at; end $$;

create function public.admin_save_question(
  p_password text, p_id uuid, p_position int, p_kind text, p_prompt text,
  p_answer text, p_accepted text[] default '{}', p_time_limit int default 30
) returns questions
language plpgsql security definer set search_path = public as $$
declare q questions; acc text[];
begin
  perform _check_admin(p_password);
  if coalesce(trim(p_prompt),'') = '' or coalesce(trim(p_answer),'') = '' then raise exception 'Fyll i fråga och rätt svar'; end if;
  select coalesce(array_agg(trim(x)), '{}') into acc from unnest(coalesce(p_accepted,'{}')) x where trim(x) <> '';
  if p_id is null then
    insert into questions (position, kind, prompt, answer, accepted_answers, time_limit_seconds)
    values (coalesce(p_position, (select coalesce(max(position),0)+10 from questions)), coalesce(p_kind,'text'), trim(p_prompt), trim(p_answer), acc, p_time_limit)
    returning * into q;
  else
    update questions set position = coalesce(p_position, position), kind = coalesce(p_kind, kind), prompt = trim(p_prompt),
      answer = trim(p_answer), accepted_answers = acc, time_limit_seconds = p_time_limit
    where id = p_id returning * into q;
  end if;
  return q;
end $$;

create or replace function public.create_game(p_password text)
returns table (game_id uuid, code text, host_secret uuid)
language plpgsql security definer set search_path = public as $$
declare g games; n int;
begin
  perform _check_admin(p_password);
  select count(*) into n from questions;
  if n = 0 then raise exception 'Det finns inga frågor än'; end if;
  update games set status = 'finished' where status <> 'finished';
  insert into games (code, question_count) values (substr(gen_random_uuid()::text,1,6), n) returning * into g;
  insert into game_questions (game_id, idx, question_id, kind, prompt, answer, accepted_answers, time_limit_seconds)
  select g.id, (row_number() over (order by position, created_at))::int - 1, id, kind, prompt, answer, accepted_answers, time_limit_seconds
  from questions;
  return query select g.id, g.code, g.host_secret;
end $$;

-- grade an answer; score is always recomputed as the sum of points
create or replace function public._apply_grade(p_answer uuid, p_correct boolean, p_source text) returns answers
language plpgsql security definer set search_path = public as $$
declare a answers; q game_questions;
begin
  select * into a from answers where id = p_answer for update;
  if not found then raise exception 'Okänt svar'; end if;
  if a.grade_source = 'host' and p_source <> 'host' then return a; end if;
  select * into q from game_questions where game_id = a.game_id and idx = a.idx;
  update answers set is_correct = p_correct, grade_source = p_source,
    points = case when p_correct then 800 + round(200 * greatest(0, 1 - a.answer_ms / (q.time_limit_seconds * 1000.0)))::int else 0 end
  where id = p_answer returning * into a;
  update players set score = (select coalesce(sum(points),0) from answers where player_id = a.player_id),
    last_points = coalesce(a.points, 0)
  where id = a.player_id;
  return a;
end $$;

-- step 1: save answer and try exact match. Returns needs_ai + data for the AI step (service role only).
create or replace function public.record_text_answer(p_player uuid, p_secret uuid, p_idx int, p_text text)
returns table (answer_id uuid, needs_ai boolean, prompt text, facit text, accepted text[], answer_text text)
language plpgsql security definer set search_path = public as $$
declare p players; g games; q game_questions; elapsed numeric; ms int; a answers; t text := left(trim(coalesce(p_text,'')), 200); hit boolean;
begin
  select * into p from players where id = p_player and player_secret = p_secret;
  if not found then raise exception 'Okänd spelare'; end if;
  select * into g from games where id = p.game_id;
  if g.status <> 'question' or g.current_index <> p_idx then raise exception 'Frågan är stängd'; end if;
  select * into q from game_questions where game_id = g.id and idx = p_idx;
  elapsed := extract(epoch from now() - g.question_started_at);
  if elapsed > q.time_limit_seconds + 2 then raise exception 'Tiden tog slut'; end if;
  ms := least(round(elapsed * 1000), q.time_limit_seconds * 1000)::int;
  insert into answers (game_id, player_id, idx, text_answer, answer_ms)
  values (g.id, p.id, p_idx, t, ms)
  on conflict (player_id, idx) do nothing returning * into a;
  if a.id is null then raise exception 'Du har redan svarat'; end if;
  update players set total_answer_ms = total_answer_ms + ms where id = p.id;
  hit := _norm(t) <> '' and (_norm(t) = _norm(q.answer) or exists (select 1 from unnest(q.accepted_answers) x where _norm(x) = _norm(t)));
  if t = '' then perform _apply_grade(a.id, false, 'auto');
  elsif hit then perform _apply_grade(a.id, true, 'auto');
  end if;
  return query select a.id, (t <> '' and not hit), q.prompt, q.answer, q.accepted_answers, t;
end $$;

create or replace function public.ai_grade(p_answer uuid, p_correct boolean) returns void
language plpgsql security definer set search_path = public as $$
begin perform _apply_grade(p_answer, p_correct, 'ai'); end $$;

-- host flips a verdict
create or replace function public.host_set_grade(p_game uuid, p_secret uuid, p_answer uuid, p_correct boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _check_host(p_game, p_secret);
  if not exists (select 1 from answers where id = p_answer and game_id = p_game) then raise exception 'Okänt svar'; end if;
  perform _apply_grade(p_answer, p_correct, 'host');
end $$;

-- current question for everyone; facit only after the question is closed
create function public.get_current_question(p_game uuid)
returns table (idx int, kind text, prompt text, time_limit_seconds int, answer text, answered_count int, pending_count int, correct_count int)
language sql security definer set search_path = public stable as $$
  select q.idx, q.kind, q.prompt, q.time_limit_seconds,
    case when g.status in ('reveal','finished') then q.answer end,
    (select count(*)::int from answers a where a.game_id = g.id and a.idx = q.idx),
    (select count(*)::int from answers a where a.game_id = g.id and a.idx = q.idx and a.grade_source = 'pending'),
    case when g.status in ('reveal','finished') then (select count(*)::int from answers a where a.game_id = g.id and a.idx = q.idx and a.is_correct) end
  from games g join game_questions q on q.game_id = g.id and q.idx = g.current_index
  where g.id = p_game;
$$;

-- who has answered (no content) during the question; full rows after reveal
create function public.get_round_answers(p_game uuid)
returns table (answer_id uuid, player_id uuid, text_answer text, is_correct boolean, grade_source text, points int, answer_ms int)
language sql security definer set search_path = public stable as $$
  select a.id, a.player_id,
    case when g.status in ('reveal','finished') then a.text_answer end,
    case when g.status in ('reveal','finished') then a.is_correct end,
    case when g.status in ('reveal','finished') then a.grade_source end,
    case when g.status in ('reveal','finished') then a.points end,
    case when g.status in ('reveal','finished') then a.answer_ms end
  from games g join answers a on a.game_id = g.id and a.idx = g.current_index
  where g.id = p_game;
$$;

create function public.get_my_answer(p_player uuid, p_secret uuid, p_idx int)
returns table (text_answer text, is_correct boolean, points int, facit text)
language sql security definer set search_path = public stable as $$
  select a.text_answer,
    case when g.status in ('reveal','finished') or g.current_index > p_idx then a.is_correct end,
    case when g.status in ('reveal','finished') or g.current_index > p_idx then a.points end,
    case when g.status in ('reveal','finished') or g.current_index > p_idx then q.answer end
  from players p join games g on g.id = p.game_id
  join game_questions q on q.game_id = g.id and q.idx = p_idx
  left join answers a on a.player_id = p.id and a.idx = p_idx
  where p.id = p_player and p.player_secret = p_secret;
$$;

create function public.get_player_stats(p_player uuid, p_secret uuid)
returns table (correct_count int, answered_count int)
language sql security definer set search_path = public stable as $$
  select count(*) filter (where a.is_correct)::int, count(a.id)::int
  from players p left join answers a on a.player_id = p.id
  where p.id = p_player and p.player_secret = p_secret;
$$;

-- correct counts for the final leaderboard
create or replace function public.get_leaderboard(p_game uuid)
returns table (player_id uuid, name text, score int, last_points int, correct_count int, total_answer_ms int)
language sql security definer set search_path = public stable as $$
  select p.id, p.name, p.score, p.last_points,
    (select count(*)::int from answers a where a.player_id = p.id and a.is_correct), p.total_answer_ms
  from players p where p.game_id = p_game
  order by p.score desc, p.total_answer_ms asc, p.created_at asc;
$$;

revoke execute on function public._check_admin(text), public._check_host(uuid, uuid),
  public._apply_grade(uuid, boolean, text), public.record_text_answer(uuid, uuid, int, text),
  public.ai_grade(uuid, boolean) from public, anon, authenticated;
grant execute on function public.record_text_answer(uuid, uuid, int, text), public.ai_grade(uuid, boolean) to service_role;
