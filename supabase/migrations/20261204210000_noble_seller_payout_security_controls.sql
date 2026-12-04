-- Seller payout security controls: emergency freeze, bank-change hold, audit trail.
-- Additive migration. Does not change existing seller balances or initiate transfers.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.seller_payout_security (
  seller_id uuid primary key references auth.users(id) on delete cascade,
  payouts_frozen boolean not null default false,
  freeze_reason text,
  frozen_at timestamptz,
  frozen_by uuid,
  payout_hold_until timestamptz,
  hold_reason text,
  updated_at timestamptz not null default now(),
  constraint seller_payout_freeze_reason_length check (freeze_reason is null or length(freeze_reason) <= 500),
  constraint seller_payout_hold_reason_length check (hold_reason is null or length(hold_reason) <= 500)
);

create table if not exists private.seller_security_events (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references auth.users(id) on delete cascade,
  actor_user_id uuid,
  event_type text not null,
  event_details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint seller_security_event_type_length check (length(event_type) between 1 and 80)
);

alter table private.seller_payout_security enable row level security;
alter table private.seller_security_events enable row level security;
revoke all on private.seller_payout_security, private.seller_security_events from public, anon, authenticated;
grant all on private.seller_payout_security, private.seller_security_events to service_role;

create or replace function public.freeze_my_seller_payouts(p_reason text default 'Seller requested emergency payout freeze')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_seller_id uuid := auth.uid();
begin
  if v_seller_id is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.seller_applications sa where sa.user_id = v_seller_id and sa.status = 'approved') then
    raise exception 'Approved seller account required';
  end if;
  insert into private.seller_payout_security(seller_id,payouts_frozen,freeze_reason,frozen_at,frozen_by,updated_at)
  values (v_seller_id,true,left(coalesce(nullif(btrim(p_reason),''),'Seller requested emergency payout freeze'),500),now(),v_seller_id,now())
  on conflict (seller_id) do update set
    payouts_frozen=true,
    freeze_reason=excluded.freeze_reason,
    frozen_at=coalesce(private.seller_payout_security.frozen_at,now()),
    frozen_by=v_seller_id,
    updated_at=now();
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(v_seller_id,v_seller_id,'seller_payouts_frozen',jsonb_build_object('reason',left(coalesce(nullif(btrim(p_reason),''),'Seller requested emergency payout freeze'),500)));
end;
$$;
revoke all on function public.freeze_my_seller_payouts(text) from public, anon;
grant execute on function public.freeze_my_seller_payouts(text) to authenticated;

create or replace function public.admin_release_seller_payout_freeze(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payouts_frozen=false,freeze_reason=null,frozen_at=null,frozen_by=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_freeze',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_freeze(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_freeze(uuid,text) to authenticated;

create or replace function private.enforce_seller_payout_security()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_security private.seller_payout_security%rowtype;
begin
  if new.status in ('processing','paid') and old.status is distinct from new.status then
    select * into v_security
    from private.seller_payout_security
    where seller_id=new.seller_id
    for update;
    if found then
      if v_security.payouts_frozen then
        raise exception 'Seller payouts are frozen for security review';
      end if;
      if v_security.payout_hold_until is not null and v_security.payout_hold_until > now() then
        raise exception 'Seller payout is on a security hold until %', v_security.payout_hold_until;
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_seller_payout_security() from public, anon, authenticated;

drop trigger if exists enforce_seller_payout_security on public.seller_payouts;
create trigger enforce_seller_payout_security
before update of status on public.seller_payouts
for each row execute function private.enforce_seller_payout_security();

create or replace function private.audit_seller_payout_security()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
    values(new.seller_id,auth.uid(),'payout_security_state_created',
      jsonb_build_object('frozen',new.payouts_frozen,'hold_until',new.payout_hold_until,'hold_reason',new.hold_reason));
    return new;
  end if;
  if old.payouts_frozen is distinct from new.payouts_frozen then
    insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
    values(new.seller_id,auth.uid(),'payout_freeze_state_changed',
      jsonb_build_object('frozen',new.payouts_frozen,'reason',new.freeze_reason));
  end if;
  if old.payout_hold_until is distinct from new.payout_hold_until then
    insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
    values(new.seller_id,auth.uid(),'payout_hold_changed',
      jsonb_build_object('hold_until',new.payout_hold_until,'reason',new.hold_reason));
  end if;
  return new;
end;
$$;
revoke all on function private.audit_seller_payout_security() from public, anon, authenticated;

drop trigger if exists audit_seller_payout_security on private.seller_payout_security;
create trigger audit_seller_payout_security
after insert or update on private.seller_payout_security
for each row execute function private.audit_seller_payout_security();

-- Replace the initial-save RPC so it cannot silently replace an existing bank recipient.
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
  if auth.role() <> 'service_role' then raise exception 'Not authorized'; end if;
  if p_seller_id is null
    or nullif(trim(p_bank_code), '') is null
    or nullif(trim(p_bank_name), '') is null
    or nullif(trim(p_account_name), '') is null
    or p_account_number_last4 is null or p_account_number_last4 !~ '^[0-9]{4}
    raise exception 'Invalid payout destination details';
  end if;

  insert into private.seller_payout_destinations (
    seller_id, bank_code, bank_name, account_name, account_number_last4,
    paystack_recipient_code, updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),
    p_account_number_last4,p_recipient_code,now()
  );
