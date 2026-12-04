-- NobleRewards creator video proof submissions.
create table if not exists public.affiliate_creator_video_submissions (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliate_profiles(user_id) on delete cascade,
  platform text not null check (platform in ('YouTube','Instagram','TikTok','Facebook')),
  video_url text not null check (video_url ~* '^https?://'),
  claimed_views bigint not null default 0 check (claimed_views >= 0),
  verified_views bigint check (verified_views is null or verified_views >= 0),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_note text,
  reviewed_by uuid references auth.users(id),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reward_percent numeric(5,2) not null default 0 check (reward_percent in (0,25,100))
);
create index if not exists affiliate_creator_video_submissions_owner_idx
  on public.affiliate_creator_video_submissions(affiliate_id, submitted_at desc);
create unique index if not exists affiliate_creator_video_one_platform_url_uidx
  on public.affiliate_creator_video_submissions(affiliate_id, platform, video_url);
alter table public.affiliate_creator_video_submissions enable row level security;
drop policy if exists "Creators submit own video proof" on public.affiliate_creator_video_submissions;
create policy "Creators submit own video proof"
  on public.affiliate_creator_video_submissions for insert to authenticated
  with check (
    affiliate_id = (select auth.uid())
    and exists (select 1 from public.affiliate_profiles ap
      where ap.user_id = (select auth.uid()) and ap.status = 'approved')
  );
drop policy if exists "Creators and admins view video proof" on public.affiliate_creator_video_submissions;
create policy "Creators and admins view video proof"
  on public.affiliate_creator_video_submissions for select to authenticated
  using (affiliate_id = (select auth.uid()) or (select public.is_noble_admin()));
drop policy if exists "Admins review creator video proof" on public.affiliate_creator_video_submissions;
create policy "Admins review creator video proof"
  on public.affiliate_creator_video_submissions for update to authenticated
  using ((select public.is_noble_admin()))
  with check ((select public.is_noble_admin()));
revoke all on public.affiliate_creator_video_submissions from public, anon, authenticated;
grant select, insert, update on public.affiliate_creator_video_submissions to authenticated;
grant all on public.affiliate_creator_video_submissions to service_role;

-- A creator can earn the base reward once, then one additional-platform bonus
-- for each other platform. Duplicate approved submissions on one platform are blocked.
create unique index if not exists affiliate_creator_video_one_approved_per_platform_uidx
  on public.affiliate_creator_video_submissions(affiliate_id, platform)
  where status = 'approved';
