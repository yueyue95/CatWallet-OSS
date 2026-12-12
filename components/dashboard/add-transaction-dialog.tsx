"use client";

import { useEffect, useState } from "react";
import {
  ArrowRightLeft,
  HandCoins,
  PiggyBank,
  Receipt,
  Users,
  WalletCards,
} from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogFormBody,
  DialogTitle,
} from "@/components/ui/dialog";
import { TransactionForm, type TransactionFormData } from "./transaction-form";
import type {
  CreateCategoryInput,
  CreatePaymentMethodInput,
  TransactionFormCategory,
  TransactionFormPaymentMethod,
} from "@/lib/finance/transactions";
import { useI18n } from "@/lib/i18n";
import type { CreateTransactionResult } from "@/lib/finance/transaction-result";
import { Button } from "@/components/ui/button";

export type EntryMode = "expense" | "income" | "saving";
export type LinkedEntryMode = "transfer" | "reimbursement" | "shared";
export type EntryChoice = EntryMode | LinkedEntryMode;

const entryChoices = [
  { mode: "expense", label: "entry.expense", icon: Receipt },
  { mode: "income", label: "entry.income", icon: WalletCards },
  { mode: "saving", label: "entry.saving", icon: PiggyBank },
  { mode: "transfer", label: "entry.transfer", icon: ArrowRightLeft },
  { mode: "reimbursement", label: "entry.reimbursement", icon: HandCoins },
  { mode: "shared", label: "entry.sharedExpense", icon: Users },
] as const;

export function EntryChoices({
  onSelect,
}: {
  onSelect: (mode: EntryChoice) => void;
}) {
  const { t } = useI18n();

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {entryChoices.map(({ mode, icon: Icon, label }) => (
        <Button
          className="h-auto min-h-24 flex-col gap-2 whitespace-normal rounded-xl border-input bg-card px-3 py-4 max-lg:touch-manipulation"
          key={mode}
          onClick={() => onSelect(mode)}
          type="button"
          variant="outline"
        >
          <Icon className="size-5 text-primary" aria-hidden="true" />
          {t(label)}
        </Button>
      ))}
    </div>
  );
}

interface AddTransactionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: TransactionFormCategory[];
  paymentMethods: TransactionFormPaymentMethod[];
  fixedCommitments?: Array<{ amount: number; id: string; name: string }>;
  coolingItem?: { amountCents: number; id: string; name: string };
  initialMode?: EntryMode | null;
  createCategoryAction?: (data: CreateCategoryInput) => Promise<void>;
  createPaymentMethodAction?: (data: CreatePaymentMethodInput) => Promise<void>;
  onSubmit: (
    data: TransactionFormData & { idempotencyKey: string },
  ) => Promise<CreateTransactionResult>;
  onSelectReimbursement?: () => void;
  onSelectSharedExpense?: () => void;
  onSelectTransfer?: () => void;
}

export function AddTransactionDialog({
  open,
  onOpenChange,
  categories,
  paymentMethods,
  fixedCommitments,
  coolingItem,
  initialMode,
  createCategoryAction,
  createPaymentMethodAction,
  onSubmit,
  onSelectReimbursement,
  onSelectSharedExpense,
  onSelectTransfer,
}: AddTransactionDialogProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<EntryMode | null>(initialMode ?? null);

  useEffect(() => {
    if (!open) setMode(initialMode ?? null);
  }, [initialMode, open]);

  const selectLinkedAction = (action: (() => void) | undefined) => {
    if (!action) return;
    action();
    onOpenChange(false);
  };

  function select(mode: EntryChoice) {
    switch (mode) {
      case "transfer":
        return selectLinkedAction(onSelectTransfer);
      case "reimbursement":
        return selectLinkedAction(onSelectReimbursement);
      case "shared":
        return selectLinkedAction(onSelectSharedExpense);
      default:
        setMode(mode);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="w-[90dvw] max-w-[90dvw] sm:max-w-[90dvw] overflow-x-hidden overflow-y-auto max-h-[90dvh] lg:w-[90dvw] lg:max-w-none lg:max-h-[90dvh]"
        formHeader={
          <DialogHeader>
            <DialogTitle>{t("transaction.addTitle")}</DialogTitle>
            <DialogDescription>
              {t("transaction.addDescription")}
            </DialogDescription>
          </DialogHeader>
        }
      >
        {mode ? (
          <div className="scrollable-form-flow min-w-0 w-full overflow-x-hidden">
            <TransactionForm
              key={mode}
              beforeFields={
                <Button
                  className="lg:self-start lg:-mb-5"
                  type="button"
                  variant="ghost"
                  onClick={() => setMode(null)}
                >
                  {t("common.back")}
                </Button>
              }
              categories={categories}
              coolingItem={coolingItem}
              paymentMethods={paymentMethods}
              fixedCommitments={fixedCommitments}
              createCategoryAction={createCategoryAction}
              createPaymentMethodAction={createPaymentMethodAction}
              initialType={mode}
              onSubmit={onSubmit}
              onSuccess={() => onOpenChange(false)}
            />
          </div>
        ) : (
          <DialogFormBody>
            <EntryChoices onSelect={select} />
          </DialogFormBody>
        )}
      </DialogContent>
    </Dialog>
  );
}
