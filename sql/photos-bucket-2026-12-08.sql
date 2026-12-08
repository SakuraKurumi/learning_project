-- 清晰大图：照片改存对象存储（图片仓库）。建一个公开桶 photos：
-- 公开 = 图片 URL 任何人可读（项目负责人 2026-12-08 定）；上传/修改/删除只允许本人操作自己 <uid>/ 目录下的文件。
INSERT INTO storage.buckets (id, name, public)
VALUES ('photos', 'photos', true);

-- 所有人可读（匿名也行，图片 URL 直接打开）
CREATE POLICY "photos_public_read"
ON storage.objects FOR SELECT
USING (bucket_id = 'photos');

-- 登录用户只能往自己的目录上传（文件名第一段 = 自己的 uid）
CREATE POLICY "photos_insert_own"
ON storage.objects FOR INSERT
WITH CHECK (
  bucket_id = 'photos'
  AND (auth.uid()::text = owner_id OR auth.uid()::text = path_tokens[1])
);

CREATE POLICY "photos_update_own"
ON storage.objects FOR UPDATE
USING (
  bucket_id = 'photos'
  AND (auth.uid()::text = owner_id OR auth.uid()::text = path_tokens[1])
);

CREATE POLICY "photos_delete_own"
ON storage.objects FOR DELETE
USING (
  bucket_id = 'photos'
  AND (auth.uid()::text = owner_id OR auth.uid()::text = path_tokens[1])
);
