"use client";

import type { Transaction } from "@/lib/data";
import { isRepaymentTransaction } from "@/lib/finance/transaction-semantics";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type DisplayTransaction = Pick<
  Transaction,
  "amount" | "type" | "entryKind" | "transferSide" | "notes"
>;

function getFlowLabel(transaction: DisplayTransaction) {
  switch (transaction.entryKind) {
    case "reimbursement":
      return "reimbursements.label";
    case "income_refund":
      return "ux.flowIncomeRefund";
    case "refund":
      return "ux.flowRefund";
    case "transfer":
      return "ux.flowTransfer";
    default:
      return isRepaymentTransaction(transaction)
        ? "ux.flowRepayment"
        : "common." + transaction.type;
  }
}

export function TransactionDisplayAmount({
  transaction,
}: {
  transaction: DisplayTransaction;
}) {
  const { t, formatCurrency } = useI18n();
  const incoming =
    transaction.entryKind === "transfer"
      ? transaction.transferSide === "in"
      : transaction.type === "income" ||
        transaction.entryKind === "refund" ||
        transaction.entryKind === "reimbursement";
  return (
    <span className="flex max-w-full shrink-0 flex-col items-end">
      <span
        className={cn(
          "font-semibold tabular-nums",
          incoming ? "text-income" : "text-expense",
        )}
      >
        {incoming ? "+" : "−"}
        {formatCurrency(Math.abs(transaction.amount))}
      </span>
      <span className="text-xs text-muted-foreground">
        {t(getFlowLabel(transaction))}
      </span>
    </span>
  );
}
