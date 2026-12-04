create table if not exists public.partner_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  partner_type text not null check (partner_type in ('supplier','logistics','service_provider')),
  business_name text not null check (char_length(btrim(business_name)) between 2 and 140),
  contact_name text not null check (char_length(btrim(contact_name)) between 2 and 100),
  contact_email text not null check (char_length(btrim(contact_email)) <= 254),
  contact_phone text not null check (char_length(btrim(contact_phone)) between 7 and 30),
  country text not null default 'Nigeria' check (char_length(btrim(country)) between 2 and 80),
  service_areas text[] not null default '{}',
  description text not null check (char_length(btrim(description)) between 20 and 2000),
  website_url text check (website_url is null or website_url ~ '^https?://'),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,partner_type)
);

create table if not exists public.marketplace_partners (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null unique references public.partner_applications(id) on delete restrict,
  owner_id uuid not null references public.profiles(id) on delete restrict,
  partner_type text not null check (partner_type in ('supplier','logistics','service_provider')),
  business_name text not null,
  description text not null,
  country text not null,
  service_areas text[] not null default '{}',
  contact_email text not null,
  contact_phone text not null,
  website_url text,
  status text not null default 'active' check (status in ('active','inactive')),
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists partner_applications_status_created_idx
  on public.partner_applications(status,created_at desc);
create index if not exists marketplace_partners_type_country_idx
  on public.marketplace_partners(partner_type,country,status);

alter table public.partner_applications enable row level security;
alter table public.marketplace_partners enable row level security;

drop policy if exists "Applicants view own partner applications" on public.partner_applications;
create policy "Applicants view own partner applications"
on public.partner_applications for select to authenticated
using (user_id=(select auth.uid()) or public.is_noble_admin());

drop policy if exists "Users submit own partner applications" on public.partner_applications;
create policy "Users submit own partner applications"
on public.partner_applications for insert to authenticated
with check (user_id=(select auth.uid()));

drop policy if exists "Admins update partner applications" on public.partner_applications;
create policy "Admins update partner applications"
on public.partner_applications for update to authenticated
using (public.is_noble_admin())
with check (public.is_noble_admin());

drop policy if exists "Public view active marketplace partners" on public.marketplace_partners;
create policy "Public view active marketplace partners"
on public.marketplace_partners for select to anon,authenticated
using (status='active');

drop policy if exists "Admins manage marketplace partners" on public.marketplace_partners;
create policy "Admins manage marketplace partners"
on public.marketplace_partners for all to authenticated
using (public.is_noble_admin())
with check (public.is_noble_admin());

create or replace function public.admin_review_partner_application(
  p_application_id uuid,
  p_status text,
  p_admin_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.partner_applications%rowtype;
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_status not in ('approved','rejected') then raise exception 'Choose approved or rejected'; end if;

  select * into v_app from public.partner_applications where id=p_application_id for update;
  if not found then raise exception 'Partner application not found'; end if;
  if v_app.status <> 'pending' then raise exception 'This application has already been reviewed'; end if;

  update public.partner_applications
  set status=p_status,admin_note=nullif(btrim(p_admin_note),''),updated_at=now()
  where id=p_application_id;

  if p_status='approved' then
    insert into public.marketplace_partners(
      application_id,owner_id,partner_type,business_name,description,country,service_areas,
      contact_email,contact_phone,website_url,status,verified_at,updated_at
    ) values (
      v_app.id,v_app.user_id,v_app.partner_type,v_app.business_name,v_app.description,v_app.country,
      v_app.service_areas,v_app.contact_email,v_app.contact_phone,v_app.website_url,'active',now(),now()
    )
    on conflict(application_id) do update set
      status='active',business_name=excluded.business_name,description=excluded.description,
      country=excluded.country,service_areas=excluded.service_areas,contact_email=excluded.contact_email,
      contact_phone=excluded.contact_phone,website_url=excluded.website_url,updated_at=now();
  end if;
end;
$$;

revoke all on function public.admin_review_partner_application(uuid,text,text) from public,anon;
grant execute on function public.admin_review_partner_application(uuid,text,text) to authenticated,service_role;

create or replace function public.admin_set_partner_status(p_partner_id uuid,p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_status not in ('active','inactive') then raise exception 'Invalid partner status'; end if;
  update public.marketplace_partners set status=p_status,updated_at=now() where id=p_partner_id;
  if not found then raise exception 'Partner not found'; end if;
end;
$$;

revoke all on function public.admin_set_partner_status(uuid,text) from public,anon;
grant execute on function public.admin_set_partner_status(uuid,text) to authenticated,service_role;