exception
  when unique_violation then
    raise exception 'A payout bank account is already saved. Bank changes require Noble security review.';
end;
$$;
revoke all on function public.save_seller_payout_destination(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.save_seller_payout_destination(uuid,text,text,text,text,text) to service_role;

-- Admin-only bank change: immediately starts a 72-hour payout hold.
create or replace function public.admin_change_seller_payout_destination(
  p_seller_id uuid,
  p_bank_code text,
  p_bank_name text,
  p_account_name text,
  p_account_number_last4 text,
  p_recipient_code text,
  p_review_note text
) returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hold_until timestamptz := now() + interval '72 hours';
  v_registered_name text;
  v_bank_account_name text := regexp_replace(upper(coalesce(p_account_name,'')), '[^A-Z0-9]', '', 'g');
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_review_note),'') is null then raise exception 'Seller and review note are required'; end if;
  if nullif(trim(p_bank_code), '') is null or nullif(trim(p_bank_name), '') is null
    or nullif(trim(p_account_name), '') is null or p_account_number_last4 !~ '^[0-9]{4}
    seller_id,bank_code,bank_name,account_name,account_number_last4,paystack_recipient_code,
    verification_status,verified_at,updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),p_account_number_last4,
    p_recipient_code,'verified',now(),now()
  )
  on conflict (seller_id) do update set
    bank_code=excluded.bank_code,bank_name=excluded.bank_name,account_name=excluded.account_name,
    account_number_last4=excluded.account_number_last4,paystack_recipient_code=excluded.paystack_recipient_code,
    verification_status='verified',verified_at=now(),updated_at=now();

  insert into private.seller_payout_security(seller_id,payout_hold_until,hold_reason,updated_at)
  values(p_seller_id,v_hold_until,left(btrim(p_review_note),500),now())
  on conflict(seller_id) do update set
    payout_hold_until=greatest(coalesce(private.seller_payout_security.payout_hold_until,now()),v_hold_until),
    hold_reason=left(btrim(p_review_note),500),updated_at=now();

  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_changed_payout_destination',
    jsonb_build_object('bank_name',p_bank_name,'account_last4',p_account_number_last4,'hold_until',v_hold_until,'review_note',left(btrim(p_review_note),500)));
  return v_hold_until;
