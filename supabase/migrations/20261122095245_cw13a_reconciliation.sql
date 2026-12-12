-- Add reconciliation storage without assigning any source to existing transactions.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create role catwallet_reconciliation_writer nologin noinherit nobypassrls;
grant catwallet_reconciliation_writer to postgres;
grant usage on schema public, private to catwallet_reconciliation_writer;

-- Equivalent to auth.uid() under PostgREST. The migration role cannot grant
-- usage on the Supabase-owned auth schema to the restricted function owner.
create function private.reconciliation_subject() returns uuid
language sql stable set search_path = ''
return coalesce(
  nullif(current_setting('request.jwt.claim.sub', true), ''),
  nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub'
)::uuid;
revoke all on function private.reconciliation_subject() from public, anon, authenticated, service_role;
grant execute on function private.reconciliation_subject() to catwallet_reconciliation_writer;

create table public.reconciliation_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  currency text not null check (currency = 'MYR'),
  period_start date not null,
  period_end date not null check (period_end >= period_start),
  source_fingerprint text not null check (source_fingerprint ~ '^[0-9a-f]{64}$'),
  ledger_fingerprint text not null check (ledger_fingerprint ~ '^[0-9a-f]{64}$'),
  financial_plan text check (octet_length(financial_plan) <= 250000),
  financial_plan_signature text check (financial_plan_signature ~ '^[0-9a-f]{128}$'),
  status text not null default 'previewed'
    check (status in ('previewed', 'pending_verification', 'verified', 'mismatch', 'undone')),
  created_at timestamptz not null default now(),
  unique (user_id, id)
);

create table public.reconciliation_lines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  batch_id uuid not null,
  position integer not null check (position between 1 and 100),
  source_key text not null check (source_key ~ '^[0-9a-f]{64}$'),
  action text not null check (action in ('match', 'insert', 'correct', 'exception')),
  reason text,
  transaction_id uuid,
  expected_revision bigint,
  -- Only money/date/type and encrypted descriptions belong in this payload.
  proposed jsonb not null check (jsonb_typeof(proposed) = 'object'),
  foreign key (user_id, batch_id) references public.reconciliation_batches(user_id, id) on delete cascade,
  unique (batch_id, position),
  check ((action in ('match', 'correct')) = (expected_revision is not null)),
  check (expected_revision is null or transaction_id is not null),
  check ((action = 'exception') = (reason is not null))
);

create table public.reconciliation_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  batch_id uuid not null,
  account_id uuid not null,
  source_key text not null check (source_key ~ '^[0-9a-f]{64}$'),
  transaction_id uuid not null,
  removed_at timestamptz,
  foreign key (user_id, batch_id) references public.reconciliation_batches(user_id, id) on delete cascade
);
create unique index reconciliation_links_active_source
  on public.reconciliation_links(user_id, account_id, source_key) where removed_at is null;
create unique index reconciliation_links_active_transaction
  on public.reconciliation_links(user_id, transaction_id) where removed_at is null;
create index reconciliation_links_batch on public.reconciliation_links(user_id, batch_id);

create table public.reconciliation_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  batch_id uuid not null,
  action text not null check (action in ('apply', 'verify', 'undo', 'restore')),
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  plan_hash text not null check (plan_hash ~ '^[0-9a-f]{64}$'),
  receipt jsonb not null check (jsonb_typeof(receipt) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (user_id, batch_id) references public.reconciliation_batches(user_id, id) on delete cascade,
  unique (user_id, action, key_hash)
);
create index reconciliation_events_batch on public.reconciliation_events(user_id, batch_id, created_at);

do $migration$
declare
  table_name text;
