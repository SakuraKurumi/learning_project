-- ============================================================
-- 2026-12-07 性能优化：修复排行榜/动态流 SQL 全量展开导致的 PG 资源点暴涨
-- （12-03/04 每日 ~1500 点，正常应为每日 12~40 点）
-- 前提：PG 服务恢复（当前 res_stopped）后在控制台/工具执行本文件
-- 说明：
--   1) get_week_leaderboard：条目-食物条目 CROSS JOIN 爆炸改为每条记录一次标量子查询求和
--   2) get_public_feed：LIMIT 60 → 24（动态流默认展示最新两天量），照片改为 URL 引用后可再放宽
-- 两个函数签名均未变化，CREATE OR REPLACE 可直接覆盖
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_week_leaderboard(p_week_start date)
 RETURNS TABLE(uid text, nickname text, avatar text, logged int, on_target int, avg_kcal numeric)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH entries_in_week AS (
    -- 每条记录一次标量子查询求和，避免 entries × items 行数爆炸
    SELECT s.uid AS u, s.nickname, s.avatar, e->>'date' AS dk,
           (SELECT COALESCE(SUM((it->>'kcal')::numeric), 0)
              FROM jsonb_array_elements(COALESCE(e->'items','[]'::jsonb)) it) AS kcal
    FROM diary_snapshots s
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.data->'entries','[]'::jsonb)) e
    WHERE s.is_public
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
  GROUP BY s.uid, s.nickname, s.avatar
  ORDER BY logged DESC, on_target DESC, avg_kcal DESC
$function$;

CREATE OR REPLACE FUNCTION public.get_public_feed(p_days integer DEFAULT 30, p_uid text DEFAULT NULL, p_date text DEFAULT NULL)
 RETURNS TABLE(uid text, nickname text, avatar text, entry_id text, title text, meal_type text, entry_time bigint, photo text, photos jsonb, notes text, items jsonb, date_key text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT s.uid, s.nickname, s.avatar,
         e->>'id', e->>'title', e->>'mealType', (e->>'time')::bigint,
         e->>'photo', COALESCE(e->'photos', '[]'::jsonb), e->>'notes', e->'items', e->>'date'
  FROM diary_snapshots s
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.data->'entries','[]'::jsonb)) e
  WHERE s.is_public
    AND (p_date IS NOT NULL OR (e->>'time')::bigint >= (extract(epoch from now() - (p_days * interval '1 day')) * 1000)::bigint)
    AND (p_uid IS NULL OR s.uid = p_uid)
    AND (p_date IS NULL OR e->>'date' = p_date)
  ORDER BY (e->>'time')::bigint DESC
  LIMIT 24
$function$;
