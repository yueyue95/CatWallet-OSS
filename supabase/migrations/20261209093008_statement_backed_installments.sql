-- Statement-backed progress leaves original consumption and historical adjustments intact.
begin;

alter table public.installment_plans
  add column financed_purchase_id uuid references public.transactions(id) on delete no action;
create unique index installment_plans_one_financed_purchase
  on public.installment_plans(user_id, financed_purchase_id) where financed_purchase_id is not null;

alter table public.installment_occurrences
  add column statement_entry_id uuid references public.account_balance_entries(id) on delete no action,
  add column prior_due_date date,
  drop constraint installment_occurrences_status_check,
  drop constraint installment_occurrences_transaction_state_check,
  add constraint installment_occurrences_transaction_state_check check (
    (status = 'planned' and transaction_id is null and settled_at is null)
    or (status = 'posted' and transaction_id is not null and settled_at is null)
    or (status = 'settled' and transaction_id is not null and settled_at is not null)
    or (status = 'statement_covered' and transaction_id is null
        and settled_at is null and statement_entry_id is not null)
  );

create unique index installment_occurrences_bank_charge_key
  on public.installment_occurrences(user_id, external_reference)
  where external_reference like 'bank-installment:%';

-- Direct table writes remain subject to the same owner/card boundary as RPC calls.
create function private.validate_installment_statement_refs()
returns trigger language plpgsql security invoker set search_path = ''
as $fn$
begin
  if tg_table_name='installment_plans' then
    if new.financed_purchase_id is not null and not exists (
      select 1 from public.transactions where id=new.financed_purchase_id
        and user_id=new.user_id and payment_method_id=new.payment_method_id
    ) then raise exception using errcode='23514', message='Invalid financed purchase owner or account'; end if;
  elsif new.statement_entry_id is not null and not exists (
    select 1 from public.account_balance_entries a
    join public.installment_plans p on p.user_id=a.user_id and p.payment_method_id=a.payment_method_id
    where a.id=new.statement_entry_id and p.id=new.plan_id and p.user_id=new.user_id
  ) then raise exception using errcode='23514', message='Invalid statement entry owner or account';
  end if;
  return new;
end;
$fn$;

create trigger installment_plan_financed_purchase_owner
  before insert or update of user_id,payment_method_id,financed_purchase_id on public.installment_plans
  for each row execute function private.validate_installment_statement_refs();
create trigger installment_occurrence_statement_entry_owner
  before insert or update of user_id,plan_id,statement_entry_id on public.installment_occurrences
  for each row execute function private.validate_installment_statement_refs();

-- Import the verified first period and two later charges for an already-expensed purchase.
create function public.register_financed_installment(
  p_plan uuid, p_purchase uuid, p_statement uuid, p_amount numeric,
  p_first date, p_second date, p_third date, p_active boolean, p_version integer
)
returns uuid language plpgsql security invoker set search_path = ''
as $fn$
declare
  u uuid := auth.uid();
  purchase public.transactions%rowtype;
  plan public.installment_plans%rowtype;