end;
$$;
revoke all on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) from public, anon;
grant execute on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.admin_release_seller_payout_hold(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payout_hold_until=null,hold_reason=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_hold',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_hold(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_hold(uuid,text) to authenticated;

    or p_recipient_code !~ '^RCP_[A-Za-z0-9]+
    seller_id,bank_code,bank_name,account_name,account_number_last4,paystack_recipient_code,
    verification_status,verified_at,updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),p_account_number_last4,
    p_recipient_code,'verified',now(),now()
  )
  on conflict (seller_id) do update set
    bank_code=excluded.bank_code,bank_name=excluded.bank_name,account_name=excluded.account_name,
    account_number_last4=excluded.account_number_last4,paystack_recipient_code=excluded.paystack_recipient_code,
    verification_status='verified',verified_at=now(),updated_at=now();

  insert into private.seller_payout_security(seller_id,payout_hold_until,hold_reason,updated_at)
  values(p_seller_id,v_hold_until,left(btrim(p_review_note),500),now())
  on conflict(seller_id) do update set
    payout_hold_until=greatest(coalesce(private.seller_payout_security.payout_hold_until,now()),v_hold_until),
    hold_reason=left(btrim(p_review_note),500),updated_at=now();

  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_changed_payout_destination',
    jsonb_build_object('bank_name',p_bank_name,'account_last4',p_account_number_last4,'hold_until',v_hold_until,'review_note',left(btrim(p_review_note),500)));
  return v_hold_until;
end;
$$;
revoke all on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) from public, anon;
grant execute on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.admin_release_seller_payout_hold(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payout_hold_until=null,hold_reason=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_hold',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_hold(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_hold(uuid,text) to authenticated;
 then raise exception 'Invalid payout destination details'; end if;

  select regexp_replace(upper(coalesce(sa.full_name,'')), '[^A-Z0-9]', '', 'g')
    into v_registered_name
  from public.seller_applications sa
  where sa.user_id = p_seller_id and sa.status = 'approved';

  if v_registered_name is null or v_registered_name = '' or v_bank_account_name <> v_registered_name then
    raise exception 'Bank account holder must match the approved seller personal legal name';
  end if;

  insert into private.seller_payout_destinations (
    seller_id,bank_code,bank_name,account_name,account_number_last4,paystack_recipient_code,
    verification_status,verified_at,updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),p_account_number_last4,
    p_recipient_code,'verified',now(),now()
  )
  on conflict (seller_id) do update set
    bank_code=excluded.bank_code,bank_name=excluded.bank_name,account_name=excluded.account_name,
    account_number_last4=excluded.account_number_last4,paystack_recipient_code=excluded.paystack_recipient_code,
    verification_status='verified',verified_at=now(),updated_at=now();

  insert into private.seller_payout_security(seller_id,payout_hold_until,hold_reason,updated_at)
  values(p_seller_id,v_hold_until,left(btrim(p_review_note),500),now())
  on conflict(seller_id) do update set
    payout_hold_until=greatest(coalesce(private.seller_payout_security.payout_hold_until,now()),v_hold_until),
    hold_reason=left(btrim(p_review_note),500),updated_at=now();

  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_changed_payout_destination',
    jsonb_build_object('bank_name',p_bank_name,'account_last4',p_account_number_last4,'hold_until',v_hold_until,'review_note',left(btrim(p_review_note),500)));
  return v_hold_until;
end;
$$;
revoke all on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) from public, anon;
grant execute on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.admin_release_seller_payout_hold(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payout_hold_until=null,hold_reason=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_hold',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_hold(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_hold(uuid,text) to authenticated;

    or p_recipient_code is null or p_recipient_code !~ '^RCP_[A-Za-z0-9]+
    raise exception 'Invalid payout destination details';
  end if;

  insert into private.seller_payout_destinations (
    seller_id, bank_code, bank_name, account_name, account_number_last4,
    paystack_recipient_code, updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),
    p_account_number_last4,p_recipient_code,now()
  );
exception
  when unique_violation then
    raise exception 'A payout bank account is already saved. Bank changes require Noble security review.';
