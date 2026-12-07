-- ============================================================
-- 2026-12-07 运动打卡并进食记（需求文档：sport-checkin-integration/需求文档.md）
-- 执行前须给群主看过并得到同意。
-- 说明：
--   1) 新表 sport_checkins：一次打卡一行。不碰 diary_snapshots（整包同步），不碰旧网页的 aisong_* 表
--   2) 行级权限：查看 = 自己的，或对方公开记录（沿用 diary_can_view）；增、改、删 = 只能是自己的
--      授权只给登录用户 查、增、改、删 四种操作（未登录不给）
--   3) 三个查询函数，写法和 get_public_feed / get_week_leaderboard 一样：
--      get_sport_feed             运动动态（也用来取某人某一天的运动）：最新 24 条，只带缩略图，带评价数
--      get_sport_week_leaderboard 运动榜：周一到周日，天数多的在前，同天数比次数，再按昵称
--      get_my_sport               我的：今天、本周、本月、我的记录，一次拿回（4 次请求并成 1 次）
--   4) 运动的评价存在现有 diary_comments 表里：entry_id 写成 'sport:' + 打卡 id，评价表不用改
--   不改动：get_public_feed、get_week_leaderboard 的参数和返回
-- 执行顺序：先执行本文件，再部署前端
-- ============================================================

create table if not exists public.sport_checkins (
  id uuid primary key default gen_random_uuid(),
  uid text not null,
  sport text not null,
  note text not null default '',
  date_key text not null,
  time bigint not null,
  thumb text,
  photo text,
  created_at timestamptz not null default now()
);

comment on table public.sport_checkins is
  '运动打卡：一次打卡一行。date_key = 归属日期（手机本地日期），time = 打卡时刻（毫秒），thumb = 缩略图，photo = 大图';

create index if not exists sport_checkins_uid_date_idx
  on public.sport_checkins (uid, date_key);

create index if not exists sport_checkins_date_idx
  on public.sport_checkins (date_key);

-- 授权：只给登录用户 查、增、改、删；未登录不给
-- （平台建表时会默认多给 TRUNCATE / REFERENCES / TRIGGER / MAINTAIN，先把登录用户的权限全部收回再重新给）
revoke all privileges on table public.sport_checkins from public;
revoke all privileges on table public.sport_checkins from anon;
revoke all privileges on table public.sport_checkins from authenticated;
grant select, insert, update, delete on table public.sport_checkins to authenticated;

alter table public.sport_checkins enable row level security;

-- 权限规则（重复执行本文件时不会重复建）
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'sport_checkins' and policyname = 'sport_checkins_read') then
    create policy sport_checkins_read on public.sport_checkins
      for select using ((uid = auth.uid()) or diary_can_view(uid));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'sport_checkins' and policyname = 'sport_checkins_insert') then
    create policy sport_checkins_insert on public.sport_checkins
      for insert with check (uid = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'sport_checkins' and policyname = 'sport_checkins_update') then
    create policy sport_checkins_update on public.sport_checkins
      for update using (uid = auth.uid()) with check (uid = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'sport_checkins' and policyname = 'sport_checkins_delete') then
    create policy sport_checkins_delete on public.sport_checkins
      for delete using (uid = auth.uid());
  end if;
end $$;

-- 运动动态：公开群友的打卡，最新的在前，最多 24 条；只带缩略图（大图点开详情时再取）
-- p_uid 和 p_date 都给 = 某人某一天的运动（群友页那张「运动」卡片用）
-- 注意：返回列里的 time 必须加引号（time 是关键字，建表时能当列名，函数返回列表里不行）
create or replace function public.get_sport_feed(p_days integer default 30, p_uid text default null, p_date text default null)
 returns table(uid text, nickname text, avatar text, id uuid, sport text, note text, date_key text, "time" bigint, thumb text, comment_count bigint)
 language sql
 security definer
 set search_path to 'public'
as $function$
  select s.uid, s.nickname, s.avatar, c.id, c.sport, c.note, c.date_key, c.time, c.thumb,
         (select count(*) from diary_comments k
           where k.target_uid = c.uid and k.entry_id = 'sport:' || c.id::text)
  from sport_checkins c
  join diary_snapshots s on s.uid = c.uid
  where s.is_public
    and (p_date is not null or c.time >= (extract(epoch from now() - (p_days * interval '1 day')) * 1000)::bigint)
    and (p_uid is null or c.uid = p_uid)
    and (p_date is null or c.date_key = p_date)
  order by c.time desc, c.id
  limit 24
