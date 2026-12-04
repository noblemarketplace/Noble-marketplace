-- Cover the reviewer foreign key so user deletion and reviewer lookups avoid table scans.
CREATE INDEX IF NOT EXISTS affiliate_creator_video_submissions_reviewed_by_idx
  ON public.affiliate_creator_video_submissions (reviewed_by);
