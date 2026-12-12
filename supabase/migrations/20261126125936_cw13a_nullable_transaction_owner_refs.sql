begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- Keep nullable references outside the query expression. A generic plan can
-- check table privileges even when an AND condition would skip the lookup.
create or replace function private.validate_transaction_owner_refs()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.category_id is not null then
    if not exists (
      select 1 from public.categories
      where id = new.category_id and user_id = new.user_id
    ) then
      raise exception 'invalid category for transaction owner';
    end if;
  end if;

  if new.payment_method_id is not null and not exists (
    select 1
    from public.payment_methods
    where id = new.payment_method_id
      and user_id = new.user_id
  ) then
    raise exception 'invalid payment method for transaction owner';
  end if;

  return new;
end;
$$;

create or replace function private.validate_catwallet_owner_refs()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'transactions' then
    if new.fixed_commitment_id is not null then
      if not exists (
        select 1 from public.fixed_commitments
        where id = new.fixed_commitment_id and user_id = new.user_id
      ) then
        raise exception 'invalid fixed commitment for transaction owner';
      end if;
    end if;
  elsif tg_table_name = 'fixed_commitments' then
    if new.category_id is not null and not exists (
      select 1 from public.categories where id = new.category_id and user_id = new.user_id
    ) then
      raise exception 'invalid category for fixed commitment owner';
    end if;
    if new.payment_method_id is not null and not exists (
      select 1 from public.payment_methods where id = new.payment_method_id and user_id = new.user_id
    ) then
      raise exception 'invalid payment method for fixed commitment owner';
    end if;
  elsif tg_table_name = 'installment_retirement_allocations' then
    if new.target_type = 'category' and not exists (
      select 1 from public.categories where id = new.target_id and user_id = new.user_id
    ) then
      raise exception 'invalid category for installment allocation owner';
    end if;

    if new.target_type = 'sinking_fund' and not exists (
      select 1 from public.sinking_funds where id = new.target_id and user_id = new.user_id
    ) then
      raise exception 'invalid sinking fund for installment allocation owner';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.validate_transaction_import_batch_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.import_batch_id is null then
    return new;
  end if;
  if not exists (
    select 1 from public.transaction_import_batches
    where id = new.import_batch_id and user_id = new.user_id
  ) then
    raise exception 'invalid transaction import batch owner';
  end if;
  return new;
end;
$$;

commit;
