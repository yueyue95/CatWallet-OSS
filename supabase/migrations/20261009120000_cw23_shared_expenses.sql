-- Atomic shared expenses: one ordinary expense, member collection state, and
-- reimbursements that enter the ledger only after money is received.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.shared_expenses (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  original_transaction_id uuid not null references public.transactions(id) on delete restrict,
  idempotency_key text not null,
  request_fingerprint text not null,
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint shared_expenses_owner_original_unique
    unique (user_id, original_transaction_id),
  constraint shared_expenses_owner_idempotency_unique
    unique (user_id, idempotency_key)
);

create table public.shared_expense_members (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  shared_expense_id uuid not null references public.shared_expenses(id) on delete restrict,
  name text not null,
  amount numeric not null check (amount > 0 and scale(amount) <= 2),
  status text not null check (status in ('pending', 'received')),
  received_at date,
  reimbursement_payment_method_id uuid references public.payment_methods(id) on delete restrict,
  reimbursement_transaction_id uuid unique references public.transactions(id) on delete restrict,
  receive_idempotency_key text,
  receive_request_fingerprint text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint shared_expense_members_received_shape_check check (
    (
      status = 'pending'
      and received_at is null
      and reimbursement_payment_method_id is null
      and reimbursement_transaction_id is null
      and receive_idempotency_key is null
      and receive_request_fingerprint is null
    )
    or (
      status = 'received'
      and received_at is not null
      and reimbursement_payment_method_id is not null
      and reimbursement_transaction_id is not null
      and receive_idempotency_key is not null
      and receive_request_fingerprint is not null
    )
  ),
  constraint shared_expense_members_group_member_unique
    unique (shared_expense_id, id)
);

create table public.shared_expense_audit_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  shared_expense_id uuid not null references public.shared_expenses(id) on delete cascade,
  member_id uuid references public.shared_expense_members(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete restrict,
  action text not null check (
    action in ('shared_expense_created', 'member_reimbursement_received')
  ),
  request_fingerprint text not null,
  created_at timestamptz not null default now()
);

create index shared_expenses_user_created_idx
  on public.shared_expenses (user_id, created_at desc);
create index shared_expense_members_group_idx
  on public.shared_expense_members (user_id, shared_expense_id, created_at);
create index shared_expense_audit_owner_created_idx
  on public.shared_expense_audit_events (user_id, created_at desc);

create or replace function private.validate_shared_expense()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_original public.transactions%rowtype;
begin
  select transaction.*
  into v_original
  from public.transactions as transaction
  where transaction.id = new.original_transaction_id
    and transaction.user_id = new.user_id
    and transaction.kind = 'expense'
    and coalesce(transaction.entry_kind, 'purchase') not in ('repayment', 'transfer')
    and transaction.deleted_at is not distinct from new.deleted_at;

  if not found then
    raise exception 'invalid original expense for shared expense owner';
  end if;

  if tg_op = 'UPDATE' then
    if new.user_id <> old.user_id
      or new.original_transaction_id <> old.original_transaction_id
      or new.idempotency_key <> old.idempotency_key
      or new.request_fingerprint <> old.request_fingerprint then
      raise exception 'shared expense identity is immutable';
    end if;
    if new.revision = old.revision then
      new.revision := old.revision + 1;
    elsif new.revision <> old.revision + 1 then
      raise exception 'shared expense revision must advance exactly once';
    end if;
    new.updated_at := now();
  end if;

  return new;
end;
$$;

create trigger shared_expenses_validate
before insert or update on public.shared_expenses
for each row execute function private.validate_shared_expense();

create or replace function private.validate_shared_expense_member()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_group public.shared_expenses%rowtype;
  v_payment_owner uuid;
  v_reimbursement public.transactions%rowtype;
