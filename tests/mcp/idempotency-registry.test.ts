import { expect, it, vi } from "vitest";
import {
  claimMcpIdempotency as claim,
  completeMcpIdempotency as complete,
  failMcpIdempotency as fail,
  recordMcpMutationAudit as audit,
  deriveMcpEntityId,
  requestFingerprint,
  sha256,
} from "@/mcp/idempotency";
const input = {
  idempotencyKey: "test-request",
  toolName: "set_category_budget",
  payloadHash: requestFingerprint({ amount: 420 }),
};
const key = {
  toolName: input.toolName,
  idempotencyKeyHash: sha256(input.idempotencyKey),
};
function fixture() {
  const q = {
    insert: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(),
    error: null as { code: string } | null,
  };
  const ctx = { userId: "synthetic", supabase: { from: () => q } } as never;
  return { ctx, q };
}
it("isolates entity identities and only completes pending writes", async () => {
  const { ctx, q } = fixture();
  const entityId = deriveMcpEntityId("a", input.toolName, input.idempotencyKey);
  expect(deriveMcpEntityId("b", input.toolName, input.idempotencyKey)).not.toBe(
    entityId,
  );
  q.maybeSingle.mockResolvedValue({ data: { id: "row" } });
  expect(await claim(ctx, input)).toEqual({
    entityId: null,
    replayed: false,
    idempotencyKeyHash: key.idempotencyKeyHash,
  });
  await complete(ctx, { ...key, entityId });
  expect(q.eq).toHaveBeenCalledWith("user_id", "synthetic");
  expect(q.eq).toHaveBeenCalledWith("status", "pending");
  expect(q.update).toHaveBeenCalledWith(
    expect.objectContaining({
      status: "succeeded",
      result_entity_id: entityId,
    }),
  );
  q.maybeSingle.mockResolvedValue({ data: null });
  await expect(complete(ctx, { ...key, entityId })).rejects.toMatchObject({
    code: "INTERNAL_ERROR",
  });
  await expect(claim(ctx, input)).rejects.toMatchObject({
    code: "INTERNAL_ERROR",
  });
  await fail(ctx, key);
  expect(q.update).toHaveBeenCalledWith(
    expect.objectContaining({ status: "failed" }),
  );
  q.error = { code: "denied" };
  await expect(fail(ctx, key)).rejects.toMatchObject({
    code: "INTERNAL_ERROR",
  });
});
it.each(["succeeded", "pending", "failed", "different", "missing", "denied"])(
  "handles duplicate key with %s result",
  async (status) => {
    const { ctx, q } = fixture();
    q.maybeSingle
      .mockResolvedValueOnce({ error: { code: "23505" } })
      .mockResolvedValueOnce({
        error: status === "denied",
        data:
          status === "missing"
            ? null
            : {
                status,
                payload_hash:
                  status === "different" ? "different" : input.payloadHash,
                result_entity_id: "existing",
              },
      });
    if (status === "succeeded")
      expect(await claim(ctx, input)).toMatchObject({
        replayed: true,
        entityId: "existing",
      });
    else
      await expect(claim(ctx, input)).rejects.toMatchObject({
        code: ["missing", "denied"].includes(status)
          ? "INTERNAL_ERROR"
          : "CONFLICT",
      });
  },
);
it("records hashed keys and tolerates only duplicate audit rows", async () => {
  const { ctx, q } = fixture();
  const req = {
    ...input,
    action: "set" as const,
    requestFingerprint: input.payloadHash,
    success: false,
  };
  await audit(ctx, req);
  expect(q.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      idempotency_key_hash: key.idempotencyKeyHash,
      error_code: "INTERNAL_ERROR",
    }),
  );
  expect(JSON.stringify(q.insert.mock.calls)).not.toContain(
    input.idempotencyKey,
  );
  q.error = { code: "23505" };
  await audit(ctx, { ...req, ...key, success: true, entityId: "updated" });
  q.error = { code: "42501" };
  await expect(
    audit(ctx, { ...req, errorCode: "CONFLICT" }),
  ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
});
