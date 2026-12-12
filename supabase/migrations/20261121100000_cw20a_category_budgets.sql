begin;

create table if not exists public.category_budgets (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  category_id uuid not null references public.categories(id) on delete cascade,
  amount_cents integer not null check (amount_cents >= 0),
  deleted_at timestamptz,
  primary key (user_id, month, category_id)
);

alter table public.category_budgets enable row level security;
alter table public.category_budgets force row level security;

revoke all on public.category_budgets from public, anon, authenticated;
grant select, insert on public.category_budgets to authenticated;
grant update (amount_cents, deleted_at) on public.category_budgets to authenticated;

drop policy if exists category_budgets_read on public.category_budgets;
create policy category_budgets_read on public.category_budgets for select
to authenticated using (user_id = (select auth.uid()));

drop policy if exists category_budgets_insert on public.category_budgets;
create policy category_budgets_insert on public.category_budgets for insert
to authenticated with check (
  user_id = (select auth.uid()) and exists (
    select 1 from public.categories as category
    where category.id = category_id and category.user_id = (select auth.uid())
      and category.deleted_at is null and category.group_type in ('needs', 'wants')
  )
);

drop policy if exists category_budgets_update on public.category_budgets;
create policy category_budgets_update on public.category_budgets for update
to authenticated using (user_id = (select auth.uid())) with check (
  user_id = (select auth.uid()) and exists (
    select 1 from public.categories as category
    where category.id = category_id and category.user_id = (select auth.uid())
      and category.deleted_at is null and category.group_type in ('needs', 'wants')
  )
);

create or replace function public.set_category_budget(
  p_month date, p_category_id uuid, p_amount_cents integer
)
returns void language sql security invoker set search_path = ''
as $$
  insert into public.category_budgets (user_id, month, category_id, amount_cents)
  values (auth.uid(), p_month, p_category_id, p_amount_cents)
  on conflict (user_id, month, category_id)
  do update set amount_cents = excluded.amount_cents, deleted_at = null;
$$;

revoke all on function public.set_category_budget(date, uuid, integer) from public, anon;
grant execute on function public.set_category_budget(date, uuid, integer) to authenticated;

commit;
