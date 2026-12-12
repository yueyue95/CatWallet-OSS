import { UnifiedEntryPage } from "@/components/dashboard/unified-entry-page";
import { AppShell } from "@/components/dashboard/app-shell";
import {
  createCategoryAction,
  createAccountTransferAction,
  createPaymentMethodAction,
  createReimbursementAction,
  createSharedExpenseAction,
  createTransactionAction,
  listReimbursementTransactionsAction,
} from "@/app/transactions/actions";
import {
  getTransactionFormOptions,
  getUserContext,
  listTransactions,
} from "@/lib/finance/transactions";
import { getCoolingItem } from "@/lib/finance/cooling";
import { listFixedCommitments } from "@/lib/finance/catwallet";

type NewTransactionPageProps = {
  readonly searchParams?: Promise<{
    action?: string | string[];
    coolingItem?: string | string[];
  }>;
};

const entryModes = new Set([
  "expense",
  "income",
  "saving",
  "transfer",
  "reimbursement",
  "shared",
] as const);

function resolveEntryMode(value: string | string[] | undefined) {
  const mode = Array.isArray(value) ? value[0] : value;
  return mode && entryModes.has(mode as never)
    ? (mode as
        | "expense"
        | "income"
        | "saving"
        | "transfer"
        | "reimbursement"
        | "shared")
    : undefined;
}

function resolveCoolingItemId(value: string | string[] | undefined) {
  const id = Array.isArray(value) ? value[0] : value;
  return id &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
    ? id
    : undefined;
}

async function getNewTransactionPageData(
  userContext: Awaited<ReturnType<typeof getUserContext>>,
  coolingItemId: string | undefined,
) {
  return Promise.all([
    getTransactionFormOptions({ userContext }),
    coolingItemId ? getCoolingItem(coolingItemId, userContext) : null,
    listFixedCommitments(userContext),
    listTransactions({ includePrevious: true, userContext }),
  ]);
}

export default async function NewTransactionPage({
  searchParams,
}: NewTransactionPageProps) {
  const [userContext, resolvedSearchParams] = await Promise.all([
    getUserContext(),
    searchParams,
  ]);
  const coolingItemId = resolveCoolingItemId(resolvedSearchParams?.coolingItem);
  const [formOptions, coolingItem, fixedCommitments, transactions] =
    await getNewTransactionPageData(userContext, coolingItemId);

  return (
    <AppShell userContext={userContext}>
      <UnifiedEntryPage
        accountTransferAction={createAccountTransferAction}
        categories={formOptions.categories}
        coolingItem={
          coolingItem
            ? {
                amountCents: coolingItem.amountCents,
                id: coolingItem.id,
                name: coolingItem.name,
              }
            : undefined
        }
        createCategoryAction={createCategoryAction}
        createPaymentMethodAction={createPaymentMethodAction}
        createReimbursementAction={createReimbursementAction}
        createSharedExpenseAction={createSharedExpenseAction}
        createTransactionAction={createTransactionAction}
        fixedCommitments={fixedCommitments.map(({ amount, id, name }) => ({
          amount,
          id,
          name,
        }))}
        initialMode={
          coolingItem
            ? "expense"
            : resolveEntryMode(resolvedSearchParams?.action)
        }
        paymentMethods={formOptions.paymentMethods}
        listReimbursementTransactions={listReimbursementTransactionsAction}
        transactions={transactions}
      />
    </AppShell>
  );
}
