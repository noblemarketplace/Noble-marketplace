-- Noble Bot messaging and buyer protection
-- Additive migration: preserves existing conversations, messages, orders and refunds.

alter table public.noble_messages
  alter column sender_id drop not null;

alter table public.noble_messages
  add column if not exists sender_type text not null default 'user'
  check (sender_type in ('user', 'admin', 'noble_bot'));

drop policy if exists "Conversation participants can send messages" on public.noble_messages;
create policy "Conversation participants can send messages"
on public.noble_messages
for insert
to authenticated
with check (
  sender_type = 'user'
  and sender_id = (select auth.uid())
  and exists (
    select 1
    from public.noble_conversations c
    where c.id = noble_messages.conversation_id
      and c.status <> 'closed'
      and (
        c.buyer_id = (select auth.uid())
        or c.seller_id = (select auth.uid())
        or (c.conversation_type = 'support' and public.is_noble_admin())
      )
  )
);

create table if not exists public.buyer_reports (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  order_item_id uuid not null references public.order_items(id) on delete restrict,
  buyer_id uuid not null references public.profiles(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  reason text not null check (reason in (
    'fake_counterfeit', 'wrong_item', 'not_as_described',
    'damaged_defective', 'missing_item', 'other'
  )),
  details text not null check (char_length(btrim(details)) between 10 and 3000),
  status text not null default 'submitted' check (status in (
    'submitted', 'under_review', 'awaiting_seller', 'resolved', 'rejected'
  )),
  seller_response text,
  seller_response_at timestamptz,
  admin_note text,
  resolution text check (resolution is null or resolution in (
    'refund_approved', 'replacement', 'seller_warned',
    'seller_restricted', 'no_violation', 'other'
  )),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (order_item_id, buyer_id)
);

create index if not exists buyer_reports_status_created_idx
  on public.buyer_reports(status, created_at desc);
create index if not exists buyer_reports_seller_created_idx
  on public.buyer_reports(seller_id, created_at desc);
create index if not exists buyer_reports_buyer_created_idx
  on public.buyer_reports(buyer_id, created_at desc);

alter table public.buyer_reports enable row level security;

drop policy if exists "Buyers sellers and admins can view buyer reports" on public.buyer_reports;
create policy "Buyers sellers and admins can view buyer reports"
on public.buyer_reports for select to authenticated
using (
  buyer_id = (select auth.uid())
  or seller_id = (select auth.uid())
  or public.is_noble_admin()
);

drop policy if exists "Buyers can report their own purchased items" on public.buyer_reports;
create policy "Buyers can report their own purchased items"
on public.buyer_reports for insert to authenticated
with check (
  buyer_id = (select auth.uid())
  and exists (
    select 1
    from public.orders o
    join public.order_items oi on oi.order_id = o.id
    where o.id = buyer_reports.order_id
      and oi.id = buyer_reports.order_item_id
      and o.buyer_id = (select auth.uid())
      and o.payment_status = 'paid'
      and o.status not in ('cancelled', 'refunded')
      and oi.seller_id = buyer_reports.seller_id
      and oi.product_id = buyer_reports.product_id
    )
);

drop policy if exists "Noble admins can manage buyer reports" on public.buyer_reports;
create policy "Noble admins can manage buyer reports"
on public.buyer_reports for update to authenticated
using (public.is_noble_admin())
with check (public.is_noble_admin());

create table if not exists public.buyer_report_messages (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.buyer_reports(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete restrict,
  body text not null check (char_length(btrim(body)) between 1 and 3000),
  created_at timestamptz not null default now()
);
create index if not exists buyer_report_messages_report_created_idx
  on public.buyer_report_messages(report_id, created_at);

alter table public.buyer_report_messages enable row level security;

drop policy if exists "Report participants and admins can read report messages" on public.buyer_report_messages;
create policy "Report participants and admins can read report messages"
on public.buyer_report_messages for select to authenticated
using (
  exists (
    select 1 from public.buyer_reports r
    where r.id = buyer_report_messages.report_id
      and (
        r.buyer_id = (select auth.uid())
        or r.seller_id = (select auth.uid())
        or public.is_noble_admin()
      )
  )
);

drop policy if exists "Report participants can send report messages" on public.buyer_report_messages;
create policy "Report participants can send report messages"
on public.buyer_report_messages for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and exists (
    select 1 from public.buyer_reports r
    where r.id = buyer_report_messages.report_id
      and (
        r.buyer_id = (select auth.uid())
        or r.seller_id = (select auth.uid())
        or public.is_noble_admin()
      )
  )
);

create table if not exists public.buyer_report_evidence (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.buyer_reports(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  file_path text not null unique,
  file_name text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 5242880),
  created_at timestamptz not null default now()
);
create index if not exists buyer_report_evidence_report_idx
  on public.buyer_report_evidence(report_id, created_at);

alter table public.buyer_report_evidence enable row level security;

drop policy if exists "Report participants and admins can view evidence metadata" on public.buyer_report_evidence;
create policy "Report participants and admins can view evidence metadata"
on public.buyer_report_evidence for select to authenticated
using (
  exists (
    select 1 from public.buyer_reports r
    where r.id = buyer_report_evidence.report_id
      and (
        r.buyer_id = (select auth.uid())
        or r.seller_id = (select auth.uid())
        or public.is_noble_admin()
      )
  )
);

drop policy if exists "Buyers can add evidence to their reports" on public.buyer_report_evidence;
create policy "Buyers can add evidence to their reports"
on public.buyer_report_evidence for insert to authenticated
with check (
  uploaded_by = (select auth.uid())
  and exists (
    select 1 from public.buyer_reports r
    where r.id = buyer_report_evidence.report_id
      and r.buyer_id = (select auth.uid())
  )
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'noble-dispute-evidence',
  'noble-dispute-evidence',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

drop policy if exists "Buyers can upload evidence for their reports" on storage.objects;
create policy "Buyers can upload evidence for their reports"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'noble-dispute-evidence'
  and exists (
    select 1 from public.buyer_reports r
    where r.id::text = (storage.foldername(name))[1]
      and r.buyer_id = (select auth.uid())
  )
);

drop policy if exists "Report participants and admins can read dispute evidence" on storage.objects;
create policy "Report participants and admins can read dispute evidence"
on storage.objects for select to authenticated
using (
  bucket_id = 'noble-dispute-evidence'
  and exists (
    select 1 from public.buyer_reports r
    where r.id::text = (storage.foldername(name))[1]
      and (
        r.buyer_id = (select auth.uid())
        or r.seller_id = (select auth.uid())
        or public.is_noble_admin()
      )
  )
);
