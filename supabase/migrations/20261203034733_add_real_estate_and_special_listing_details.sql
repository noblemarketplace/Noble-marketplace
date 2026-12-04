ALTER TABLE public.products ADD COLUMN IF NOT EXISTS listing_details jsonb NOT NULL DEFAULT '{}'::jsonb;
INSERT INTO public.commission_rates (category, commission_percent)
VALUES ('Real Estate', 2.00)
ON CONFLICT (category) DO UPDATE SET commission_percent = EXCLUDED.commission_percent, updated_at = NOW();
