import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import {
  decryptDescription,
  encryptDescription,
} from "@/lib/crypto/field-encryption";
import { matchReconciliationRows } from "@/lib/finance/reconciliation-match";
import {
  projectReconciliationFinancials,
  readReconciliationFinancials,
  reconciliationMonths,
  type FinancialSummary,
  type ReconciliationDelta,
} from "@/lib/finance/reconciliation-financials";
import { categoryBudgetToday } from "@/lib/finance/category-budgets";
import {
  signReconciliationPayload,
  signReconciliationProof,
} from "@/lib/finance/reconciliation-proof";
import type { AuthenticatedUserContext } from "@/lib/finance/transactions";
import { McpToolError } from "@/mcp/response";
import { resolveMcpTimeZone } from "@/mcp/timezone";

const sourceRow = z.strictObject({
  rowReference: z.string().trim().min(1).max(80),
  sourceId: z.string().trim().min(1).max(160).optional(),
  postedDate: z.iso.date(),
  description: z.string().trim().min(1).max(160),
  amountCents: z.number().int().min(1).max(999999999),
  kind: z.enum([
    "income",
    "expense",
    "saving",
    "refund",
    "reimbursement",
    "transfer",
    "card_repayment",
    "installment",
    "deletion",
    "unknown",
  ]),
});

export const reconciliationPreviewSchema = z.strictObject({
  accountId: z.uuid(),
  currency: z.literal("MYR"),
  periodStart: z.iso.date(),
  periodEnd: z.iso.date(),
  sourceNamespace: z.string().trim().min(1).max(80),
  sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  complete: z.boolean(),
  rows: z.array(sourceRow).min(1).max(100),
});

export const reconciliationBatchSchema = z.strictObject({ batchId: z.uuid() });
export const reconciliationWriteSchema = reconciliationBatchSchema.extend({
  idempotencyKey: z.string().trim().min(1).max(200),
});

function raiseReconciliationError(error: { code: string }) {
  if (
    error.code === "PT409" ||
    error.code === "40001" ||
    error.code === "23505"
  )
    throw new McpToolError(
      "CONFLICT",
      "对账状态已变化，请查看回执或重新预览后重试。",
    );
  if (error.code === "P0002")
    throw new McpToolError("NOT_FOUND", "未找到属于当前用户的批次或账户。");
  if (error.code === "22023")
    throw new McpToolError(
      "INVALID_INPUT",
      "输入无效，或幂等键已用于不同批次。",
    );
  throw new Error("Reconciliation request failed.");
}