end;
$$;
revoke all on function public.save_seller_payout_destination(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.save_seller_payout_destination(uuid,text,text,text,text,text) to service_role;

-- Admin-only bank change: immediately starts a 72-hour payout hold.
create or replace function public.admin_change_seller_payout_destination(
  p_seller_id uuid,
  p_bank_code text,
  p_bank_name text,
  p_account_name text,
  p_account_number_last4 text,
  p_recipient_code text,
  p_review_note text
) returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hold_until timestamptz := now() + interval '72 hours';
  v_registered_name text;
  v_bank_account_name text := regexp_replace(upper(coalesce(p_account_name,'')), '[^A-Z0-9]', '', 'g');
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_review_note),'') is null then raise exception 'Seller and review note are required'; end if;
  if nullif(trim(p_bank_code), '') is null or nullif(trim(p_bank_name), '') is null
    or nullif(trim(p_account_name), '') is null or p_account_number_last4 !~ '^[0-9]{4}
    seller_id,bank_code,bank_name,account_name,account_number_last4,paystack_recipient_code,
    verification_status,verified_at,updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),p_account_number_last4,
    p_recipient_code,'verified',now(),now()
  )
  on conflict (seller_id) do update set
    bank_code=excluded.bank_code,bank_name=excluded.bank_name,account_name=excluded.account_name,
    account_number_last4=excluded.account_number_last4,paystack_recipient_code=excluded.paystack_recipient_code,
    verification_status='verified',verified_at=now(),updated_at=now();

  insert into private.seller_payout_security(seller_id,payout_hold_until,hold_reason,updated_at)
  values(p_seller_id,v_hold_until,left(btrim(p_review_note),500),now())
  on conflict(seller_id) do update set
    payout_hold_until=greatest(coalesce(private.seller_payout_security.payout_hold_until,now()),v_hold_until),
    hold_reason=left(btrim(p_review_note),500),updated_at=now();

  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_changed_payout_destination',
    jsonb_build_object('bank_name',p_bank_name,'account_last4',p_account_number_last4,'hold_until',v_hold_until,'review_note',left(btrim(p_review_note),500)));
  return v_hold_until;
end;
$$;
revoke all on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) from public, anon;
grant execute on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.admin_release_seller_payout_hold(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payout_hold_until=null,hold_reason=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_hold',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_hold(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_hold(uuid,text) to authenticated;

    or p_recipient_code !~ '^RCP_[A-Za-z0-9]+
    seller_id,bank_code,bank_name,account_name,account_number_last4,paystack_recipient_code,
    verification_status,verified_at,updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),p_account_number_last4,
    p_recipient_code,'verified',now(),now()
  )
  on conflict (seller_id) do update set
    bank_code=excluded.bank_code,bank_name=excluded.bank_name,account_name=excluded.account_name,
    account_number_last4=excluded.account_number_last4,paystack_recipient_code=excluded.paystack_recipient_code,
    verification_status='verified',verified_at=now(),updated_at=now();

  insert into private.seller_payout_security(seller_id,payout_hold_until,hold_reason,updated_at)
  values(p_seller_id,v_hold_until,left(btrim(p_review_note),500),now())
  on conflict(seller_id) do update set
    payout_hold_until=greatest(coalesce(private.seller_payout_security.payout_hold_until,now()),v_hold_until),
    hold_reason=left(btrim(p_review_note),500),updated_at=now();

  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_changed_payout_destination',
    jsonb_build_object('bank_name',p_bank_name,'account_last4',p_account_number_last4,'hold_until',v_hold_until,'review_note',left(btrim(p_review_note),500)));
  return v_hold_until;
