-- NobleRewards: revised creator recruitment reward caps approved 2026-12-04.
-- Existing historical earnings are not changed; new rewards use these caps.
update public.affiliate_settings
set recruitment_reward_caps_ngn = jsonb_build_object(
  'starter', 3000,
  'bronze', 6000,
  'silver', 9000,
  'gold', 15000,
  'platinum', 24000,
  'diamond', 36000,
  'elite', 60000,
  'premium', 90000,
  'ambassador', 150000
)
where id = true;

comment on column public.affiliate_settings.recruitment_reward_caps_ngn is
'Maximum inviter recruitment reward in NGN by invited creator verified follower tier. Revised 2026-12-04: 3000,6000,9000,15000,24000,36000,60000,90000,150000.';
