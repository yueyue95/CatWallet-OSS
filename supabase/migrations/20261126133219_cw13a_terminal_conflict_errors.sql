begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- PostgREST retries serialization failures. These explicit CW-13A business
-- conflicts need a terminal HTTP 409 while real serialization errors keep
-- PostgreSQL's retry behavior. Replacing the definitions preserves their ACLs,
-- fixed search paths, owners and existing validation expressions.
do $migration$
declare
  target record;
  definition text;
  occurrences integer;
  previous_code constant text := 'errcode = ''40001''';
  conflict_code constant text := 'errcode = ''PT409''';
begin
  for target in
    select * from (values
      ('private.lock_reconciliation()'::regprocedure, 1),
      ('public.stage_reconciliation(uuid,date,date,text,text,jsonb,text,text)'::regprocedure, 2),
      ('private.guard_reconciliation_revision()'::regprocedure, 1),
      ('private.assert_reconciliation_ordinary(public.transactions)'::regprocedure, 1),
      ('public.apply_reconciliation(uuid,text)'::regprocedure, 9),
      ('public.reverse_reconciliation(uuid,text,text)'::regprocedure, 10),
      ('public.verify_reconciliation(uuid,text,text,text)'::regprocedure, 5)
    ) as functions(signature, expected)
  loop
    definition := pg_get_functiondef(target.signature);
    occurrences := (length(definition) - length(replace(definition, previous_code, ''))) /
      length(previous_code);
    if occurrences <> target.expected then
      raise exception 'Unexpected reconciliation conflict definition for %', target.signature;
    end if;
    execute replace(definition, previous_code, conflict_code);
  end loop;
end;
$migration$;

commit;
