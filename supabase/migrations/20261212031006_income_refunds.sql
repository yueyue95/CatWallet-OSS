-- Keep the outgoing cash movement and link it to its received income.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.transactions
  drop constraint transactions_entry_kind_check,
  drop constraint transactions_reimbursement_shape_check,
  add constraint transactions_entry_kind_check check (
    entry_kind in ('purchase', 'repayment', 'refund', 'reimbursement', 'transfer', 'income_refund')
  ),
  add constraint transactions_reimbursement_shape_check check (
    (entry_kind = 'reimbursement' and kind = 'income' and related_transaction_id is not null)
    or (
      entry_kind = 'income_refund'
      and kind = 'expense'
      and related_transaction_id is not null
      and payment_method_id is not null
      and category_id is null
      and fixed_commitment_id is null
      and installment_group_id is null
      and related_invoice_id is null
      and transfer_id is null
      and not counts_toward_fun_money
    )
    or (entry_kind not in ('reimbursement', 'income_refund') and related_transaction_id is null)
  );

create function private.validate_income_refund_relationship()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_source public.transactions%rowtype;
  v_refunded numeric;
begin
  if new.entry_kind = 'reimbursement' and new.deleted_at is null then
    select * into v_source from public.transactions
    where id = new.related_transaction_id and user_id = new.user_id
    for update;
    if v_source.entry_kind = 'income_refund' then
      raise exception 'an income refund cannot be reimbursed';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.kind = 'income' and old.entry_kind = 'purchase'
    and row(new.id, new.user_id, new.kind, new.entry_kind, new.amount, new.date,
      new.payment_method_id, new.deleted_at) is distinct from
      row(old.id, old.user_id, old.kind, old.entry_kind, old.amount, old.date,
      old.payment_method_id, old.deleted_at)
  then
    if exists (
      select 1 from public.transactions
      where user_id = old.user_id and related_transaction_id = old.id
        and entry_kind = 'income_refund' and deleted_at is null
    ) then
      raise exception using errcode = 'PT409',
        message = 'resolve active income refunds before changing the original income';
    end if;
  end if;

  if new.entry_kind <> 'income_refund' then
    if tg_op = 'UPDATE' and old.entry_kind = 'income_refund' then
      raise exception 'an income refund cannot be edited as an ordinary transaction';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and old.entry_kind = 'income_refund'
    and row(old.related_transaction_id, old.user_id, old.entry_idempotency_key)
      is distinct from row(new.related_transaction_id, new.user_id, new.entry_idempotency_key)
  then
    raise exception 'income refund linkage and idempotency key are immutable';
  end if;

  if new.deleted_at is not null then
    return new;
  end if;

  -- The source row serializes changes to the original and all its refunds.
  select * into v_source from public.transactions
  where id = new.related_transaction_id and user_id = new.user_id
    and kind = 'income' and entry_kind = 'purchase' and deleted_at is null
  for update;
  if not found or v_source.date > new.date or new.amount <= 0
    or (tg_op = 'UPDATE' and old.id = v_source.id)
    or not exists (
      select 1 from public.payment_methods
      where id = new.payment_method_id and user_id = new.user_id and type <> 'credit'
    )
    or exists (
      select 1 from public.transactions
      where user_id = new.user_id and related_transaction_id = new.id
        and entry_kind = 'reimbursement' and deleted_at is null
    )
  then
    raise exception 'invalid income refund source, date, amount, or payout account';
  end if;

  select coalesce(sum(amount), 0) into v_refunded from public.transactions
  where user_id = new.user_id and related_transaction_id = v_source.id
    and entry_kind = 'income_refund' and deleted_at is null and id <> new.id;

  if v_refunded + new.amount > v_source.amount then
    raise exception 'income refunds exceed the original income';
  end if;
  return new;
end;
$$;

create trigger transactions_validate_income_refund_relationship
before insert or update on public.transactions
for each row execute function private.validate_income_refund_relationship();

create function public.create_income_refund(
  p_idempotency_key text,
  p_original_transaction_id uuid,
  p_description text,
  p_amount numeric,
  p_date date,
  p_payment_method_id uuid
)
returns table (created_transaction_id uuid, replayed boolean)
language plpgsql
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.transactions%rowtype;
  v_transaction_id uuid;
begin
  if v_user_id is null then
    raise exception 'authentication required';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2)
    or p_date is null or nullif(btrim(p_idempotency_key), '') is null
  then
    raise exception 'invalid income refund amount, date, or idempotency key';
  end if;

  -- Serialize requests using the key even if the source ID differs.
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_idempotency_key, 4512));
  select * into v_existing from public.transactions
  where user_id = v_user_id and entry_kind = 'income_refund'
    and entry_idempotency_key = p_idempotency_key;
  if found then
    if v_existing.deleted_at is not null
      or row(v_existing.amount, v_existing.date, v_existing.payment_method_id,
        v_existing.related_transaction_id) is distinct from
        row(p_amount, p_date, p_payment_method_id, p_original_transaction_id)
    then
      raise exception using errcode = 'PT409',
        message = 'idempotency key already used for a different or deleted income refund';
    end if;
    return query select v_existing.id, true;
    return;
  end if;

  insert into public.transactions (
    user_id, date, description, amount, kind, payment_method_id,
    entry_kind, entry_idempotency_key, related_transaction_id
  ) values (
    v_user_id, p_date, p_description, p_amount, 'expense', p_payment_method_id,
    'income_refund', p_idempotency_key, p_original_transaction_id
  ) returning id into v_transaction_id;

  return query select v_transaction_id, false;
end;
$$;

revoke all on function public.create_income_refund(text, uuid, text, numeric, date, uuid)
  from public, anon;
grant execute on function public.create_income_refund(text, uuid, text, numeric, date, uuid)
  to authenticated;

commit;
