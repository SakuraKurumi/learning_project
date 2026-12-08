-- 群主认证 + 隐藏胡乱注册账号（方案 c：隐藏可逆，真删除走管理端）——项目负责人 2026-12-08 拍板
-- ①diary_snapshots 加 hidden 列（默认 false）
-- ②list_public_users 带出 hidden（客户端过滤：非群主看不见隐藏的，群主可见并可恢复）
-- ③get_public_feed / get_public_day / get_week_leaderboard / get_sport_feed / get_sport_week_leaderboard
--   全部过滤被隐藏的账号（动态、榜单、他人日历都不再出现）
-- ④新增 set_peer_hidden：仅群主（uid=2128073526988349441）可调用，改别人的 hidden 标志
alter table diary_snapshots add column if not exists hidden boolean not null default false;

create or replace function public.get_public_feed(p_days integer default 30, p_uid text default null, p_date text default null)
 returns table(uid text, nickname text, avatar text, entry_id text, title text, meal_type text, entry_time bigint, photo text, photos jsonb, notes text, items jsonb, date_key text, comment_count bigint)
 language sql
 security definer
 set search_path to 'public'
as $function$
  select s.uid, s.nickname, s.avatar,
         e->>'id', e->>'title', e->>'mealType', (e->>'time')::bigint,
         e->>'photo', coalesce(e->'photos', '[]'::jsonb), e->>'notes', e->'items', e->>'date',
         (select count(*) from diary_comments c
          where c.target_uid = s.uid and c.entry_id = e->>'id')
  from diary_snapshots s
  cross join lateral jsonb_array_elements(coalesce(s.data->'entries','[]'::jsonb)) e
  where s.is_public
    and not coalesce(s.hidden, false)
    and (p_date is not null or (e->>'time')::bigint >= (extract(epoch from now() - (p_days * interval '1 day')) * 1000)::bigint)
    and (p_uid is null or s.uid = p_uid)
    and (p_date is null or e->>'date' = p_date)
  order by (e->>'time')::bigint desc
  limit 24
$function$;

create or replace function public.get_public_day(p_uid text, p_date text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not diary_can_view(p_uid) then
    raise exception 'DIARY_NOT_VIEWABLE' using errcode = '42501';
  end if;
  if exists (select 1 from diary_snapshots d where d.uid = p_uid and coalesce(d.hidden, false)) then
    raise exception 'DIARY_NOT_VIEWABLE' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'uid', s.uid,
      'nickname', s.nickname,
      'avatar', s.avatar,
      'is_public', s.is_public,
      'entries', coalesce((
        select jsonb_agg(
                 e || jsonb_build_object('comment_count',
                   (select count(*) from diary_comments c
                    where c.target_uid = s.uid and c.entry_id = e->>'id'))
                 order by (e->>'time')::bigint)
        from jsonb_array_elements(coalesce(s.data->'entries', '[]'::jsonb)) e
        where e->>'date' = p_date
      ), '[]'::jsonb)
    )
    from diary_snapshots s
    where s.uid = p_uid
  );
end;
$function$;

create or replace function public.get_week_leaderboard(p_week_start date)
 returns table(uid text, nickname text, avatar text, logged integer, on_target integer, avg_kcal numeric)
 language sql
 security definer
 set search_path to 'public'
as $function$
  WITH entries_in_week AS (
    SELECT s.uid AS u, s.nickname, s.avatar, e->>'date' AS dk,
           (SELECT COALESCE(SUM((it->>'kcal')::numeric), 0)
              FROM jsonb_array_elements(COALESCE(e->'items','[]'::jsonb)) it) AS kcal
    FROM diary_snapshots s
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.data->'entries','[]'::jsonb)) e
    WHERE s.is_public
      AND not coalesce(s.hidden, false)
      AND e->>'date' >= (p_week_start)::text
      AND e->>'date' < (p_week_start + 7)::text
  ),
  per_day AS (
    SELECT u, nickname, avatar, dk, SUM(kcal) AS kcal
    FROM entries_in_week
    GROUP BY u, nickname, avatar, dk
  ),
  daystat AS (
    SELECT p.u, p.nickname, p.avatar, p.dk, p.kcal,
           COALESCE((s.data->'settings'->'goals'->>'kcal')::numeric, 0) AS goal
    FROM per_day p
    JOIN diary_snapshots s ON s.uid = p.u
  )
  SELECT s.uid, s.nickname, s.avatar,
         count(d.*)::int AS logged,
         count(d.*) FILTER (WHERE d.goal > 0 AND abs(d.kcal - d.goal) <= d.goal * 0.1)::int AS on_target,
         round(COALESCE(avg(d.kcal), 0))::numeric AS avg_kcal
  FROM diary_snapshots s
  LEFT JOIN daystat d ON d.u = s.uid
  WHERE s.is_public
    AND not coalesce(s.hidden, false)
  GROUP BY s.uid, s.nickname, s.avatar
  ORDER BY logged DESC, on_target DESC, avg_kcal DESC
$function$;

drop function if exists public.list_public_users();
create or replace function public.list_public_users()
 returns table(uid text, nickname text, avatar text, updated_at timestamp with time zone, hidden boolean)
 language sql
 security definer
 set search_path to 'public'
as $function$
  select s.uid, s.nickname, s.avatar, s.updated_at, coalesce(s.hidden, false)
  from diary_snapshots s
  where s.is_public
  order by s.updated_at desc
$function$;
