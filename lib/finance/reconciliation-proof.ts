import "server-only";

import { createPrivateKey, randomUUID, sign } from "node:crypto";

export function signReconciliationPayload(
  payload: object,
  privateKey = process.env.CATWALLET_RECONCILIATION_SIGNING_KEY,
) {
  if (!privateKey) throw new Error("Reconciliation verifier is unavailable.");
  const key = createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error("Reconciliation verifier requires an Ed25519 key.");
  }
  const body = JSON.stringify(payload);
  return {
    body,
    signature: sign(null, Buffer.from(body, "utf8"), key).toString("hex"),
  };
}

export function signReconciliationProof(
  evidence: {
    userId: string;
    batchId: string;
    receiptId: string;
    action: "apply" | "undo" | "restore";
    receiptRevision: string;
    observedRevision: string;
    verificationKey: string;
    baseline: object;
    expected: object;
    actual: object;
  },
  privateKey = process.env.CATWALLET_RECONCILIATION_SIGNING_KEY,
) {
  const proof = signReconciliationPayload(
    {
      ...evidence,
      purpose: "catwallet.reconciliation.v1",
      proofId: randomUUID(),
      issuedAt: Math.floor(Date.now() / 1000),
    },
    privateKey,
  );
  return {
    p_proof: proof.body,
    p_signature: proof.signature,
  };
}
