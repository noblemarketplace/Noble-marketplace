-- Noble chat safety controls: block a participant and report a conversation.
-- Prepared for review; not applied to the production database.

create table if not exists public.noble_user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_user_id uuid not null references auth.users(id) on delete cascade,
  reason text,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_user_id),
  check (blocker_id <> blocked_user_id),
  check (reason is null or char_length(reason) <= 500)
);

create table if not exists public.noble_conversation_reports (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.noble_conversations(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_user_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('scam','harassment','suspicious_payment','misleading_listing','other')),
  details text not null check (char_length(btrim(details)) between 10 and 3000),
  status text not null default 'submitted'
    check (status in ('submitted','under_review','resolved','rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (reporter_id <> reported_user_id)
);

create index if not exists noble_user_blocks_blocked_idx
  on public.noble_user_blocks (blocked_user_id, created_at desc);
create index if not exists noble_conversation_reports_status_idx
  on public.noble_conversation_reports (status, created_at desc);
create index if not exists noble_conversation_reports_conversation_idx
  on public.noble_conversation_reports (conversation_id, created_at desc);

alter table public.noble_user_blocks enable row level security;
alter table public.noble_conversation_reports enable row level security;

-- Keep internal SECURITY DEFINER helpers outside the exposed public API schema.
create schema if not exists noble_internal authorization postgres;
revoke all on schema noble_internal from public, anon;
grant usage on schema noble_internal to authenticated;

-- Security-definer participant lookup avoids recursive RLS when report/block
-- policies need to inspect the conversation they are protecting.
create or replace function noble_internal.noble_chat_participants(
  p_conversation_id uuid,
  p_user_id uuid,
  p_other_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_user_id = (select auth.uid())
    and p_other_user_id is not null
    and p_user_id <> p_other_user_id
    and exists (
      select 1
      from public.noble_conversations c
      where c.conversation_type = 'buyer_seller'
        and (p_conversation_id is null or c.id = p_conversation_id)
        and (
          (c.buyer_id = p_user_id and c.seller_id = p_other_user_id)
          or (c.seller_id = p_user_id and c.buyer_id = p_other_user_id)
        )
    );
$function$;

revoke all on function noble_internal.noble_chat_participants(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function noble_internal.noble_chat_participants(uuid,uuid,uuid) to authenticated;


drop policy if exists "Participants can see blocks involving themselves" on public.noble_user_blocks;
create policy "Participants can see blocks involving themselves"
  on public.noble_user_blocks for select to authenticated
  using (blocker_id = (select auth.uid()) or blocked_user_id = (select auth.uid()) or (select public.is_noble_admin()));

drop policy if exists "Users can block participants they have chatted with" on public.noble_user_blocks;
create policy "Users can block participants they have chatted with"
  on public.noble_user_blocks for insert to authenticated
  with check (
    blocker_id = (select auth.uid())
    and blocked_user_id <> (select auth.uid())
    and noble_internal.noble_chat_participants(
      null,
      blocker_id,
      blocked_user_id
    )
  );

drop policy if exists "Users can unblock participants" on public.noble_user_blocks;
create policy "Users can unblock participants"
  on public.noble_user_blocks for delete to authenticated
  using (blocker_id = (select auth.uid()));

drop policy if exists "Conversation participants can read reports" on public.noble_conversation_reports;
create policy "Conversation participants can read reports"
  on public.noble_conversation_reports for select to authenticated
  using (
    reporter_id = (select auth.uid())
    or (select public.is_noble_admin())
  );

drop policy if exists "Participants can report the other chat participant" on public.noble_conversation_reports;
create policy "Participants can report the other chat participant"
  on public.noble_conversation_reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and noble_internal.noble_chat_participants(
      conversation_id,
      reporter_id,
      reported_user_id
    )
  );

drop policy if exists "Noble admins manage conversation reports" on public.noble_conversation_reports;
create policy "Noble admins manage conversation reports"
  on public.noble_conversation_reports for update to authenticated
  using ((select public.is_noble_admin()))
  with check ((select public.is_noble_admin()));

grant select, insert, delete on public.noble_user_blocks to authenticated;
grant select, insert, update on public.noble_conversation_reports to authenticated;
grant all on public.noble_user_blocks, public.noble_conversation_reports to service_role;

create or replace function public.prevent_blocked_noble_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.conversation_type = 'buyer_seller' and exists (
    select 1 from public.noble_user_blocks b
    where (b.blocker_id = new.buyer_id and b.blocked_user_id = new.seller_id)
       or (b.blocker_id = new.seller_id and b.blocked_user_id = new.buyer_id)
  ) then
    raise exception 'This conversation cannot be started because one participant has blocked the other.';
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_prevent_blocked_conversation on public.noble_conversations;
create trigger noble_prevent_blocked_conversation
before insert on public.noble_conversations
for each row execute function public.prevent_blocked_noble_conversation();

create or replace function public.prevent_blocked_noble_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_conversation public.noble_conversations%rowtype;
begin
  select * into v_conversation
    from public.noble_conversations
    where id = new.conversation_id;
  if not found then raise exception 'Conversation not found.'; end if;
  if v_conversation.conversation_type = 'buyer_seller' and exists (
    select 1 from public.noble_user_blocks b
    where (b.blocker_id = v_conversation.buyer_id and b.blocked_user_id = v_conversation.seller_id)
       or (b.blocker_id = v_conversation.seller_id and b.blocked_user_id = v_conversation.buyer_id)
  ) then
    raise exception 'This conversation is blocked. You cannot send another message.';
  end if;
  return new;
end;
$function$;

drop trigger if exists noble_prevent_blocked_message on public.noble_messages;
create trigger noble_prevent_blocked_message
before insert on public.noble_messages
for each row execute function public.prevent_blocked_noble_message();

-- Admins may inspect message history only when a participant has submitted a report.
drop policy if exists "Admins can review reported conversations" on public.noble_conversations;
create policy "Admins can review reported conversations"
  on public.noble_conversations for select to authenticated
  using (
    (select public.is_noble_admin())
    and exists (
      select 1 from public.noble_conversation_reports r
      where r.conversation_id = noble_conversations.id
    )
  );

drop policy if exists "Admins can review messages in reported conversations" on public.noble_messages;
create policy "Admins can review messages in reported conversations"
  on public.noble_messages for select to authenticated
  using (
    (select public.is_noble_admin())
    and exists (
      select 1 from public.noble_conversation_reports r
      where r.conversation_id = noble_messages.conversation_id
    )
  );

-- Per-user read cursors support unread-message badges in the Messages inbox.
create table if not exists public.noble_conversation_reads (
  conversation_id uuid not null references public.noble_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists noble_conversation_reads_user_idx
  on public.noble_conversation_reads (user_id, last_read_at desc);
alter table public.noble_conversation_reads enable row level security;
drop policy if exists "Users manage their own conversation read cursors" on public.noble_conversation_reads;
create policy "Users manage their own conversation read cursors"
  on public.noble_conversation_reads for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
grant select, insert, update on public.noble_conversation_reads to authenticated;
grant all on public.noble_conversation_reads to service_role;


revoke all on function public.prevent_blocked_noble_conversation() from public, anon, authenticated;
revoke all on function public.prevent_blocked_noble_message() from public, anon, authenticated;

-- Remove the previous exposed helper only after all policies use the internal replacement.
drop function if exists noble_internal.noble_chat_participants(uuid,uuid,uuid);
