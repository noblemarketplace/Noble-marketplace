-- Move the creator video reward SECURITY DEFINER implementation out of the exposed API schema.
-- The public RPC is SECURITY INVOKER and delegates to an admin-guarded private function.
create or replace function noble_internal.admin_review_creator_video_submission(
  p_submission_id uuid,
  p_status text,
  p_verified_views bigint default null,
  p_admin_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_submission public.affiliate_creator_video_submissions%rowtype;
  v_profile public.affiliate_profiles%rowtype;
  v_settings public.affiliate_settings%rowtype;
  v_tier text;
  v_cap bigint;
  v_prior_platforms integer;
  v_reward_percent numeric(5,2);
  v_reward_ngn bigint;
  v_minimum bigint;
begin
  if not (select public.is_noble_admin()) then
    raise exception 'Administrator access required.';
  end if;
  if p_status is null or p_status not in ('approved','rejected') then
    raise exception 'Video review status must be approved or rejected.';
  end if;

  select * into v_submission
  from public.affiliate_creator_video_submissions
  where id = p_submission_id
  for update;
  if not found then raise exception 'Creator video submission not found.'; end if;
  if v_submission.status <> 'pending' then
    raise exception 'This creator video submission has already been reviewed.';
  end if;

  if p_status = 'rejected' then
    update public.affiliate_creator_video_submissions
      set status = 'rejected',
          verified_views = greatest(coalesce(p_verified_views,0),0),
          admin_note = nullif(pg_catalog.btrim(coalesce(p_admin_note,'')),''),
          reviewed_by = auth.uid(),
          reviewed_at = now()
    where id = p_submission_id;
    return pg_catalog.jsonb_build_object('status','rejected','reward_ngn',0,'reward_percent',0);
  end if;

  v_minimum := case
    when v_submission.platform in ('YouTube','Instagram') then 1000
    when v_submission.platform in ('TikTok','Facebook') then 1500
    else null
  end;
  if p_verified_views is null or p_verified_views < v_minimum then
    raise exception 'Verified views do not meet this platform minimum (%).', v_minimum;
  end if;

  select * into v_profile
  from public.affiliate_profiles
  where user_id = v_submission.affiliate_id
  for update;
  if not found or v_profile.status <> 'approved' then
    raise exception 'The creator must have an approved NobleRewards account.';
  end if;

  select * into v_settings
  from public.affiliate_settings
  where id = true;
  if not found then raise exception 'NobleRewards settings are unavailable.'; end if;

  v_tier := coalesce(
    v_profile.follower_tier,
    public.noble_affiliate_tier(v_profile.social_platform, v_profile.verified_follower_count)
  );
  if v_tier is null then
    raise exception 'The creator must have a verified audience tier before a video reward can be approved.';
  end if;
  v_cap := coalesce((v_settings.recruitment_reward_caps_ngn ->> v_tier)::bigint,0);
  if v_cap <= 0 then raise exception 'No reward cap is configured for creator tier %.', v_tier; end if;

  select count(*) into v_prior_platforms
  from public.affiliate_creator_video_submissions
  where affiliate_id = v_submission.affiliate_id
    and status = 'approved';

  if v_prior_platforms >= 4 then
    raise exception 'The creator has already qualified on all four platforms.';
  end if;
  if exists (
    select 1 from public.affiliate_creator_video_submissions
    where affiliate_id = v_submission.affiliate_id
      and platform = v_submission.platform
      and status = 'approved'
  ) then
    raise exception 'This creator already has an approved video on this platform.';
  end if;

  v_reward_percent := case when v_prior_platforms = 0 then 100 else 25 end;
  v_reward_ngn := round(v_cap * v_reward_percent / 100)::bigint;

  update public.affiliate_creator_video_submissions
    set status = 'approved',
        verified_views = p_verified_views,
        reward_percent = v_reward_percent,
        admin_note = nullif(pg_catalog.btrim(coalesce(p_admin_note,'')),''),
        reviewed_by = auth.uid(),
        reviewed_at = now()
  where id = p_submission_id;

  insert into public.affiliate_earnings (
    affiliate_id, order_id, order_item_id, product_id, sale_amount_ngn,
    commission_percent, amount_ngn, amount_usd, currency, status,
    available_at, earning_type, creator_video_submission_id
  ) values (
    v_submission.affiliate_id, null, null, null, null,
    null, v_reward_ngn, 0, 'NGN', 'available',
    now(), 'creator_video', p_submission_id
  );

  return pg_catalog.jsonb_build_object(
    'status','approved',
    'tier',v_tier,
    'reward_percent',v_reward_percent,
    'reward_ngn',v_reward_ngn,
    'verified_views',p_verified_views
  );
end;
$function$;

revoke all on function noble_internal.admin_review_creator_video_submission(uuid,text,bigint,text) from public, anon, authenticated;
grant execute on function noble_internal.admin_review_creator_video_submission(uuid,text,bigint,text) to authenticated;

create or replace function public.admin_review_creator_video_submission(
  p_submission_id uuid,
  p_status text,
  p_verified_views bigint default null,
  p_admin_note text default null
) returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select noble_internal.admin_review_creator_video_submission(
    p_submission_id, p_status, p_verified_views, p_admin_note
  );
$function$;

revoke all on function public.admin_review_creator_video_submission(uuid,text,bigint,text) from public, anon;
grant execute on function public.admin_review_creator_video_submission(uuid,text,bigint,text) to authenticated;