begin
  select shared.*
  into v_group
  from public.shared_expenses as shared
  where shared.id = new.shared_expense_id
    and shared.user_id = new.user_id
    and shared.deleted_at is not distinct from new.deleted_at;
  if not found then
    raise exception 'invalid shared expense for member owner';
  end if;

  if new.status = 'received' then
    select account.user_id
    into v_payment_owner
    from public.payment_methods as account
    where account.id = new.reimbursement_payment_method_id
      and account.user_id = new.user_id
      and account.deleted_at is null;
    if v_payment_owner is null then
      raise exception 'reimbursement account does not belong to the current user';
    end if;

    select transaction.*
    into v_reimbursement
    from public.transactions as transaction
    where transaction.id = new.reimbursement_transaction_id
      and transaction.user_id = new.user_id
      and transaction.entry_kind = 'reimbursement'
      and transaction.related_transaction_id = v_group.original_transaction_id
      and transaction.amount = new.amount
      and transaction.date = new.received_at
      and transaction.payment_method_id = new.reimbursement_payment_method_id
      and transaction.deleted_at is not distinct from new.deleted_at;
    if not found then
      raise exception 'invalid reimbursement for shared expense member';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if new.user_id <> old.user_id
      or new.shared_expense_id <> old.shared_expense_id
      or new.name <> old.name
      or new.amount <> old.amount then
      raise exception 'shared expense member identity is immutable';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger shared_expense_members_validate
before insert or update on public.shared_expense_members
for each row execute function private.validate_shared_expense_member();

create or replace function private.prevent_shared_expense_physical_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    raise exception 'shared expenses use soft deletion';
  end if;
  return old;
end;
$$;

create trigger shared_expenses_prevent_physical_delete
before delete on public.shared_expenses
for each row execute function private.prevent_shared_expense_physical_delete();
create trigger shared_expense_members_prevent_physical_delete
before delete on public.shared_expense_members
for each row execute function private.prevent_shared_expense_physical_delete();

create or replace function private.record_shared_expense_audit_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'shared_expenses' then
    insert into public.shared_expense_audit_events (
      user_id, shared_expense_id, transaction_id, action, request_fingerprint
    ) values (
      new.user_id, new.id, new.original_transaction_id,
      'shared_expense_created', new.request_fingerprint
    );
  elsif new.status = 'received'
    and (tg_op = 'INSERT' or old.status = 'pending') then
    insert into public.shared_expense_audit_events (
      user_id, shared_expense_id, member_id, transaction_id, action,
      request_fingerprint
    ) values (
      new.user_id, new.shared_expense_id, new.id,
      new.reimbursement_transaction_id, 'member_reimbursement_received',
      new.receive_request_fingerprint
    );
  end if;
  return new;
end;
$$;

revoke all on function private.record_shared_expense_audit_event() from public;

create trigger shared_expenses_record_audit
after insert on public.shared_expenses
for each row execute function private.record_shared_expense_audit_event();
create trigger shared_expense_members_record_audit
after insert or update of status on public.shared_expense_members
for each row execute function private.record_shared_expense_audit_event();

create trigger shared_expense_audit_prevent_update
before update or delete on public.shared_expense_audit_events
for each row execute function private.prevent_shared_expense_physical_delete();

alter table public.shared_expenses enable row level security;
alter table public.shared_expenses force row level security;
alter table public.shared_expense_members enable row level security;
alter table public.shared_expense_members force row level security;
alter table public.shared_expense_audit_events enable row level security;
alter table public.shared_expense_audit_events force row level security;

create policy "Users can select own shared expenses"
on public.shared_expenses for select to authenticated
using ((select auth.uid()) is not null and user_id = (select auth.uid()));
create policy "Users can insert own shared expenses"
on public.shared_expenses for insert to authenticated
with check (user_id = (select auth.uid()));
create policy "Users can update own shared expenses"
on public.shared_expenses for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy "Users can select own shared expense members"
on public.shared_expense_members for select to authenticated
using ((select auth.uid()) is not null and user_id = (select auth.uid()));
create policy "Users can insert own shared expense members"
on public.shared_expense_members for insert to authenticated
with check (user_id = (select auth.uid()));
create policy "Users can update own shared expense members"
on public.shared_expense_members for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy "Users can select own shared expense audit events"
on public.shared_expense_audit_events for select to authenticated
using ((select auth.uid()) is not null and user_id = (select auth.uid()));

revoke all on public.shared_expenses from public, anon;
revoke all on public.shared_expense_members from public, anon;
revoke all on public.shared_expense_audit_events from public, anon;
grant select, insert, update on public.shared_expenses to authenticated;
grant select, insert, update on public.shared_expense_members to authenticated;
grant select on public.shared_expense_audit_events to authenticated;