function shiftDate(value: string, days: number) {
  const date = new Date(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function sourceKey(tuple: string[]) {
  return createHash("sha256").update(JSON.stringify(tuple)).digest("hex");
}

export async function stageReconciliation(
  input: z.infer<typeof reconciliationPreviewSchema>,
  context: AuthenticatedUserContext,
) {
  const { supabase, userId } = context;
  const rows = input.rows.map((row) => ({
    ...row,
    date: row.postedDate,
    stableIdentity: Boolean(row.sourceId),
    sourceKey: sourceKey(
      row.sourceId
        ? [input.sourceNamespace, "external", row.sourceId]
        : [
            input.sourceNamespace,
            "file",
            input.sourceFingerprint,
            row.rowReference,
          ],
    ),
  }));
  if (
    input.periodStart > input.periodEnd ||
    input.periodEnd > shiftDate(input.periodStart, 62) ||
    rows.some(
      (row) => row.date < input.periodStart || row.date > input.periodEnd,
    ) ||
    new Set(rows.map((row) => row.sourceKey)).size !== rows.length
  ) {
    throw new McpToolError(
      "INVALID_INPUT",
      "Reconciliation rows must have unique source keys within the statement period.",
    );
  }
  const snapshot = await supabase.rpc("capture_reconciliation_revision", {
    p_start: input.periodStart,
    p_end: input.periodEnd,
  });
  if (snapshot.error || typeof snapshot.data !== "string")
    throw new Error("Unable to read reconciliation revision.");
  const [ledger, links] = await Promise.all([
    supabase
      .from("transactions")
      .select(
        "id,reconciliation_revision,payment_method_id,date,amount,description,kind,entry_kind,deleted_at,related_transaction_id,related_invoice_id,transfer_id,installment_group_id,fixed_commitment_id,category_id",
      )
      .eq("user_id", userId)
      .gte("date", shiftDate(input.periodStart, -3))
      .lte("date", shiftDate(input.periodEnd, 3))
      .order("date")
      .order("id")
      .limit(501),
    supabase
      .from("reconciliation_links")
      .select("source_key,transaction_id")
      .eq("user_id", userId)
      .eq("account_id", input.accountId)
      .is("removed_at", null)
      .in(
        "source_key",
        rows.map((row) => row.sourceKey),
      ),
  ]);
  if (ledger.error || links.error)
    throw new Error("Unable to read reconciliation evidence.");
  const candidatesWithMappings = await Promise.all(
    Array.from({ length: Math.ceil(ledger.data.length / 80) }, (_, chunk) =>
      supabase
        .from("reconciliation_links")
        .select("transaction_id")
        .eq("user_id", userId)
        .is("removed_at", null)
        .in(
          "transaction_id",
          ledger.data.slice(chunk * 80, (chunk + 1) * 80).map((row) => row.id),
        ),
    ),
  );
  if (candidatesWithMappings.some((result) => result.error))
    throw new Error("Unable to read existing reconciliation targets.");
  const candidates = ledger.data.map((row) => ({
    id: row.id,
    date: row.date,
    amountCents: Math.round(Number(row.amount) * 100),
    description: decryptDescription(row.description) ?? "",
    revision: row.reconciliation_revision,
    kind: row.kind,
    sameAccount: row.payment_method_id === input.accountId,
    ordinary:
      row.entry_kind === "purchase" &&
      !row.deleted_at &&
      !row.related_transaction_id &&
      !row.related_invoice_id &&
      !row.transfer_id &&
      !row.installment_group_id &&
      !row.fixed_commitment_id,
  }));
  const decisions = matchReconciliationRows(rows, candidates, {
    complete: input.complete && ledger.data.length <= 500,
    links: new Map(
      links.data.map((row) => [row.source_key, row.transaction_id]),
    ),
    reservedTargets: new Set(
      candidatesWithMappings.flatMap((result) =>
        (result.data ?? []).map((row) => row.transaction_id),
      ),
    ),
  });
  const lines = rows.map((row, index) => {
    const decision = decisions[index];
    return {
      source_key: row.sourceKey,
      date: row.date,
      kind: row.kind,
      amount_cents: row.amountCents,
      action: decision.action,
      reason: decision.action === "exception" ? decision.reason : null,
      transaction_id: "targetId" in decision ? decision.targetId : null,
      expected_revision: "revision" in decision ? decision.revision : null,
      reuse_link: "reuseLink" in decision && decision.reuseLink === true,
      description_ciphertext:
        decision.action === "insert" || decision.action === "match"
          ? encryptDescription(row.description)
          : null,
    };
  });
  const deltas: ReconciliationDelta[] = [];
  for (const line of lines) {
    if (line.action !== "insert" && line.action !== "correct") continue;
    if (line.kind !== "income" && line.kind !== "expense")
      throw new Error("Reconciliation cannot project the transaction type.");
    const original = ledger.data.find((row) => row.id === line.transaction_id);
    if (line.action === "correct" && !original)
      throw new Error("Reconciliation target is unavailable.");
    const categoryId = original?.category_id ?? null;
    if (original)
      deltas.push({
        kind: line.kind,
        date: original.date,
        transactionId: original.id,
        categoryId,
        cents: -Math.round(Number(original.amount) * 100),
        count: -1,
      });
    deltas.push({
      kind: line.kind,
      date: line.date,
      categoryId,
      cents: line.amount_cents,
      count: 1,
    });
  }
  const today = categoryBudgetToday(resolveMcpTimeZone());
  if (
    deltas.some(
      (delta) =>
        delta.date > today ||
        delta.date > new Date().toISOString().slice(0, 10),
    )
  )
    throw new McpToolError("INVALID_INPUT", "未来日期不能用于对账写入。");
  const months = reconciliationMonths(input.periodStart, input.periodEnd);
  const financials = await readReconciliationFinancials(context, months, today);
  const plan = signReconciliationPayload({
    purpose: "catwallet.reconciliation.plan.v1",
    userId,
    accountId: input.accountId,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    sourceFingerprint: input.sourceFingerprint,
    revision: snapshot.data,
    lines,
    today,
    baseline: financials.summary,
    expected: await projectReconciliationFinancials(context, financials, {
      accountId: input.accountId,
      deltas,
      today,
    }),
  });
  const result = await supabase.rpc("stage_reconciliation", {
    p_account_id: input.accountId,
    p_period_start: input.periodStart,
    p_period_end: input.periodEnd,
    p_source_fingerprint: input.sourceFingerprint,
    p_ledger_fingerprint: snapshot.data,
    p_lines: lines,
    p_financial_plan: plan.body,
    p_financial_plan_signature: plan.signature,
  });
  if (result.error) raiseReconciliationError(result.error);
  return {
    batchId: result.data as string,
    rows: decisions.map((decision, index) => {
      const { rowReference, amountCents, postedDate, kind, description } =
        rows[index];
      const target =
        "targetId" in decision
          ? candidates.find((candidate) => candidate.id === decision.targetId)
          : undefined;
      return {
        rowReference,
        amountCents,
        postedDate,
        kind,
        description,
        before: target && {
          amountCents: target.amountCents,
          postedDate: target.date,
        },
        ...decision,
      };
    }),
  };
}

export async function getReconciliation(
  input: z.infer<typeof reconciliationBatchSchema>,
  context: AuthenticatedUserContext,
) {
  const { supabase, userId } = context;
  const [batch, lines, events] = await Promise.all([
    supabase
      .from("reconciliation_batches")
      .select("id,account_id,currency,period_start,period_end,status")
      .eq("user_id", userId)
      .eq("id", input.batchId)
      .maybeSingle(),
    supabase
      .from("reconciliation_lines")
      .select(
        "position,action,reason,transaction_id,proposed->date,proposed->amount_cents,proposed->kind",
      )
      .eq("user_id", userId)
      .eq("batch_id", input.batchId)
      .order("position"),
    supabase
      .from("reconciliation_events")
      .select("action,receipt,created_at")
      .eq("user_id", userId)
      .eq("batch_id", input.batchId)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);
  if (batch.error || lines.error || events.error)
    throw new Error("Unable to read reconciliation.");
  if (!batch.data) raiseReconciliationError({ code: "P0002" });
  return { batch: batch.data, lines: lines.data, events: events.data };
}

async function verifyFinancialReceipt(
  input: z.infer<typeof reconciliationWriteSchema>,
  context: AuthenticatedUserContext,
  verificationKey: string,
  writeKey?: string,
) {
  const { supabase, userId } = context;
  const [batch, latest] = await Promise.all([
    supabase
      .from("reconciliation_batches")
      .select("period_start,period_end,status,financial_plan")
      .eq("user_id", userId)
      .eq("id", input.batchId)
      .maybeSingle(),
    supabase
      .from("reconciliation_events")
      .select("id,action,key_hash,receipt")
      .eq("user_id", userId)
      .eq("batch_id", input.batchId)
      .in("action", ["apply", "undo", "restore"])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const pending = { batchId: input.batchId, status: "pending_verification" };
  if (batch.error || latest.error) return pending;
  if (!batch.data) raiseReconciliationError({ code: "P0002" });
  const record = latest.data;
  if (!record || (writeKey && record.key_hash !== writeKey)) return pending;
  if (writeKey && batch.data!.status !== "pending_verification")
    return {
      ...pending,
      status: batch.data!.status,
    };
  const previous = await supabase
    .from("reconciliation_events")
    .select("receipt")
    .eq("user_id", userId)
    .eq("batch_id", input.batchId)
    .eq("action", "verify")
    .eq("key_hash", verificationKey)
    .maybeSingle();
  if (previous.error) return pending;
  if (previous.data) {
    if (previous.data.receipt.receiptId !== record.id)
      throw new McpToolError("CONFLICT", "此核验请求属于较旧的回执。");
    return { ...pending, status: previous.data.receipt.status };
  }
  const plan = JSON.parse(batch.data!.financial_plan) as {
    today: string;
    baseline: FinancialSummary;
    expected: FinancialSummary;
  };
  const scope = {
    p_start: batch.data!.period_start,
    p_end: batch.data!.period_end,
  };
  let proof;
  try {
    const before = await supabase.rpc("capture_reconciliation_revision", scope);
    if (before.error || typeof before.data !== "string") return pending;
    const actual = await readReconciliationFinancials(
      context,
      reconciliationMonths(scope.p_start, scope.p_end),
      plan.today,
    );
    const after = await supabase.rpc("capture_reconciliation_revision", scope);
    if (after.error || before.data !== after.data) return pending;
    proof = signReconciliationProof({
      userId,
      batchId: input.batchId,
      receiptId: record.id,
      action: record.action,
      receiptRevision: record.receipt.ledgerFingerprint,
      observedRevision: after.data,
      verificationKey,
      baseline: plan.baseline,
      expected: record.action === "undo" ? plan.baseline : plan.expected,
      actual: actual.summary,
    });
  } catch {
    return pending;
  }
  const result = await supabase.rpc("verify_reconciliation", {
    p_batch_id: input.batchId,
    p_key_hash: verificationKey,
    ...proof,
  });
  if (result.error) {
    if (
      result.error.code === "42501" ||
      result.error.code === "PT409" ||
      result.error.code === "40001"
    )
      return pending;
    raiseReconciliationError(result.error);
  }
  return { batchId: input.batchId, status: result.data.status };
}

export async function changeReconciliation(
  action: "apply" | "undo" | "restore" | "verify",
  input: z.infer<typeof reconciliationWriteSchema>,
  context: AuthenticatedUserContext,
) {
  const request = {
    p_batch_id: input.batchId,
    p_key_hash: sourceKey([input.idempotencyKey]),
  };
  if (action === "verify")
    return verifyFinancialReceipt(input, context, request.p_key_hash);
  const result =
    action === "undo" || action === "restore"
      ? await context.supabase.rpc("reverse_reconciliation", {
          ...request,
          p_action: action,
        })
      : await context.supabase.rpc("apply_reconciliation", request);
  if (result.error) raiseReconciliationError(result.error);
  const verification = await verifyFinancialReceipt(
    input,
    context,
    sourceKey(["automatic_verification", action, input.idempotencyKey]),
    request.p_key_hash,
  );
  return { ...result.data, status: verification.status, verification };
}
