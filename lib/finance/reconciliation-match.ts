export type ReconciliationSourceRow = {
  sourceKey: string;
  date: string;
  amountCents: number;
  description: string;
  kind: string;
  stableIdentity?: boolean;
};

export type ReconciliationCandidate = Omit<
  ReconciliationSourceRow,
  "sourceKey"
> & {
  id: string;
  revision: number;
  sameAccount: boolean;
  ordinary: boolean;
};

type ExceptionReason =
  | "specialized"
  | "insufficient_evidence"
  | "possible_duplicate"
  | "account_differs"
  | "field_differs";

type Decision =
  | { action: "exception"; reason: ExceptionReason }
  | { action: "insert" }
  | {
      action: "match" | "correct";
      targetId: string;
      revision: number;
      reuseLink?: true;
    };

function normalizedDescription(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function closeDates(a: string, b: string) {
  return Math.abs(Date.parse(a) - Date.parse(b)) <= 3 * 86_400_000;
}

function isOrdinary(kind: string) {
  return kind === "expense" || kind === "income";
}

function isPlausible(
  row: ReconciliationSourceRow,
  candidate: ReconciliationCandidate,
) {
  return (
    row.kind === candidate.kind &&
    closeDates(row.date, candidate.date) &&
    normalizedDescription(row.description) ===
      normalizedDescription(candidate.description)
  );
}

function matchesFields(
  row: ReconciliationSourceRow,
  candidate: ReconciliationCandidate,
) {
  return (
    row.date === candidate.date && row.amountCents === candidate.amountCents
  );
}

function existingDecision(
  row: ReconciliationSourceRow,
  candidate: ReconciliationCandidate,
  linked: boolean,
): Decision {
  if (!candidate.ordinary)
    return { action: "exception", reason: "specialized" };
  if (!candidate.sameAccount)
    return { action: "exception", reason: "account_differs" };
  if (candidate.kind !== row.kind)
    return { action: "exception", reason: "field_differs" };
  const matches = matchesFields(row, candidate);
  if (!linked && (!matches || row.description !== candidate.description))
    return { action: "exception", reason: "field_differs" };
  return {
    action: matches ? "match" : "correct",
    targetId: candidate.id,
    revision: candidate.revision,
  };
}

function unmatchedSource(
  row: ReconciliationSourceRow,
  candidates: ReconciliationCandidate[],
): Decision {
  if (
    candidates.some(
      (candidate) =>
        candidate.kind === row.kind &&
        candidate.amountCents === row.amountCents &&
        closeDates(candidate.date, row.date),
    )
  )
    return { action: "exception", reason: "possible_duplicate" };
  if (row.stableIdentity === false)
    return { action: "exception", reason: "insufficient_evidence" };
  return { action: "insert" };
}

function matchUnlinkedSource(
  row: ReconciliationSourceRow,
  rows: ReconciliationSourceRow[],
  evidence: {
    candidates: ReconciliationCandidate[];
    reserved: ReadonlySet<string>;
  },
): Decision {
  const plausible = evidence.candidates.filter((candidate) =>
    isPlausible(row, candidate),
  );
  const [candidate] = plausible;
  if (!candidate) return unmatchedSource(row, evidence.candidates);
  const reserved = evidence.reserved.has(candidate.id);
  if (
    plausible.length > 1 ||
    (row.stableIdentity !== false && reserved) ||
    rows.some((other) => other !== row && isPlausible(other, candidate))
  ) {
    return { action: "exception", reason: "possible_duplicate" };
  }
  const decision = existingDecision(row, candidate, false);
  if (decision.action === "match" && row.stableIdentity === false && reserved)
    return { ...decision, reuseLink: true };
  return decision;
}

export function matchReconciliationRows(
  rows: ReconciliationSourceRow[],
  candidates: ReconciliationCandidate[],
  evidence: {
    complete: boolean;
    links: ReadonlyMap<string, string>;
    reservedTargets?: ReadonlySet<string>;
  },
): Decision[] {
  const reserved = new Set([
    ...evidence.links.values(),
    ...(evidence.reservedTargets ?? []),
  ]);
  const byId = new Map(
    candidates.map((candidate) => [candidate.id, candidate]),
  );
  const sourceCounts = new Map<string, number>();
  for (const row of rows) {
    sourceCounts.set(row.sourceKey, (sourceCounts.get(row.sourceKey) ?? 0) + 1);
  }
  return rows.map((row) => {
    if (sourceCounts.get(row.sourceKey) !== 1)
      return { action: "exception", reason: "possible_duplicate" };
    if (!isOrdinary(row.kind))
      return { action: "exception", reason: "specialized" };
    const linkedId = evidence.links.get(row.sourceKey);
    if (linkedId) {
      const linked = byId.get(linkedId);
      if (linked) return existingDecision(row, linked, true);
      return { action: "exception", reason: "insufficient_evidence" };
    }
    if (!evidence.complete)
      return { action: "exception", reason: "insufficient_evidence" };
    return matchUnlinkedSource(row, rows, { candidates, reserved });
  });
}
