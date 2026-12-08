-- 群主隐藏的第二批：运动动态/运动榜过滤被隐藏的账号 + 群主专属的隐藏/恢复函数
-- （负责人已同意改库：仅 uid=2128073526988349441 可调用，只改一个 hidden 标志，不碰其他数据）

create or replace function public.get_sport_feed(p_days integer default 30, p_uid text default null, p_date text default null)
 returns table(uid text, nickname text, avatar text, id uuid, sport text, note text, date_key text, "time" bigint, thumb text, photo text, photos jsonb, comment_count bigint)
 language sql
 security definer
 set search_path to 'public'
as $function$
  select s.uid, s.nickname, s.avatar, c.id, c.sport, c.note, c.date_key, c.time, c.thumb, c.photo, c.photos,
         (select count(*) from diary_comments k
           where k.target_uid = c.uid and k.entry_id = 'sport:' || c.id::text)
  from sport_checkins c
  join diary_snapshots s on s.uid = c.uid
  where s.is_public
    and not coalesce(s.hidden, false)
    and (p_date is not null or c.time >= (extract(epoch from now() - (p_days * interval '1 day')) * 1000)::bigint)
    and (p_uid is null or c.uid = p_uid)
    and (p_date is null or c.date_key = p_date)
  order by c.time desc, c.id
  limit 24
$function$;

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
      and not coalesce(s.hidden, false)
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
    and not coalesce(s.hidden, false)
  order by coalesce(a.day_cnt, 0) desc, coalesce(a.total_cnt, 0) desc, s.nickname, s.uid
$function$;

create or replace function public.set_peer_hidden(p_uid text, p_hidden boolean)
 returns void
 language plpgsql
 security definer
 set search_path to public
as $function$
begin
  if auth.uid() is null or auth.uid() <> '2128073526988349441' then
    raise exception '只有群主可以隐藏或恢复群友';
  end if;
  update diary_snapshots set hidden = p_hidden where uid = p_uid;
end;
$function$;

revoke execute on function public.set_peer_hidden(text, boolean) from public;
revoke execute on function public.set_peer_hidden(text, boolean) from anon;
grant execute on function public.set_peer_hidden(text, boolean) to authenticated;
