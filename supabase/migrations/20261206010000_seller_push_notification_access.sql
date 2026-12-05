drop policy if exists "Noble admins manage their own push subscriptions" on public.noble_push_subscriptions;
create policy "Noble users manage their own push subscriptions"
on public.noble_push_subscriptions
for all
to authenticated
using (
  user_id = (select auth.uid())
  and (
    exists (select 1 from public.noble_admins a where a.user_id = (select auth.uid()))
    or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.seller_status = 'approved')
  )
)
with check (
  user_id = (select auth.uid())
  and (
    exists (select 1 from public.noble_admins a where a.user_id = (select auth.uid()))
    or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.seller_status = 'approved')
  )
);