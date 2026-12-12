import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const sql = readFileSync(
  "supabase/migrations/20261009120000_cw23_shared_expenses.sql",
  "utf8",
)
  .toLowerCase()
  .replace(/\s+/g, " ")
  .trim();

describe("shared expense migration", () => {
  it("models one owned original expense with owned member collection state", () => {
    expect(sql).toContain("create table public.shared_expenses");
    expect(sql).toContain("create table public.shared_expense_members");
    expect(sql).toContain("original_transaction_id");
    expect(sql).toContain("reimbursement_transaction_id");
    expect(sql).toContain("status text");
    expect(sql).toContain("status in ('pending', 'received')");
    expect(sql).toContain("amount > 0");
    expect(sql).toContain("scale(amount) <= 2");
  });

  it("creates the expense and initial received reimbursements atomically", () => {
    expect(sql).toContain("function public.create_shared_expense");
    expect(sql).toContain("function public.receive_shared_expense_member");
    expect(sql).toContain("insert into public.transactions");
    expect(sql).toContain("entry_kind");
    expect(sql).toContain("'reimbursement'");
    expect(sql).toContain("reimbursement total exceeds original expense");
  });

  it("replays equal idempotent requests and rejects changed payloads", () => {
    expect(sql).toContain("request_fingerprint");
    expect(sql).toContain("idempotency_key");
    expect(sql).toContain("replayed");
    expect(sql).toContain("conflict");
  });

  it("enforces owner scope, RLS, narrow grants, and soft deletion", () => {
    for (const table of [
      "shared_expenses",
      "shared_expense_members",
      "shared_expense_audit_events",
    ]) {
      expect(sql).toContain(
        `alter table public.${table} force row level security`,
      );
    }
    expect(sql).toContain("auth.uid()");
    expect(sql).toMatch(/from (?:public, )?anon/);
    expect(sql).toContain("to authenticated");
    expect(sql).toContain("shared expenses use soft deletion");
    expect(sql.match(/security definer/g)).toHaveLength(1);
    expect(sql).toContain(
      "function private.record_shared_expense_audit_event() returns trigger language plpgsql security definer set search_path = ''",
    );
    expect(sql).toContain(
      "revoke all on function private.record_shared_expense_audit_event() from public",
    );
    expect(sql).toContain("grant select on public.shared_expense_audit_events");
    expect(sql).not.toContain(
      "grant insert on public.shared_expense_audit_events",
    );
    expect(sql).not.toMatch(
      /delete from public\.(transactions|shared_expenses|shared_expense_members)/,
    );
  });
});
