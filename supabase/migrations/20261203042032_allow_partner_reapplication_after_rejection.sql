alter table public.partner_applications drop constraint if exists partner_applications_user_id_partner_type_key;
create unique index if not exists partner_applications_one_open_per_type_idx
on public.partner_applications(user_id,partner_type)
where status in ('pending','approved');