begin
  if u is null then raise insufficient_privilege; end if;
  if p_plan is null or p_purchase is null or p_statement is null or p_active is null
    or p_version is null or p_version not between 0 and 2147483646
    or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount,2)
    or p_first is null or p_second is null or p_third is null
    or date_trunc('month', p_second) <> date_trunc('month', p_first + interval '1 month')
    or date_trunc('month', p_third) <> date_trunc('month', p_first + interval '2 months') then
    raise exception using errcode='22023', message='Invalid financed installment schedule';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended(u::text,136013)) then
    raise exception using errcode='PT409', message='Concurrent ledger change; retry';
  end if;
  select * into purchase from public.transactions where id=p_purchase and user_id=u for update;
  if not found or purchase.deleted_at is not null or purchase.kind <> 'expense'
    or purchase.entry_kind <> 'purchase' or purchase.installment_group_id is not null
    or purchase.category_id is null or purchase.amount < p_amount * 3 or purchase.date > p_first
    or not exists (select 1 from public.payment_methods where id=purchase.payment_method_id
      and user_id=u and type='credit' and deleted_at is null)
    or not exists (select 1 from public.account_balance_entries where id=p_statement and user_id=u
      and payment_method_id=purchase.payment_method_id and entry_type='adjustment'
      and effective_date between p_first and p_second - 1) then
    raise exception using errcode='PT409', message='Purchase or statement evidence is ineligible';
  end if;
  select * into plan from public.installment_plans where id=p_plan and user_id=u for update;
  if found then
    if plan.financed_purchase_id is distinct from p_purchase or plan.installment_amount <> p_amount
      or not exists (select 1 from public.installment_occurrences where plan_id=p_plan and user_id=u
        and installment_number=1 and due_date=p_first and statement_entry_id=p_statement)
      or not exists (select 1 from public.installment_occurrences where plan_id=p_plan and user_id=u
        and installment_number=2 and due_date=p_second)
      or not exists (select 1 from public.installment_occurrences where plan_id=p_plan and user_id=u
        and installment_number=3 and due_date=p_third) then
      raise exception using errcode='PT409', message='Financed installment request conflicts';
    end if;
    if plan.version=p_version+1 and (plan.deleted_at is null)=p_active then return p_plan; end if;
    if plan.version<>p_version or (plan.deleted_at is null)=p_active then
      raise exception using errcode='PT409', message='Financed plan version or action conflict';
    end if;
    if plan.current_installment <> 1 or plan.status <> 'active' then
      raise exception using errcode='PT409', message='Reverse outstanding billed occurrences first';
    end if;
    update public.installment_occurrences set deleted_at=case when p_active then null else now() end
      where plan_id=p_plan and user_id=u;
    update public.installment_plans set deleted_at=case when p_active then null else now() end,
      version=version+1 where id=p_plan and user_id=u;
    return p_plan;
  end if;
  if not p_active or p_version<>0 then raise exception using errcode='PT404', message='Financed plan not found'; end if;

  insert into public.installment_plans (
    id,user_id,description,financed_purchase_id,amount_mode,entered_amount,installment_amount,total_amount,
    current_installment,total_installments,current_occurrence_date,payment_method_id,category_id,
    idempotency_key,request_fingerprint
  ) values (
    p_plan,u,purchase.description,p_purchase,'per_installment',p_amount,p_amount,p_amount*3,
    1,3,p_first,purchase.payment_method_id,purchase.category_id,'financed-plan:'||p_purchase,
    encode(sha256(convert_to(p_plan::text,'UTF8')),'hex')
  );
  insert into public.installment_occurrences (
    plan_id,user_id,installment_number,amount,due_date,status,statement_entry_id,external_reference
  ) values
    (p_plan,u,1,p_amount,p_first,'statement_covered',p_statement,'statement:'||p_statement),
    (p_plan,u,2,p_amount,p_second,'planned',null,null),
    (p_plan,u,3,p_amount,p_third,'planned',null,null);
  return p_plan;
exception when unique_violation then
  raise exception using errcode='PT409', message='Purchase already has a financed installment plan';
end;
$fn$;

-- Recognize an evidenced bank charge as a card balance adjustment, never another expense.
-- Undo appends an equal and opposite entry on the same effective date.
create function public.reconcile_financed_installment_charge(
  p_plan uuid, p_number integer, p_version integer, p_amount numeric,
  p_bank_date date, p_bank_reference text, p_billed boolean
)
returns integer language plpgsql security invoker set search_path = ''
as $fn$
declare
  u uuid := auth.uid();
  plan public.installment_plans%rowtype;
  item public.installment_occurrences%rowtype;
  entry_id uuid;
  key text;
  link text;
  prior_date date;