create or replace function public.create_shared_expense(
  p_shared_expense_id uuid,
  p_original_transaction_id uuid,
  p_idempotency_key text,
  p_request_fingerprint text,
  p_date date,
  p_description text,
  p_amount numeric,
  p_category_id uuid,
  p_payment_method_id uuid,
  p_counts_toward_fun_money boolean,
  p_notes text,
  p_members jsonb
)
returns table (
  created_shared_expense_id uuid,
  created_transaction_id uuid,
  replayed boolean
)
language plpgsql
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.shared_expenses%rowtype;
  v_member jsonb;
  v_member_amount numeric;
  v_member_status text;
  v_received_total numeric := 0;
  v_member_total numeric := 0;
  v_reimbursement_id uuid;
  v_reimbursement_account_id uuid;
  v_received_at date;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if p_amount is null or p_amount <= 0 or scale(p_amount) > 2 then
    raise exception 'shared expense amount must be positive with at most two decimal places';
  end if;
  if nullif(trim(p_idempotency_key), '') is null
    or nullif(trim(p_request_fingerprint), '') is null then
    raise exception 'invalid shared expense idempotency metadata';
  end if;
  if jsonb_typeof(p_members) <> 'array' or jsonb_array_length(p_members) = 0 then
    raise exception 'shared expense requires at least one member';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(v_user_id::text || ':' || p_idempotency_key, 0)
  );

  select shared.* into v_existing
  from public.shared_expenses as shared
  where shared.user_id = v_user_id
    and shared.idempotency_key = p_idempotency_key
  for update;
  if found then
    if v_existing.request_fingerprint <> p_request_fingerprint then
      raise exception 'CONFLICT: idempotency key was used for a different shared expense';
    end if;
    return query select v_existing.id, v_existing.original_transaction_id, true;
    return;
  end if;

  if not exists (
    select 1 from public.categories as category
    where category.id = p_category_id
      and category.user_id = v_user_id
      and category.deleted_at is null
      and category.group_type <> 'savings'
  ) then
    raise exception 'shared expense category does not belong to the current user';
  end if;
  if not exists (
    select 1 from public.payment_methods as account
    where account.id = p_payment_method_id
      and account.user_id = v_user_id
      and account.deleted_at is null
  ) then
    raise exception 'shared expense payment account does not belong to the current user';
  end if;

  for v_member in select value from jsonb_array_elements(p_members)
  loop
    v_member_amount := (v_member ->> 'amount')::numeric;
    v_member_status := v_member ->> 'status';
    if v_member_amount <= 0 or scale(v_member_amount) > 2 then
      raise exception 'shared expense member amount must be positive with at most two decimal places';
    end if;
    if v_member_status not in ('pending', 'received') then
      raise exception 'invalid shared expense member status';
    end if;
    v_member_total := v_member_total + v_member_amount;
    if v_member_status = 'received' then
      v_received_total := v_received_total + v_member_amount;
      v_received_at := (v_member ->> 'receivedDate')::date;
      v_reimbursement_account_id := (v_member ->> 'paymentMethodId')::uuid;
      if not exists (
        select 1 from public.payment_methods as account
        where account.id = v_reimbursement_account_id
          and account.user_id = v_user_id
          and account.deleted_at is null
      ) then
        raise exception 'reimbursement account does not belong to the current user';
      end if;
    end if;
  end loop;

  if v_member_total > p_amount or v_received_total > p_amount then
    raise exception 'reimbursement total exceeds original expense';
  end if;

  insert into public.transactions (
    id, user_id, date, description, amount, kind, category_id,
    payment_method_id, notes, counts_toward_fun_money, entry_kind,
    entry_idempotency_key
  ) values (
    p_original_transaction_id, v_user_id, p_date, p_description, p_amount,
    'expense', p_category_id, p_payment_method_id, p_notes,
    coalesce(p_counts_toward_fun_money, false), 'purchase',
    p_idempotency_key || ':expense'
  );

  insert into public.shared_expenses (
    id, user_id, original_transaction_id, idempotency_key, request_fingerprint
  ) values (
    p_shared_expense_id, v_user_id, p_original_transaction_id,
    p_idempotency_key, p_request_fingerprint
  );

  for v_member in select value from jsonb_array_elements(p_members)
  loop
    v_member_amount := (v_member ->> 'amount')::numeric;
    v_member_status := v_member ->> 'status';
    v_reimbursement_id := null;
    v_reimbursement_account_id := null;
    v_received_at := null;

    if v_member_status = 'received' then
      v_reimbursement_id := (v_member ->> 'reimbursementTransactionId')::uuid;
      v_reimbursement_account_id := (v_member ->> 'paymentMethodId')::uuid;
      v_received_at := (v_member ->> 'receivedDate')::date;
      insert into public.transactions (
        id, user_id, date, description, amount, kind, payment_method_id,
        notes, entry_kind, entry_idempotency_key, related_transaction_id
      ) values (
        v_reimbursement_id, v_user_id, v_received_at,
        v_member ->> 'reimbursementDescription', v_member_amount, 'income',
        v_reimbursement_account_id, v_member ->> 'notes', 'reimbursement',
        p_idempotency_key || ':member:' || (v_member ->> 'id'),
        p_original_transaction_id
      );
    end if;

    insert into public.shared_expense_members (
      id, user_id, shared_expense_id, name, amount, status, received_at,
      reimbursement_payment_method_id, reimbursement_transaction_id,
      receive_idempotency_key, receive_request_fingerprint, notes
    ) values (
      (v_member ->> 'id')::uuid, v_user_id, p_shared_expense_id,
      v_member ->> 'name', v_member_amount, v_member_status, v_received_at,
      v_reimbursement_account_id, v_reimbursement_id,
      case when v_member_status = 'received'
        then p_idempotency_key || ':member:' || (v_member ->> 'id') end,
      case when v_member_status = 'received'
        then p_request_fingerprint || ':' || (v_member ->> 'id') end,
      v_member ->> 'notes'
    );
  end loop;

  return query select p_shared_expense_id, p_original_transaction_id, false;