end;
$$;
revoke all on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) from public, anon;
grant execute on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.admin_release_seller_payout_hold(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payout_hold_until=null,hold_reason=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_hold',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_hold(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_hold(uuid,text) to authenticated;
 then raise exception 'Invalid payout destination details'; end if;

  select regexp_replace(upper(coalesce(sa.full_name,'')), '[^A-Z0-9]', '', 'g')
    into v_registered_name
  from public.seller_applications sa
  where sa.user_id = p_seller_id and sa.status = 'approved';

  if v_registered_name is null or v_registered_name = '' or v_bank_account_name <> v_registered_name then
    raise exception 'Bank account holder must match the approved seller personal legal name';
  end if;

  insert into private.seller_payout_destinations (
    seller_id,bank_code,bank_name,account_name,account_number_last4,paystack_recipient_code,
    verification_status,verified_at,updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),p_account_number_last4,
    p_recipient_code,'verified',now(),now()
  )
  on conflict (seller_id) do update set
    bank_code=excluded.bank_code,bank_name=excluded.bank_name,account_name=excluded.account_name,
    account_number_last4=excluded.account_number_last4,paystack_recipient_code=excluded.paystack_recipient_code,
    verification_status='verified',verified_at=now(),updated_at=now();

  insert into private.seller_payout_security(seller_id,payout_hold_until,hold_reason,updated_at)
  values(p_seller_id,v_hold_until,left(btrim(p_review_note),500),now())
  on conflict(seller_id) do update set
    payout_hold_until=greatest(coalesce(private.seller_payout_security.payout_hold_until,now()),v_hold_until),
    hold_reason=left(btrim(p_review_note),500),updated_at=now();

  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_changed_payout_destination',
    jsonb_build_object('bank_name',p_bank_name,'account_last4',p_account_number_last4,'hold_until',v_hold_until,'review_note',left(btrim(p_review_note),500)));
  return v_hold_until;
end;
$$;
revoke all on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) from public, anon;
grant execute on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.admin_release_seller_payout_hold(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payout_hold_until=null,hold_reason=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_hold',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_hold(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_hold(uuid,text) to authenticated;
 then
    raise exception 'Invalid payout destination details';
  end if;

  insert into private.seller_payout_destinations (
    seller_id, bank_code, bank_name, account_name, account_number_last4,
    paystack_recipient_code, updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),
    p_account_number_last4,p_recipient_code,now()
  );
exception
  when unique_violation then
    raise exception 'A payout bank account is already saved. Bank changes require Noble security review.';
end;
$$;
revoke all on function public.save_seller_payout_destination(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.save_seller_payout_destination(uuid,text,text,text,text,text) to service_role;

-- Admin-only bank change: immediately starts a 72-hour payout hold.
create or replace function public.admin_change_seller_payout_destination(
  p_seller_id uuid,
  p_bank_code text,
  p_bank_name text,
  p_account_name text,
  p_account_number_last4 text,
  p_recipient_code text,
  p_review_note text
) returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hold_until timestamptz := now() + interval '72 hours';
  v_registered_name text;
  v_bank_account_name text := regexp_replace(upper(coalesce(p_account_name,'')), '[^A-Z0-9]', '', 'g');
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_review_note),'') is null then raise exception 'Seller and review note are required'; end if;
  if nullif(trim(p_bank_code), '') is null or nullif(trim(p_bank_name), '') is null
    or nullif(trim(p_account_name), '') is null or p_account_number_last4 !~ '^[0-9]{4}
    seller_id,bank_code,bank_name,account_name,account_number_last4,paystack_recipient_code,
    verification_status,verified_at,updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),p_account_number_last4,
    p_recipient_code,'verified',now(),now()
  )
  on conflict (seller_id) do update set
    bank_code=excluded.bank_code,bank_name=excluded.bank_name,account_name=excluded.account_name,
    account_number_last4=excluded.account_number_last4,paystack_recipient_code=excluded.paystack_recipient_code,
    verification_status='verified',verified_at=now(),updated_at=now();

  insert into private.seller_payout_security(seller_id,payout_hold_until,hold_reason,updated_at)
  values(p_seller_id,v_hold_until,left(btrim(p_review_note),500),now())
  on conflict(seller_id) do update set
    payout_hold_until=greatest(coalesce(private.seller_payout_security.payout_hold_until,now()),v_hold_until),
    hold_reason=left(btrim(p_review_note),500),updated_at=now();

  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_changed_payout_destination',
    jsonb_build_object('bank_name',p_bank_name,'account_last4',p_account_number_last4,'hold_until',v_hold_until,'review_note',left(btrim(p_review_note),500)));
  return v_hold_until;
