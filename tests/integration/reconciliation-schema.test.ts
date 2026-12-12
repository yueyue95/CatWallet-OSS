// @vitest-environment node

import { generateKeyPairSync, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { isAbsolute } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encryptDescription } from "@/lib/crypto/field-encryption";
import {
  listAccountBalances,
  setAccountOpeningBalance,
} from "@/lib/finance/account-balances";
import {
  listCategoryBudgets,
  writeCategoryBudget,
} from "@/lib/finance/category-budgets";
import { getMonthlyReport } from "@/lib/finance/monthly-report";
import {
  changeReconciliation,
  getReconciliation,
  stageReconciliation,
} from "@/lib/finance/reconciliation";
import { createStaticMcpAuthProvider } from "@/mcp/auth/context";
import { createMcpServer } from "@/mcp/server";
import {
  signReconciliationPayload,
  signReconciliationProof,
} from "@/lib/finance/reconciliation-proof";

const enabled = process.env.CATWALLET_RUN_LOCAL_RECONCILIATION_TESTS === "1";
const dockerExecutable = process.env.CATWALLET_TEST_DOCKER_EXECUTABLE ?? "";
if (enabled && !isAbsolute(dockerExecutable)) {
  throw new Error(
    "Set CATWALLET_TEST_DOCKER_EXECUTABLE to the absolute Docker CLI path.",
  );
}
const sqlCommand = [
  "exec",
  "-i",
  "supabase_db_catwallet-oss",
  "psql",
  "-U",
  "postgres",
  "-d",
  "postgres",
  "-XqAt",
  "-v",
  "ON_ERROR_STOP=1",
];

function sql(statement: string) {
  return execFileSync(dockerExecutable, sqlCommand, {
    input: statement,
    encoding: "utf8",
    env: { ...process.env, CATWALLET_RECONCILIATION_SIGNING_KEY: undefined },
  }).trim();
}

function signedStage(
  userId: string,
  args: {
    p_account_id: string;
    p_period_start: string;
    p_period_end: string;
    p_source_fingerprint: string;
    p_ledger_fingerprint: string;
    p_lines: object[];
  },
) {
  const plan = signReconciliationPayload({
    purpose: "catwallet.reconciliation.plan.v1",
    userId,
    accountId: args.p_account_id,
    periodStart: args.p_period_start,
    periodEnd: args.p_period_end,
    sourceFingerprint: args.p_source_fingerprint,
    revision: args.p_ledger_fingerprint,
    lines: args.p_lines,
    baseline: {},
    expected: {},
  });
  return {
    ...args,
    p_financial_plan: plan.body,
    p_financial_plan_signature: plan.signature,
  };
}

async function signedVerification(
  client: ReturnType<typeof createClient>,
  userId: string,
  request: { p_batch_id: string; p_key_hash: string },
) {
  const batch = await client
    .from("reconciliation_batches")
    .select("period_start,period_end")
    .eq("id", request.p_batch_id)
    .single();
  const event = await client
    .from("reconciliation_events")
    .select("id,action,receipt")
    .eq("batch_id", request.p_batch_id)
    .in("action", ["apply", "undo", "restore"])
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .single();
  if (batch.error || event.error)
    throw new Error("Unable to prepare the local verification fixture.");
  const revision = await client.rpc("capture_reconciliation_revision", {
    p_start: batch.data.period_start,
    p_end: batch.data.period_end,
  });
  if (revision.error) throw revision.error;
  return {
    ...request,
    ...signReconciliationProof({
      userId,
      batchId: request.p_batch_id,
      receiptId: event.data.id,
      action: event.data.action,
      receiptRevision: event.data.receipt.ledgerFingerprint,
      observedRevision: revision.data,
      verificationKey: request.p_key_hash,
      baseline: {},
      expected: {},
      actual: {},
    }),
  };
}