end;
$$;

create or replace function public.receive_shared_expense_member(
  p_member_id uuid,
  p_reimbursement_transaction_id uuid,
  p_idempotency_key text,
  p_request_fingerprint text,
  p_received_at date,
  p_payment_method_id uuid,
  p_description text,
  p_notes text
)
returns table (
  created_transaction_id uuid,
  replayed boolean
)
language plpgsql
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_member public.shared_expense_members%rowtype;
  v_group public.shared_expenses%rowtype;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if nullif(trim(p_idempotency_key), '') is null
    or nullif(trim(p_request_fingerprint), '') is null then
    raise exception 'invalid shared expense receipt idempotency metadata';
  end if;

  select member.* into v_member
  from public.shared_expense_members as member
  where member.id = p_member_id
    and member.user_id = v_user_id
    and member.deleted_at is null
  for update;
  if not found then raise exception 'shared expense member not found'; end if;

  select shared.* into v_group
  from public.shared_expenses as shared
  where shared.id = v_member.shared_expense_id
    and shared.user_id = v_user_id
    and shared.deleted_at is null
  for update;
  if not found then raise exception 'shared expense not found'; end if;

  if v_member.status = 'received' then
    if v_member.receive_idempotency_key <> p_idempotency_key
      or v_member.receive_request_fingerprint <> p_request_fingerprint
      or v_member.received_at <> p_received_at
      or v_member.reimbursement_payment_method_id <> p_payment_method_id then
      raise exception 'CONFLICT: member receipt was already recorded with different data';
    end if;
    return query select v_member.reimbursement_transaction_id, true;
    return;
  end if;

  if not exists (
    select 1 from public.payment_methods as account
    where account.id = p_payment_method_id
      and account.user_id = v_user_id
      and account.deleted_at is null
  ) then
    raise exception 'reimbursement account does not belong to the current user';
  end if;

  insert into public.transactions (
    id, user_id, date, description, amount, kind, payment_method_id, notes,
    entry_kind, entry_idempotency_key, related_transaction_id
  ) values (
    p_reimbursement_transaction_id, v_user_id, p_received_at, p_description,
    v_member.amount, 'income', p_payment_method_id, p_notes,
    'reimbursement', p_idempotency_key, v_group.original_transaction_id
  );

  update public.shared_expense_members
  set status = 'received', received_at = p_received_at,
      reimbursement_payment_method_id = p_payment_method_id,
      reimbursement_transaction_id = p_reimbursement_transaction_id,
      receive_idempotency_key = p_idempotency_key,
      receive_request_fingerprint = p_request_fingerprint
  where id = p_member_id and user_id = v_user_id;

  return query select p_reimbursement_transaction_id, false;