begin
  foreach table_name in array array[
    'reconciliation_batches', 'reconciliation_lines', 'reconciliation_links', 'reconciliation_events'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('alter table public.%I force row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
    execute format('grant select, insert on public.%I to catwallet_reconciliation_writer', table_name);
    execute format(
      'create policy read_own on public.%I for select to authenticated
      using (user_id = (select auth.uid()))', table_name
    );
    execute format(
      'create policy writer_read_own on public.%I for select to catwallet_reconciliation_writer
      using (user_id = (select private.reconciliation_subject()))', table_name
    );
    execute format(
      'create policy insert_own on public.%I for insert to catwallet_reconciliation_writer
      with check (user_id = (select private.reconciliation_subject()))', table_name
    );
  end loop;
end
$migration$;

grant update (status) on public.reconciliation_batches to catwallet_reconciliation_writer;
grant update (removed_at) on public.reconciliation_links to catwallet_reconciliation_writer;
create policy advance_own on public.reconciliation_batches for update to catwallet_reconciliation_writer
  using (user_id = (select private.reconciliation_subject()))
  with check (user_id = (select private.reconciliation_subject()));
create policy retire_own on public.reconciliation_links for update to catwallet_reconciliation_writer
  using (user_id = (select private.reconciliation_subject()))
  with check (user_id = (select private.reconciliation_subject()));

-- Internal entry point for reconciliation RPCs. Ordinary requests can only
-- take a shared lock via the row trigger and cannot hold this exclusive lock.
create function private.lock_reconciliation() returns void
language plpgsql
set search_path = ''
as $fn$
declare
  owner_id uuid := private.reconciliation_subject();
begin
  if owner_id is null then
    raise insufficient_privilege;
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended(owner_id::text, 136013)) then
    raise exception using errcode = '40001', message = 'Concurrent ledger change, retry the operation';
  end if;
end
$fn$;
revoke all on function private.lock_reconciliation() from public, anon, authenticated, service_role;
grant execute on function private.lock_reconciliation() to catwallet_reconciliation_writer;

grant select (id, user_id, deleted_at) on public.payment_methods to catwallet_reconciliation_writer;
create policy reconciliation_account_read on public.payment_methods for select
  to catwallet_reconciliation_writer using (user_id = (select private.reconciliation_subject()));

grant select, insert (id, user_id, payment_method_id, date, amount, kind, description),
  update (date, amount, deleted_at) on public.transactions to catwallet_reconciliation_writer;
create policy reconciliation_transaction_read on public.transactions for select
  to catwallet_reconciliation_writer using (user_id = (select private.reconciliation_subject()));
create policy reconciliation_transaction_insert on public.transactions for insert
  to catwallet_reconciliation_writer with check (user_id = (select private.reconciliation_subject()));
create policy reconciliation_transaction_update on public.transactions for update
  to catwallet_reconciliation_writer using (user_id = (select private.reconciliation_subject()))
  with check (user_id = (select private.reconciliation_subject()));

-- Seals a bounded plan and never mutates the ledger. Application suggestions
-- within these lines do not grant authority for a later financial write.
create function public.stage_reconciliation(
  p_account_id uuid,
  p_period_start date,
  p_period_end date,
  p_source_fingerprint text,
  p_ledger_fingerprint text,
  p_lines jsonb,
  p_financial_plan text default null,
  p_financial_plan_signature text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  owner_id uuid := private.reconciliation_subject();
  staged_id uuid;
  verification_key bytea;
  signed_plan jsonb;
begin
  if owner_id is null then
    raise insufficient_privilege;
  end if;
  if p_period_start is null or p_period_end is null
      or p_period_end - p_period_start not between 0 and 62
      or p_source_fingerprint is null
      or p_source_fingerprint !~ '^[0-9a-f]{64}$'
      or coalesce(jsonb_typeof(p_lines), '') <> 'array' then
    raise exception using errcode = '22023', message = 'Invalid reconciliation scope';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 100
      or (select count(distinct item->>'source_key') from jsonb_array_elements(p_lines) as l(item))
          <> jsonb_array_length(p_lines) then
    raise exception using errcode = '22023', message = 'Invalid reconciliation lines';
  end if;
  if not exists (
    select from public.payment_methods
      where id = p_account_id and user_id = owner_id and deleted_at is null
  ) then
    raise exception using errcode = 'P0002', message = 'Account not found';
  end if;
  perform private.lock_reconciliation();
  if p_ledger_fingerprint is distinct from public.capture_reconciliation_revision(p_period_start, p_period_end) then
    raise exception using errcode = '40001', message = 'Ledger changed; prepare a new reconciliation preview';
  end if;
  select public_key into verification_key from private.reconciliation_verification_key;
  if verification_key is null or p_financial_plan is null
      or octet_length(p_financial_plan) not between 2 and 250000
      or p_financial_plan_signature is null or p_financial_plan_signature !~ '^[0-9a-f]{128}$'
      or not pgsodium.crypto_sign_verify_detached(
        decode(p_financial_plan_signature,'hex'), convert_to(p_financial_plan,'UTF8'), verification_key
      ) then
    raise exception using errcode = '42501', message = 'A signed financial plan is required';
  end if;
  signed_plan := p_financial_plan::jsonb;
  if signed_plan->>'purpose' is distinct from 'catwallet.reconciliation.plan.v1'
      or signed_plan->>'userId' is distinct from owner_id::text
      or signed_plan->>'accountId' is distinct from p_account_id::text
      or signed_plan->>'periodStart' is distinct from p_period_start::text
      or signed_plan->>'periodEnd' is distinct from p_period_end::text
      or signed_plan->>'sourceFingerprint' is distinct from p_source_fingerprint
      or signed_plan->>'revision' is distinct from p_ledger_fingerprint
      or signed_plan->'lines' is distinct from p_lines
      or jsonb_typeof(signed_plan->'baseline') is distinct from 'object'
      or jsonb_typeof(signed_plan->'expected') is distinct from 'object' then
    raise exception using errcode = '40001', message = 'Signed financial plan does not match the preview';
  end if;
  insert into public.reconciliation_batches (user_id, account_id, currency, period_start, period_end,
      source_fingerprint, ledger_fingerprint, financial_plan, financial_plan_signature)
    values (owner_id, p_account_id, 'MYR', p_period_start, p_period_end, p_source_fingerprint,
      p_ledger_fingerprint, p_financial_plan, p_financial_plan_signature)
    returning id into staged_id;
  insert into public.reconciliation_lines
      (user_id, batch_id, position, source_key, action, reason, transaction_id, expected_revision, proposed)
    select owner_id, staged_id, position,
      item->>'source_key', item->>'action', item->>'reason',
      (item->>'transaction_id')::uuid, (item->>'expected_revision')::bigint,
      -- Rebuild this object so external callers cannot persist other fields.
      jsonb_strip_nulls(jsonb_build_object(
        'date', (item->>'date')::date, 'amount_cents', (item->>'amount_cents')::bigint,
        'kind', item->>'kind', 'description_ciphertext', item->>'description_ciphertext',
        'reuse_link', case when item->>'reuse_link' = 'true' then true end
      ))
    from jsonb_array_elements(p_lines) with ordinality as l(item, position)
    where (item->>'date')::date between p_period_start and p_period_end
      and (item->>'amount_cents')::bigint between 1 and 999999999
      and (item->>'description_ciphertext' is null
        or (length(item->>'description_ciphertext') between 39 and 900
          and item->>'description_ciphertext' ~ '^[A-Za-z0-9+/]+={0,2}$'))
      and (item->>'kind') in ('income', 'expense', 'reimbursement', 'refund', 'transfer',
        'card_repayment', 'installment', 'saving', 'deletion', 'unknown');
  if (select count(*) from public.reconciliation_lines where reconciliation_lines.batch_id = staged_id)
      <> jsonb_array_length(p_lines) then
    raise exception using errcode = '22023', message = 'Invalid reconciliation line values';
  end if;
  return staged_id;
end
$fn$;
grant create on schema public to catwallet_reconciliation_writer;
alter function public.stage_reconciliation(uuid, date, date, text, text, jsonb, text, text) owner to catwallet_reconciliation_writer;
revoke create on schema public from catwallet_reconciliation_writer;
revoke all on function public.stage_reconciliation(uuid, date, date, text, text, jsonb, text, text) from public, anon, service_role;
grant execute on function public.stage_reconciliation(uuid, date, date, text, text, jsonb, text, text) to authenticated;

create function private.guard_reconciliation_revision() returns trigger
language plpgsql
set search_path = ''
as $fn$
declare
  owner_id uuid;
begin
  if tg_op = 'UPDATE' and old.user_id is distinct from new.user_id then
    raise exception using errcode = '23514', message = 'Transaction owner is immutable';
  end if;
  owner_id := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  -- Ordinary writes can overlap. An exclusive reconciliation lock protects
  -- the same namespace, including inserts without an existing target row.
  if not pg_try_advisory_xact_lock_shared(hashtextextended(owner_id::text, 136013)) then
    raise exception using errcode = '40001', message = 'Concurrent ledger change, retry the operation';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  new.reconciliation_revision := case when tg_op = 'UPDATE' then old.reconciliation_revision + 1 else 1 end;
  return new;
end
$fn$;

-- The constant default adds a revision without rewriting existing rows.
alter table public.transactions add column reconciliation_revision bigint not null default 1;
create trigger a_reconciliation_revision
  before insert or update or delete on public.transactions
  for each row execute function private.guard_reconciliation_revision();

-- Uses the caller's existing RLS and transactions read permission.
create function public.capture_reconciliation_revision(p_start date, p_end date)
returns text language sql stable set search_path = ''
return (
  select encode(sha256(convert_to(
    coalesce(string_agg(t.id::text || ':' || t.reconciliation_revision, ',' order by t.id), ''), 'UTF8'
  )), 'hex')
  from public.transactions t
  where p_end - p_start between 0 and 62
);
revoke all on function public.capture_reconciliation_revision(date,date) from public, anon, service_role;
grant execute on function public.capture_reconciliation_revision(date,date)
  to authenticated, catwallet_reconciliation_writer;

grant select (user_id, original_transaction_id) on public.shared_expenses to catwallet_reconciliation_writer;
grant select (user_id, reimbursement_transaction_id) on public.shared_expense_members to catwallet_reconciliation_writer;
grant select (user_id, transaction_id) on public.installment_occurrences to catwallet_reconciliation_writer;
create policy reconciliation_shared_expense_read on public.shared_expenses for select
  to catwallet_reconciliation_writer using (user_id = (select private.reconciliation_subject()));
create policy reconciliation_shared_member_read on public.shared_expense_members for select
  to catwallet_reconciliation_writer using (user_id = (select private.reconciliation_subject()));
create policy reconciliation_installment_read on public.installment_occurrences for select
  to catwallet_reconciliation_writer using (user_id = (select private.reconciliation_subject()));

create function private.assert_reconciliation_ordinary(p_transaction public.transactions)
returns void language plpgsql set search_path = ''
as $fn$
begin
  if p_transaction.entry_kind <> 'purchase'
    or p_transaction.kind not in ('expense', 'income')
    or p_transaction.installment_group_id is not null
    or coalesce(p_transaction.installment_total, 1) > 1
    or p_transaction.transfer_id is not null
    or p_transaction.related_invoice_id is not null
    or p_transaction.related_transaction_id is not null
    or p_transaction.advanced_at is not null
    or p_transaction.advanced_to_month is not null
    or p_transaction.fixed_commitment_id is not null
    or exists (select from public.transactions where user_id = p_transaction.user_id
      and related_transaction_id = p_transaction.id)
    or exists (select from public.shared_expenses where user_id = p_transaction.user_id
      and original_transaction_id = p_transaction.id)
    or exists (select from public.installment_occurrences where user_id = p_transaction.user_id
      and transaction_id = p_transaction.id) then
    raise exception using errcode = '40001', message = 'Target requires a specialized reconciliation flow';
  end if;
end
$fn$;
revoke all on function private.assert_reconciliation_ordinary(public.transactions) from public, anon, authenticated, service_role;
grant execute on function private.assert_reconciliation_ordinary(public.transactions) to catwallet_reconciliation_writer;

-- Capture independent count and gross flow totals, with income and expense
-- checked separately so equal and opposite mistakes cannot cancel.
create function private.reconciliation_flow_totals(p_account uuid, p_start date, p_end date)
returns jsonb language sql stable set search_path = ''
return (
  select coalesce(jsonb_object_agg(format('%s:%s', month, kind), jsonb_build_array(entries, cents)), '{}'::jsonb)
  from (
    select to_char(t.date, 'YYYY-MM') as month, t.kind, count(*) as entries, sum(t.amount * 100)::bigint as cents
    from public.transactions t
    where t.user_id = private.reconciliation_subject() and t.payment_method_id = p_account
      and t.deleted_at is null and t.entry_kind = 'purchase' and t.kind in ('income','expense')
      and t.date >= date_trunc('month', p_start - 3)
      and t.date < date_trunc('month', p_end + 3) + interval '1 month'
    group by 1, 2
  ) totals
);
revoke all on function private.reconciliation_flow_totals(uuid,date,date) from public, anon, authenticated, service_role;
grant execute on function private.reconciliation_flow_totals(uuid,date,date) to catwallet_reconciliation_writer;

create function private.reconciliation_expected_flows(p_baseline jsonb, p_changes jsonb, p_reverse boolean)
returns jsonb language sql immutable set search_path = ''
return (
  select coalesce(jsonb_object_agg(bucket, jsonb_build_array(entries, cents)), '{}'::jsonb)
  from (
    select bucket, sum(entry_delta) as entries, sum(cent_delta) as cents
    from (
      select key as bucket, (value->>0)::bigint as entry_delta, (value->>1)::bigint as cent_delta
      from jsonb_each(p_baseline)
      union all
      select left(change->>'before_date', 7) || ':' || (change->>'kind'),
        case when p_reverse then 1 else -1 end,
        (change->>'before_amount')::numeric * (case when p_reverse then 100 else -100 end)
      from jsonb_array_elements(p_changes) as c(change) where change->>'action' = 'correct'
      union all
      select left(change->>'after_date', 7) || ':' || (change->>'kind'),
        case when p_reverse then -1 else 1 end,
        (change->>'after_amount')::numeric * (case when p_reverse then -100 else 100 end)
      from jsonb_array_elements(p_changes) as c(change) where change->>'action' in ('insert','correct')
    ) deltas
    group by bucket
    having sum(entry_delta) <> 0 or sum(cent_delta) <> 0
  ) totals
);
revoke all on function private.reconciliation_expected_flows(jsonb,jsonb,boolean) from public, anon, authenticated, service_role;
grant execute on function private.reconciliation_expected_flows(jsonb,jsonb,boolean) to catwallet_reconciliation_writer;

create function public.apply_reconciliation(p_batch_id uuid, p_key_hash text)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare
  subject_id uuid := private.reconciliation_subject();
  batch public.reconciliation_batches;
  line public.reconciliation_lines;
  target public.transactions;
  prior public.reconciliation_events;
  mapping public.reconciliation_links;
  new_id uuid;
  source_date date;
  source_amount numeric;
  source_kind text;
  source_description text;
  own_link boolean;
  reuse_link boolean;
  revision_after bigint;
  inserted_ids uuid[] := array[]::uuid[];
  changes jsonb := '[]';
  baseline jsonb;
  expected_flows jsonb;
  result jsonb;
begin
  perform private.lock_reconciliation();
  select * into batch from public.reconciliation_batches where id = p_batch_id and user_id = subject_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Reconciliation batch not found';
  end if;
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid idempotency hash';
  end if;
  select * into prior from public.reconciliation_events where user_id = subject_id
    and action = 'apply' and key_hash = p_key_hash;
  if found then
    if prior.batch_id <> p_batch_id then
      raise exception using errcode = '22023', message = 'Idempotency key belongs to another preview';
    end if;
    return prior.receipt;
  end if;
  if batch.status <> 'previewed' or batch.ledger_fingerprint is distinct from
      public.capture_reconciliation_revision(batch.period_start, batch.period_end) then
    raise exception using errcode = '40001', message = 'Ledger changed; prepare a new reconciliation preview';
  end if;
  if not private.valid_reconciliation_plan(batch.financial_plan,batch.financial_plan_signature) then
    raise exception using errcode = '42501', message = 'Reconciliation verifier is unavailable or rotated';
  end if;
  if exists (select from public.reconciliation_batches where user_id = subject_id
      and status in ('pending_verification','mismatch')) then
    raise exception using errcode = '40001', message = 'A previous reconciliation batch still needs verification';
  end if;
  if not exists (select from public.payment_methods where id = batch.account_id and user_id = subject_id and deleted_at is null) then
    raise exception using errcode = '40001', message = 'Reconciliation account is no longer available';
  end if;
  baseline := private.reconciliation_flow_totals(batch.account_id,batch.period_start,batch.period_end);
  for line in select * from public.reconciliation_lines
      where user_id = subject_id and batch_id = p_batch_id and action <> 'exception' order by position
  loop
    source_date := (line.proposed->>'date')::date;
    source_amount := (line.proposed->>'amount_cents')::numeric / 100;
    source_kind := line.proposed->>'kind';
    source_description := line.proposed->>'description_ciphertext';
    if source_kind not in ('income', 'expense') then
      raise exception using errcode = '22023', message = 'Specialized entries cannot be applied';
    end if;
    select * into mapping from public.reconciliation_links where user_id = subject_id
      and account_id = batch.account_id and source_key = line.source_key and removed_at is null;
    reuse_link := mapping.id is null and coalesce((line.proposed->>'reuse_link')::boolean, false);
    if reuse_link then
      if line.action <> 'match' then
        raise exception using errcode = '22023', message = 'An overlapping statement can only reuse an exact match';
      end if;
      select * into mapping from public.reconciliation_links where user_id = subject_id
        and account_id = batch.account_id and transaction_id = line.transaction_id and removed_at is null;
      if not found then
        raise exception using errcode = '40001', message = 'Overlapping statement mapping changed';
      end if;
    end if;
    own_link := mapping.id is null;
    if line.action = 'insert' then
      if not own_link or source_description is null or exists (
        select from public.transactions t where t.user_id = subject_id
          and t.kind = source_kind and t.date between source_date - 3 and source_date + 3
          and (t.amount = source_amount or t.description = source_description)
          and t.id <> all(inserted_ids)
      ) then
        raise exception using errcode = '40001', message = 'Possible duplicate; prepare a new reconciliation preview';
      end if;
      insert into public.transactions (user_id, payment_method_id, amount, date, kind, description)
        values (subject_id, batch.account_id, source_amount, source_date, source_kind, source_description)
        returning id, reconciliation_revision into new_id, revision_after;
      inserted_ids := array_append(inserted_ids, new_id);
      target := null;
    else
      select * into target from public.transactions where id = line.transaction_id and user_id = subject_id;
      if not found or target.deleted_at is not null or target.reconciliation_revision <> line.expected_revision
          or target.payment_method_id is distinct from batch.account_id or target.kind <> source_kind
          or (not own_link and mapping.transaction_id <> target.id) then
        raise exception using errcode = '40001', message = 'Reconciliation target changed';
      end if;
      perform private.assert_reconciliation_ordinary(target);
      new_id := target.id;
      revision_after := target.reconciliation_revision;
      if line.action = 'correct' then
        if own_link then
          raise exception using errcode = '40001', message = 'Correction needs a stable existing source link';
        end if;
        update public.transactions set amount = source_amount, date = source_date
          where id = target.id and user_id = subject_id returning reconciliation_revision into revision_after;
      elsif target.date <> source_date or target.amount <> source_amount
          or ((own_link or reuse_link) and (source_description is null or target.description is distinct from source_description))
          or ((own_link or reuse_link) and exists (
            select from public.transactions t where t.user_id = subject_id and t.id <> target.id
              and t.payment_method_id = batch.account_id and t.kind = source_kind and t.date = source_date
              and t.amount = source_amount and t.description = source_description and t.deleted_at is null
          )) then
        raise exception using errcode = '40001', message = 'Matched transaction amounts or dates differ';
      end if;
    end if;
    if own_link then
      insert into public.reconciliation_links (user_id, batch_id, account_id, source_key, transaction_id)
        values (subject_id, p_batch_id, batch.account_id, line.source_key, new_id)
        returning * into mapping;
    end if;
    changes := changes || jsonb_build_array(jsonb_build_object(
      'id', new_id, 'action', line.action, 'kind', source_kind, 'revision', revision_after, 'owns_link', own_link,
      'link_id', mapping.id, 'link_source_key', mapping.source_key,
      'before_amount', target.amount, 'before_date', target.date,
      'after_amount', source_amount, 'after_date', source_date
    ));
  end loop;
  expected_flows := private.reconciliation_expected_flows(baseline,changes,false);
  if private.reconciliation_flow_totals(batch.account_id,batch.period_start,batch.period_end) is distinct from expected_flows then
    raise exception using errcode = '40001', message = 'Reconciliation financial totals disagree with the preview';
  end if;
  result := jsonb_build_object('batchId', p_batch_id, 'status', 'pending_verification', 'changes', changes,
    'baselineGrossFlows', baseline,
    'batchBaselineGrossFlows', baseline,
    'batchExpectedGrossFlows', expected_flows,
    'expectedGrossFlows', expected_flows,
    'ledgerFingerprint', public.capture_reconciliation_revision(batch.period_start,batch.period_end));
  insert into public.reconciliation_events (user_id, batch_id, action, key_hash, plan_hash, receipt)
    values (subject_id, p_batch_id, 'apply', p_key_hash,
      encode(sha256(convert_to(batch.financial_plan,'UTF8')),'hex'), result);
  update public.reconciliation_batches set status = 'pending_verification' where id = p_batch_id and user_id = subject_id;
  return result;
end
$fn$;

grant create on schema public to catwallet_reconciliation_writer;
alter function public.apply_reconciliation(uuid,text) owner to catwallet_reconciliation_writer;
revoke create on schema public from catwallet_reconciliation_writer;
revoke all on function public.apply_reconciliation(uuid,text) from public, anon, service_role;
grant execute on function public.apply_reconciliation(uuid,text) to authenticated;

-- Ordinary rows need no installment lookup or access to the Auth schema.
create or replace function private.protect_installment_transaction_lifecycle()
returns trigger language plpgsql set search_path = ''
as $fn$
declare
  v_transaction public.transactions%rowtype;
begin
  v_transaction := case when tg_op = 'DELETE' then old else new end;
  if v_transaction.installment_group_id is null then return v_transaction; end if;
  if auth.uid() is null then return v_transaction; end if;
  if exists (
    select 1 from public.installment_plans
    where id = v_transaction.installment_group_id
      and user_id = v_transaction.user_id
      and deleted_at is null
  ) then
    raise exception 'use installment group lifecycle operations';
  end if;
  return v_transaction;
end
$fn$;

create function public.reverse_reconciliation(p_batch_id uuid, p_key_hash text, p_action text)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare
  subject_id uuid := private.reconciliation_subject();
  batch public.reconciliation_batches;
  event public.reconciliation_events;
  prior public.reconciliation_events;
  target public.transactions;
  change jsonb;
  rec_id uuid;
  expected_amount numeric;
  expected_date date;
  revision_after bigint;
  changes jsonb := '[]';
  baseline jsonb;
  expected_flows jsonb;
  result jsonb;
  next_status text;
begin
  if p_action is null or p_action not in ('undo', 'restore')
      or p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid reconciliation lifecycle request';
  end if;
  perform private.lock_reconciliation();
  select * into batch from public.reconciliation_batches where id = p_batch_id and user_id = subject_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Reconciliation batch not found';
  end if;
  select * into prior from public.reconciliation_events where user_id = subject_id
    and action = p_action and key_hash = p_key_hash;
  if found then
    if prior.batch_id <> p_batch_id then
      raise exception using errcode = '22023', message = 'Idempotency key belongs to another preview';
    end if;
    return prior.receipt;
  end if;
  if (p_action = 'undo' and batch.status not in ('verified','pending_verification','mismatch'))
      or (p_action = 'restore' and batch.status <> 'undone') then
    raise exception using errcode = '40001', message = 'Batch is not in the required lifecycle state';
  end if;
  if not private.valid_reconciliation_plan(batch.financial_plan,batch.financial_plan_signature) then
    raise exception using errcode = '42501', message = 'Reconciliation verifier is unavailable or rotated';
  end if;
  if exists (select from public.reconciliation_batches where user_id = subject_id
      and id <> p_batch_id and status in ('pending_verification','mismatch')) then
    raise exception using errcode = '40001', message = 'A previous reconciliation batch still needs verification';
  end if;
  if not exists (select from public.payment_methods where id = batch.account_id and user_id = subject_id and deleted_at is null) then
    raise exception using errcode = '40001', message = 'Reconciliation account is no longer available';
  end if;
  select * into event from public.reconciliation_events where user_id = subject_id and batch_id = p_batch_id
    and action in ('apply','undo','restore') order by created_at desc, id desc limit 1;
  if not found then
    raise exception using errcode = '40001', message = 'Reconciliation receipt is unavailable';
  end if;
  if (p_action = 'undo' and event.action = 'undo') or
      (p_action = 'restore' and event.action <> 'undo') then
    raise exception using errcode = '40001', message = 'Verify the latest lifecycle receipt first';
  end if;
  baseline := private.reconciliation_flow_totals(batch.account_id,batch.period_start,batch.period_end);
  for change in select value from jsonb_array_elements(event.receipt->'changes')
  loop
    rec_id := (change->>'id')::uuid;
    select * into target from public.transactions where id = rec_id and user_id = subject_id;
    if not found or target.reconciliation_revision <> (change->>'revision')::bigint
      or target.payment_method_id is distinct from batch.account_id
      or (target.deleted_at is not null) <> (p_action = 'restore' and change->>'action' = 'insert')
      or exists (
        select from public.reconciliation_events later
          where later.user_id = subject_id and later.batch_id <> p_batch_id
          and later.action in ('apply','undo','restore') and later.created_at > event.created_at
          and later.receipt->'changes' @> jsonb_build_array(jsonb_build_object('id', rec_id))
      ) then
      raise exception using errcode = '40001', message = 'Later ledger or reconciliation change prevents reversal';
    end if;
    perform private.assert_reconciliation_ordinary(target);
    revision_after := target.reconciliation_revision;
    if change->>'action' = 'insert' then
      update public.transactions set deleted_at = case when p_action = 'undo' then now() end
        where id = rec_id and user_id = subject_id returning reconciliation_revision into revision_after;
    elsif change->>'action' = 'correct' then
      expected_amount := (change->>(case when p_action = 'undo' then 'before_amount' else 'after_amount' end))::numeric;
      expected_date := (change->>(case when p_action = 'undo' then 'before_date' else 'after_date' end))::date;
      update public.transactions set amount = expected_amount, date = expected_date
        where id = rec_id and user_id = subject_id returning reconciliation_revision into revision_after;
    end if;
    if (change->>'owns_link')::boolean then
      update public.reconciliation_links set removed_at = case when p_action = 'undo' then now() end
        where batch_id = p_batch_id and user_id = subject_id and transaction_id = rec_id
          and id = (change->>'link_id')::uuid and source_key = change->>'link_source_key'
          and ((removed_at is null) = (p_action = 'undo'));
      if not found then
        raise exception using errcode = '40001', message = 'Reconciliation source mapping changed';
      end if;
    elsif not exists (
      select from public.reconciliation_links l where l.user_id = subject_id
        and l.account_id = batch.account_id and l.transaction_id = rec_id and l.removed_at is null
        and l.id = (change->>'link_id')::uuid and l.source_key = change->>'link_source_key'
    ) then
      raise exception using errcode = '40001', message = 'Reconciliation source mapping changed';
    end if;
    changes := changes || jsonb_build_array(change || jsonb_build_object('revision', revision_after));
  end loop;
  expected_flows := private.reconciliation_expected_flows(baseline,changes,p_action = 'undo');
  if expected_flows is distinct from (event.receipt->case when p_action = 'undo'
      then 'batchBaselineGrossFlows' else 'batchExpectedGrossFlows' end) then
    raise exception using errcode = '40001', message = 'Ledger has changed since the original reconciliation';
  end if;
  if private.reconciliation_flow_totals(batch.account_id,batch.period_start,batch.period_end) is distinct from expected_flows then
    raise exception using errcode = '40001', message = 'Reconciliation lifecycle totals disagree with the receipt';
  end if;
  next_status := 'pending_verification';
  result := jsonb_build_object('batchId', p_batch_id, 'status', next_status, 'changes', changes,
    'baselineGrossFlows', baseline,
    'batchBaselineGrossFlows', event.receipt->'batchBaselineGrossFlows',
    'batchExpectedGrossFlows', event.receipt->'batchExpectedGrossFlows',
    'expectedGrossFlows', expected_flows,
    'ledgerFingerprint', public.capture_reconciliation_revision(batch.period_start,batch.period_end));
  insert into public.reconciliation_events (user_id, batch_id, action, key_hash, plan_hash, receipt)
    values (subject_id, p_batch_id, p_action, p_key_hash, event.plan_hash, result);
  update public.reconciliation_batches set status = next_status where id = p_batch_id and user_id = subject_id;
  return result;
end
$fn$;

grant create on schema public to catwallet_reconciliation_writer;
alter function public.reverse_reconciliation(uuid,text,text) owner to catwallet_reconciliation_writer;
revoke create on schema public from catwallet_reconciliation_writer;
revoke all on function public.reverse_reconciliation(uuid,text,text) from public, anon, service_role;
grant execute on function public.reverse_reconciliation(uuid,text,text) to authenticated;

create extension if not exists pgsodium;

create table private.reconciliation_verification_key (
  singleton boolean primary key default true check (singleton),
  public_key bytea not null check (octet_length(public_key) = 32)
);
revoke all on private.reconciliation_verification_key from public, anon, authenticated, service_role;
grant select on private.reconciliation_verification_key to catwallet_reconciliation_writer;
do $$
begin
  if not has_schema_privilege('catwallet_reconciliation_writer','pgsodium','usage')
      or not has_function_privilege('catwallet_reconciliation_writer',
          'pgsodium.crypto_sign_verify_detached(bytea,bytea,bytea)','execute') then
    raise exception 'The reconciliation role cannot verify public-key signatures';
  end if;
end
$$;

create function private.valid_reconciliation_plan(p_plan text,p_signature text)
returns boolean language sql stable set search_path = ''
return coalesce(
  (select pgsodium.crypto_sign_verify_detached(
    decode(p_signature,'hex'), convert_to(p_plan,'UTF8'), public_key
  ) from private.reconciliation_verification_key where p_plan is not null and p_signature is not null),
  false
);
revoke all on function private.valid_reconciliation_plan(text,text)
  from public, anon, authenticated, service_role;
grant execute on function private.valid_reconciliation_plan(text,text)
  to catwallet_reconciliation_writer;

create unique index reconciliation_events_verified_proof
  on public.reconciliation_events ((receipt->>'proofId'))
  where action = 'verify';

create function public.verify_reconciliation(p_batch_id uuid, p_key_hash text, p_proof text, p_signature text)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare
  subject_id uuid := private.reconciliation_subject();
  batch public.reconciliation_batches;
  event public.reconciliation_events;
  lifecycle_action text;
  proof jsonb;
  verification_key bytea;
  current_fingerprint text;
  result jsonb;
  next_status text;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid idempotency hash';
  end if;
  perform private.lock_reconciliation();
  select * into batch from public.reconciliation_batches where id = p_batch_id and user_id = subject_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Reconciliation batch not found';
  end if;
  if batch.status not in ('pending_verification','mismatch','verified','undone') then
    raise exception using errcode = '40001', message = 'Batch has no applicable receipt';
  end if;
  select * into event from public.reconciliation_events where user_id = subject_id and batch_id = p_batch_id
    and action in ('apply','undo','restore') order by created_at desc,id desc limit 1;
  if not found then
    raise exception using errcode = '40001', message = 'Reconciliation receipt is unavailable';
  end if;
  lifecycle_action := event.action;
  select public_key into verification_key from private.reconciliation_verification_key;
  if verification_key is null or p_proof is null or octet_length(p_proof) not between 2 and 250000
      or p_signature is null or p_signature !~ '^[0-9a-f]{128}$' then
    raise exception using errcode = '42501', message = 'Reconciliation proof is unavailable or invalid';
  end if;
  if not pgsodium.crypto_sign_verify_detached(
    decode(p_signature, 'hex'), convert_to(p_proof, 'UTF8'), verification_key
  ) then
    raise exception using errcode = '42501', message = 'Reconciliation proof is unavailable or invalid';
  end if;
  proof := p_proof::jsonb;
  current_fingerprint := public.capture_reconciliation_revision(batch.period_start,batch.period_end);
  if proof->>'purpose' is distinct from 'catwallet.reconciliation.v1'
      or proof->>'userId' is distinct from subject_id::text
      or proof->>'batchId' is distinct from p_batch_id::text
      or proof->>'receiptId' is distinct from event.id::text
      or proof->>'action' is distinct from lifecycle_action
      or proof->>'receiptRevision' is distinct from event.receipt->>'ledgerFingerprint'
      or proof->>'observedRevision' is distinct from current_fingerprint
      or proof->>'verificationKey' is distinct from p_key_hash
      or coalesce(proof->>'proofId', '') !~ '^[0-9a-f-]{36}$'
      or jsonb_typeof(proof->'issuedAt') is distinct from 'number'
      or (proof->>'issuedAt')::numeric not between
         extract(epoch from statement_timestamp()) - 120 and
         extract(epoch from statement_timestamp()) + 5
      or jsonb_typeof(proof->'baseline') is distinct from 'object'
      or jsonb_typeof(proof->'expected') is distinct from 'object'
      or jsonb_typeof(proof->'actual') is distinct from 'object' then
    raise exception using errcode = '40001', message = 'Reconciliation proof does not match the current receipt';
  end if;
  if batch.financial_plan is null
     or not pgsodium.crypto_sign_verify_detached(
       decode(batch.financial_plan_signature,'hex'), convert_to(batch.financial_plan,'UTF8'), verification_key
     )
     or proof->'baseline' is distinct from batch.financial_plan::jsonb->'baseline'
     or proof->'expected' is distinct from (batch.financial_plan::jsonb->case
          when lifecycle_action = 'undo' then 'baseline' else 'expected' end) then
    raise exception using errcode = '40001', message = 'Reconciliation proof does not match the immutable financial plan';
  end if;
  if exists (select from public.reconciliation_events where user_id = subject_id
      and action = 'verify' and receipt->>'proofId' = proof->>'proofId') then
    raise exception using errcode = '40001', message = 'Reconciliation proof was already used';
  end if;
  if proof->'actual' is distinct from proof->'expected'
      or current_fingerprint is distinct from event.receipt->>'ledgerFingerprint'
      or private.reconciliation_flow_totals(batch.account_id,batch.period_start,batch.period_end)
        is distinct from event.receipt->'expectedGrossFlows'
      or exists (
        select from jsonb_array_elements(event.receipt->'changes') x(change)
        left join public.transactions t on t.user_id = subject_id and t.id = (change->>'id')::uuid
        where t.id is null or t.payment_method_id is distinct from batch.account_id
          or (t.deleted_at is not null) <> (lifecycle_action = 'undo' and change->>'action' = 'insert')
          or t.amount is distinct from (
            change->>case when lifecycle_action = 'undo' and change->>'action' = 'correct'
              then 'before_amount' else 'after_amount' end
          )::numeric
          or t.date is distinct from (
            change->>case when lifecycle_action = 'undo' and change->>'action' = 'correct'
              then 'before_date' else 'after_date' end
          )::date
          or t.reconciliation_revision is distinct from (change->>'revision')::bigint
          or not exists (
            select from public.reconciliation_links l where l.user_id = subject_id
              and l.account_id = batch.account_id and l.transaction_id = t.id
              and (l.removed_at is not null) =
                (lifecycle_action = 'undo' and (change->>'owns_link')::boolean)
              and l.id = (change->>'link_id')::uuid and l.source_key = change->>'link_source_key'
          )
      ) then
    next_status := 'mismatch';
  else
    next_status := case when lifecycle_action = 'undo' then 'undone' else 'verified' end;
  end if;
  result := jsonb_build_object('batchId',p_batch_id,'status',next_status,
    'verificationScope','signed_financial_read_models_and_ledger',
    'proofId', proof->>'proofId', 'receiptId', event.id,
    'signedProof', p_proof, 'signature', p_signature,
    'verificationPublicKey', encode(verification_key,'hex'),
    'checkedRows',jsonb_array_length(event.receipt->'changes'));
  insert into public.reconciliation_events (user_id,batch_id,action,key_hash,plan_hash,receipt)
    values(subject_id,p_batch_id,'verify',p_key_hash,event.plan_hash,result);
  update public.reconciliation_batches set status = next_status where id = p_batch_id and user_id = subject_id;
  return result;
end
$fn$;
grant create on schema public to catwallet_reconciliation_writer;
alter function public.verify_reconciliation(uuid,text,text,text) owner to catwallet_reconciliation_writer;
revoke create on schema public from catwallet_reconciliation_writer;
revoke all on function public.verify_reconciliation(uuid,text,text,text) from public, anon, service_role;
grant execute on function public.verify_reconciliation(uuid,text,text,text) to authenticated;

commit;
