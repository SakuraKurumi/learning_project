-- 运动打卡支持多张照片（1→9）：附加照片（第 2~9 张）的仓库链接存这一列（jsonb 数组）。
-- 第 1 张仍用原有 thumb / photo 两列（存仓库链接）；老数据不动（photo 里是数据链接，显示不受影响）。
ALTER TABLE sport_checkins ADD COLUMN IF NOT EXISTS photos jsonb NOT NULL DEFAULT '[]'::jsonb;