begin
  if u is null then raise insufficient_privilege; end if;
  if p_plan is null or p_number is null or p_number not between 2 and 3
    or p_version is null or p_version not between 1 and 2147483646
    or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount,2)
    or p_bank_date is null or p_bank_date > current_date or p_billed is null
    or p_bank_reference is null or p_bank_reference !~ '^[A-Za-z0-9._:-]{1,90}$' then
    raise exception using errcode='22023', message='Invalid bank charge evidence';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended(u::text,136013)) then
    raise exception using errcode='PT409', message='Concurrent ledger change; retry';
  end if;
  select * into plan from public.installment_plans where id=p_plan and user_id=u
    and deleted_at is null and financed_purchase_id is not null for update;
  if not found then raise exception using errcode='PT404', message='Financed plan not found'; end if;
  select * into item from public.installment_occurrences where user_id=u and plan_id=p_plan
    and installment_number=p_number and deleted_at is null for update;
  link := 'bank-installment:'||p_bank_reference;
  if item.id is null or item.amount <> p_amount
    or date_trunc('month', p_bank_date) <> date_trunc('month', item.due_date)
    or (item.external_reference is not null and item.external_reference <> link)
    or (item.statement_entry_id is not null and not exists (
      select 1 from public.account_balance_entries where id=item.statement_entry_id and user_id=u
        and payment_method_id=plan.payment_method_id and effective_date=p_bank_date and amount=p_amount
    )) or not exists (select 1 from public.payment_methods where id=plan.payment_method_id
      and user_id=u and type='credit' and deleted_at is null) then
    raise exception using errcode='PT409', message='Bank charge differs from schedule or prior evidence';
  end if;
  key := 'financed-charge:'||item.id||':'||p_version||':'||p_billed;
  if item.external_reference = link and exists (
    select 1 from public.account_balance_entries where user_id=u and idempotency_key=key
      and payment_method_id=plan.payment_method_id and effective_date=p_bank_date
      and amount=case when p_billed then p_amount else -p_amount end
  ) then return p_version+1; end if;
  if plan.version <> p_version or plan.status <> 'active'
    or (p_billed and (plan.current_installment<>p_number-1 or item.status<>'planned'))
    or (not p_billed and (plan.current_installment<>p_number or item.status<>'statement_covered')) then
    raise exception using errcode='PT409', message='Installment charge version or order conflict';
  end if;
  select due_date into prior_date from public.installment_occurrences
    where user_id=u and plan_id=p_plan and installment_number=p_number-1
      and status='statement_covered' and deleted_at is null for update;
  if prior_date is null then
    raise exception using errcode='PT409', message='Prior financed installment not confirmed';
  end if;

  insert into public.account_balance_entries(user_id,payment_method_id,entry_type,amount,effective_date,note,idempotency_key)
    values(u,plan.payment_method_id,'adjustment',case when p_billed then p_amount else -p_amount end,
      p_bank_date,'Statement-backed installment charge',key) returning id into entry_id;

  update public.installment_occurrences set
    status=case when p_billed then 'statement_covered' else 'planned' end,
    external_reference=link,statement_entry_id=case when p_billed then entry_id else statement_entry_id end
    where id=item.id and user_id=u;
  update public.installment_plans set
    current_installment=case when p_billed then p_number else p_number-1 end,
    current_occurrence_date=case when p_billed then item.due_date else prior_date end,
    version=version+1 where id=p_plan and user_id=u;
  return p_version+1;
exception when unique_violation then
  raise exception using errcode='PT409', message='Bank charge evidence already used';
end;
$fn$;

-- Reopen a balance-transfer schedule with one statement-covered period and one future period.
-- Nothing is posted to the transaction or balance ledger.
create function public.recover_final_installment(
  p_plan uuid, p_version integer, p_statement uuid, p_due date, p_recovered boolean
)
returns integer language plpgsql security invoker set search_path = ''
as $fn$
declare
  u uuid := auth.uid();
  plan public.installment_plans%rowtype;
  history public.installment_occurrences%rowtype;
  last_item public.installment_occurrences%rowtype;
  prior_date date;
  n integer;
  is_recovered boolean;
  evidence text;
