-- AutoMailX · tercer plan: Empresa (business)
alter table public.users drop constraint if exists users_plan_check;
alter table public.users add constraint users_plan_check check (plan in ('free','pro','business'));

-- La web la usa para saber si esta migración está aplicada antes de vender Empresa.
create or replace function public.amx_plans()
returns text[]
language sql immutable
set search_path = public
as $$ select array['free','pro','business']; $$;
revoke all on function public.amx_plans() from public, anon, authenticated;
grant execute on function public.amx_plans() to service_role;

-- Para contar los correos del mes y reanudar envíos a listas grandes sin repetir a nadie.
create index if not exists deliveries_news_sub_idx on public.deliveries(newsletter_id, subscriber_id);

notify pgrst, 'reload schema';