end;
$$;
revoke all on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) from public, anon;
grant execute on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.admin_release_seller_payout_hold(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payout_hold_until=null,hold_reason=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_hold',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_hold(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_hold(uuid,text) to authenticated;

    or p_recipient_code !~ '^RCP_[A-Za-z0-9]+
    seller_id,bank_code,bank_name,account_name,account_number_last4,paystack_recipient_code,
    verification_status,verified_at,updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),p_account_number_last4,
    p_recipient_code,'verified',now(),now()
  )
  on conflict (seller_id) do update set
    bank_code=excluded.bank_code,bank_name=excluded.bank_name,account_name=excluded.account_name,
    account_number_last4=excluded.account_number_last4,paystack_recipient_code=excluded.paystack_recipient_code,
    verification_status='verified',verified_at=now(),updated_at=now();

  insert into private.seller_payout_security(seller_id,payout_hold_until,hold_reason,updated_at)
  values(p_seller_id,v_hold_until,left(btrim(p_review_note),500),now())
  on conflict(seller_id) do update set
    payout_hold_until=greatest(coalesce(private.seller_payout_security.payout_hold_until,now()),v_hold_until),
    hold_reason=left(btrim(p_review_note),500),updated_at=now();

  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_changed_payout_destination',
    jsonb_build_object('bank_name',p_bank_name,'account_last4',p_account_number_last4,'hold_until',v_hold_until,'review_note',left(btrim(p_review_note),500)));
  return v_hold_until;
end;
$$;
revoke all on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) from public, anon;
grant execute on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.admin_release_seller_payout_hold(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payout_hold_until=null,hold_reason=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_hold',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_hold(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_hold(uuid,text) to authenticated;
 then raise exception 'Invalid payout destination details'; end if;

  select regexp_replace(upper(coalesce(sa.full_name,'')), '[^A-Z0-9]', '', 'g')
    into v_registered_name
  from public.seller_applications sa
  where sa.user_id = p_seller_id and sa.status = 'approved';

  if v_registered_name is null or v_registered_name = '' or v_bank_account_name <> v_registered_name then
    raise exception 'Bank account holder must match the approved seller personal legal name';
  end if;

  insert into private.seller_payout_destinations (
    seller_id,bank_code,bank_name,account_name,account_number_last4,paystack_recipient_code,
    verification_status,verified_at,updated_at
  ) values (
    p_seller_id,trim(p_bank_code),trim(p_bank_name),trim(p_account_name),p_account_number_last4,
    p_recipient_code,'verified',now(),now()
  )
  on conflict (seller_id) do update set
    bank_code=excluded.bank_code,bank_name=excluded.bank_name,account_name=excluded.account_name,
    account_number_last4=excluded.account_number_last4,paystack_recipient_code=excluded.paystack_recipient_code,
    verification_status='verified',verified_at=now(),updated_at=now();

  insert into private.seller_payout_security(seller_id,payout_hold_until,hold_reason,updated_at)
  values(p_seller_id,v_hold_until,left(btrim(p_review_note),500),now())
  on conflict(seller_id) do update set
    payout_hold_until=greatest(coalesce(private.seller_payout_security.payout_hold_until,now()),v_hold_until),
    hold_reason=left(btrim(p_review_note),500),updated_at=now();

  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_changed_payout_destination',
    jsonb_build_object('bank_name',p_bank_name,'account_last4',p_account_number_last4,'hold_until',v_hold_until,'review_note',left(btrim(p_review_note),500)));
  return v_hold_until;
end;
$$;
revoke all on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) from public, anon;
grant execute on function public.admin_change_seller_payout_destination(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.admin_release_seller_payout_hold(p_seller_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_noble_admin() then raise exception 'Administrator access required'; end if;
  if p_seller_id is null or nullif(btrim(p_note),'') is null then raise exception 'Seller and review note are required'; end if;
  update private.seller_payout_security
  set payout_hold_until=null,hold_reason=null,updated_at=now()
  where seller_id=p_seller_id;
  insert into private.seller_security_events(seller_id,actor_user_id,event_type,event_details)
  values(p_seller_id,auth.uid(),'admin_released_payout_hold',jsonb_build_object('note',left(btrim(p_note),500)));
end;
$$;
revoke all on function public.admin_release_seller_payout_hold(uuid,text) from public, anon;
grant execute on function public.admin_release_seller_payout_hold(uuid,text) to authenticated;