begin
  if u is null then raise insufficient_privilege; end if;
  if p_plan is null or p_statement is null or p_due is null or p_recovered is null
    or p_version is null or p_version not between 1 and 2147483646 then
    raise exception using errcode='22023', message='Invalid final installment request';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended(u::text,136013)) then
    raise exception using errcode='PT409', message='Concurrent ledger change; retry';
  end if;
  select * into plan from public.installment_plans where id=p_plan and user_id=u and deleted_at is null
    and linked_fixed_commitment_id is not null and financed_purchase_id is null and status='active' for update;
  if not found then raise exception using errcode='PT404', message='Balance transfer plan not found'; end if;
  n := plan.total_installments-1;
  evidence := 'statement:'||p_statement||':'||p_due;
  select * into history from public.installment_occurrences where plan_id=p_plan and user_id=u
    and installment_number=n and deleted_at is null for update;
  select * into last_item from public.installment_occurrences where plan_id=p_plan and user_id=u
    and installment_number=n+1 and deleted_at is null for update;
  select due_date into prior_date from public.installment_occurrences where plan_id=p_plan and user_id=u
    and installment_number=n-1 and deleted_at is null and status in ('posted','settled') for update;
  if prior_date is null or history.id is null or last_item.id is null or last_item.status<>'planned'
    or last_item.external_reference is not null or p_due<=coalesce(last_item.prior_due_date,last_item.due_date)
    or (history.statement_entry_id is not null and history.statement_entry_id<>p_statement)
    or (history.external_reference is not null and history.external_reference<>evidence)
    or not exists (select 1 from public.fixed_commitments where id=plan.linked_fixed_commitment_id
      and user_id=u and not is_enabled and deleted_at is null)
    or not exists (select 1 from public.account_balance_entries where id=p_statement and user_id=u
      and payment_method_id=plan.payment_method_id and entry_type='adjustment'
      and amount>=history.amount and effective_date>=history.due_date and effective_date<p_due)
    or exists (select 1 from public.transactions where user_id=u and installment_group_id=p_plan
      and installment_number>=n and deleted_at is null)
    or exists (select 1 from public.installment_retirement_allocations where user_id=u and installment_group_id=p_plan) then
    raise exception using errcode='PT409', message='Final installment evidence or schedule conflicts';
  end if;

  is_recovered := plan.current_installment=n and history.status='statement_covered'
    and history.statement_entry_id=p_statement and last_item.due_date=p_due;
  if not is_recovered and not (plan.current_installment=n-1 and history.status='planned'
    and last_item.due_date=coalesce(last_item.prior_due_date,last_item.due_date)) then
    raise exception using errcode='PT409', message='Final installment state changed';
  end if;
  if plan.version=p_version+1 and is_recovered=p_recovered
    and history.statement_entry_id=p_statement and last_item.prior_due_date is not null then
    return plan.version;
  end if;
  if plan.version<>p_version or is_recovered=p_recovered then
    raise exception using errcode='PT409', message='Final installment version or action conflict';
  end if;
  update public.installment_occurrences set
    status=case when p_recovered then 'statement_covered' else 'planned' end,
    statement_entry_id=p_statement,external_reference=evidence
    where id=history.id and user_id=u;
  update public.installment_occurrences set
    prior_due_date=coalesce(prior_due_date,due_date),
    due_date=case when p_recovered then p_due else prior_due_date end where id=last_item.id and user_id=u;
  update public.installment_plans set
    current_installment=case when p_recovered then n else n-1 end,
    current_occurrence_date=case when p_recovered then history.due_date else prior_date end,
    version=version+1 where id=p_plan and user_id=u;
  return p_version+1;
end;
$fn$;

revoke all on function public.register_financed_installment(uuid,uuid,uuid,numeric,date,date,date,boolean,integer),
  public.reconcile_financed_installment_charge(uuid,integer,integer,numeric,date,text,boolean),
  public.recover_final_installment(uuid,integer,uuid,date,boolean) from public,anon,service_role;
grant execute on function public.register_financed_installment(uuid,uuid,uuid,numeric,date,date,date,boolean,integer),
  public.reconcile_financed_installment_charge(uuid,integer,integer,numeric,date,text,boolean),
  public.recover_final_installment(uuid,integer,uuid,date,boolean) to authenticated;

commit;