end;
$$;

revoke all on function public.create_shared_expense(
  uuid, uuid, text, text, date, text, numeric, uuid, uuid, boolean, text, jsonb
) from public, anon;
grant execute on function public.create_shared_expense(
  uuid, uuid, text, text, date, text, numeric, uuid, uuid, boolean, text, jsonb
) to authenticated;
revoke all on function public.receive_shared_expense_member(
  uuid, uuid, text, text, date, uuid, text, text
) from public, anon;
grant execute on function public.receive_shared_expense_member(
  uuid, uuid, text, text, date, uuid, text, text
) to authenticated;

create or replace function private.validate_shared_expense_original()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_member_total numeric;
begin
  if exists (
    select 1 from public.shared_expenses as shared
    where shared.original_transaction_id = new.id
      and shared.user_id = new.user_id
  ) then
    if new.kind <> 'expense'
      or coalesce(new.entry_kind, 'purchase') in ('repayment', 'transfer') then
      raise exception 'shared expense original must remain an expense';
    end if;
    select coalesce(sum(member.amount), 0)
    into v_member_total
    from public.shared_expense_members as member
    join public.shared_expenses as shared on shared.id = member.shared_expense_id
    where shared.original_transaction_id = new.id
      and shared.user_id = new.user_id
      and member.deleted_at is null;
    if new.amount < v_member_total then
      raise exception 'reimbursement total exceeds original expense';
    end if;
  end if;
  return new;
end;
$$;

create trigger transactions_validate_shared_expense_original
before update of user_id, amount, kind, entry_kind on public.transactions
for each row execute function private.validate_shared_expense_original();

create or replace function private.sync_shared_expense_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.deleted_at is not distinct from old.deleted_at then return new; end if;
  if exists (
    select 1 from public.shared_expenses as shared
    where shared.original_transaction_id = new.id
      and shared.user_id = new.user_id
  ) then
    perform set_config('catwallet.shared_expense_lifecycle', 'on', true);
    update public.shared_expenses
      set deleted_at = new.deleted_at
      where original_transaction_id = new.id and user_id = new.user_id;
    update public.transactions as reimbursement
      set deleted_at = new.deleted_at
      where reimbursement.id in (
        select member.reimbursement_transaction_id
        from public.shared_expense_members as member
        join public.shared_expenses as shared on shared.id = member.shared_expense_id
        where shared.original_transaction_id = new.id
          and member.user_id = new.user_id
          and member.reimbursement_transaction_id is not null
      );
    update public.shared_expense_members as member
      set deleted_at = new.deleted_at
      from public.shared_expenses as shared
      where member.shared_expense_id = shared.id
        and shared.original_transaction_id = new.id
        and member.user_id = new.user_id;
    perform set_config('catwallet.shared_expense_lifecycle', 'off', true);
  end if;
  return new;
end;
$$;

create trigger transactions_sync_shared_expense_lifecycle
after update of deleted_at on public.transactions
for each row execute function private.sync_shared_expense_lifecycle();

create or replace function private.prevent_shared_reimbursement_direct_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.deleted_at is distinct from old.deleted_at
    and coalesce(current_setting('catwallet.shared_expense_lifecycle', true), 'off') <> 'on'
    and exists (
      select 1 from public.shared_expense_members as member
      where member.reimbursement_transaction_id = old.id
        and member.user_id = old.user_id
    ) then
    raise exception 'shared expense reimbursements use member status lifecycle';
  end if;
  return new;
end;
$$;

create trigger transactions_prevent_shared_reimbursement_direct_lifecycle
before update of deleted_at on public.transactions
for each row execute function private.prevent_shared_reimbursement_direct_lifecycle();

create or replace function private.validate_reimbursement_relationship()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_original_amount numeric;
  v_reimbursed_amount numeric;
