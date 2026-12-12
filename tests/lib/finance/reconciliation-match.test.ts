import { describe, expect, it } from "vitest";
import { matchReconciliationRows } from "@/lib/finance/reconciliation-match";

const row = {
  date: "2026-11-12",
  amountCents: 4500,
  description: "Synthetic Grocer",
  kind: "expense",
} as const;

const candidate = {
  ...row,
  id: "existing",
  revision: 1,
  sameAccount: true,
  ordinary: true,
};

describe("reconciliation matching", () => {
  it("leaves indistinguishable same-day purchases for review", () => {
    const result = matchReconciliationRows(
      [
        { ...row, sourceKey: "one" },
        { ...row, sourceKey: "two" },
      ],
      [candidate],
      { complete: true, links: new Map() },
    );
    expect(result.map((item) => item.reason)).toEqual([
      "possible_duplicate",
      "possible_duplicate",
    ]);
  });

  it("keeps an existing source mapping across overlapping files and checks revisions", () => {
    const result = matchReconciliationRows(
      [{ ...row, sourceKey: "stable", amountCents: 4200 }],
      [candidate],
      { complete: true, links: new Map([["stable", "existing"]]) },
    );
    expect(result).toEqual([
      expect.objectContaining({
        action: "correct",
        targetId: "existing",
        revision: 1,
      }),
    ]);
  });

  it("requires a source link for a first correction and leaves twin rows unresolved", () => {
    const changed = { ...row, sourceKey: "first", amountCents: 4100 };
    expect(
      matchReconciliationRows([changed], [candidate], {
        complete: true,
        links: new Map(),
      }),
    ).toEqual([{ action: "exception", reason: "field_differs" }]);

    const overlapping = { ...row, sourceKey: "overlap", stableIdentity: false };
    expect(
      matchReconciliationRows(
        [overlapping],
        [candidate, { ...candidate, id: "twin" }],
        {
          complete: true,
          links: new Map(),
          reservedTargets: new Set([candidate.id]),
        },
      ),
    ).toEqual([{ action: "exception", reason: "possible_duplicate" }]);
  });

  it("will not infer reimbursement, a missing row or a wrong-account correction", () => {
    expect(
      matchReconciliationRows(
        [{ ...row, sourceKey: "one", kind: "reimbursement" }],
        [],
        { complete: true, links: new Map() },
      )[0]?.reason,
    ).toBe("specialized");
    expect(
      matchReconciliationRows([{ ...row, sourceKey: "one" }], [], {
        complete: false,
        links: new Map(),
      })[0]?.reason,
    ).toBe("insufficient_evidence");
    expect(
      matchReconciliationRows(
        [{ ...row, sourceKey: "stable" }],
        [{ ...candidate, sameAccount: false }],
        { complete: true, links: new Map([["stable", "existing"]]) },
      )[0]?.reason,
    ).toBe("account_differs");
  });

  it("matches an exact, unique ordinary row and proposes an evidenced missing debit", () => {
    const result = matchReconciliationRows(
      [
        { ...row, sourceKey: "one" },
        {
          ...row,
          sourceKey: "two",
          description: "Synthetic Pharmacy",
          amountCents: 2600,
        },
      ],
      [candidate],
      { complete: true, links: new Map() },
    );
    expect(result.map((item) => item.action)).toEqual(["match", "insert"]);
  });

  it("rejects duplicates and missing evidence instead of proposing another write", () => {
    const noId = { ...row, sourceKey: "no-stable-id", stableIdentity: false };
    expect(
      matchReconciliationRows([noId], [], { complete: true, links: new Map() }),
    ).toEqual([{ action: "exception", reason: "insufficient_evidence" }]);
    const ambiguous = {
      ...row,
      sourceKey: "new",
      description: "Different memo",
    };
    expect(
      matchReconciliationRows([ambiguous], [candidate], {
        complete: true,
        links: new Map(),
      }),
    ).toEqual([{ action: "exception", reason: "possible_duplicate" }]);
    expect(
      matchReconciliationRows([noId, noId], [], {
        complete: true,
        links: new Map(),
      }),
    ).toEqual(
      Array(2).fill({ action: "exception", reason: "possible_duplicate" }),
    );
    expect(
      matchReconciliationRows([noId], [], {
        complete: true,
        links: new Map([[noId.sourceKey, "missing"]]),
      }),
    ).toEqual([{ action: "exception", reason: "insufficient_evidence" }]);
  });

  it("reuses the exact mapping for a statement without stable identifiers", () => {
    expect(
      matchReconciliationRows(
        [{ ...row, sourceKey: "overlap", stableIdentity: false }],
        [candidate],
        {
          complete: true,
          links: new Map(),
          reservedTargets: new Set([candidate.id]),
        },
      ),
    ).toEqual([
      { action: "match", targetId: candidate.id, revision: 1, reuseLink: true },
    ]);
  });
});
