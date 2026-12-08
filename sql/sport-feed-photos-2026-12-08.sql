-- 动态里的运动打卡显示多张照片（照饮食卡片的排版）：
-- get_sport_feed 多带 photo（第 1 张）和 photos（第 2~9 张，jsonb 数组）两列。
-- 改返回列必须先删旧函数再重建（Postgres 规矩）；只改函数定义，不动任何数据。
-- 旧定义存档 sql/sport-checkins-2026-12-07.sql，回滚 SQL 在迁移记录里。
drop function if exists public.get_sport_feed(integer, text, text);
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
    and (p_date is not null or c.time >= (extract(epoch from now() - (p_days * interval '1 day')) * 1000)::bigint)
    and (p_uid is null or c.uid = p_uid)
    and (p_date is null or c.date_key = p_date)
  order by c.time desc, c.id
  limit 24
$function$;