describe.skipIf(!enabled)("local reconciliation schema", () => {
  let testPublicKey: string;
  beforeAll(() => {
    const key = generateKeyPairSync("ed25519");
    testPublicKey = key.publicKey
      .export({ format: "der", type: "spki" })
      .subarray(-32)
      .toString("hex");
    sql(
      `insert into private.reconciliation_verification_key (public_key) values (decode('${testPublicKey}','hex'));`,
    );
    process.env.CATWALLET_RECONCILIATION_SIGNING_KEY = key.privateKey
      .export({ format: "pem", type: "pkcs8" })
      .toString();
  });
  afterAll(() => {
    delete process.env.CATWALLET_RECONCILIATION_SIGNING_KEY;
    if (testPublicKey)
      sql(
        `delete from private.reconciliation_verification_key where public_key = decode('${testPublicKey}','hex');`,
      );
  });
  it("increments a transaction revision and protects reconciliation records from direct writes", async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
      throw new Error("Reconciliation integration requires loopback Supabase.");
    }
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
    };
    const admin = createClient(url, process.env.SUPABASE_SECRET_KEY!, options);
    const client = createClient(
      url,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      options,
    );
    const email = `cw13a-schema-${randomUUID()}@example.test`;
    const password = `Aa1!${randomUUID()}`;
    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (created.error) throw created.error;
    const user = created.data.user!;
    try {
      const login = await client.auth.signInWithPassword({ email, password });
      expect(login.error).toBeNull();
      const added = await client
        .from("transactions")
        .insert({
          date: "2026-11-22",
          description: "Synthetic CW-13A",
          amount: 10,
          kind: "expense",
        })
        .select("id,reconciliation_revision")
        .single();
      expect(added.error).toBeNull();
      expect(added.data?.reconciliation_revision).toBe(1);
      const id = added.data!.id;
      const edited = await client
        .from("transactions")
        .update({ amount: 11, reconciliation_revision: 1 })
        .eq("id", id)
        .select("reconciliation_revision")
        .single();
      expect(edited.error).toBeNull();
      expect(edited.data?.reconciliation_revision).toBe(2);
      for (const table of [
        "reconciliation_batches",
        "reconciliation_lines",
        "reconciliation_links",
        "reconciliation_events",
      ]) {
        const visible = await client.from(table).select("id").limit(1);
        expect(visible.error).toBeNull();
        expect(visible.data).toEqual([]);
        const denied = await client.from(table).insert({ user_id: user.id });
        expect(denied.error?.code).toBe("42501");
      }
    } finally {
      const removed = await admin.auth.admin.deleteUser(user.id);
      if (removed.error) throw removed.error;
      const rows = await admin
        .from("transactions")
        .select("id")
        .eq("user_id", user.id);
      expect(rows.error).toBeNull();
      expect(rows.data).toEqual([]);
    }
  });

  it("seals the preview under its authenticated owner without modifying ledger rows", async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
      throw new Error("Reconciliation integration requires loopback Supabase.");
    }
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
    };
    const admin = createClient(url, process.env.SUPABASE_SECRET_KEY!, options);
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
    const client = createClient(url, publishableKey, options);
    const otherClient = createClient(url, publishableKey, options);
    const anonymous = createClient(url, publishableKey, options);
    const userIds: string[] = [];
    try {
      for (const requester of [client, otherClient]) {
        const email = `cw13a-stage-${randomUUID()}@example.test`;
        const password = `Aa1!${randomUUID()}`;
        const created = await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
        });
        if (created.error) throw created.error;
        userIds.push(created.data.user!.id);
        expect(
          (await requester.auth.signInWithPassword({ email, password })).error,
        ).toBeNull();
      }
      const { data: account, error } = await client
        .from("payment_methods")
        .select("id")
        .eq("type", "bank")
        .is("deleted_at", null)
        .limit(1)
        .single();
      if (error) throw error;
      const context = { userId: userIds[0], supabase: client };
      await setAccountOpeningBalance({
        amount: 200,
        effectiveDate: "2026-11-01",
        paymentMethodId: account!.id,
        userContext: context,
      });
      const category = await client
        .from("categories")
        .select("id")
        .eq("group_type", "needs")
        .is("deleted_at", null)
        .limit(1)
        .single();
      expect(category.error).toBeNull();
      const budgetKey = { month: "2026-11", categoryId: category.data!.id };
      await writeCategoryBudget(context, budgetKey, 10000);
      const readBudgets = () =>
        listCategoryBudgets(context, "2026-11", "2026-11-30");
      const readUnaffectedReport = async () =>
        (await getMonthlyReport(context.userId, "2026-10", context)).core;
      const [originalBudgets, unaffectedReport] = await Promise.all([
        readBudgets(),
        readUnaffectedReport(),
      ]);
      expect(originalBudgets).toContainEqual(
        expect.objectContaining({
          categoryId: budgetKey.categoryId,
          budgetCents: 10000,
          grossCents: 0,
        }),
      );
      const originalBalances = await listAccountBalances(context, "2026-11-30");
      const originalReport = (
        await getMonthlyReport(context.userId, "2026-11", context)
      ).core;
      const ciphertext = encryptDescription("Synthetic recorded purchase");
      const input = {
        p_account_id: account!.id,
        p_period_start: "2026-11-01",
        p_period_end: "2026-11-30",
        p_source_fingerprint: "a".repeat(64),
        p_ledger_fingerprint: (
          await client.rpc("capture_reconciliation_revision", {
            p_start: "2026-11-01",
            p_end: "2026-11-30",
          })
        ).data,
        p_lines: [
          {
            source_key: "b".repeat(64),
            action: "insert",
            date: "2026-11-12",
            kind: "expense",
            amount_cents: 1200,
            description_ciphertext: ciphertext,
            ignored: "must not persist",
          },
        ],
      };
      const signed = signedStage(userIds[0], input);
      const staged = await client.rpc("stage_reconciliation", signed);
      expect(staged.error).toBeNull();
      expect(staged.data).toMatch(/^[a-f0-9-]{36}$/);
      expect(
        (await otherClient.rpc("stage_reconciliation", signed)).error?.code,
      ).toBe("P0002");
      expect(
        (await anonymous.rpc("stage_reconciliation", signed)).error?.code,
      ).toBe("42501");
      const { data: lines } = await client
        .from("reconciliation_lines")
        .select("proposed")
        .eq("batch_id", staged.data);
      expect(lines).toEqual([
        {
          proposed: {
            date: "2026-11-12",
            kind: "expense",
            amount_cents: 1200,
            description_ciphertext: ciphertext,
          },
        },
      ]);
      expect(
        (
          await otherClient
            .from("reconciliation_lines")
            .select("id")
            .eq("batch_id", staged.data)
        ).data,
      ).toEqual([]);
      expect(
        (
          await client
            .from("reconciliation_lines")
            .update({ action: "match" })
            .eq("batch_id", staged.data)
        ).error?.code,
      ).toBe("42501");
      expect((await client.from("transactions").select("id")).data).toEqual([]);
      const receipt = await getReconciliation(
        { batchId: staged.data },
        context,
      );
      expect(receipt.batch).toMatchObject({
        id: staged.data,
        status: "previewed",
      });
      expect(receipt.lines).toEqual([
        expect.objectContaining({ action: "insert", position: 1 }),
      ]);
      expect(receipt.lines?.[0]).not.toHaveProperty("description_ciphertext");
      const commit = { p_batch_id: staged.data, p_key_hash: "c".repeat(64) };
      if (url !== "http://127.0.0.1:56431") {
        throw new Error(
          "Fault injection requires the dedicated CW-13A test stack.",
        );
      }
      sql(`
        create function private.cw13a_test_reject_event() returns trigger language plpgsql as $$
        begin
          if new.key_hash = repeat('0',64) then raise exception 'synthetic audit failure'; end if;
          return new;
        end
        $$;
        create trigger cw13a_test_reject_event before insert on public.reconciliation_events
        for each row execute function private.cw13a_test_reject_event();
      `);
      try {
        sql(`
          begin;
          set local role authenticated;
          set local plan_cache_mode = force_generic_plan;
          set local request.jwt.claim.sub = '${userIds[0]}';
          do $test$
          begin
            perform public.apply_reconciliation('${staged.data}', repeat('0', 64));
            raise exception 'Expected audit failure';
          exception when raise_exception then
            if sqlerrm <> 'synthetic audit failure' then raise; end if;
          end
          $test$;
          rollback;
        `);
        await expect(
          getReconciliation({ batchId: staged.data }, context),
        ).resolves.toMatchObject({
          batch: { status: "previewed" },
          events: [],
        });
        expect((await client.from("transactions").select("id")).data).toEqual(
          [],
        );
        expect(
          (await client.from("reconciliation_links").select("id")).data,
        ).toEqual([]);
      } finally {
        sql(`drop trigger cw13a_test_reject_event on public.reconciliation_events;
          drop function private.cw13a_test_reject_event();`);
      }
      const locker = spawn(dockerExecutable, sqlCommand, {
        env: {
          ...process.env,
          CATWALLET_RECONCILIATION_SIGNING_KEY: undefined,
        },
      });
      const closed = once(locker, "exit");
      locker.stdin.write(`begin;
        select pg_advisory_xact_lock(hashtextextended('${userIds[0]}',136013));
        select 'locked';
      `);
      try {
        await expect
          .poll(() => locker.stdout.read()?.toString() ?? "", { timeout: 3000 })
          .toContain("locked");
        expect(
          (await client.rpc("apply_reconciliation", commit)).error?.code,
        ).toBe("PT409");
        const sameOwnerInsert = await client.from("transactions").insert({
          date: "2026-11-12",
          description: "Synthetic concurrent ordinary write",
          amount: 3,
          kind: "expense",
        });
        expect(sameOwnerInsert.error?.code).toBe("PT409");
        const otherInsert = await otherClient.from("transactions").insert({
          date: "2026-11-12",
          description: "Synthetic other owner",
          amount: 3,
          kind: "expense",
        });
        expect(otherInsert.error).toBeNull();
      } finally {
        locker.stdin.end("rollback;\n");
        await closed;
      }
      const applied = await client.rpc("apply_reconciliation", commit);
      expect(applied.error).toBeNull();
      expect(applied.data?.status).toBe("pending_verification");
      expect(applied.data?.expectedGrossFlows).toEqual({
        "2026-11:expense": [1, 1200],
      });
      expect((await client.rpc("apply_reconciliation", commit)).data).toEqual(
        applied.data,
      );
      expect(
        (await otherClient.rpc("apply_reconciliation", commit)).error?.code,
      ).toBe("P0002");
      const competing = await stageReconciliation(
        {
          accountId: account!.id,
          currency: "MYR",
          periodStart: input.p_period_start,
          periodEnd: input.p_period_end,
          sourceFingerprint: "a".repeat(64),
          sourceNamespace: "Synthetic bank",
          complete: true,
          rows: [
            {
              rowReference: "1",
              sourceId: "new-bank-entry",
              postedDate: "2026-11-13",
              kind: "expense",
              amountCents: 4300,
              description: "Synthetic separate purchase",
            },
          ],
        },
        context,
      );
      expect(competing.rows).toEqual([
        expect.objectContaining({ action: "insert" }),
      ]);
      const alternative = await client
        .from("payment_methods")
        .select("id")
        .neq("id", account!.id)
        .is("deleted_at", null)
        .limit(1)
        .single();
      expect(alternative.error).toBeNull();
      const blocked = await client.rpc(
        "stage_reconciliation",
        signedStage(userIds[0], {
          ...input,
          p_account_id: alternative.data!.id,
          p_ledger_fingerprint: (
            await client.rpc("capture_reconciliation_revision", {
              p_start: input.p_period_start,
              p_end: input.p_period_end,
            })
          ).data,
          p_lines: [
            {
              ...input.p_lines[0],
              amount_cents: 1600,
              description_ciphertext: encryptDescription(
                "Synthetic alternative expense",
              ),
            },
          ],
        }),
      );
      expect(blocked.error).toBeNull();
      expect(
        (
          await client.rpc("apply_reconciliation", {
            p_batch_id: blocked.data,
            p_key_hash: "4".repeat(64),
          })
        ).error,
      ).toMatchObject({
        code: "PT409",
        message: "A previous reconciliation batch still needs verification",
      });

      const otherAccount = await otherClient
        .from("payment_methods")
        .select("id")
        .eq("type", "bank")
        .limit(1)
        .single();
      expect(otherAccount.error).toBeNull();
      const otherBatch = await otherClient.rpc(
        "stage_reconciliation",
        signedStage(userIds[1], {
          ...input,
          p_account_id: otherAccount.data!.id,
          p_ledger_fingerprint: (
            await otherClient.rpc("capture_reconciliation_revision", {
              p_start: input.p_period_start,
              p_end: input.p_period_end,
            })
          ).data,
        }),
      );
      expect(otherBatch.error).toBeNull();
      expect(
        (
          await otherClient.rpc("apply_reconciliation", {
            p_batch_id: otherBatch.data,
            p_key_hash: "4".repeat(64),
          })
        ).data,
      ).toMatchObject({ status: "pending_verification" });
      expect(
        (
          await client.rpc("apply_reconciliation", {
            ...commit,
            p_batch_id: competing.batchId,
          })
        ).error?.code,
      ).toBe("22023");
      const backdatedInsert = await client
        .from("transactions")
        .insert({
          date: "2026-11-15",
          description: "Synthetic ordinary inserted after preview",
          amount: 21,
          kind: "expense",
        })
        .select("id")
        .single();
      expect(backdatedInsert.error).toBeNull();
      await expect(
        changeReconciliation(
          "apply",
          { batchId: competing.batchId, idempotencyKey: randomUUID() },
          context,
        ),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      // Remove the exact synthetic fault-injection row before testing the
      // original receipt against its unmodified ledger.
      const insertedId = backdatedInsert.data!.id;
      expect(
        sql(
          `delete from public.transactions where id = '${insertedId}' and user_id = '${userIds[0]}';`,
        ),
      ).toBe("");
      expect((await client.from("transactions").select("amount")).data).toEqual(
        [{ amount: 12 }],
      );
      const verification = await signedVerification(client, userIds[0], {
        ...commit,
        p_key_hash: "d".repeat(64),
      });
      const direct = await client.rpc("verify_reconciliation", {
        ...verification,
        p_signature: null,
      });
      expect(direct.error?.code).toBe("42501");
      const expired = JSON.parse(verification.p_proof);
      expired.issuedAt -= 121;
      const expiredSignature = signReconciliationPayload(expired);
      expect(
        (
          await client.rpc("verify_reconciliation", {
            ...verification,
            p_proof: expiredSignature.body,
            p_signature: expiredSignature.signature,
          })
        ).error?.code,
      ).toBe("PT409");
      const tampered = JSON.parse(verification.p_proof);
      tampered.actual = { grossCents: 123456 };
      expect(
        (
          await client.rpc("verify_reconciliation", {
            ...verification,
            p_proof: JSON.stringify(tampered),
          })
        ).error?.code,
      ).toBe("42501");
      expect(
        (
          await client
            .from("reconciliation_batches")
            .update({ status: "verified" })
            .eq("id", staged.data)
        ).error?.code,
      ).toBe("42501");
      expect(
        (
          await otherClient.rpc("verify_reconciliation", {
            ...verification,
            p_batch_id: otherBatch.data,
          })
        ).error?.code,
      ).toBe("PT409");
      const alternativePublicKey = generateKeyPairSync("ed25519")
        .publicKey.export({ format: "der", type: "spki" })
        .subarray(-32)
        .toString("hex");
      sql("delete from private.reconciliation_verification_key;");
      try {
        expect(
          (await client.rpc("verify_reconciliation", verification)).error?.code,
        ).toBe("42501");
        sql(`insert into private.reconciliation_verification_key (public_key)
          values (decode('${alternativePublicKey}','hex'));`);
        expect(
          (await client.rpc("verify_reconciliation", verification)).error?.code,
        ).toBe("42501");
      } finally {
        sql(`insert into private.reconciliation_verification_key (public_key)
          values (decode('${testPublicKey}','hex')) on conflict (singleton)
          do update set public_key = excluded.public_key;`);
      }
      sql(`revoke execute on function public.capture_reconciliation_revision(date,date)
        from catwallet_reconciliation_writer;`);
      try {
        expect(
          (await client.rpc("verify_reconciliation", verification)).error?.code,
        ).toBe("42501");
        await expect(
          getReconciliation({ batchId: staged.data }, context),
        ).resolves.toMatchObject({
          batch: { status: "pending_verification" },
        });
      } finally {
        sql(`grant execute on function public.capture_reconciliation_revision(date,date)
          to catwallet_reconciliation_writer;`);
      }
      const verified = await client.rpc("verify_reconciliation", verification);
      expect(verified.error).toBeNull();
      expect(verified.data?.status).toBe("verified");
      await expect(
        client.rpc("verify_reconciliation", verification),
      ).resolves.toMatchObject({
        data: null,
        error: { code: "PT409" },
        status: 409,
      });
      const updatedBalances = await listAccountBalances(context, "2026-11-30");
      expect(updatedBalances).toEqual(
        originalBalances.map((balance) =>
          balance.id === account!.id
            ? { ...balance, currentBalance: 188, currentBalanceCents: 18800 }
            : balance,
        ),
      );
      const updatedReport = (
        await getMonthlyReport(context.userId, "2026-11", context)
      ).core;
      expect(updatedReport).toEqual({
        ...originalReport,
        grossExpenses: originalReport.grossExpenses + 12,
        actualExpenses: originalReport.actualExpenses + 12,
        netBalance: originalReport.netBalance - 12,
        safeToSpend: originalReport.safeToSpend - 12,
      });
      await expect(readBudgets()).resolves.toEqual(originalBudgets);
      await expect(readUnaffectedReport()).resolves.toEqual(unaffectedReport);
      const undo = await client.rpc("reverse_reconciliation", {
        ...commit,
        p_key_hash: "e".repeat(64),
        p_action: "undo",
      });
      expect(undo.error).toBeNull();
      expect(undo.data?.status).toBe("pending_verification");
      expect(
        (await client.rpc("verify_reconciliation", verification)).error?.code,
      ).toBe("PT409");
      await expect(listAccountBalances(context, "2026-11-30")).resolves.toEqual(
        originalBalances,
      );
      await expect(
        getMonthlyReport(context.userId, "2026-11", context),
      ).resolves.toMatchObject({ core: originalReport });
      await expect(readBudgets()).resolves.toEqual(originalBudgets);
      await expect(readUnaffectedReport()).resolves.toEqual(unaffectedReport);
      expect(
        (await client.from("transactions").select("id").is("deleted_at", null))
          .data,
      ).toEqual([]);
      expect(
        (
          await client.rpc(
            "verify_reconciliation",
            await signedVerification(client, userIds[0], {
              ...commit,
              p_key_hash: "5".repeat(64),
            }),
          )
        ).data,
      ).toMatchObject({ status: "undone" });
      const restore = await client.rpc("reverse_reconciliation", {
        ...commit,
        p_key_hash: "f".repeat(64),
        p_action: "restore",
      });
      expect(restore.error).toBeNull();
      expect(restore.data?.status).toBe("pending_verification");
      expect(
        (await client.rpc("verify_reconciliation", verification)).error?.code,
      ).toBe("PT409");
      await expect(listAccountBalances(context, "2026-11-30")).resolves.toEqual(
        updatedBalances,
      );
      await expect(
        getMonthlyReport(context.userId, "2026-11", context),
      ).resolves.toMatchObject({ core: updatedReport });
      await expect(readBudgets()).resolves.toEqual(originalBudgets);
      await expect(readUnaffectedReport()).resolves.toEqual(unaffectedReport);
      await expect(
        getReconciliation({ batchId: staged.data }, context),
      ).resolves.toMatchObject({
        batch: { status: "pending_verification" },
        events: expect.arrayContaining([
          expect.objectContaining({ action: "restore" }),
        ]),
      });
      const active = await client
        .from("transactions")
        .select("id")
        .is("deleted_at", null)
        .single();
      expect(active.error).toBeNull();
      const staleProof = await signedVerification(client, userIds[0], {
        ...commit,
        p_key_hash: "6".repeat(64),
      });
      expect(
        (
          await client
            .from("transactions")
            .update({ amount: 13 })
            .eq("id", active.data!.id)
        ).error,
      ).toBeNull();
      expect(
        (await client.rpc("verify_reconciliation", staleProof)).error?.code,
      ).toBe("PT409");
      const mismatch = await client.rpc(
        "verify_reconciliation",
        await signedVerification(client, userIds[0], {
          ...commit,
          p_key_hash: "1".repeat(64),
        }),
      );
      expect(mismatch.error).toBeNull();
      expect(mismatch.data?.status).toBe("mismatch");
      await expect(
        changeReconciliation(
          "apply",
          { batchId: competing.batchId, idempotencyKey: randomUUID() },
          context,
        ),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(
        (
          await client.rpc("reverse_reconciliation", {
            ...commit,
            p_key_hash: "2".repeat(64),
            p_action: "undo",
          })
        ).error?.code,
      ).toBe("PT409");
    } finally {
      for (const id of userIds) {
        const result = await admin.auth.admin.deleteUser(id);
        if (result.error) throw result.error;
      }
      if (url === "http://127.0.0.1:56431") {
        const owners = userIds.map((id) => `'${id}'::uuid`).join(", ");
        expect(
          sql(`select (select count(*) from auth.users where id in (${owners})),
          (select count(*) from public.reconciliation_batches where user_id in (${owners})),
          (select count(*) from public.reconciliation_lines where user_id in (${owners})),
          (select count(*) from public.reconciliation_links where user_id in (${owners})),
          (select count(*) from public.reconciliation_events where user_id in (${owners})),
          (select count(*) from public.transactions where user_id in (${owners}));`),
        ).toBe("0|0|0|0|0|0");
      }
    }
  }, 15000);

  it("corrects an already-mapped ordinary row once across months", async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    if (url !== "http://127.0.0.1:56431")
      throw new Error("Expected dedicated local test stack.");
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
    };
    const admin = createClient(url, process.env.SUPABASE_SECRET_KEY!, options);
    let failAfterApply = false;
    let failBalanceRead = false;
    const client = createClient(
      url,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        ...options,
        global: {
          fetch: async (input, init) => {
            const path = new URL(input instanceof Request ? input.url : input)
              .pathname;
            if (failBalanceRead && path.endsWith("/account_balance_entries")) {
              throw new Error("Synthetic temporary financial read failure");
            }
            const response = await fetch(input, init);
            if (
              failAfterApply &&
              response.ok &&
              path.endsWith("/apply_reconciliation")
            ) {
              failAfterApply = false;
              failBalanceRead = true;
            }
            return response;
          },
        },
      },
    );
    const email = `cw13a-correction-${randomUUID()}@example.test`;
    const password = `Aa1!${randomUUID()}`;
    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (created.error) throw created.error;
    const userId = created.data.user!.id;
    const context = { userId, supabase: client };
    const server = createMcpServer({
      auth: createStaticMcpAuthProvider(context),
    });
    const mcp = new Client({ name: "cw13a-local-test", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    async function call(name: string, args: Record<string, unknown>) {
      const response = (await mcp.callTool({ name, arguments: args }))
        .structuredContent;
      expect(response).toMatchObject({ ok: true });
      return response?.data as {
        batchId: string;
        rows?: object[];
        expectedGrossFlows?: object;
        status?: string;
      };
    }
    const actionInput = (batchId: string) => ({
      batchId,
      idempotencyKey: randomUUID(),
    });
    try {
      expect(
        (await client.auth.signInWithPassword({ email, password })).error,
      ).toBeNull();
      await server.connect(serverTransport);
      await mcp.connect(clientTransport);
      const { data: account, error } = await client
        .from("payment_methods")
        .select("id")
        .eq("type", "bank")
        .limit(1)
        .single();
      if (error) throw error;
      const input = {
        accountId: account!.id,
        currency: "MYR" as const,
        sourceNamespace: "Synthetic bank",
        sourceFingerprint: "3".repeat(64),
        periodStart: "2026-10-28",
        periodEnd: "2026-11-15",
        complete: true,
      };
      await setAccountOpeningBalance({
        amount: 200,
        effectiveDate: "2026-10-01",
        paymentMethodId: account!.id,
        userContext: context,
      });
      const card = await client
        .from("payment_methods")
        .select("id")
        .eq("type", "credit")
        .limit(1)
        .single();
      expect(card.error).toBeNull();
      const cardBatch = await call("preview_reconciliation", {
        ...input,
        accountId: card.data!.id,
        sourceFingerprint: "7".repeat(64),
        rows: [
          {
            rowReference: "1",
            sourceId: "synthetic-card-purchase",
            postedDate: "2026-11-04",
            description: "Synthetic card purchase",
            amountCents: 7500,
            kind: "expense",
          },
        ],
      });
      expect(
        await call("apply_reconciliation", actionInput(cardBatch.batchId)),
      ).toMatchObject({ status: "verified" });
      expect(
        (await listAccountBalances(context)).find(
          (item) => item.id === card.data!.id,
        )?.currentLiabilityCents,
      ).toBe(7500);
      const original = {
        rowReference: "1",
        sourceId: "bank-1",
        postedDate: "2026-10-31",
        description: "Synthetic stable expense",
        amountCents: 1010,
        kind: "expense" as const,
      };
      const first = await call("preview_reconciliation", {
        ...input,
        rows: [original],
      });
      expect(first.rows).toEqual([
        expect.objectContaining({ action: "insert" }),
      ]);
      const request = actionInput(first.batchId);
      failAfterApply = true;
      expect(await call("apply_reconciliation", request)).toMatchObject({
        status: "pending_verification",
      });
      failBalanceRead = false;
      expect(
        (
          await client
            .from("transactions")
            .select("id")
            .eq("payment_method_id", account!.id)
        ).data,
      ).toHaveLength(1);
      expect(
        await call("verify_reconciliation", actionInput(first.batchId)),
      ).toMatchObject({ status: "verified" });
      const receipt = await call("apply_reconciliation", request);
      expect(receipt.status).toBe("verified");
      expect(await call("apply_reconciliation", request)).toEqual(receipt);
      expect(receipt.expectedGrossFlows).toEqual({
        "2026-10:expense": [1, 1010],
      });
      expect(
        (await listAccountBalances(context)).find(
          (item) => item.id === account!.id,
        )?.currentBalanceCents,
      ).toBe(18990);
      await call("verify_reconciliation", actionInput(first.batchId));
      for (const fingerprint of ["5", "6"]) {
        const overlap = await call("preview_reconciliation", {
          ...input,
          sourceFingerprint: fingerprint.repeat(64),
          rows: [{ ...original, sourceId: undefined }],
        });
        expect(overlap.rows).toEqual([
          expect.objectContaining({ action: "match", reuseLink: true }),
        ]);
        await call("apply_reconciliation", actionInput(overlap.batchId));
        expect(
          await call("verify_reconciliation", actionInput(overlap.batchId)),
        ).toMatchObject({ status: "verified" });
      }
      const mappedRows = await client
        .from("reconciliation_links")
        .select("id")
        .eq("account_id", account!.id)
        .is("removed_at", null);
      expect(mappedRows.data).toHaveLength(1);
      const bankRows = await client
        .from("transactions")
        .select("id")
        .eq("payment_method_id", account!.id)
        .is("deleted_at", null);
      expect(bankRows.data).toHaveLength(1);
      const category = await client
        .from("categories")
        .select("id")
        .eq("group_type", "needs")
        .limit(1)
        .single();
      expect(category.error).toBeNull();
      expect(
        (
          await client
            .from("transactions")
            .update({ category_id: category.data!.id })
            .eq("id", bankRows.data![0].id)
        ).error,
      ).toBeNull();
      await writeCategoryBudget(
        context,
        { month: "2026-11", categoryId: category.data!.id },
        10000,
      );
      const corrected = await call("preview_reconciliation", {
        ...input,
        sourceFingerprint: "4".repeat(64),
        rows: [{ ...original, amountCents: 1220, postedDate: "2026-11-01" }],
      });
      expect(corrected.rows).toEqual([
        expect.objectContaining({ action: "correct" }),
      ]);
      const correction = await call(
        "apply_reconciliation",
        actionInput(corrected.batchId),
      );
      expect(correction.status).toBe("verified");
      expect(correction.expectedGrossFlows).toEqual({
        "2026-11:expense": [1, 1220],
      });
      const reports = await Promise.all(
        ["2026-10", "2026-11"].map((month) =>
          getMonthlyReport(userId, month, context),
        ),
      );
      expect(reports.map((report) => report.core.actualExpenses)).toEqual([
        0, 87.2,
      ]);
      const monthBudget = () =>
        listCategoryBudgets(context, "2026-11", "2026-11-30");
      await expect(monthBudget()).resolves.toContainEqual(
        expect.objectContaining({
          categoryId: category.data!.id,
          budgetCents: 10000,
          grossCents: 1220,
        }),
      );
      await call("verify_reconciliation", actionInput(corrected.batchId));
      expect(
        await call("undo_reconciliation", actionInput(corrected.batchId)),
      ).toMatchObject({ status: "undone" });
      expect(
        await call("verify_reconciliation", actionInput(corrected.batchId)),
      ).toMatchObject({ status: "undone" });
      const rows = await client
        .from("transactions")
        .select("amount,date")
        .eq("payment_method_id", account!.id)
        .is("deleted_at", null);
      expect(rows.data).toEqual([{ amount: 10.1, date: "2026-10-31" }]);
      await expect(monthBudget()).resolves.toContainEqual(
        expect.objectContaining({
          categoryId: category.data!.id,
          grossCents: 0,
        }),
      );
      expect(
        await call("restore_reconciliation", actionInput(corrected.batchId)),
      ).toMatchObject({ status: "verified" });
      await call("verify_reconciliation", actionInput(corrected.batchId));
      await writeCategoryBudget(
        context,
        { month: "2026-11", categoryId: category.data!.id },
        20000,
      );
      expect(
        await call("verify_reconciliation", actionInput(corrected.batchId)),
      ).toMatchObject({ status: "mismatch" });
      const next = await call("preview_reconciliation", {
        ...input,
        sourceFingerprint: "8".repeat(64),
        rows: [
          {
            ...original,
            sourceId: "separate-after-mismatch",
            amountCents: 5566,
            description: "Synthetic next statement item",
          },
        ],
      });
      const blockedResult = await mcp.callTool({
        name: "apply_reconciliation",
        arguments: actionInput(next.batchId),
      });
      expect(blockedResult.structuredContent).toMatchObject({
        ok: false,
        error: { code: "CONFLICT" },
      });
      expect(
        await call("verify_reconciliation", actionInput(corrected.batchId)),
      ).toMatchObject({ status: "mismatch" });
    } finally {
      await mcp.close();
      await server.close();
      const removed = await admin.auth.admin.deleteUser(userId);
      if (removed.error) throw removed.error;
      expect(
        sql(`select count(*) from auth.users where id = '${userId}';`),
      ).toBe("0");
    }
  }, 15000);
});
