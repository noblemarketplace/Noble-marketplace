-- Secure seller payout destination onboarding.
-- Store only the Paystack recipient code and masked account details locally.
-- Raw account numbers are sent directly to Paystack over TLS and are not persisted by Noble.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.seller_payout_destinations (
  seller_id uuid primary key references auth.users(id) on delete cascade,
  country_code text not null default 'NG',
  currency text not null default 'NGN',
  bank_code text not null,
  bank_name text not null,
  account_name text not null,
  account_number_last4 text not null check (account_number_last4 ~ '^[0-9]{4}$'),
  paystack_recipient_code text not null unique,
  verification_status text not null default 'verified' check (verification_status in ('verified','suspended')),
  verified_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table private.seller_payout_destinations enable row level security;
revoke all on private.seller_payout_destinations from public, anon, authenticated;
grant all on private.seller_payout_destinations to service_role;

create or replace function public.save_seller_payout_destination(
  p_seller_id uuid,
  p_bank_code text,
  p_bank_name text,
  p_account_name text,
  p_account_number_last4 text,
  p_recipient_code text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Not authorized';
  end if;
  if p_seller_id is null
    or nullif(trim(p_bank_code), '') is null
    or nullif(trim(p_bank_name), '') is null
    or nullif(trim(p_account_name), '') is null
    or p_account_number_last4 !~ '^[0-9]{4}$'
    or p_recipient_code !~ '^RCP_[A-Za-z0-9]+$' then
    raise exception 'Invalid payout destination details';
  end if;

  insert into private.seller_payout_destinations (
    seller_id, bank_code, bank_name, account_name,
    account_number_last4, paystack_recipient_code, updated_at
  ) values (
    p_seller_id, trim(p_bank_code), trim(p_bank_name), trim(p_account_name),
    p_account_number_last4, p_recipient_code, now()
  )
  on conflict (seller_id) do update set
    bank_code = excluded.bank_code,
    bank_name = excluded.bank_name,
    account_name = excluded.account_name,
    account_number_last4 = excluded.account_number_last4,
    paystack_recipient_code = excluded.paystack_recipient_code,
    verification_status = 'verified',
    verified_at = now(),
    updated_at = now();
end;
$$;

revoke all on function public.save_seller_payout_destination(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.save_seller_payout_destination(uuid,text,text,text,text,text) to service_role;

create or replace function public.get_my_seller_payout_destination()
returns table (
  bank_name text,
  account_name text,
  account_number_last4 text,
  verification_status text,
  verified_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  return query
    select d.bank_name, d.account_name, d.account_number_last4,
           d.verification_status, d.verified_at
    from private.seller_payout_destinations d
    where d.seller_id = auth.uid();
end;
$$;
revoke all on function public.get_my_seller_payout_destination() from public, anon;
grant execute on function public.get_my_seller_payout_destination() to authenticated;
