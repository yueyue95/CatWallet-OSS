// @vitest-environment node

import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  signReconciliationPayload,
  signReconciliationProof,
} from "@/lib/finance/reconciliation-proof";

describe("reconciliation proof", () => {
  it("requires a configured Ed25519 private key", () => {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const wrongKey = privateKey
      .export({ format: "pem", type: "pkcs8" })
      .toString();
    expect(() => signReconciliationPayload({}, "")).toThrow("unavailable");
    expect(() => signReconciliationPayload({}, wrongKey)).toThrow("Ed25519");
  });

  it("binds an undo receipt to its revision and exact financial evidence", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    const now = Date.parse("2026-11-26T00:00:00Z");
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const evidence = {
      userId: "synthetic-user",
      batchId: "synthetic-batch",
      receiptId: "synthetic-undo-receipt",
      action: "undo" as const,
      receiptRevision: "receipt-revision",
      observedRevision: "observed-revision",
      verificationKey: "synthetic-idempotency-hash",
      baseline: { balanceCents: 10000 },
      expected: { balanceCents: 10000 },
      actual: { balanceCents: 10000 },
    };
    try {
      const proof = signReconciliationProof(evidence, pem);
      const signature = Buffer.from(proof.p_signature, "hex");
      expect(
        verify(null, Buffer.from(proof.p_proof), publicKey, signature),
      ).toBe(true);
      const payload = JSON.parse(proof.p_proof);
      expect(payload).toMatchObject({ ...evidence, issuedAt: now / 1000 });
      for (const replacement of [
        { action: "restore" },
        { observedRevision: "other-revision" },
        { actual: { balanceCents: 9999 } },
      ]) {
        const modified = Buffer.from(
          JSON.stringify({ ...payload, ...replacement }),
        );
        expect(verify(null, modified, publicKey, signature)).toBe(false);
      }
      const second = signReconciliationProof(evidence, pem);
      expect(JSON.parse(second.p_proof).proofId).not.toBe(payload.proofId);
    } finally {
      clock.mockRestore();
    }
  });
});
