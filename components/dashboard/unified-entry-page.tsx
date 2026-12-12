"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

import {
  AddTransactionDialog,
  EntryChoices,
  type EntryChoice,
  type EntryMode,
  type LinkedEntryMode,
} from "@/components/dashboard/add-transaction-dialog";
import { AccountTransferDialog } from "@/components/dashboard/account-transfers-panel";
import { ReimbursementDialog } from "@/components/dashboard/reimbursement-dialog";
import { SharedExpenseDialog } from "@/components/dashboard/shared-expense-dialog";
import type { Transaction } from "@/lib/data";
import type {
  CreateAccountTransferInput,
  CreateCategoryInput,
  CreatePaymentMethodInput,
  CreateReimbursementInput,
  CreateSharedExpenseInput,
  NewTransactionInput,
  TransactionFormCategory,
  TransactionFormPaymentMethod,
} from "@/lib/finance/transactions";
import type { CreateTransactionResult } from "@/lib/finance/transaction-result";

import { useI18n } from "@/lib/i18n";

type UnifiedEntryPageProps = {
  accountTransferAction: (
    input: CreateAccountTransferInput,
  ) => Promise<{ revision: number; transferId: string }>;
  categories: TransactionFormCategory[];
  coolingItem?: { amountCents: number; id: string; name: string };
  createCategoryAction: (input: CreateCategoryInput) => Promise<void>;
  createPaymentMethodAction: (input: CreatePaymentMethodInput) => Promise<void>;
  createReimbursementAction: (
    input: CreateReimbursementInput,
  ) => Promise<{ transactionId: string }>;
  createSharedExpenseAction: (
    input: CreateSharedExpenseInput,
  ) => Promise<{ sharedExpenseId: string; transactionId: string }>;
  createTransactionAction: (
    input: NewTransactionInput,
  ) => Promise<CreateTransactionResult>;
  fixedCommitments: Array<{ amount: number; id: string; name: string }>;
  initialMode?: EntryChoice | null;
  listReimbursementTransactions: (localToday: string) => Promise<Transaction[]>;
  paymentMethods: TransactionFormPaymentMethod[];
  transactions: Transaction[];
};

export function UnifiedEntryPage(props: UnifiedEntryPageProps) {
  const router = useRouter();
  const initialLinkedMode =
    props.initialMode === "transfer" ||
    props.initialMode === "reimbursement" ||
    props.initialMode === "shared"
      ? props.initialMode
      : null;
  const initialTransactionMode = initialLinkedMode
    ? null
    : (props.initialMode as EntryMode | null | undefined);
  const { t } = useI18n();
  const [transactionMode, setTransactionMode] = useState(
    initialTransactionMode,
  );
  const [chooserOpen, setChooserOpen] = useState(
    Boolean(initialTransactionMode),
  );
  const [linkedMode, setLinkedMode] = useState<LinkedEntryMode | null>(
    initialLinkedMode,
  );
  const selectingLinkedMode = useRef(false);
  const closeRoute = () => router.push("/transactions");
  const setLinked = (mode: LinkedEntryMode) => {
    selectingLinkedMode.current = true;
    setChooserOpen(false);
    setLinkedMode(mode);
  };
  const closeLinked = (open: boolean) => {
    if (!open) closeRoute();
  };

  function openMode(mode: EntryChoice) {
    if (mode === "transfer" || mode === "reimbursement" || mode === "shared") {
      setLinkedMode(mode);
    } else {
      setTransactionMode(mode);
      setChooserOpen(true);
    }
  }

  return (
    <>
      <section className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-2xl font-bold">{t("nav.addTransaction")}</h1>
        <EntryChoices onSelect={openMode} />
      </section>
      <AddTransactionDialog
        key={transactionMode}
        categories={props.categories}
        coolingItem={props.coolingItem}
        createCategoryAction={props.createCategoryAction}
        createPaymentMethodAction={props.createPaymentMethodAction}
        fixedCommitments={props.fixedCommitments}
        initialMode={transactionMode}
        onOpenChange={(open) => {
          setChooserOpen(open);
          if (!open && selectingLinkedMode.current) {
            selectingLinkedMode.current = false;
            return;
          }
          if (!open && !linkedMode) closeRoute();
        }}
        onSelectReimbursement={() => setLinked("reimbursement")}
        onSelectSharedExpense={() => setLinked("shared")}
        onSelectTransfer={() => setLinked("transfer")}
        onSubmit={props.createTransactionAction}
        open={chooserOpen}
        paymentMethods={props.paymentMethods}
      />
      <AccountTransferDialog
        createAction={props.accountTransferAction}
        onOpenChange={closeLinked}
        open={linkedMode === "transfer"}
        paymentMethods={props.paymentMethods}
      />
      <ReimbursementDialog
        createAction={props.createReimbursementAction}
        listTransactions={props.listReimbursementTransactions}
        onOpenChange={closeLinked}
        open={linkedMode === "reimbursement"}
        paymentMethods={props.paymentMethods}
        showTrigger={false}
        transactions={props.transactions}
      />
      <SharedExpenseDialog
        categories={props.categories}
        createAction={props.createSharedExpenseAction}
        onOpenChange={closeLinked}
        open={linkedMode === "shared"}
        paymentMethods={props.paymentMethods}
        transactions={props.transactions}
      />
    </>
  );
}
