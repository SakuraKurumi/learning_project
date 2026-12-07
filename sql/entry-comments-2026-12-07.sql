-- ============================================================
-- 2026-12-07 评价挂到单条记录（方案 B：动态流和当天页显示评价数）
-- 用户已于 12-07 同意执行。
-- 说明：
--   1) diary_comments 加列 entry_id：评价的是哪一餐（记录 id）。
--      旧评价（按天，18 条）和「催记录」提醒保持空，一条不动
--   2) 两个索引：按人按餐、按人按天查评价（原来这张表没有任何索引）
--   3) get_public_day：每条记录带 comment_count。返回类型是 jsonb，直接覆盖
--   4) get_public_feed：多返回一列 comment_count。返回列变了，必须先删旧函数再建
--      （直接 CREATE OR REPLACE 会报错；留着旧签名会造成重载，PostgREST 返回 300）
-- 执行顺序：先执行本文件，再部署前端（前端写入时会带 entry_id）
-- ============================================================

alter table public.diary_comments add column if not exists entry_id text;

create index if not exists diary_comments_target_entry_idx
  on public.diary_comments (target_uid, entry_id);

create index if not exists diary_comments_target_date_idx
  on public.diary_comments (target_uid, date_key);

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

drop function if exists public.get_public_feed(integer, text, text);

create function public.get_public_feed(p_days integer default 30, p_uid text default null, p_date text default null)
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
    and (p_date is not null or (e->>'time')::bigint >= (extract(epoch from now() - (p_days * interval '1 day')) * 1000)::bigint)
    and (p_uid is null or s.uid = p_uid)
    and (p_date is null or e->>'date' = p_date)
  order by (e->>'time')::bigint desc
  limit 24
$function$;
