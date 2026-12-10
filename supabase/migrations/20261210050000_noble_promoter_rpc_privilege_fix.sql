-- Tighten access to the public SECURITY INVOKER promoter RPC wrappers.
revoke all on function public.admin_create_noble_promoter(text,text,text) from public, anon;
grant execute on function public.admin_create_noble_promoter(text,text,text) to authenticated;
revoke all on function public.admin_set_noble_promoter_status(uuid,text) from public, anon;
grant execute on function public.admin_set_noble_promoter_status(uuid,text) to authenticated;
