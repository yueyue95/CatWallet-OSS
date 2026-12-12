-- Attach an already booked installment and post the following bank charge atomically.
-- The posted transaction is also the durable operation identity, including after undo.
begin;

create function public.progress_installment_pair(
  p_plan uuid, p_previous integer, p_base_version integer, p_version integer,
  p_existing uuid, p_existing_revision bigint, p_charge uuid,
  p_charge_date date, p_charge_amount numeric, p_action text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_owner uuid := auth.uid();
  v_plan public.installment_plans%rowtype;
  v_prior_date date;
  v_existing public.transactions%rowtype;
  v_charge public.transactions%rowtype;
  v_history public.installment_occurrences%rowtype;
  v_next public.installment_occurrences%rowtype;
  v_key text;
  v_target integer;
  v_replayed boolean;
  v_applied boolean;
  v_has_charge boolean;
begin
  if v_owner is null then raise insufficient_privilege; end if;
  if p_action is null or p_action not in ('apply', 'reverse', 'restore')
    or p_plan is null or p_previous is null or p_previous not between 1 and 117
    or p_base_version is null or p_version is null or p_version not between 1 and 2147483646
    or p_base_version < 1 or (p_action = 'apply' and p_version <> p_base_version)
    or (p_action <> 'apply' and p_version <= p_base_version)
    or p_existing is null or p_charge is null or p_existing = p_charge
    or p_existing_revision is null or p_existing_revision < 1
    or p_charge_date is null or p_charge_amount is null or p_charge_amount <= 0 then
    raise exception using errcode = '22023', message = 'Invalid installment progression request';
  end if;

  -- Use the ledger's existing transaction lock so charges and their dependents cannot race.
  if not pg_try_advisory_xact_lock(hashtextextended(v_owner::text, 136013)) then
    raise exception using errcode = 'PT409', message = 'Concurrent ledger change; retry';
  end if;

  select * into v_plan from public.installment_plans
  where id = p_plan and user_id = v_owner and deleted_at is null for update;
  if not found then raise exception using errcode = 'PT404', message = 'Installment plan not found'; end if;
  if v_plan.status <> 'active' or v_plan.linked_fixed_commitment_id is not null
    or p_previous + 2 >= v_plan.total_installments
    or not exists (
      select 1 from public.payment_methods
      where id = v_plan.payment_method_id and user_id = v_owner and type = 'credit' and deleted_at is null
    ) then
    raise exception using errcode = 'PT409', message = 'Installment plan is ineligible';
  end if;

  select due_date into v_prior_date from public.installment_occurrences
  where plan_id = p_plan and user_id = v_owner and installment_number = p_previous
    and deleted_at is null and status in ('posted', 'settled') for update;
  select * into v_history from public.installment_occurrences
  where plan_id = p_plan and user_id = v_owner and installment_number = p_previous + 1
    and deleted_at is null and external_reference is null for update;
  select * into v_next from public.installment_occurrences
  where plan_id = p_plan and user_id = v_owner and installment_number = p_previous + 2
    and deleted_at is null and external_reference is null for update;
  if v_prior_date is null or v_history.id is null or v_next.id is null
    or v_history.due_date <= v_prior_date or v_history.due_date >= v_next.due_date
    or v_next.due_date <> p_charge_date or v_next.amount <> p_charge_amount then
    raise exception using errcode = 'PT409', message = 'Installment schedule changed';
  end if;

  select * into v_existing from public.transactions
  where id = p_existing and user_id = v_owner and deleted_at is null for update;
  if not found or v_existing.kind <> 'expense' or v_existing.entry_kind <> 'purchase'
    or v_existing.amount <> v_history.amount or v_existing.date <> v_history.due_date
    or v_existing.category_id is distinct from v_plan.category_id
    or v_existing.payment_method_id is distinct from v_plan.payment_method_id
    or v_existing.fixed_commitment_id is not null or v_existing.related_invoice_id is not null
    or v_existing.related_transaction_id is not null or v_existing.transfer_id is not null
    or v_existing.installment_completed_at is not null or v_existing.advanced_at is not null then
    raise exception using errcode = 'PT409', message = 'Historical installment transaction is ineligible';
  end if;

  v_key := 'installment-progress:' || p_plan || ':' || p_previous || ':' || p_base_version || ':' || p_existing;
  select * into v_charge from public.transactions
  where id = p_charge and user_id = v_owner for update;
  v_has_charge := found;
  if v_has_charge and (
    v_charge.entry_idempotency_key is distinct from v_key
    or v_charge.kind <> 'expense' or v_charge.entry_kind <> 'purchase'
    or v_charge.amount <> p_charge_amount or v_charge.date <> p_charge_date
    or v_charge.category_id is distinct from v_plan.category_id
    or v_charge.payment_method_id is distinct from v_plan.payment_method_id
    or v_charge.fixed_commitment_id is not null or v_charge.related_invoice_id is not null
    or v_charge.related_transaction_id is not null or v_charge.transfer_id is not null
    or v_charge.installment_completed_at is not null or v_charge.advanced_at is not null
  ) then
    raise exception using errcode = 'PT409', message = 'Charge transaction is ineligible';
  end if;

  v_applied := v_plan.current_installment = p_previous + 2
    and v_plan.current_occurrence_date = p_charge_date
    and v_history.status = 'posted' and v_history.transaction_id is not distinct from p_existing
    and v_next.status = 'posted' and v_next.transaction_id is not distinct from p_charge
    and v_existing.installment_group_id is not distinct from p_plan
    and v_existing.installment_number is not distinct from p_previous + 1
    and v_charge.installment_group_id is not distinct from p_plan
    and v_charge.installment_number is not distinct from p_previous + 2
    and v_has_charge and v_charge.deleted_at is null;
  if not v_applied and not (
    v_plan.current_installment = p_previous and v_plan.current_occurrence_date = v_prior_date
    and v_history.status = 'planned' and v_next.status = 'planned'
    and v_existing.installment_group_id is null
    and (not v_has_charge or (v_charge.deleted_at is not null and v_charge.installment_group_id is null))
  ) then
    raise exception using errcode = 'PT409', message = 'Installment progression state changed';
  end if;

  v_target := case when p_action = 'reverse' then p_previous else p_previous + 2 end;
  v_replayed := v_plan.version = p_version + 1
    and v_existing.reconciliation_revision = p_existing_revision + 1
    and v_plan.current_installment = v_target and v_has_charge;
  if v_replayed then
    return jsonb_build_object('planId', p_plan, 'chargeId', p_charge, 'version', v_plan.version,
      'currentInstallment', v_target, 'remainingInstallments', v_plan.total_installments - v_target,
      'existingRevision', v_existing.reconciliation_revision, 'replayed', true);
  end if;

  if v_plan.version <> p_version or v_existing.reconciliation_revision <> p_existing_revision
    or (p_action = 'apply' and v_has_charge)
    or (p_action = 'restore' and (not v_has_charge or v_applied))
    or (p_action = 'reverse' and not v_applied) then
    raise exception using errcode = 'PT409', message = 'Installment version or action conflict';
  end if;

  if p_action <> 'reverse' and exists (
    select 1 from public.transactions
    where user_id = v_owner and payment_method_id = v_plan.payment_method_id
      and date = p_charge_date and amount = p_charge_amount and kind = 'expense'
      and entry_kind = 'purchase' and deleted_at is null and id <> p_charge
  ) then
    raise exception using errcode = 'PT409', message = 'A possible charge already exists; verify before posting';
  end if;

  if exists (
    select 1 from public.installment_retirement_allocations
    where user_id = v_owner and installment_group_id = p_plan
  ) or (p_action = 'reverse' and (
    exists (
      select 1 from public.transactions
      where user_id = v_owner and deleted_at is null
        and (related_transaction_id = p_charge or related_invoice_id =
          'credit-card-invoice:' || v_plan.payment_method_id || ':' || to_char(p_charge_date, 'YYYY-MM'))
    ) or exists (
      select 1 from public.reconciliation_links
      where user_id = v_owner and transaction_id = p_charge and removed_at is null
    )
  )) then
    raise exception using errcode = 'PT409', message = 'Installment has dependent ledger records';
  end if;

  if p_action = 'reverse' then
    -- Restore the old progress first so the occurrence trigger accepts the earlier link.
    update public.installment_plans
    set current_installment = p_previous, current_occurrence_date = v_prior_date, version = version + 1
    where id = p_plan and user_id = v_owner;

    update public.installment_occurrences set status = 'planned', transaction_id = null
    where id in (v_history.id, v_next.id) and user_id = v_owner;

    update public.transactions set
      installment_group_id = null, installment_number = null, installment_total = null,
      installment_amount = null, installment_amount_mode = null, installment_current_number = null,
      deleted_at = case when id = p_charge then clock_timestamp() else deleted_at end
    where id in (p_existing, p_charge) and user_id = v_owner;
  else
    if p_action = 'apply' then
      insert into public.transactions (
        id, user_id, date, description, amount, kind, entry_kind, category_id, payment_method_id,
        counts_toward_fun_money, entry_idempotency_key
      ) values (
        p_charge, v_owner, p_charge_date, v_plan.description, p_charge_amount, 'expense', 'purchase',
        v_plan.category_id, v_plan.payment_method_id, v_existing.counts_toward_fun_money, v_key
      );
    else
      -- The ordinary restore guard permits restoration while the charge is unlinked.
      update public.transactions set deleted_at = null where id = p_charge and user_id = v_owner;
    end if;

    update public.transactions set
      installment_group_id = p_plan,
      installment_number = case when id = p_existing then p_previous + 1 else p_previous + 2 end,
      installment_total = v_plan.total_installments, installment_amount = v_plan.entered_amount,
      installment_amount_mode = v_plan.amount_mode,
      installment_current_number = case when id = p_existing then p_previous + 1 else p_previous + 2 end
    where id in (p_existing, p_charge) and user_id = v_owner;

    update public.installment_occurrences set
      status = 'posted', transaction_id = case when id = v_history.id then p_existing else p_charge end
    where id in (v_history.id, v_next.id) and user_id = v_owner;

    update public.installment_plans
    set current_installment = v_target, current_occurrence_date = p_charge_date, version = version + 1
    where id = p_plan and user_id = v_owner;
  end if;

  return jsonb_build_object('planId', p_plan, 'chargeId', p_charge, 'version', p_version + 1,
    'currentInstallment', v_target, 'remainingInstallments', v_plan.total_installments - v_target,
    'existingRevision', p_existing_revision + 1, 'replayed', false);
exception
  when unique_violation then
    raise exception using errcode = 'PT409', message = 'Installment operation identity was already used';
end;
$fn$;

revoke all on function public.progress_installment_pair(
  uuid, integer, integer, integer, uuid, bigint, uuid, date, numeric, text
) from public, anon, service_role;
grant execute on function public.progress_installment_pair(
  uuid, integer, integer, integer, uuid, bigint, uuid, date, numeric, text
) to authenticated;

commit;