begin
  if new.entry_kind = 'reimbursement' and new.deleted_at is null then
    select original.amount into v_original_amount
    from public.transactions as original
    where original.id = new.related_transaction_id
      and original.user_id = new.user_id
      and original.deleted_at is null
      and original.kind = 'expense'
      and original.entry_kind not in ('repayment', 'transfer')
    for update;
    if v_original_amount is null then
      raise exception 'invalid original expense for reimbursement owner';
    end if;
    select coalesce(sum(existing.amount), 0) into v_reimbursed_amount
    from public.transactions as existing
    where existing.user_id = new.user_id
      and existing.entry_kind = 'reimbursement'
      and existing.related_transaction_id = new.related_transaction_id
      and existing.deleted_at is null
      and existing.id <> new.id;
    if v_reimbursed_amount + new.amount > abs(v_original_amount) then
      raise exception 'reimbursement total exceeds original expense';
    end if;
  elsif tg_op = 'UPDATE'
    and old.deleted_at is null
    and new.deleted_at is not null
    and not exists (
      select 1 from public.shared_expenses as shared
      where shared.original_transaction_id = new.id
        and shared.user_id = new.user_id
    )
    and exists (
      select 1 from public.transactions as reimbursement
      where reimbursement.user_id = new.user_id
        and reimbursement.related_transaction_id = new.id
        and reimbursement.entry_kind = 'reimbursement'
        and reimbursement.deleted_at is null
    ) then
    raise exception 'delete active reimbursements before deleting the original expense';
  end if;
  return new;
end;
$$;

create or replace function public.get_transaction_reimbursement_context(
  p_transaction_ids uuid[]
)
returns table (
  transaction_id uuid,
  reimbursement_group_id uuid,
  original_transaction_id uuid,
  original_description text,
  original_amount numeric,
  gross_amount numeric,
  reimbursed_amount numeric,
  pending_amount numeric,
  net_amount numeric,
  members jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  with requested as (
    select
      transaction.id as transaction_id,
      case
        when transaction.entry_kind = 'reimbursement'
          then transaction.related_transaction_id
        else transaction.id
      end as original_transaction_id
    from public.transactions as transaction
    where transaction.user_id = auth.uid()
      and transaction.deleted_at is null
      and transaction.id = any(p_transaction_ids)
  )
  select
    requested.transaction_id,
    shared.id as reimbursement_group_id,
    original.id as original_transaction_id,
    original.description as original_description,
    original.amount as original_amount,
    original.amount as gross_amount,
    coalesce(reimbursements.amount, 0) as reimbursed_amount,
    coalesce(member_totals.pending_amount, 0) as pending_amount,
    greatest(original.amount - coalesce(reimbursements.amount, 0), 0) as net_amount,
    coalesce(member_totals.members, '[]'::jsonb) as members
  from requested
  join public.transactions as original
    on original.id = requested.original_transaction_id
   and original.user_id = auth.uid()
   and original.deleted_at is null
   and original.kind = 'expense'
  left join public.shared_expenses as shared
    on shared.original_transaction_id = original.id
   and shared.user_id = auth.uid()
   and shared.deleted_at is null
  left join lateral (
    select coalesce(sum(reimbursement.amount), 0) as amount
    from public.transactions as reimbursement
    where reimbursement.user_id = auth.uid()
      and reimbursement.related_transaction_id = original.id
      and reimbursement.entry_kind = 'reimbursement'
      and reimbursement.deleted_at is null
  ) as reimbursements on true
  left join lateral (
    select
      coalesce(sum(member.amount) filter (where member.status = 'pending'), 0)
        as pending_amount,
      jsonb_agg(
        jsonb_build_object(
          'id', member.id,
          'name', member.name,
          'amount', member.amount,
          'status', member.status,
          'receivedAt', member.received_at,
          'reimbursementTransactionId', member.reimbursement_transaction_id,
          'notes', member.notes
        ) order by member.created_at, member.id
      ) as members
    from public.shared_expense_members as member
    where member.user_id = auth.uid()
      and member.shared_expense_id = shared.id
      and member.deleted_at is null
  ) as member_totals on true
  where shared.id is not null
    or reimbursements.amount > 0
    or requested.transaction_id <> requested.original_transaction_id;
$$;

revoke all on function public.get_transaction_reimbursement_context(uuid[])
from public, anon;
grant execute on function public.get_transaction_reimbursement_context(uuid[])
to authenticated;

commit;