$function$;

-- 运动榜：所有公开记录的群友都在榜上（含 0 天的）；运动天数多的在前，同天数比次数，再按昵称
create or replace function public.get_sport_week_leaderboard(p_week_start date)
 returns table(uid text, nickname text, avatar text, days int, total int)
 language sql
 security definer
 set search_path to 'public'
as $function$
  with per_day as (
    select c.uid, c.date_key, count(*)::int as n
    from sport_checkins c
    join diary_snapshots s on s.uid = c.uid
    where s.is_public
      and c.date_key >= p_week_start::text
      and c.date_key < (p_week_start + 7)::text
    group by c.uid, c.date_key
  ),
  agg as (
    select d.uid, count(*)::int as day_cnt, sum(d.n)::int as total_cnt
    from per_day d
    group by d.uid
  )
  select s.uid, s.nickname, s.avatar, coalesce(a.day_cnt, 0), coalesce(a.total_cnt, 0)
  from diary_snapshots s
  left join agg a on a.uid = s.uid
  where s.is_public
  order by coalesce(a.day_cnt, 0) desc, coalesce(a.total_cnt, 0) desc, s.nickname, s.uid
$function$;

-- 我的运动：今天、本周、本月、我的记录 一次拿回
-- p_week_start = 周一 YYYY-MM-DD；p_month = YYYY-MM；p_today = 手机上的今天 YYYY-MM-DD
-- p_offset / p_limit = 「我的记录」分页（一页 20 条）；多取 1 条用来判断还有没有下一页
create or replace function public.get_my_sport(p_week_start text, p_month text, p_today text, p_offset integer default 0, p_limit integer default 20)
 returns jsonb
 language sql
 security definer
 set search_path to 'public'
as $function$
  with mine as (
    -- 只取需要的列，不带大图（photo 很大，列表用不上）
    select c.id, c.sport, c.note, c.date_key, c.time, c.thumb, c.created_at
    from sport_checkins c
    where c.uid = auth.uid()
  ),
  wk as (
    select m.date_key as dk, count(*)::int as n
    from mine m
    where m.date_key >= p_week_start and m.date_key < (p_week_start::date + 7)::text
    group by m.date_key
  ),
  mo as (
    select m.date_key as dk, m.sport as sp
    from mine m
    where m.date_key >= (p_month || '-01')
      and m.date_key < ((p_month || '-01')::date + interval '1 month')::date::text
  ),
  mo_day as (
    select count(distinct x.dk)::int as d, count(*)::int as t from mo x
  ),
  mo_sport as (
    select x.sp, count(*)::int as n from mo x group by x.sp
  ),
  page as (
    select m.id, m.sport, m.note, m.date_key, m.time, m.thumb, m.created_at,
           row_number() over (order by m.date_key desc, m.time desc, m.id) - greatest(p_offset, 0) as rn
    from mine m
    offset greatest(p_offset, 0)
    limit greatest(p_limit, 1) + 1
  )
  select jsonb_build_object(
    'week', coalesce((
      select jsonb_agg(jsonb_build_object('date_key', w.dk, 'count', w.n) order by w.dk) from wk w
    ), '[]'::jsonb),
    'month', jsonb_build_object(
      'days', (select d from mo_day),
      'total', (select t from mo_day),
      'by_sport', coalesce((
        select jsonb_agg(jsonb_build_object('sport', ms.sp, 'count', ms.n) order by ms.n desc, ms.sp) from mo_sport ms
      ), '[]'::jsonb)
    ),
    'today', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', m.id, 'sport', m.sport, 'note', m.note, 'date_key', m.date_key, 'time', m.time,
                 'thumb', m.thumb, 'created_at', m.created_at,
                 'comment_count', (select count(*) from diary_comments k
                                    where k.target_uid = auth.uid() and k.entry_id = 'sport:' || m.id::text))
               order by m.time desc, m.id)
      from mine m where m.date_key = p_today
    ), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', p.id, 'sport', p.sport, 'note', p.note, 'date_key', p.date_key, 'time', p.time,
                 'thumb', p.thumb, 'created_at', p.created_at,
                 'comment_count', (select count(*) from diary_comments k
                                    where k.target_uid = auth.uid() and k.entry_id = 'sport:' || p.id::text))
               order by p.date_key desc, p.time desc, p.id)
      from page p where p.rn <= greatest(p_limit, 1)
    ), '[]'::jsonb),
    'more', coalesce((select true from page p where p.rn > greatest(p_limit, 1) limit 1), false)
  )
$function$;
