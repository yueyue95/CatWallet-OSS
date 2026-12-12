import "server-only";

import { createHash } from "node:crypto";
import { startPreviewPageAuthTiming } from "@/lib/supabase/preview-timing";

import {
  isAuthSessionMissingError,
  type SupabaseClient,
  type User,
} from "@supabase/supabase-js";

import {
  decryptDescription,
  decryptField,
  encryptDescription,
  encryptField,
} from "@/lib/crypto/field-encryption";
import {
  type CreditCardInvoiceDetails,
  type Transaction,
  type TransactionEntryKind,
  type TransactionGroup,
  type TransactionType,
  type InstallmentAmountMode,
} from "@/lib/data";
import {
  buildActiveInstallmentSchedule,
  buildInstallmentPlan,
} from "@/lib/finance/installment-plan";
import {
  calculateBudgetData,
  sumBudgetUsageByGroup,
} from "@/lib/finance/budget";
import {
  buildExpensesByCategoryData,
  type ExpensesByCategoryItem,
} from "@/lib/finance/category-aggregation";
import {
  type CreditCardBalanceAdjustment,
  getCreditCardInvoiceCycle,
  getInvoiceAdvancePaymentInvoiceId,
  getInvoiceAdvancePaymentNote,
  withCreditCardInvoiceTransactions,
} from "@/lib/finance/credit-card-invoices";
import {
  getPaymentMethodDetail,
  type PaymentMethodDetail,
} from "@/lib/finance/payment-method-overview";
import {
  createInstallmentMetadata,
  getInstallmentPrepaymentSummary,
  isInstallmentTransaction,
  selectInstallmentsForDeletion,
  selectInstallmentsForPrepayment,
  type InstallmentDeleteScope,
  type InstallmentPrepaymentScope,
} from "@/lib/finance/installments";
import {
  buildSubscriptionOverview,
  selectSubscriptionOccurrencesForDeletion,
  shouldShowSubscriptionOccurrenceInTransactionHistory,
  type SubscriptionOverviewItem,
} from "@/lib/finance/subscriptions";
import {
  getIncomeAmount,
  getIncomeRefundAmount,
  getPersonalSpendingAmount,
  getSpendingAmount,
  isRepaymentTransaction,
} from "@/lib/finance/transaction-semantics";

export {
  getSubscriptionMatchKey,
  type SubscriptionOverviewItem,
} from "@/lib/finance/subscriptions";
import { GROUP_COLORS } from "@/lib/finance/group-colors";
import { createClient } from "@/lib/supabase/server";

export { buildExpensesByCategoryData };
export type { ExpensesByCategoryItem };

export type AuthenticatedUserClaims = {
  email?: string;
  sub: string;
} & Record<string, unknown>;

export type AuthenticatedUserContext = {
  claims: AuthenticatedUserClaims;
  createdAt: string | null;
  supabase: SupabaseClient;
  user: User;
  userId: string;
};

type DbCategoryGroup = Exclude<TransactionGroup, "income">;
type DbTransactionKind = TransactionType;

type CategoryRow = {
  icon?: string | null;
  id: string;
  group_type: TransactionGroup;
  is_default: boolean | null;
  monthly_limit: number | string | null;
  name: string;
};

type PaymentMethodRow = {
  balance_tracking_enabled?: boolean | null;
  closing_day?: number | string | null;
  credit_limit: number | string | null;
  due_day?: number | string | null;
  id: string;
  name: string;
  type:
    | "pix"
    | "debit"
    | "credit"
    | "cash"
    | "bank"
    | "boleto"
    | "other"
    | "ewallet";
};

type TransactionRow = {
  id: string;
  amount: number | string;
  advanced_at?: string | null;
  advanced_to_month?: string | null;
  date: string;
  description: string;
  fixed_commitment_id?: string | null;
  import_batch_id?: string | null;
  entry_kind?: Transaction["entryKind"] | null;
  related_invoice_id?: string | null;
  related_transaction_id?: string | null;
  transfer_id?: string | null;
  transfer_side?: Transaction["transferSide"];
  entry_idempotency_key?: string | null;
  kind: DbTransactionKind;
  installment_group_id?: string | null;
  installment_amount?: number | string | null;
  installment_amount_mode?: InstallmentAmountMode | null;
  installment_completed_at?: string | null;
  installment_current_number?: number | string | null;
  installment_number?: number | string | null;
  installment_total?: number | string | null;
  notes: string | null;
  categories: CategoryRow | null;
  category_id: string | null;
  counts_toward_fun_money?: boolean | null;
  payment_method_id: string | null;
  payment_methods: PaymentMethodRow | null;
};

type ReimbursementContextRow = {
  gross_amount: number | string;
  members: Array<{
    amount: number | string;
    id: string;
    name: string;
    notes?: string | null;
    receivedAt?: string | null;
    reimbursementTransactionId?: string | null;
    status: "pending" | "received";
  }> | null;
  net_amount: number | string;
  original_amount: number | string;
  original_description: string;
  original_transaction_id: string;
  pending_amount: number | string;
  reimbursed_amount: number | string;
  reimbursement_group_id: string | null;
  transaction_id: string;
};

type GoalRow = {
  color: string;
  current_amount: number | string;
  deadline: string;
  deleted_at?: string | null;
  icon: string;
  id: string;
  name: string;
  target_amount: number | string;
};

export type TransactionFormCategory = {
  group: TransactionGroup;
  id: string;
  icon: string;
  label: string;
  monthlyLimit: number;
};

export type GoalOverviewItem = {
  archivedAt?: string;
  color: string;
  currentAmount: number;
  deadline: string;
  icon: string;
  id: string;
  name: string;
  targetAmount: number;
};

export type CreateGoalInput = {
  color: string;
  currentAmount?: number;
  deadline: string;
  icon: string;
  id?: string;
  name: string;
  targetAmount: number;
};

export type UpdateGoalInput = Omit<CreateGoalInput, "currentAmount"> & {
  id: string;
};

export type TransactionFormPaymentMethod = {
  id: string;
  label: string;
  type: PaymentMethodRow["type"];
};

export type PaymentMethodOverviewItem = TransactionFormPaymentMethod & {
  balanceTrackingEnabled: boolean;
  canModify: boolean;
  closingDay: number | null;
  creditLimit: number;
  currentLiability?: number | null;
  detail: PaymentMethodDetail;
  dueDay: number | null;
  isDefault: boolean;
  name: string;
  spent: number;
};

export type TransactionFormOptions = {
  categories: TransactionFormCategory[];
  paymentMethods: TransactionFormPaymentMethod[];
};

export type TransactionDirectoryOptions = {
  categories: Array<{
    group: TransactionGroup;
    icon: string;
    id: string;
    isDefault: boolean;
    name: string;
  }>;
  paymentAccounts: Array<{
    balanceTrackingEnabled?: boolean;
    closingDay: number | null;
    currentBalance?: number | null;
    currentLiability?: number | null;
    dueDay: number | null;
    id: string;
    name: string;
    openingBalance?: number | null;
    openingDate?: string | null;
    type: PaymentMethodRow["type"];
  }>;
};

export type CreateCategoryInput = {
  group: DbCategoryGroup;
  icon: string;
  id?: string;
  monthlyLimit?: number;
  name: string;
};

export type UpdateCategoryInput = CreateCategoryInput & {
  id: string;
};

export type NewTransactionInput = {
  type: "income" | "expense" | "saving";
  date: string;
  amount: number;
  category: string;
  paymentMethod: string;
  installmentCount: number;
  installmentAmountMode?: InstallmentAmountMode;
  currentInstallment?: number;
  description: string;
  fixedCommitmentId?: string;
  notes?: string;
  countsTowardFunMoney?: boolean;
  coolingItemId?: string;
  idempotencyKey?: string;
  existingTransactionId?: string;
};

export type CreateSubscriptionInput = {
  amount: number;
  category: string;
  description: string;
  nextDate: string;
  paymentMethod: string;
};

export type UpdateSubscriptionInput = CreateSubscriptionInput & {
  id: string;
};

export type CreatePaymentMethodInput = {
  balanceTrackingEnabled?: boolean;
  closingDay?: number | null;
  creditLimit?: number;
  dueDay?: number | null;
  name: string;
  id?: string;
  type: UpdatePaymentMethodInput["type"];
};

export type CreateInvoiceAdvancePaymentInput = {
  amount: number;
  date: string;
  idempotencyKey?: string;
  invoiceId: string;
  paymentMethod: string;
};

export type CreateReimbursementInput = {
  amount: number;
  date: string;
  description: string;
  idempotencyKey?: string;
  notes?: string | null;
  originalTransactionId: string;
  paymentMethod: string;
};

export type SharedExpenseMemberStatus = "pending" | "received";

export type CreateSharedExpenseMemberInput = {
  amount: number;
  name: string;
  notes?: string | null;
  paymentMethodId?: string | null;
  receivedDate?: string | null;
  status: SharedExpenseMemberStatus;
};

export type CreateSharedExpenseInput = {
  amount: number;
  categoryId: string;
  countsTowardFunMoney?: boolean;
  date: string;
  description: string;
  idempotencyKey?: string;
  members: CreateSharedExpenseMemberInput[];
  notes?: string | null;
  paymentMethodId: string;
};

export type ReceiveSharedExpenseMemberInput = {
  description: string;
  idempotencyKey?: string;
  memberId: string;
  notes?: string | null;
  paymentMethodId: string;
  receivedDate: string;
};

export type AccountTransfer = {
  amount: number;
  createdAt: string;
  deletedAt: string | null;
  description: string;
  destinationAccountId: string;
  id: string;
  idempotencyKey: string;
  notes: string | null;
  revision: number;
  sourceAccountId: string;
  transferDate: string;
  updatedAt: string;
};

export type AccountTransferInput = {
  amount: number;
  date: string;
  description: string;
  destinationAccountId: string;
  notes?: string | null;
  sourceAccountId: string;
};

export type CreateAccountTransferInput = AccountTransferInput & {
  idempotencyKey?: string;
};

export type UpdateAccountTransferInput = AccountTransferInput & {
  expectedRevision: number;
  id: string;
};

export type AccountTransferPreview = {
  blockers: string[];
  canApply: boolean;
  currentRevision: number | null;
  transferDate: string;
  transferId: string | null;
};

export type UpdateTransactionInput = {
  id: string;
  type: TransactionType;
  date: string;
  amount: number;
  category: string;
  paymentMethod: string;
  description: string;
  notes?: string;
  countsTowardFunMoney?: boolean;
};

export type DeleteInstallmentsInput = {
  scope: InstallmentDeleteScope;
  transactionId: string;
};

export type InstallmentDeletePreview = {
  blockers: string[];
  canDelete: boolean;
  occurrenceCount: number;
  planId: string;
};

export type InstallmentCommitmentConversionPreview = {
  blockers: string[];
  canConvert: boolean;
  fixedCommitmentId: string;
};

export type PreviewInstallmentCommitmentConversionInput = {
  categoryId: string;
  currentOccurrenceDate: string;
  fixedCommitmentId: string;
  installmentAmount: number;
  paymentMethodId: string;
};

export type AdvanceInstallmentsInput = {
  count?: number;
  scope?: InstallmentPrepaymentScope;
  targetMonth: string;
  transactionId: string;
};

export type InstallmentPrepaymentPreview = {
  count: number;
  installments: { amount: number; date: string; id: string }[];
  targetMonth: string;
  totalAmount: number;
};

export type SubscriptionDeleteScope = "single" | "this_and_following_unpaid";

export type DeleteSubscriptionOccurrencesInput = {
  scope: SubscriptionDeleteScope;
  transactionId: string;
};

export type UpdatePaymentMethodInput = {
  balanceTrackingEnabled?: boolean;
  closingDay?: number | null;
  creditLimit?: number;
  dueDay?: number | null;
  id: string;
  name: string;
  type: Exclude<PaymentMethodRow["type"], "cash" | "pix">;
};

export type SummaryData = {
  totalIncome: number;
  totalExpenses: number;
  predictedExpenses: number;
  totalSaved: number;
  currentBalance: number;
  trends: {
    totalExpenses: number;
    totalIncome: number;
    totalSaved: number;
  };
};

export type BudgetData = Record<
  DbCategoryGroup,
  { spent: number; plannedSpent: number; budget: number; percentage: number }
>;

export type BudgetSplitItem = {
  amount: number;
  nameKey: string;
  maxAmount: number;
  spentAmount: number;
  plannedSpentAmount: number;
  value: number;
  color: string;
};

export type CategoryOverviewItem = {
  canModify: boolean;
  color: string;
  group: DbCategoryGroup;
  icon: string;
  id: string;
  isDefault: boolean;
  label: string;
  monthlyLimit: number;
  name: string;
  spent: number;
};

export type ExpensesOverTimeItem = {
  monthKey: string;
  amount: number;
  plannedAmount?: number;
};

export type DailyExpensesOverTimeItem = {
  amount: number;
  date: string;
};

export type ReportMonthlyItem = {
  expenses: number;
  grossExpenses: number;
  grossSavings: number;
  income: number;
  month: string;
  monthKey: string;
  netWorth: number;
  reimbursedExpenses: number;
  year: string;
};

export type ReportTransactionItem = {
  amount: number;
  category: string;
  date: string;
  description: string;
  entryKind: TransactionEntryKind;
  financialMonth: string;
  grossAmount: number;
  paymentMethod: string | null;
  purchaseMonth: string | null;
  reimbursedAmount: number;
  relatedTransactionId: string | null;
  statementDueDate: string | null;
  statementPeriod: string | null;
  type: TransactionType;
};

export type ReportsData = {
  monthlyReports: ReportMonthlyItem[];
  periodMonths: number;
  selectedMonth: string;
  transactions: ReportTransactionItem[];
};

export type PaymentsDueStatus = "planned" | "next";

export type PaymentInvoiceItem = {
  amount: number;
  dueDate: string;
  id: string;
  invoice: CreditCardInvoiceDetails;
  paidAmount: number;
  paymentMethodKey: string;
  purchaseCount: number;
  status: PaymentsDueStatus;
  totalAmount: number;
};

export type PaymentBillItem = {
  amount: number;
  categoryKey: string;
  date: string;
  descriptionKey: string;
  id: string;
  paymentMethodKey?: string | null;
  status: PaymentsDueStatus;
};

export type PaymentsDueSummary = {
  nextDueDate: string | null;
  totalBills: number;
  totalDue: number;
  totalInvoices: number;
  totalSubscriptions: number;
};

export type PaymentsDueData = {
  bills: PaymentBillItem[];
  invoices: PaymentInvoiceItem[];
  subscriptions: SubscriptionOverviewItem[];
  summary: PaymentsDueSummary;
};

export type DashboardData = TransactionFormOptions & {
  budgetData: BudgetData;
  budgetSplitData: BudgetSplitItem[];
  expensesByCategory: ExpensesByCategoryItem[];
  expensesOverTime: ExpensesOverTimeItem[];
  dailyExpensesOverTime: DailyExpensesOverTimeItem[];
  latestTransactions: Transaction[];
  summaryData: SummaryData;
};

export type BudgetOverviewData = {
  budgetData: BudgetData;
  budgetSplitData: BudgetSplitItem[];
  categories: CategoryOverviewItem[];
};

const monthKeys = [
  "data.month.jan",
  "data.month.feb",
  "data.month.mar",
  "data.month.apr",
  "data.month.may",
  "data.month.jun",
  "data.month.jul",
  "data.month.aug",
  "data.month.sep",
  "data.month.oct",
  "data.month.nov",
  "data.month.dec",
] as const;

const categoryGroups = ["needs", "wants", "savings"] as const;
const editablePaymentMethodTypes = [
  "bank",
  "boleto",
  "credit",
  "debit",
  "ewallet",
  "other",
] as const;
const transactionKinds = ["expense", "income", "saving"] as const;

const groupColors = GROUP_COLORS;

const groupIcons = {
  income: "💼",
  needs: "🏠",
  savings: "📈",
  wants: "🎉",
} as const;

const categoryIconMap: Record<string, string> = {
  debt: "🧾",
  debts: "🧾",
  education: "📚",
  food: "🛒",
  health: "🏥",
  housing: "🏠",
  important: "⚡",
  income: "💼",
  investments: "📈",
  leisure: "🎮",
  other: "🏷️",
  others: "🏷️",
  reserve: "🛟",
  shopping: "🛍️",
  subscriptions: "🎬",
  transportation: "🚗",
};

const transactionSelect = `
  id,
  date,
  description,
  amount,
  advanced_at,
  advanced_to_month,
  kind,
    installment_group_id,
    installment_amount,
    installment_amount_mode,
    installment_completed_at,
    installment_current_number,
    installment_number,
  installment_total,
  fixed_commitment_id,
  import_batch_id,
  entry_kind,
  related_invoice_id,
  related_transaction_id,
  transfer_id,
  transfer_side,
  entry_idempotency_key,
  notes,
  category_id,
  counts_toward_fun_money,
  payment_method_id,
  categories (
    id,
    name,
    icon,
    group_type,
    is_default,
    monthly_limit
  ),
  payment_methods (
    id,
    name,
    closing_day,
    due_day,
    type
  )
`;

const transactionSelectWithoutAdvancedMetadata = `
  id,
  date,
  description,
  amount,
  kind,
    installment_group_id,
    installment_amount,
    installment_amount_mode,
    installment_completed_at,
    installment_current_number,
    installment_number,
  installment_total,
  fixed_commitment_id,
  import_batch_id,
  entry_kind,
  related_invoice_id,
  related_transaction_id,
  transfer_id,
  transfer_side,
  entry_idempotency_key,
  notes,
  category_id,
  counts_toward_fun_money,
  payment_method_id,
  categories (
    id,
    name,
    icon,
    group_type,
    is_default,
    monthly_limit
  ),
  payment_methods (
    id,
    name,
    closing_day,
    due_day,
    type
  )
`;

const categoryTranslationMap: Record<string, string> = {
  debt: "data.category.debts",
  debts: "data.category.debts",
  education: "data.category.education",
  food: "data.category.food",
  health: "data.category.health",
  housing: "data.category.housing",
  important: "data.category.important",
  income: "data.category.receipts",
  investments: "data.category.investments",
  leisure: "data.category.leisure",
  other: "data.category.other",
  others: "data.category.other",
  reserve: "data.category.reserve",
  shopping: "data.category.shopping",
  subscriptions: "data.category.subscriptions",
  transportation: "data.category.transportation",
};

const paymentMethodTranslationMap: Record<string, string> = {
  cash: "transaction.paymentMethods.cash",
  "credit card": "transaction.paymentMethods.creditCard",
  "debit card": "transaction.paymentMethods.debitCard",
  bank: "transaction.paymentMethods.bank",
  pix: "transaction.paymentMethods.pix",
};

const defaultPaymentMethodNames = new Set([
  "cash",
  "credit card",
  "debit card",
  "bank",
  "pix",
]);

function normalizeLabel(value: string) {
  return value.trim().toLowerCase();
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function assertUuid(value: string, label: string) {
  if (!isUuid(value)) {
    throw new Error(`${label} is invalid.`);
  }
}

function normalizeNullableId(value: string, label: string) {
  const normalizedValue = value.trim();

  if (normalizedValue === "none") return null;

  assertUuid(normalizedValue, label);
  return normalizedValue;
}

function isCategoryGroup(value: string): value is DbCategoryGroup {
  return categoryGroups.includes(value as DbCategoryGroup);
}

function isEditablePaymentMethodType(
  value: string,
): value is UpdatePaymentMethodInput["type"] {
  return editablePaymentMethodTypes.includes(
    value as UpdatePaymentMethodInput["type"],
  );
}

function isTransactionKind(value: string): value is DbTransactionKind {
  return transactionKinds.includes(value as DbTransactionKind);
}

function assertPositiveFiniteAmount(value: number, label: string) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be greater than zero.`);
  }
}

function assertValidMonthDay(value: number | null, label: string) {
  if (value !== null && (!Number.isInteger(value) || value < 1 || value > 31)) {
    throw new Error(`${label} is invalid.`);
  }
}

function assertValidIsoDate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.exec(value) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new Error("Transaction date is invalid.");
  }
}

function assertValidColor(value: string) {
  if (!/^#[0-9a-f]{6}$/i.exec(value)) {
    throw new Error("Color is invalid.");
  }
}

function assertNonEmptyString(value: string, label: string, maxLength = 160) {
  const trimmedValue = value.trim();

  if (!trimmedValue) {
    throw new Error(`${label} is required.`);
  }

  if (trimmedValue.length > maxLength) {
    throw new Error(`${label} is too long.`);
  }

  return trimmedValue;
}

function normalizeOptionalString(
  value: string | null | undefined,
  maxLength = 500,
) {
  const trimmedValue = value?.trim();

  if (!trimmedValue) {
    return null;
  }

  if (trimmedValue.length > maxLength) {
    throw new Error("Text field is too long.");
  }

  return trimmedValue;
}

function toCategoryLabelKey(categoryName: string, isDefault: boolean | null) {
  if (isDefault === false) {
    return categoryName;
  }

  return categoryTranslationMap[normalizeLabel(categoryName)] ?? categoryName;
}

function toCategoryIcon(categoryName: string, icon?: string | null) {
  return icon?.trim() || categoryIconMap[normalizeLabel(categoryName)] || "🏷️";
}

function toPaymentMethodLabelKey(
  paymentMethodName: string,
  paymentMethodType: PaymentMethodRow["type"],
  isDefault: boolean | null,
) {
  const normalizedPaymentMethodName = normalizeLabel(paymentMethodName);
  const shouldTranslateDefaultName =
    /* c8 ignore next */
    isDefault === true ||
    (isDefault === null &&
      defaultPaymentMethodNames.has(normalizedPaymentMethodName));

  if (!shouldTranslateDefaultName) {
    return paymentMethodName;
  }

  if (paymentMethodType === "pix") return "transaction.paymentMethods.pix";
  if (paymentMethodType === "cash") return "transaction.paymentMethods.cash";
  if (paymentMethodType === "credit")
    return "transaction.paymentMethods.creditCard";
  if (paymentMethodType === "debit")
    return "transaction.paymentMethods.debitCard";
  if (paymentMethodType === "boleto")
    return "transaction.paymentMethods.boleto";

  /* c8 ignore next 3 */
  return (
    paymentMethodTranslationMap[normalizedPaymentMethodName] ??
    paymentMethodName
  );
}

export async function getUserContext(
  supabaseClient?: SupabaseClient | Promise<SupabaseClient>,
): Promise<AuthenticatedUserContext> {
  const finishTiming = await startPreviewPageAuthTiming();
  const supabase = supabaseClient
    ? await (supabaseClient as Promise<SupabaseClient>)
    : await createClient();
  const [
    { data: claimsData, error: claimsError },
    { data: userData, error: userError },
  ] = await Promise.all([supabase.auth.getClaims(), supabase.auth.getUser()]);

  finishTiming(Boolean(claimsData?.claims && userData.user), [
    claimsError,
    userError,
  ]);

  // Sessão ausente é o caso esperado de "deslogado", tratado no
  // redirect abaixo. Qualquer outro erro não pode ser mascarado como
  // isso, ou uma falha transitória entra em loop com a página pra
  // onde redireciona assim que a falha passa.
  const unexpectedError = [claimsError, userError].find(
    (error) => error && !isAuthSessionMissingError(error),
  );
  if (unexpectedError) {
    return handlePageAuthFailure(unexpectedError);
  }

  const claims = claimsData?.claims as AuthenticatedUserClaims | undefined;
  const user = userData.user;

  if (!claims?.sub || !user) {
    return redirectToHome();
  }

  return {
    claims,
    createdAt: user.created_at ?? null,
    supabase,
    user,
    userId: claims.sub,
  };
}

async function handlePageAuthFailure(error: Error & { code?: string }) {
  if (error.code !== "user_not_found") throw error;
  const { redirect } = await import("next/navigation");
  return redirect("/auth/session-expired");
}

async function redirectToHome(): Promise<never> {
  const { redirect } = await import("next/navigation");
  return redirect("/");
}

function toUtcDateValue(value: string) {
  const parsedDate = new Date(value);

  if (Number.isNaN(parsedDate.getTime())) {
    return null;
  }

  return [
    parsedDate.getUTCFullYear(),
    String(parsedDate.getUTCMonth() + 1).padStart(2, "0"),
    String(parsedDate.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function assertDateNotBeforeUserCreated(
  dateValue: string,
  userCreatedAt: string | null,
) {
  if (!userCreatedAt) return;

  const userCreatedDate = toUtcDateValue(userCreatedAt);

  if (!userCreatedDate) return;

  const userCreatedMonth = userCreatedDate.slice(0, 7);
  const transactionMonth = dateValue.slice(0, 7);

  if (transactionMonth < userCreatedMonth) {
    throw new Error(
      "Transaction date cannot be earlier than the user creation month.",
    );
  }
}

async function assertUserCategory(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  categoryId: string | null,
) {
  if (!categoryId) return;
  assertUuid(categoryId, "Category");

  const { data, error } = await supabase
    .from("categories")
    .select("id")
    .eq("id", categoryId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Unable to validate category: ${error.message}`);
  }

  if (!data) {
    throw new Error("Category is invalid.");
  }
}

async function assertUserPaymentMethod(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  paymentMethodId: string | null,
) {
  if (!paymentMethodId) return;
  assertUuid(paymentMethodId, "Payment method");

  const { data, error } = await supabase
    .from("payment_methods")
    .select("id")
    .eq("id", paymentMethodId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Unable to validate payment method: ${error.message}`);
  }

  if (!data) {
    throw new Error("Payment method is invalid.");
  }
}

async function assertUserFixedCommitment(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  fixedCommitmentId: string | null,
) {
  if (!fixedCommitmentId) return;
  assertUuid(fixedCommitmentId, "Fixed commitment");
  const { data, error } = await supabase
    .from("fixed_commitments")
    .select("id")
    .eq("id", fixedCommitmentId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) {
    throw new Error(`Unable to validate fixed commitment: ${error.message}`);
  }
  if (!data) throw new Error("Fixed commitment is invalid.");
}

function toIsoDate(dateValue: string) {
  const [day, month, year] = dateValue.split("/");

  if (!day || !month || !year) {
    return dateValue;
  }

  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function toDateValue(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function addMonthsClamped(date: Date, monthOffset: number) {
  const year = date.getFullYear();
  const month = date.getMonth() + monthOffset;
  const day = date.getDate();
  const lastDayOfTargetMonth = new Date(year, month + 1, 0).getDate();

  return new Date(year, month, Math.min(day, lastDayOfTargetMonth));
}

function toMonthValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function getPreviousMonthValue(month: string) {
  return getMonthOffsetValue(month, -1);
}

function getMonthOffsetValue(month: string, offset: number) {
  const [year, monthNumber] = month.split("-").map(Number);
  return toMonthValue(new Date(year, monthNumber - 1 + offset, 1));
}

function getFinancialMonth(transaction: Transaction) {
  return transaction.date.slice(0, 7);
}

function filterByFinancialMonth(
  transactions: Transaction[],
  month: string,
  includePrevious = false,
) {
  return transactions.filter((transaction) => {
    const financialMonth = getFinancialMonth(transaction);
    return includePrevious ? financialMonth <= month : financialMonth === month;
  });
}

function filterByTransactionMonth(
  transactions: Transaction[],
  month: string,
  includePrevious = false,
) {
  return transactions.filter((transaction) => {
    if (transaction.advancedToMonth) {
      return includePrevious
        ? transaction.advancedToMonth <= month
        : transaction.advancedToMonth === month;
    }

    const transactionMonth = transaction.date.slice(0, 7);
    return includePrevious
      ? transactionMonth <= month
      : transactionMonth === month;
  });
}

function markPlannedTransactions(transactions: Transaction[]) {
  const today = getTodayValue();

  return transactions.map((transaction) =>
    transaction.date > today || transaction.isCreditCardInvoice
      ? { ...transaction, isPlanned: true }
      : transaction,
  );
}

function resolveTransactionGroup(row: TransactionRow): TransactionGroup {
  return row.kind === "income"
    ? "income"
    : (row.categories?.group_type ?? "wants");
}

function resolveTransactionCategoryName(
  row: TransactionRow,
  rawCategoryName: string,
) {
  return toCategoryLabelKey(
    rawCategoryName,
    row.categories?.is_default ?? false,
  );
}

function resolveTransactionPaymentMethodKey(row: TransactionRow) {
  return row.payment_methods
    ? toPaymentMethodLabelKey(
        row.payment_methods.name,
        row.payment_methods.type,
        null,
      )
    : null;
}

function resolveTransactionIcon(row: TransactionRow, rawCategoryName: string) {
  return row.kind === "income"
    ? groupIcons.income
    : toCategoryIcon(rawCategoryName, row.categories?.icon);
}

function resolveInstallmentNumber(row: TransactionRow) {
  return row.installment_number == null ? null : Number(row.installment_number);
}

function resolveInstallmentTotal(row: TransactionRow) {
  return row.installment_total == null ? null : Number(row.installment_total);
}

function resolveInstallmentAmount(row: TransactionRow) {
  return row.installment_amount == null ? null : Number(row.installment_amount);
}

function resolveInstallmentCurrentNumber(row: TransactionRow) {
  return row.installment_current_number == null
    ? null
    : Number(row.installment_current_number);
}

function resolveTransactionPaymentMethodClosingDay(row: TransactionRow) {
  return row.payment_methods?.closing_day == null
    ? null
    : Number(row.payment_methods.closing_day);
}

function resolveTransactionPaymentMethodDueDay(row: TransactionRow) {
  return row.payment_methods?.due_day == null
    ? null
    : Number(row.payment_methods.due_day);
}

function resolveSignedAmount(row: TransactionRow, amount: number) {
  return row.kind === "income" ? amount : -amount;
}

function resolveRawCategoryName(row: TransactionRow) {
  return row.categories?.name ?? row.kind;
}

function resolveDescriptionKey(
  description: string | null,
  notes: string | null,
  categoryName: string,
) {
  return description || notes || categoryName;
}

function toTransaction(row: TransactionRow): Transaction {
  const amount = Number(row.amount);
  const group = resolveTransactionGroup(row);
  const signedAmount = resolveSignedAmount(row, amount);
  const rawCategoryName = resolveRawCategoryName(row);
  const categoryName = resolveTransactionCategoryName(row, rawCategoryName);
  const paymentMethodKey = resolveTransactionPaymentMethodKey(row);
  const description = decryptDescription(row.description);
  const notes = decryptField(row.notes);
  const legacyRepaymentInvoiceId = notes?.startsWith("invoice_advance:")
    ? notes.slice("invoice_advance:".length)
    : null;

  return {
    id: row.id,
    advancedAt: row.advanced_at ?? null,
    advancedToMonth: row.advanced_to_month ?? null,
    amount: signedAmount,
    categoryId: row.category_id,
    countsTowardFunMoney: row.counts_toward_fun_money === true,
    categoryKey: categoryName,
    date: row.date,
    descriptionKey: resolveDescriptionKey(description, notes, categoryName),
    entryIdempotencyKey: row.entry_idempotency_key ?? null,
    entryKind:
      row.entry_kind ?? (legacyRepaymentInvoiceId ? "repayment" : "purchase"),
    fixedCommitmentId: row.fixed_commitment_id ?? null,
    group,
    icon: resolveTransactionIcon(row, rawCategoryName),
    installmentGroupId: row.installment_group_id ?? null,
    installmentAmount:
      row.installment_amount == null ? null : resolveInstallmentAmount(row),
    installmentAmountMode: row.installment_amount_mode ?? null,
    installmentCompletedAt: row.installment_completed_at ?? null,
    installmentCurrentNumber: resolveInstallmentCurrentNumber(row),
    installmentNumber: resolveInstallmentNumber(row),
    installmentTotal: resolveInstallmentTotal(row),
    notes,
    paymentMethodId: row.payment_method_id,
    paymentMethodClosingDay: resolveTransactionPaymentMethodClosingDay(row),
    paymentMethodDueDay: resolveTransactionPaymentMethodDueDay(row),
    paymentMethodKey,
    paymentMethodType: row.payment_methods?.type ?? null,
    relatedInvoiceId: row.related_invoice_id ?? legacyRepaymentInvoiceId,
    relatedTransactionId: row.related_transaction_id ?? null,
    transferId: row.transfer_id ?? null,
    transferSide: row.transfer_side ?? null,
    type: row.kind,
  };
}

function getCurrentMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function getTodayValue() {
  return new Date().toISOString().slice(0, 10);
}

function getPaymentsDueStatus(dateValue: string, today: string) {
  if (dateValue <= today) return "planned" as const;

  const threshold = new Date(`${today}T00:00:00.000Z`);
  threshold.setDate(threshold.getDate() + 3);
  const thresholdValue = threshold.toISOString().slice(0, 10);

  if (dateValue <= thresholdValue) return "next" as const;
  return "planned" as const;
}

function normalizeMonthValue(month?: string) {
  return month?.match(/^\d{4}-\d{2}$/) ? month : getCurrentMonthValue();
}

function getMonthRange(month?: string) {
  const normalizedMonth = normalizeMonthValue(month);
  const [year, monthNumber] = normalizedMonth.split("-").map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();

  return {
    end: `${normalizedMonth}-${String(lastDay).padStart(2, "0")}`,
    month: normalizedMonth,
    start: `${normalizedMonth}-01`,
  };
}

function getCollectedMonthRange(month?: string) {
  const monthRange = getMonthRange(month);
  const today = getTodayValue();

  return {
    ...monthRange,
    end: monthRange.end > today ? today : monthRange.end,
  };
}

function getLastSixMonthKeys(month?: string) {
  return getLastMonthKeys(month, 6);
}

function getLastMonthKeys(month: string | undefined, count: number) {
  const normalizedMonth = normalizeMonthValue(month);
  const [year, monthNumber] = normalizedMonth.split("-").map(Number);
  const baseDate = new Date(year, monthNumber - 1, 1);

  return Array.from({ length: count }, (_, index) => {
    const date = new Date(
      baseDate.getFullYear(),
      baseDate.getMonth() - (count - 1 - index),
      1,
    );

    return {
      key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`,
      monthKey: monthKeys[date.getMonth()],
      year: String(date.getFullYear()),
    };
  });
}

function getMonthlyFinanceSummary(transactions: Transaction[]) {
  const income = transactions.reduce(
    (sum, transaction) => sum + getIncomeAmount(transaction),
    0,
  );
  const grossExpenses = transactions.reduce(
    (sum, transaction) => sum + getSpendingAmount(transaction),
    0,
  );
  const expenses = transactions.reduce(
    (sum, transaction) =>
      sum + getPersonalSpendingAmount(transaction, transactions),
    0,
  );
  const grossSavings = transactions
    .filter(
      (transaction) =>
        transaction.type === "saving" && !isRepaymentTransaction(transaction),
    )
    .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
  return {
    expenses,
    grossExpenses,
    grossSavings,
    income,
    reimbursedExpenses: Number((grossExpenses - expenses).toFixed(2)),
  };
}

function getSafeReportPeriod(periodMonths?: number) {
  if (!periodMonths || Number.isNaN(periodMonths)) return 6;
  return Math.min(Math.max(Math.trunc(periodMonths), 1), 12);
}

async function listCategories(options?: {
  userContext?: Awaited<ReturnType<typeof getUserContext>>;
}) {
  /* c8 ignore start */
  const ctx = options?.userContext ?? (await getUserContext());
  const { supabase, userId } = ctx;
  const { data, error } = await supabase
    .from("categories")
    .select("id, name, icon, group_type, is_default, monthly_limit")
    .eq("user_id", userId)
    .order("is_default", { ascending: false })
    .order("name", { ascending: true });
  /* c8 ignore stop */

  if (error) {
    throw new Error(`Unable to load categories: ${error.message}`);
  }

  return (data ?? []) as CategoryRow[];
}

export async function listCategoryOverview(
  month?: string,
  userContext?: Awaited<ReturnType<typeof getUserContext>>,
): Promise<CategoryOverviewItem[]> {
  const ctx = userContext ?? (await getUserContext());
  const categories = await listCategories({ userContext: ctx });
  const transactions = await listTransactions({ month, userContext: ctx });

  return categories
    .filter(
      (category): category is CategoryRow & { group_type: DbCategoryGroup } =>
        category.group_type !== "income",
    )
    .map((category) => {
      const label = toCategoryLabelKey(category.name, category.is_default);
      const spent = transactions
        .filter((transaction) => transaction.categoryId === category.id)
        .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);

      return {
        color: groupColors[category.group_type],
        canModify: true,
        group: category.group_type,
        icon: toCategoryIcon(category.name, category.icon),
        id: category.id,
        isDefault: Boolean(category.is_default),
        label,
        monthlyLimit: Number(category.monthly_limit ?? 0),
        name: category.name,
        spent,
      };
    });
}

async function listPaymentMethods(options?: {
  userContext?: Awaited<ReturnType<typeof getUserContext>>;
}) {
  /* c8 ignore start */
  const ctx = options?.userContext ?? (await getUserContext());
  const { supabase, userId } = ctx;
  const { data, error } = await supabase
    .from("payment_methods")
    .select(
      "id, name, type, credit_limit, due_day, closing_day, balance_tracking_enabled",
    )
    .eq("user_id", userId)
    .is("deleted_at", null)
    .order("name", { ascending: true });
  /* c8 ignore stop */

  if (error) {
    throw new Error(`Unable to load payment methods: ${error.message}`);
  }

  return (data ?? []) as PaymentMethodRow[];
}

async function getCategoryForMutation(
  categoryId: string,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(categoryId, "Category");

  const { supabase, userId } = userContext ?? (await getUserContext());
  const { data, error } = await supabase
    .from("categories")
    .select("id, name, icon, group_type, is_default, monthly_limit")
    .eq("id", categoryId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Unable to load category: ${error.message}`);
  }

  if (!data) {
    throw new Error("Category not found.");
  }

  return {
    category: data as CategoryRow,
    supabase,
    userId,
  };
}

type PaymentMethodOverviewContext = {
  selectedMonth: string;
  today: string;
  transactions: Transaction[];
  registeredTransactions: Transaction[];
};

function buildPaymentMethodOverviewItem(
  paymentMethod: Awaited<ReturnType<typeof listPaymentMethods>>[number],
  context: PaymentMethodOverviewContext,
): PaymentMethodOverviewItem {
  const closingDay =
    paymentMethod.closing_day == null
      ? null
      : Number(paymentMethod.closing_day);
  const dueDay =
    paymentMethod.due_day == null ? null : Number(paymentMethod.due_day);

  const label = toPaymentMethodLabelKey(
    paymentMethod.name,
    paymentMethod.type,
    null,
  );
  const detail = getPaymentMethodDetail({
    paymentMethod: {
      closingDay,
      dueDay,
      id: paymentMethod.id,
      label,
      name: paymentMethod.name,
      type: paymentMethod.type,
    },
    selectedMonth: context.selectedMonth,
    today: context.today,
    transactions:
      paymentMethod.type === "credit"
        ? context.registeredTransactions
        : context.transactions,
  });

  return {
    balanceTrackingEnabled: Boolean(paymentMethod.balance_tracking_enabled),
    canModify: true,
    closingDay,
    creditLimit: Number(paymentMethod.credit_limit ?? 0),
    detail,
    dueDay,
    id: paymentMethod.id,
    isDefault: false,
    label,
    name: paymentMethod.name,
    spent: detail.totalAmount,
    type: paymentMethod.type,
  };
}

export async function listPaymentMethodOverview(
  month?: string,
  userContext?: Awaited<ReturnType<typeof getUserContext>>,
): Promise<PaymentMethodOverviewItem[]> {
  const selectedMonth = normalizeMonthValue(month);
  const ctx = userContext ?? (await getUserContext());
  const today = getTodayValue();
  const [paymentMethods, transactions, registeredTransactions] =
    await Promise.all([
      listPaymentMethods({ userContext: ctx }),
      listTransactions({ month: selectedMonth, userContext: ctx }),
      listTransactions({ includeFuture: true, userContext: ctx }),
    ]);

  return paymentMethods.map((paymentMethod) =>
    buildPaymentMethodOverviewItem(paymentMethod, {
      selectedMonth,
      today,
      transactions,
      registeredTransactions,
    }),
  );
}

export async function listSubscriptionOverview(): Promise<
  SubscriptionOverviewItem[]
> {
  const transactions = await listTransactions({
    includeFuture: true,
    includePausedSubscriptions: true,
  });

  return buildSubscriptionOverview(transactions, getTodayValue());
}

function buildPaymentInvoices(
  plannedTransactions: Transaction[],
  today: string,
): PaymentInvoiceItem[] {
  return plannedTransactions
    .filter((transaction) => transaction.isCreditCardInvoice)
    .map((transaction) => {
      const invoice = transaction.invoice as CreditCardInvoiceDetails;

      return {
        amount: Math.abs(transaction.amount),
        dueDate: invoice.dueDate,
        id: transaction.id,
        invoice,
        paidAmount: invoice.paidAmount,
        paymentMethodKey: invoice.paymentMethodKey,
        purchaseCount: invoice.purchases.length,
        status: getPaymentsDueStatus(invoice.dueDate, today),
        totalAmount: invoice.totalAmount,
      };
    })
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate));
}

type GroupedSubscription = SubscriptionOverviewItem & {
  isCreditCardInvoicePurchase: boolean;
};

function groupSubscriptionTransactions(
  plannedTransactions: Transaction[],
  monthRange: { start: string; end: string },
): Map<string, GroupedSubscription> {
  const subscriptionTransactions = plannedTransactions
    .filter((transaction) => transaction.notes?.startsWith("subscription"))
    .filter(
      (transaction) =>
        transaction.date >= monthRange.start &&
        transaction.date <= monthRange.end,
    )
    .sort((left, right) => left.date.localeCompare(right.date));
  const groupedSubscriptions = new Map<string, GroupedSubscription>();

  for (const transaction of subscriptionTransactions) {
    const groupKey = [
      transaction.descriptionKey,
      transaction.categoryId ?? transaction.categoryKey,
      transaction.paymentMethodId ?? transaction.paymentMethodKey ?? "",
    ].join("|");
    const existingSubscription = groupedSubscriptions.get(groupKey);

    if (!existingSubscription) {
      groupedSubscriptions.set(groupKey, {
        amount: Math.abs(transaction.amount),
        categoryId: transaction.categoryId,
        categoryKey: transaction.categoryKey,
        frequency: "monthly",
        icon: transaction.icon,
        id: transaction.id,
        isCreditCardInvoicePurchase: Boolean(
          transaction.isCreditCardInvoicePurchase,
        ),
        name: transaction.descriptionKey,
        nextDate: transaction.date,
        paymentMethodId: transaction.paymentMethodId,
        paymentMethodKey: transaction.paymentMethodKey,
        status: transaction.notes?.includes("paused") ? "paused" : "active",
      });
      continue;
    }

    /* c8 ignore start */
    if (transaction.date < existingSubscription.nextDate) {
      existingSubscription.nextDate = transaction.date;
      existingSubscription.isCreditCardInvoicePurchase = Boolean(
        transaction.isCreditCardInvoicePurchase,
      );
    }
    /* c8 ignore stop */
  }

  return groupedSubscriptions;
}

function buildPaymentBills(
  plannedTransactions: Transaction[],
  today: string,
): PaymentBillItem[] {
  return plannedTransactions
    .filter(
      (transaction) =>
        transaction.type === "expense" &&
        transaction.entryKind !== "transfer" &&
        transaction.entryKind !== "income_refund" &&
        !transaction.fixedCommitmentId &&
        !transaction.isCreditCardInvoice &&
        !getInvoiceAdvancePaymentInvoiceId(transaction) &&
        !transaction.notes?.startsWith("subscription") &&
        (transaction.paymentMethodType === "boleto" ||
          transaction.paymentMethodType === "bank"),
    )
    .map((transaction) => ({
      amount: Math.abs(transaction.amount),
      categoryKey: transaction.categoryKey,
      date: transaction.date,
      descriptionKey: transaction.descriptionKey,
      id: transaction.id,
      /* c8 ignore next */
      paymentMethodKey: transaction.paymentMethodKey ?? null,
      status: getPaymentsDueStatus(transaction.date, today),
    }))
    .sort((left, right) => left.date.localeCompare(right.date));
}

function buildPaymentsDueSummary({
  invoices,
  groupedSubscriptions,
  filteredSubscriptions,
  bills,
}: {
  invoices: PaymentInvoiceItem[];
  groupedSubscriptions: Map<string, GroupedSubscription>;
  filteredSubscriptions: SubscriptionOverviewItem[];
  bills: PaymentBillItem[];
}): PaymentsDueData["summary"] {
  const totalInvoices = invoices.reduce(
    (sum, invoice) => sum + invoice.amount,
    0,
  );
  const totalSubscriptions = [...groupedSubscriptions.values()]
    .filter((subscription) => !subscription.isCreditCardInvoicePurchase)
    .reduce((sum, subscription) => sum + subscription.amount, 0);
  const totalBills = bills.reduce((sum, bill) => sum + bill.amount, 0);
  const totalDue = totalInvoices + totalSubscriptions + totalBills;
  const nextDueDate =
    [
      ...invoices.map((invoice) => invoice.dueDate),
      ...filteredSubscriptions.map((subscription) => subscription.nextDate),
      ...bills.map((bill) => bill.date),
    ]
      .sort((left, right) => left.localeCompare(right))
      .at(0) ?? null;

  return {
    nextDueDate,
    totalBills,
    totalDue,
    totalInvoices,
    totalSubscriptions,
  };
}

export async function getPaymentsDueData(
  month?: string,
  userContext?: Awaited<ReturnType<typeof getUserContext>>,
): Promise<PaymentsDueData> {
  const selectedMonth = normalizeMonthValue(month);
  const monthRange = getMonthRange(selectedMonth);
  const ctx = userContext ?? (await getUserContext());
  const plannedTransactions = await listTransactions({
    includeCreditCardInvoices: true,
    includeFuture: true,
    month: selectedMonth,
    preserveCreditCardInvoicePurchases: true,
    useFinancialMonth: false,
    userContext: ctx,
  });
  const today = getTodayValue();

  const invoices = buildPaymentInvoices(plannedTransactions, today);
  const groupedSubscriptions = groupSubscriptionTransactions(
    plannedTransactions,
    monthRange,
  );
  const filteredSubscriptions: SubscriptionOverviewItem[] = [
    ...groupedSubscriptions.values(),
  ];
  const bills = buildPaymentBills(plannedTransactions, today);
  const summary = buildPaymentsDueSummary({
    invoices,
    groupedSubscriptions,
    filteredSubscriptions,
    bills,
  });

  return {
    bills,
    invoices,
    subscriptions: filteredSubscriptions,
    summary,
  };
}

export async function listGoals(options?: {
  includeArchived?: boolean;
  userContext?: AuthenticatedUserContext;
}): Promise<GoalOverviewItem[]> {
  const { supabase, userId } = options?.userContext ?? (await getUserContext());
  let query = supabase
    .from("goals")
    .select(
      "id, name, icon, target_amount, current_amount, deadline, color, deleted_at",
    )
    .eq("user_id", userId);
  if (!options?.includeArchived) query = query.is("deleted_at", null);
  const { data, error } = await query
    .order("deadline", { ascending: true })
    .order("created_at", { ascending: false });

  if (error?.code === "42P01") {
    return [];
  }

  if (error) {
    throw new Error(`Unable to load goals: ${error.message}`);
  }

  return ((data ?? []) as GoalRow[]).map((goal) => ({
    ...(goal.deleted_at ? { archivedAt: goal.deleted_at } : {}),
    color: goal.color,
    currentAmount: Number(goal.current_amount),
    deadline: goal.deadline,
    icon: goal.icon,
    id: goal.id,
    name: goal.name,
    targetAmount: Number(goal.target_amount),
  }));
}

async function getPaymentMethodForMutation(
  paymentMethodId: string,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(paymentMethodId, "Payment method");

  const { supabase, userId } = userContext ?? (await getUserContext());
  const { data, error } = await supabase
    .from("payment_methods")
    .select(
      "id, name, type, credit_limit, due_day, closing_day, balance_tracking_enabled",
    )
    .eq("id", paymentMethodId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Unable to load payment method: ${error.message}`);
  }

  if (!data) {
    throw new Error("Payment method not found.");
  }

  return {
    paymentMethod: data as PaymentMethodRow,
    supabase,
    userId,
  };
}

function mapTransactionFormCategories(
  categories: Awaited<ReturnType<typeof listCategories>>,
): TransactionFormCategory[] {
  const mappedCategories = categories.map((category) => ({
    group: category.group_type,
    id: category.id,
    icon: toCategoryIcon(category.name, category.icon),
    label: toCategoryLabelKey(category.name, category.is_default),
    monthlyLimit: Number(category.monthly_limit ?? 0),
  }));

  return mappedCategories.length > 0
    ? mappedCategories
    : [
        {
          group: "wants" as DbCategoryGroup,
          id: "none",
          icon: "🏷️",
          label: "none",
          monthlyLimit: 0,
        },
      ];
}

function mapTransactionFormPaymentMethods(
  paymentMethods: Awaited<ReturnType<typeof listPaymentMethods>>,
): TransactionFormPaymentMethod[] {
  const mappedPaymentMethods = paymentMethods.map((paymentMethod) => ({
    dueDay:
      paymentMethod.due_day == null ? null : Number(paymentMethod.due_day),
    id: paymentMethod.id,
    label: toPaymentMethodLabelKey(
      paymentMethod.name,
      paymentMethod.type,
      null,
    ),
    type: paymentMethod.type,
  }));

  return mappedPaymentMethods.length > 0
    ? mappedPaymentMethods
    : [
        {
          id: "none",
          label: "none",
          type: "cash",
        },
      ];
}

export async function getTransactionFormOptions(options?: {
  userContext?: Awaited<ReturnType<typeof getUserContext>>;
}): Promise<TransactionFormOptions> {
  const ctx = options?.userContext ?? (await getUserContext());
  const [categories, paymentMethods] = await Promise.all([
    listCategories({ userContext: ctx }),
    listPaymentMethods({ userContext: ctx }),
  ]);

  return {
    categories: mapTransactionFormCategories(categories),
    paymentMethods: mapTransactionFormPaymentMethods(paymentMethods),
  };
}

export async function getTransactionDirectoryOptions(options?: {
  userContext?: Awaited<ReturnType<typeof getUserContext>>;
}): Promise<TransactionDirectoryOptions> {
  const ctx = options?.userContext ?? (await getUserContext());
  const [categories, paymentMethods] = await Promise.all([
    listCategories({ userContext: ctx }),
    listPaymentMethods({ userContext: ctx }),
  ]);

  return {
    categories: categories.map((category) => ({
      group: category.group_type,
      icon: toCategoryIcon(category.name, category.icon),
      id: category.id,
      isDefault: Boolean(category.is_default),
      name: category.name,
    })),
    paymentAccounts: paymentMethods.map((paymentMethod) => ({
      closingDay:
        paymentMethod.closing_day == null
          ? null
          : Number(paymentMethod.closing_day),
      dueDay:
        paymentMethod.due_day == null ? null : Number(paymentMethod.due_day),
      id: paymentMethod.id,
      name: paymentMethod.name,
      type: paymentMethod.type,
    })),
  };
}

function resolveNewTransactionKind(
  type: NewTransactionInput["type"],
): DbTransactionKind {
  if (type !== "income" && type !== "expense" && type !== "saving") {
    throw new Error("Transaction type is invalid.");
  }
  return type;
}

function assertValidInstallmentCount(installmentCount: number) {
  if (
    !Number.isInteger(installmentCount) ||
    installmentCount < 1 ||
    installmentCount > 120
  ) {
    throw new Error("Installment count is invalid.");
  }
}

type ResolvedNewTransactionInput = {
  description: string;
  amount: number;
  kind: DbTransactionKind;
  categoryId: string | null;
  fixedCommitmentId: string | null;
  paymentMethodId: string | null;
  countsTowardFunMoney: boolean;
  date: string;
  installmentCount: number;
  installmentAmountMode: InstallmentAmountMode;
  currentInstallment: number;
};

function resolveNewTransactionInput(
  input: NewTransactionInput,
): ResolvedNewTransactionInput {
  const description = assertNonEmptyString(input.description, "Description");
  const amount = Math.abs(input.amount);
  assertPositiveFiniteAmount(amount, "Amount");
  const kind = resolveNewTransactionKind(input.type);
  const categoryId =
    kind === "income" ? null : normalizeNullableId(input.category, "Category");
  const paymentMethodId = normalizeNullableId(
    input.paymentMethod,
    "Payment method",
  );
  const fixedCommitmentId = input.fixedCommitmentId
    ? normalizeNullableId(input.fixedCommitmentId, "Fixed commitment")
    : null;
  const date = toIsoDate(input.date);
  const installmentCount = Number(input.installmentCount);
  // Direct callers that predate the UI field retain the original total mode.
  // The current form always sends per_installment explicitly.
  const installmentAmountMode = input.installmentAmountMode ?? "total";
  const currentInstallment = Number(input.currentInstallment ?? 1);
  assertValidIsoDate(date);

  return {
    description,
    amount,
    kind,
    categoryId,
    fixedCommitmentId,
    paymentMethodId,
    countsTowardFunMoney:
      kind === "expense" && input.countsTowardFunMoney === true,
    date,
    installmentCount,
    installmentAmountMode,
    currentInstallment,
  };
}

type InstallmentPlan = {
  isInstallmentPurchase: boolean;
  occurrenceCount: number;
  installmentGroupId: string | null;
  installmentAmount: number;
  installmentRemainder: number;
  installmentAmountMode: InstallmentAmountMode;
  currentInstallment: number;
  installmentAmounts: number[];
  enteredAmount: number;
};

function computeInstallmentPlan(
  kind: DbTransactionKind,
  amount: number,
  installmentCount: number,
  installmentAmountMode: InstallmentAmountMode,
  currentInstallment: number,
): InstallmentPlan {
  const isInstallmentPurchase = kind === "expense" && installmentCount > 1;
  const occurrenceCount = isInstallmentPurchase ? installmentCount : 1;
  const installmentGroupId = isInstallmentPurchase ? crypto.randomUUID() : null;
  const computed = buildInstallmentPlan({
    amount,
    amountMode: isInstallmentPurchase ? installmentAmountMode : "total",
    currentInstallment: isInstallmentPurchase ? currentInstallment : 1,
    installmentCount: occurrenceCount,
  });
  const installmentAmount = computed.installmentAmount;
  const installmentRemainder = Number(
    (
      computed.installmentAmounts[computed.installmentAmounts.length - 1] -
      installmentAmount
    ).toFixed(2),
  );

  return {
    isInstallmentPurchase,
    occurrenceCount,
    installmentGroupId,
    installmentAmount,
    installmentRemainder,
    installmentAmountMode: computed.amountMode,
    currentInstallment: computed.currentInstallment,
    installmentAmounts: computed.installmentAmounts,
    enteredAmount: amount,
  };
}

type InstallmentRowContext = {
  resolved: ResolvedNewTransactionInput;
  plan: InstallmentPlan;
  notes: string | null;
  userId: string;
  baseDate: Date;
};

function formatOccurrenceDate(baseDate: Date, index: number) {
  const occurrenceDate = addMonthsClamped(baseDate, index);
  return [
    occurrenceDate.getFullYear(),
    String(occurrenceDate.getMonth() + 1).padStart(2, "0"),
    String(occurrenceDate.getDate()).padStart(2, "0"),
  ].join("-");
}

function resolveOccurrenceInstallmentMetadata(
  index: number,
  plan: InstallmentPlan,
  installmentCount: number,
) {
  return plan.isInstallmentPurchase && plan.installmentGroupId
    ? createInstallmentMetadata({
        groupId: plan.installmentGroupId,
        installmentNumber: index + 1,
        installmentTotal: installmentCount,
      })
    : null;
}

function resolveOccurrenceNotes(
  installmentMetadata: ReturnType<typeof createInstallmentMetadata> | null,
  notes: string | null,
) {
  const scheduleNote = installmentMetadata
    ? `${installmentMetadata.installmentNumber}/${installmentMetadata.installmentTotal}`
    : null;
  return [scheduleNote, notes].filter(Boolean).join(" - ") || null;
}

function resolveOccurrenceAmount(index: number, plan: InstallmentPlan) {
  return plan.installmentAmounts[index];
}

function resolveOccurrenceDescription({
  description,
  installmentMetadata,
  index,
  installmentCount,
}: {
  description: string;
  installmentMetadata: ReturnType<typeof createInstallmentMetadata> | null;
  index: number;
  installmentCount: number;
}) {
  return installmentMetadata
    ? `${description} (${index + 1}/${installmentCount})`
    : description;
}

function buildInstallmentRow(index: number, context: InstallmentRowContext) {
  const { resolved, plan, notes, userId, baseDate } = context;
  const {
    description,
    categoryId,
    fixedCommitmentId,
    kind,
    paymentMethodId,
    installmentCount,
  } = resolved;
  const installmentMetadata = resolveOccurrenceInstallmentMetadata(
    index,
    plan,
    installmentCount,
  );

  return {
    amount: resolveOccurrenceAmount(index, plan),
    category_id: categoryId,
    counts_toward_fun_money: resolved.countsTowardFunMoney,
    date: formatOccurrenceDate(baseDate, index),
    description: encryptDescription(
      resolveOccurrenceDescription({
        description,
        installmentMetadata,
        index,
        installmentCount,
      }),
    ),
    installment_group_id: installmentMetadata?.installmentGroupId ?? null,
    installment_amount: installmentMetadata ? plan.enteredAmount : null,
    installment_amount_mode: installmentMetadata
      ? plan.installmentAmountMode
      : null,
    installment_current_number: installmentMetadata
      ? plan.currentInstallment
      : null,
    installment_number: installmentMetadata?.installmentNumber ?? null,
    installment_total: installmentMetadata?.installmentTotal ?? null,
    fixed_commitment_id: fixedCommitmentId,
    kind,
    notes: encryptField(resolveOccurrenceNotes(installmentMetadata, notes)),
    payment_method_id: paymentMethodId,
    user_id: userId,
  };
}

function buildInstallmentTransactionRows({
  resolved,
  plan,
  notes,
  userId,
}: Omit<InstallmentRowContext, "baseDate">) {
  const [year, month, day] = resolved.date.split("-").map(Number);
  const enteredDate = new Date(year, month - 1, day);
  const baseDate = addMonthsClamped(
    enteredDate,
    -(plan.currentInstallment - 1),
  );
  const context: InstallmentRowContext = {
    resolved,
    plan,
    notes,
    userId,
    baseDate,
  };

  return Array.from({ length: plan.occurrenceCount }, (_, index) =>
    buildInstallmentRow(index, context),
  );
}

async function insertTransactionRows(
  supabase: SupabaseClient,
  rows: (ReturnType<typeof buildInstallmentTransactionRows>[number] & {
    id: string;
  })[],
  userId: string,
) {
  if (rows.length === 0) {
    throw new Error(
      "Transaction date cannot be earlier than the user creation month.",
    );
  }

  const { error } = await supabase.from("transactions").insert(rows);

  if (!error) {
    console.info(
      JSON.stringify({
        event: "DB_INSERT_SUCCESS",
        transaction_id: rows[0].id,
      }),
    );
    return { replayed: false, transactionId: rows[0].id };
  }

  if (error.code === "23505") {
    const { data: committed, error: lookupError } = await supabase
      .from("transactions")
      .select("id")
      .eq("id", rows[0].id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!lookupError && committed?.id === rows[0].id) {
      console.info(
        JSON.stringify({
          event: "DB_INSERT_SUCCESS",
          idempotent_replay: true,
          transaction_id: rows[0].id,
        }),
      );
      return { replayed: true, transactionId: rows[0].id };
    }
  }

  throw new Error(`Unable to save transaction: ${error.message}`);
}

type InstallmentCreationInput = {
  input: NewTransactionInput;
  notes: string | null;
  resolved: ResolvedNewTransactionInput;
  supabase: SupabaseClient;
};

function resolveInstallmentRequestIdentity(input: NewTransactionInput) {
  if (input.existingTransactionId)
    assertUuid(input.existingTransactionId, "Existing transaction");
  const transactionId =
    input.existingTransactionId ?? input.idempotencyKey ?? crypto.randomUUID();
  assertUuid(transactionId, "Transaction");
  return {
    idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
    transactionId,
  };
}

function installmentRequestFingerprint(
  input: NewTransactionInput,
  resolved: ResolvedNewTransactionInput,
  notes: string | null,
) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        amount: resolved.amount,
        amountMode: resolved.installmentAmountMode,
        categoryId: resolved.categoryId,
        countsTowardFunMoney: resolved.countsTowardFunMoney,
        currentInstallment: resolved.currentInstallment,
        date: resolved.date,
        description: resolved.description,
        existingTransactionId: input.existingTransactionId ?? null,
        fixedCommitmentId: resolved.fixedCommitmentId,
        installmentCount: resolved.installmentCount,
        notes,
        paymentMethodId: resolved.paymentMethodId,
      }),
      "utf8",
    )
    .digest("hex");
}

function encryptInstallmentNotes(
  transactionId: string,
  resolved: ResolvedNewTransactionInput,
  notes: string | null,
) {
  return encryptField(
    resolveOccurrenceNotes(
      createInstallmentMetadata({
        groupId: transactionId,
        installmentNumber: resolved.currentInstallment,
        installmentTotal: resolved.installmentCount,
      }),
      notes,
    ),
  );
}

function buildInstallmentOccurrencePayload(
  resolved: ResolvedNewTransactionInput,
) {
  return buildActiveInstallmentSchedule({
    amount: resolved.amount,
    amountMode: resolved.installmentAmountMode,
    currentInstallment: resolved.currentInstallment,
    currentOccurrenceDate: resolved.date,
    installmentCount: resolved.installmentCount,
  }).map((occurrence) => ({ ...occurrence, id: crypto.randomUUID() }));
}

function buildInstallmentRpcArgs({
  idempotencyKey,
  input,
  notes,
  resolved,
  transactionId,
}: Omit<InstallmentCreationInput, "supabase"> & {
  idempotencyKey: string;
  transactionId: string;
}) {
  if (!resolved.categoryId || !resolved.paymentMethodId) {
    throw new Error(
      "Installment purchases require a category and payment method.",
    );
  }
  const computed = buildInstallmentPlan({
    amount: resolved.amount,
    amountMode: resolved.installmentAmountMode,
    currentInstallment: resolved.currentInstallment,
    installmentCount: resolved.installmentCount,
  });
  return {
    p_amount_mode: resolved.installmentAmountMode,
    p_category_id: resolved.categoryId as string,
    p_counts_toward_fun_money: resolved.countsTowardFunMoney,
    p_create_transaction: !input.existingTransactionId,
    p_current_installment: resolved.currentInstallment,
    p_current_occurrence_date: resolved.date,
    p_description: encryptDescription(resolved.description),
    p_entered_amount: resolved.amount,
    p_idempotency_key: idempotencyKey,
    p_installment_amount: computed.installmentAmount,
    p_linked_fixed_commitment_id: resolved.fixedCommitmentId,
    p_notes: encryptInstallmentNotes(transactionId, resolved, notes),
    p_occurrences: buildInstallmentOccurrencePayload(resolved),
    p_payment_method_id: resolved.paymentMethodId as string,
    p_plan_id: crypto.randomUUID(),
    p_request_fingerprint: installmentRequestFingerprint(
      input,
      resolved,
      notes,
    ),
    p_total_amount: computed.totalAmount,
    p_total_installments: resolved.installmentCount,
    p_transaction_id: transactionId,
  };
}

async function createInstallmentPlanWithResult(
  context: InstallmentCreationInput,
): Promise<CreateTransactionServiceResult> {
  const { input, supabase } = context;
  const identity = resolveInstallmentRequestIdentity(input);
  const { data, error } = await supabase.rpc(
    "create_installment_plan",
    buildInstallmentRpcArgs({ ...context, ...identity }),
  );
  if (error) {
    throw new Error(`Unable to save installment plan: ${error.message}`);
  }
  const result = data?.[0];
  if (!result?.created_transaction_id) {
    throw new Error("Unable to save installment plan: no transaction returned");
  }
  return {
    replayed: result.replayed,
    transactionId: result.created_transaction_id,
  };
}

export type CreateTransactionServiceResult = {
  replayed: boolean;
  transactionId: string;
};

export async function createTransactionWithResult(
  input: NewTransactionInput,
  userContext?: AuthenticatedUserContext,
): Promise<CreateTransactionServiceResult> {
  const { supabase, userId } = userContext ?? (await getUserContext());
  const resolved = resolveNewTransactionInput(input);
  await Promise.all([
    assertUserCategory(supabase, userId, resolved.categoryId),
    assertUserPaymentMethod(supabase, userId, resolved.paymentMethodId),
    assertUserFixedCommitment(supabase, userId, resolved.fixedCommitmentId),
  ]);
  assertValidInstallmentCount(resolved.installmentCount);

  const plan = computeInstallmentPlan(
    resolved.kind,
    resolved.amount,
    resolved.installmentCount,
    resolved.installmentAmountMode,
    resolved.currentInstallment,
  );
  const notes = normalizeOptionalString(input.notes);
  if (plan.isInstallmentPurchase) {
    return createInstallmentPlanWithResult({
      input,
      notes,
      resolved,
      supabase,
    });
  }
  const rows = buildInstallmentTransactionRows({
    resolved,
    plan,
    notes,
    userId,
  });
  const transactionId = input.idempotencyKey ?? crypto.randomUUID();
  assertUuid(transactionId, "Idempotency key");
  const rowsWithIds = rows.map((row, index) => ({
    ...row,
    id: index === 0 ? transactionId : crypto.randomUUID(),
    ...(input.idempotencyKey && index === 0
      ? { entry_idempotency_key: input.idempotencyKey }
      : {}),
  }));

  return insertTransactionRows(supabase, rowsWithIds, userId);
}

export async function createTransaction(
  input: NewTransactionInput,
  userContext?: AuthenticatedUserContext,
) {
  return (await createTransactionWithResult(input, userContext)).transactionId;
}

function resolveReimbursementInput(
  input: CreateReimbursementInput,
  createdAt: string | null,
) {
  const amount = Math.abs(input.amount);
  assertPositiveFiniteAmount(amount, "Amount");
  const date = toIsoDate(input.date);
  assertValidIsoDate(date);
  assertDateNotBeforeUserCreated(date, createdAt);
  const description = assertNonEmptyString(
    input.description,
    "Reimbursement description",
  );
  const originalTransactionId = input.originalTransactionId.trim();
  assertUuid(originalTransactionId, "Original transaction");
  const paymentMethodId = normalizeNullableId(
    input.paymentMethod,
    "Payment method",
  );
  const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
  assertUuid(idempotencyKey, "Idempotency key");

  return {
    amount,
    date,
    description,
    idempotencyKey,
    originalTransactionId,
    paymentMethodId,
  };
}

export async function createReimbursementWithResult(
  input: CreateReimbursementInput,
  userContext?: AuthenticatedUserContext,
): Promise<CreateTransactionServiceResult> {
  const { createdAt, supabase, userId } =
    userContext ?? (await getUserContext());
  const resolved = resolveReimbursementInput(input, createdAt);
  const { paymentMethodId } = resolved;
  await assertUserPaymentMethod(supabase, userId, paymentMethodId);

  const args = {
    p_amount: resolved.amount,
    p_date: resolved.date,
    p_description: encryptDescription(resolved.description),
    p_idempotency_key: resolved.idempotencyKey,
    p_notes: encryptField(normalizeOptionalString(input.notes)),
    p_original_transaction_id: resolved.originalTransactionId,
    p_payment_method_id: paymentMethodId,
    p_transaction_id: resolved.idempotencyKey,
  };
  const first = await supabase.rpc("create_reimbursement", args);
  // A concurrent winner may have committed after the RPC's replay lookup.
  const raced =
    first.error?.code === "23505" ||
    first.error?.message === "reimbursement total exceeds original expense";
  const { data, error } = raced
    ? await supabase.rpc("create_reimbursement", args)
    : first;
  if (error) {
    throw new Error(`Unable to save reimbursement: ${error.message}`);
  }
  const result = data?.[0];
  if (!result?.created_transaction_id) {
    throw new Error("Unable to save reimbursement: no transaction returned");
  }
  return {
    replayed: result.replayed,
    transactionId: result.created_transaction_id,
  };
}

function assertTwoDecimalAmount(value: number, label: string) {
  assertPositiveFiniteAmount(value, label);
  if (Number(value.toFixed(2)) !== value) {
    throw new Error(`${label} must have at most two decimal places.`);
  }
}

function sharedExpenseRequestFingerprint(input: CreateSharedExpenseInput) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        amount: input.amount,
        categoryId: input.categoryId,
        countsTowardFunMoney: input.countsTowardFunMoney === true,
        date: input.date,
        description: input.description.trim(),
        members: input.members.map((member) => ({
          amount: member.amount,
          name: member.name.trim(),
          notes: normalizeOptionalString(member.notes),
          paymentMethodId: member.paymentMethodId ?? null,
          receivedDate: member.receivedDate ?? null,
          status: member.status,
        })),
        notes: normalizeOptionalString(input.notes),
        paymentMethodId: input.paymentMethodId,
      }),
      "utf8",
    )
    .digest("hex");
}

function normalizeSharedExpenseMember(
  member: CreateSharedExpenseMemberInput,
  createdAt: string | null,
) {
  assertTwoDecimalAmount(member.amount, "Member amount");
  const name = assertNonEmptyString(member.name, "Member name");
  if (member.status === "pending") {
    if (member.receivedDate || member.paymentMethodId) {
      throw new Error("Pending members cannot have receipt details.");
    }
    return {
      amount: member.amount,
      name,
      notes: normalizeOptionalString(member.notes),
      paymentMethodId: null,
      receivedDate: null,
      status: member.status,
    };
  }

  if (!member.receivedDate || !member.paymentMethodId) {
    throw new Error("Received members require a date and receiving account.");
  }
  const receivedDate = toIsoDate(member.receivedDate);
  assertValidIsoDate(receivedDate);
  assertDateNotBeforeUserCreated(receivedDate, createdAt);
  assertUuid(member.paymentMethodId, "Receiving account");
  return {
    amount: member.amount,
    name,
    notes: normalizeOptionalString(member.notes),
    paymentMethodId: member.paymentMethodId,
    receivedDate,
    status: member.status,
  };
}

export async function createSharedExpenseWithResult(
  input: CreateSharedExpenseInput,
  userContext?: AuthenticatedUserContext,
) {
  const context = userContext ?? (await getUserContext());
  assertTwoDecimalAmount(input.amount, "Amount");
  const date = toIsoDate(input.date);
  assertValidIsoDate(date);
  assertDateNotBeforeUserCreated(date, context.createdAt);
  const description = assertNonEmptyString(input.description, "Description");
  assertUuid(input.categoryId, "Category");
  assertUuid(input.paymentMethodId, "Payment method");
  if (!input.members.length) {
    throw new Error("Shared expense requires at least one member.");
  }
  const members = input.members.map((member) =>
    normalizeSharedExpenseMember(member, context.createdAt),
  );
  const memberTotal = members.reduce(
    (total, member) => total + member.amount,
    0,
  );
  if (Number(memberTotal.toFixed(2)) > input.amount) {
    throw new Error("Reimbursement total exceeds original expense.");
  }

  const accountIds = [
    input.paymentMethodId,
    ...members.flatMap((member) =>
      member.paymentMethodId ? [member.paymentMethodId] : [],
    ),
  ];
  await Promise.all([
    assertUserCategory(context.supabase, context.userId, input.categoryId),
    ...[...new Set(accountIds)].map((accountId) =>
      assertUserPaymentMethod(context.supabase, context.userId, accountId),
    ),
  ]);

  const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
  assertUuid(idempotencyKey, "Idempotency key");
  const requestFingerprint = sharedExpenseRequestFingerprint({
    ...input,
    date,
    description,
    members,
  });
  const { data, error } = await context.supabase.rpc("create_shared_expense", {
    p_amount: input.amount,
    p_category_id: input.categoryId,
    p_counts_toward_fun_money: input.countsTowardFunMoney === true,
    p_date: date,
    p_description: encryptDescription(description),
    p_idempotency_key: idempotencyKey,
    p_members: members.map((member) => ({
      amount: member.amount,
      id: crypto.randomUUID(),
      name: encryptField(member.name),
      notes: encryptField(member.notes),
      paymentMethodId: member.paymentMethodId,
      receivedDate: member.receivedDate,
      reimbursementDescription: encryptDescription(
        `${member.name} reimbursement`,
      ),
      reimbursementTransactionId:
        member.status === "received" ? crypto.randomUUID() : null,
      status: member.status,
    })),
    p_notes: encryptField(normalizeOptionalString(input.notes)),
    p_original_transaction_id: crypto.randomUUID(),
    p_payment_method_id: input.paymentMethodId,
    p_request_fingerprint: requestFingerprint,
    p_shared_expense_id: idempotencyKey,
  });
  if (error) {
    throw new Error(`Unable to save shared expense: ${error.message}`);
  }
  const result = data?.[0];
  if (!result?.created_shared_expense_id || !result.created_transaction_id) {
    throw new Error("Unable to save shared expense: no aggregate returned");
  }
  return {
    replayed: result.replayed,
    sharedExpenseId: result.created_shared_expense_id,
    transactionId: result.created_transaction_id,
  };
}

function sharedExpenseReceiptFingerprint(
  input: ReceiveSharedExpenseMemberInput,
) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        description: input.description.trim(),
        memberId: input.memberId,
        notes: normalizeOptionalString(input.notes),
        paymentMethodId: input.paymentMethodId,
        receivedDate: input.receivedDate,
      }),
      "utf8",
    )
    .digest("hex");
}

export async function receiveSharedExpenseMemberWithResult(
  input: ReceiveSharedExpenseMemberInput,
  userContext?: AuthenticatedUserContext,
): Promise<CreateTransactionServiceResult> {
  const context = userContext ?? (await getUserContext());
  assertUuid(input.memberId, "Shared expense member");
  assertUuid(input.paymentMethodId, "Receiving account");
  const receivedDate = toIsoDate(input.receivedDate);
  assertValidIsoDate(receivedDate);
  assertDateNotBeforeUserCreated(receivedDate, context.createdAt);
  const description = assertNonEmptyString(
    input.description,
    "Reimbursement description",
  );
  await assertUserPaymentMethod(
    context.supabase,
    context.userId,
    input.paymentMethodId,
  );
  const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
  assertUuid(idempotencyKey, "Idempotency key");
  const requestFingerprint = sharedExpenseReceiptFingerprint({
    ...input,
    description,
    receivedDate,
  });
  const { data, error } = await context.supabase.rpc(
    "receive_shared_expense_member",
    {
      p_description: encryptDescription(description),
      p_idempotency_key: idempotencyKey,
      p_member_id: input.memberId,
      p_notes: encryptField(normalizeOptionalString(input.notes)),
      p_payment_method_id: input.paymentMethodId,
      p_received_at: receivedDate,
      p_reimbursement_transaction_id: idempotencyKey,
      p_request_fingerprint: requestFingerprint,
    },
  );
  if (error) {
    throw new Error(
      `Unable to receive shared expense member: ${error.message}`,
    );
  }
  const result = data?.[0];
  if (!result?.created_transaction_id) {
    throw new Error(
      "Unable to receive shared expense member: no transaction returned",
    );
  }
  return {
    replayed: result.replayed,
    transactionId: result.created_transaction_id,
  };
}

function resolveAccountTransferInput(
  input: AccountTransferInput,
  createdAt: string | null,
) {
  const amount = Math.abs(input.amount);
  assertPositiveFiniteAmount(amount, "Amount");
  if (Number(amount.toFixed(2)) !== amount) {
    throw new Error("Amount must have at most two decimal places.");
  }
  const date = toIsoDate(input.date);
  assertValidIsoDate(date);
  assertDateNotBeforeUserCreated(date, createdAt);
  assertUuid(input.sourceAccountId, "Source account");
  assertUuid(input.destinationAccountId, "Destination account");
  if (input.sourceAccountId === input.destinationAccountId) {
    throw new Error("Source and destination accounts must be different.");
  }
  return {
    amount,
    date,
    description: assertNonEmptyString(input.description, "Description"),
    destinationAccountId: input.destinationAccountId,
    notes: normalizeOptionalString(input.notes),
    sourceAccountId: input.sourceAccountId,
  };
}

function parseAccountTransferPreview(value: unknown): AccountTransferPreview {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Unable to preview account transfer.");
  }
  const preview = value as Record<string, unknown>;
  if (
    typeof preview.canApply !== "boolean" ||
    !Array.isArray(preview.blockers) ||
    !preview.blockers.every((blocker) => typeof blocker === "string") ||
    typeof preview.transferDate !== "string"
  ) {
    throw new Error("Unable to preview account transfer.");
  }
  return preview as AccountTransferPreview;
}

async function previewResolvedAccountTransfer({
  expectedRevision,
  resolved,
  transferId,
  userContext,
}: {
  expectedRevision: number | null;
  resolved: ReturnType<typeof resolveAccountTransferInput>;
  transferId: string | null;
  userContext: AuthenticatedUserContext;
}) {
  const { data, error } = await userContext.supabase.rpc(
    "preview_account_transfer",
    {
      p_amount: resolved.amount,
      p_destination_account_id: resolved.destinationAccountId,
      p_expected_revision: expectedRevision,
      p_source_account_id: resolved.sourceAccountId,
      p_transfer_date: resolved.date,
      p_transfer_id: transferId,
    },
  );
  if (error) {
    throw new Error(`Unable to preview account transfer: ${error.message}`);
  }
  return parseAccountTransferPreview(data);
}

export async function previewAccountTransfer(
  input: AccountTransferInput & {
    expectedRevision?: number;
    id?: string;
  },
  userContext?: AuthenticatedUserContext,
) {
  const context = userContext ?? (await getUserContext());
  if (input.id) assertUuid(input.id, "Account transfer");
  const resolved = resolveAccountTransferInput(input, context.createdAt);
  return previewResolvedAccountTransfer({
    expectedRevision: input.expectedRevision ?? null,
    resolved,
    transferId: input.id ?? null,
    userContext: context,
  });
}

export async function createAccountTransferWithResult(
  input: CreateAccountTransferInput,
  userContext?: AuthenticatedUserContext,
) {
  const context = userContext ?? (await getUserContext());
  const resolved = resolveAccountTransferInput(input, context.createdAt);
  const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
  assertUuid(idempotencyKey, "Idempotency key");
  const { data, error } = await context.supabase.rpc(
    "create_account_transfer",
    {
      p_amount: resolved.amount,
      p_description: encryptDescription(resolved.description),
      p_destination_account_id: resolved.destinationAccountId,
      p_idempotency_key: idempotencyKey,
      p_notes: encryptField(resolved.notes),
      p_source_account_id: resolved.sourceAccountId,
      p_transfer_date: resolved.date,
      p_transfer_id: idempotencyKey,
    },
  );
  if (error) {
    throw new Error(`Unable to save account transfer: ${error.message}`);
  }
  const result = data?.[0];
  if (!result?.created_transfer_id) {
    throw new Error("Unable to save account transfer: no transfer returned");
  }
  return {
    replayed: result.replayed,
    revision: result.current_revision,
    transferId: result.created_transfer_id,
  };
}

export async function updateAccountTransfer(
  input: UpdateAccountTransferInput,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(input.id, "Account transfer");
  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1) {
    throw new Error("Transfer revision is invalid.");
  }
  const context = userContext ?? (await getUserContext());
  const resolved = resolveAccountTransferInput(input, context.createdAt);
  const { data, error } = await context.supabase.rpc(
    "update_account_transfer",
    {
      p_amount: resolved.amount,
      p_description: encryptDescription(resolved.description),
      p_destination_account_id: resolved.destinationAccountId,
      p_expected_revision: input.expectedRevision,
      p_notes: encryptField(resolved.notes),
      p_source_account_id: resolved.sourceAccountId,
      p_transfer_date: resolved.date,
      p_transfer_id: input.id,
    },
  );
  if (error) {
    throw new Error(`Unable to update account transfer: ${error.message}`);
  }
  return data;
}

async function runAccountTransferLifecycleRpc({
  expectedRevision,
  operation,
  transferId,
  userContext,
}: {
  expectedRevision: number;
  operation: "delete" | "restore";
  transferId: string;
  userContext?: AuthenticatedUserContext;
}) {
  assertUuid(transferId, "Account transfer");
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
    throw new Error("Transfer revision is invalid.");
  }
  const { supabase } = userContext ?? (await getUserContext());
  const functionName =
    operation === "delete"
      ? "delete_account_transfer"
      : "restore_account_transfer";
  const { data, error } = await supabase.rpc(functionName, {
    p_expected_revision: expectedRevision,
    p_transfer_id: transferId,
  });
  if (error) {
    throw new Error(
      `Unable to ${operation} account transfer: ${error.message}`,
    );
  }
  return data;
}

export async function deleteAccountTransfer(
  transferId: string,
  expectedRevision: number,
  userContext?: AuthenticatedUserContext,
) {
  return runAccountTransferLifecycleRpc({
    operation: "delete",
    transferId,
    expectedRevision,
    userContext,
  });
}

export async function restoreAccountTransfer(
  transferId: string,
  expectedRevision: number,
  userContext?: AuthenticatedUserContext,
) {
  return runAccountTransferLifecycleRpc({
    operation: "restore",
    transferId,
    expectedRevision,
    userContext,
  });
}

export async function listAccountTransfers(options?: {
  includeDeleted?: boolean;
  userContext?: AuthenticatedUserContext;
}): Promise<AccountTransfer[]> {
  const { supabase, userId } = options?.userContext ?? (await getUserContext());
  let query = supabase
    .from("account_transfers")
    .select(
      "id, source_account_id, destination_account_id, amount, transfer_date, description, notes, idempotency_key, revision, created_at, updated_at, deleted_at",
    )
    .eq("user_id", userId)
    .order("transfer_date", { ascending: false });
  if (!options?.includeDeleted) query = query.is("deleted_at", null);
  const { data, error } = await query;
  if (error) {
    throw new Error(`Unable to load account transfers: ${error.message}`);
  }
  return (data ?? []).map((row) => ({
    amount: Number(row.amount),
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
    description: decryptDescription(row.description)!,
    destinationAccountId: row.destination_account_id,
    id: row.id,
    idempotencyKey: row.idempotency_key,
    notes: decryptField(row.notes),
    revision: row.revision,
    sourceAccountId: row.source_account_id,
    transferDate: row.transfer_date,
    updatedAt: row.updated_at,
  }));
}

export async function previewInstallmentCommitmentConversion(
  input: PreviewInstallmentCommitmentConversionInput,
  userContext?: AuthenticatedUserContext,
): Promise<InstallmentCommitmentConversionPreview> {
  const { supabase } = userContext ?? (await getUserContext());
  assertUuid(input.fixedCommitmentId, "Fixed commitment");
  const categoryId = normalizeNullableId(input.categoryId, "Category");
  const paymentMethodId = normalizeNullableId(
    input.paymentMethodId,
    "Payment method",
  );
  assertPositiveFiniteAmount(input.installmentAmount, "Installment amount");
  const currentOccurrenceDate = toIsoDate(input.currentOccurrenceDate);
  assertValidIsoDate(currentOccurrenceDate);

  const { data, error } = await supabase.rpc(
    "preview_installment_commitment_conversion",
    {
      p_category_id: categoryId,
      p_current_occurrence_date: currentOccurrenceDate,
      p_fixed_commitment_id: input.fixedCommitmentId,
      p_installment_amount: input.installmentAmount,
      p_payment_method_id: paymentMethodId,
    },
  );
  if (error) {
    throw new Error(
      `Unable to preview installment commitment conversion: ${error.message}`,
    );
  }
  return data as unknown as InstallmentCommitmentConversionPreview;
}

export async function createTransactionsBatchWithResult(
  inputs: NewTransactionInput[],
  userContext?: AuthenticatedUserContext,
  options: { importBatchId?: string } = {},
): Promise<{ replayed: boolean; transactionIds: string[] }> {
  if (inputs.length < 1 || inputs.length > 100) {
    throw new Error("Transaction batch must contain between 1 and 100 rows.");
  }
  const { supabase, userId } = userContext ?? (await getUserContext());
  const rows: Array<
    ReturnType<typeof buildInstallmentTransactionRows>[number] & { id: string }
  > = [];
  const transactionIds: string[] = [];

  for (const input of inputs) {
    if (!input.idempotencyKey || !isUuid(input.idempotencyKey)) {
      throw new Error("Each transaction row needs a UUID idempotency key.");
    }
    const resolved = resolveNewTransactionInput(input);
    await Promise.all([
      assertUserCategory(supabase, userId, resolved.categoryId),
      assertUserPaymentMethod(supabase, userId, resolved.paymentMethodId),
      assertUserFixedCommitment(supabase, userId, resolved.fixedCommitmentId),
    ]);
    assertValidInstallmentCount(resolved.installmentCount);
    const plan = computeInstallmentPlan(
      resolved.kind,
      resolved.amount,
      resolved.installmentCount,
      resolved.installmentAmountMode,
      resolved.currentInstallment,
    );
    const newRows = buildInstallmentTransactionRows({
      resolved,
      plan,
      notes: normalizeOptionalString(input.notes),
      userId,
    });
    rows.push(
      ...newRows.map((row, index) => ({
        ...row,
        id: index === 0 ? input.idempotencyKey! : crypto.randomUUID(),
        entry_idempotency_key: input.idempotencyKey,
        ...(options.importBatchId
          ? { import_batch_id: options.importBatchId }
          : {}),
      })),
    );
    transactionIds.push(input.idempotencyKey);
  }

  const { error } = await supabase.from("transactions").insert(rows);
  if (!error) return { replayed: false, transactionIds };

  if (error.code === "23505") {
    const { data: existing, error: lookupError } = await supabase
      .from("transactions")
      .select("id")
      .eq("user_id", userId)
      .in("id", transactionIds);
    if (!lookupError && (existing ?? []).length === transactionIds.length) {
      return { replayed: true, transactionIds };
    }
  }

  throw new Error(`Unable to save transaction batch: ${error.message}`);
}

function parseCreditCardInvoiceId(invoiceId: string) {
  const match =
    /^credit-card-invoice:([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):(\d{4}-\d{2})$/i.exec(
      invoiceId,
    );

  if (!match) {
    throw new Error("Invoice is invalid.");
  }

  return {
    month: match[2],
    paymentMethodId: match[1],
  };
}

function resolveInvoiceAdvancePaymentInput(
  input: CreateInvoiceAdvancePaymentInput,
  createdAt: string | null,
) {
  const amount = Math.abs(input.amount);
  assertPositiveFiniteAmount(amount, "Amount");

  const date = toIsoDate(input.date);
  assertValidIsoDate(date);
  assertDateNotBeforeUserCreated(date, createdAt);

  const { month, paymentMethodId: invoicePaymentMethodId } =
    parseCreditCardInvoiceId(input.invoiceId);
  const paymentMethodId = normalizeNullableId(
    input.paymentMethod,
    "Payment method",
  );

  return {
    amount,
    date,
    entryIdempotencyKey:
      input.idempotencyKey ??
      `invoice-repayment:${input.invoiceId}:${date}:${amount.toFixed(2)}:${paymentMethodId}`,
    month,
    invoicePaymentMethodId,
    paymentMethodId,
  };
}

async function assertValidInvoicePaymentMethod({
  supabase,
  userId,
  invoicePaymentMethodId,
  paymentMethodId,
}: {
  supabase: SupabaseClient;
  userId: string;
  invoicePaymentMethodId: string | null;
  paymentMethodId: string | null;
}) {
  const [{ data: invoicePaymentMethod, error: invoicePaymentMethodError }] =
    await Promise.all([
      supabase
        .from("payment_methods")
        .select("id, type")
        .eq("id", invoicePaymentMethodId)
        .eq("user_id", userId)
        .maybeSingle(),
      assertUserPaymentMethod(supabase, userId, paymentMethodId),
    ]);

  if (invoicePaymentMethodError) {
    throw new Error(
      `Unable to validate invoice: ${invoicePaymentMethodError.message}`,
    );
  }

  if (invoicePaymentMethod?.type !== "credit") {
    throw new Error("Invoice is invalid.");
  }
}

async function findAdvanceableInvoice({
  ctx,
  month,
  invoiceId,
  amount,
}: {
  ctx: Awaited<ReturnType<typeof getUserContext>>;
  month: string;
  invoiceId: string;
  amount: number;
}) {
  const invoices = await listTransactions({
    includeCreditCardInvoices: true,
    includeFuture: true,
    month,
    useFinancialMonth: false,
    userContext: ctx,
  });
  const invoice = invoices.find(
    (transaction) =>
      transaction.isCreditCardInvoice && transaction.id === invoiceId,
  );

  if (!invoice) {
    throw new Error("Invoice is already paid or unavailable.");
  }

  if (amount > Math.abs(invoice.amount)) {
    throw new Error("Advance payment cannot exceed the remaining invoice.");
  }

  return invoice;
}

async function hasExistingInvoiceRepayment(
  supabase: SupabaseClient,
  userId: string,
  entryIdempotencyKey: string,
) {
  const { data, error } = await supabase
    .from("transactions")
    .select("id")
    .eq("user_id", userId)
    .eq("entry_kind", "repayment")
    .eq("entry_idempotency_key", entryIdempotencyKey)
    .maybeSingle();
  if (error?.code === "42703") return false;
  if (error) {
    throw new Error(`Unable to verify invoice repayment: ${error.message}`);
  }
  return Boolean(data?.id);
}

export async function createInvoiceAdvancePayment(
  input: CreateInvoiceAdvancePaymentInput,
) {
  const ctx = await getUserContext();
  const { createdAt, supabase, userId } = ctx;
  const {
    amount,
    date,
    entryIdempotencyKey,
    month,
    invoicePaymentMethodId,
    paymentMethodId,
  } = resolveInvoiceAdvancePaymentInput(input, createdAt);

  await assertValidInvoicePaymentMethod({
    supabase,
    userId,
    invoicePaymentMethodId,
    paymentMethodId,
  });
  try {
    await findAdvanceableInvoice({
      ctx,
      month,
      invoiceId: input.invoiceId,
      amount,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === "Invoice is already paid or unavailable." ||
        error.message ===
          "Advance payment cannot exceed the remaining invoice.") &&
      (await hasExistingInvoiceRepayment(supabase, userId, entryIdempotencyKey))
    ) {
      return;
    }
    throw error;
  }

  const { error } = await supabase.from("transactions").insert({
    amount,
    category_id: null,
    date,
    description: encryptDescription("transaction.invoiceAdvancePayment"),
    entry_idempotency_key: entryIdempotencyKey,
    entry_kind: "repayment",
    kind: "expense" satisfies DbTransactionKind,
    notes: encryptField(getInvoiceAdvancePaymentNote(input.invoiceId)),
    payment_method_id: paymentMethodId,
    related_invoice_id: input.invoiceId,
    user_id: userId,
  });

  if (error?.code === "23505") {
    return;
  }
  if (error) {
    throw new Error(`Unable to save invoice advance payment: ${error.message}`);
  }
}

function buildSubscriptionRows({
  date,
  amount,
  categoryId,
  description,
  paymentMethodId,
  userId,
}: {
  date: string;
  amount: number;
  categoryId: string | null;
  description: string;
  paymentMethodId: string | null;
  userId: string;
}) {
  const [year, month, day] = date.split("-").map(Number);
  const baseDate = new Date(year, month - 1, day);
  const encryptedDescription = encryptDescription(description);

  return Array.from({ length: 12 }, (_, index) => {
    const occurrenceDate = addMonthsClamped(baseDate, index);
    const dateValue = [
      occurrenceDate.getFullYear(),
      String(occurrenceDate.getMonth() + 1).padStart(2, "0"),
      String(occurrenceDate.getDate()).padStart(2, "0"),
    ].join("-");

    return {
      amount,
      category_id: categoryId,
      date: dateValue,
      description: encryptedDescription,
      kind: "expense" as DbTransactionKind,
      notes: encryptField(`subscription ${index + 1}/12`),
      payment_method_id: paymentMethodId,
      user_id: userId,
    };
  });
}

export async function createSubscription(input: CreateSubscriptionInput) {
  const { createdAt, supabase, userId } = await getUserContext();
  const description = assertNonEmptyString(input.description, "Subscription");
  const amount = Math.abs(input.amount);
  assertPositiveFiniteAmount(amount, "Amount");

  const categoryId = normalizeNullableId(input.category, "Category");
  const paymentMethodId = normalizeNullableId(
    input.paymentMethod,
    "Payment method",
  );
  const date = toIsoDate(input.nextDate);

  assertValidIsoDate(date);
  assertDateNotBeforeUserCreated(date, createdAt);
  await Promise.all([
    assertUserCategory(supabase, userId, categoryId),
    assertUserPaymentMethod(supabase, userId, paymentMethodId),
  ]);

  const rows = buildSubscriptionRows({
    date,
    amount,
    categoryId,
    description,
    paymentMethodId,
    userId,
  });

  const { error } = await supabase.from("transactions").insert(rows);

  if (error) {
    throw new Error(`Unable to save subscription: ${error.message}`);
  }
}

type SubscriptionReferenceRow = {
  category_id: string | null;
  description: string;
  id: string;
  notes: string | null;
  payment_method_id: string | null;
};

type SubscriptionOccurrenceRow = {
  date: string;
  id: string;
};

async function loadSubscriptionReference(
  supabase: SupabaseClient,
  userId: string,
  subscriptionId: string,
) {
  const { data: reference, error: referenceError } = await supabase
    .from("transactions")
    .select("id, description, category_id, payment_method_id, notes")
    .eq("id", subscriptionId)
    .eq("user_id", userId)
    .maybeSingle();

  if (referenceError) {
    throw new Error(`Unable to load subscription: ${referenceError.message}`);
  }

  const subscription = reference as SubscriptionReferenceRow | null;

  if (!subscription) {
    throw new Error("Subscription is invalid.");
  }

  const decryptedNotes = decryptField(subscription.notes);

  if (!decryptedNotes?.startsWith("subscription")) {
    throw new Error("Subscription is invalid.");
  }

  return subscription;
}

async function queryFutureSubscriptionOccurrences(
  supabase: SupabaseClient,
  userId: string,
  subscription: SubscriptionReferenceRow,
) {
  let query = supabase
    .from("transactions")
    .select("id, date, notes")
    .eq("user_id", userId)
    .eq("description", subscription.description)
    .gte("date", getTodayValue())
    .order("date", { ascending: true });

  query = subscription.category_id
    ? query.eq("category_id", subscription.category_id)
    : query.is("category_id", null);

  query = subscription.payment_method_id
    ? query.eq("payment_method_id", subscription.payment_method_id)
    : query.is("payment_method_id", null);

  const { data, error } = await query;

  if (error) {
    throw new Error(`Unable to load subscription charges: ${error.message}`);
  }

  const rows = (data ?? []) as Array<
    SubscriptionOccurrenceRow & { notes: string | null }
  >;
  const occurrences: SubscriptionOccurrenceRow[] = rows
    .filter((row) => decryptField(row.notes)?.startsWith("subscription"))
    .map(({ id, date }) => ({ id, date }));

  if (!occurrences.length) {
    throw new Error("No future subscription charges found.");
  }

  return occurrences;
}

async function getSubscriptionOccurrences(subscriptionId: string) {
  assertUuid(subscriptionId, "Subscription");
  const { supabase, userId } = await getUserContext();
  const subscription = await loadSubscriptionReference(
    supabase,
    userId,
    subscriptionId,
  );
  const occurrences = await queryFutureSubscriptionOccurrences(
    supabase,
    userId,
    subscription,
  );

  return { occurrences, subscription, supabase, userId };
}

function resolveUpdateSubscriptionInput(
  input: UpdateSubscriptionInput,
  createdAt: string | null,
) {
  const description = assertNonEmptyString(input.description, "Subscription");
  const amount = Math.abs(input.amount);
  assertPositiveFiniteAmount(amount, "Amount");

  const categoryId = normalizeNullableId(input.category, "Category");
  const paymentMethodId = normalizeNullableId(
    input.paymentMethod,
    "Payment method",
  );
  const date = toIsoDate(input.nextDate);

  assertValidIsoDate(date);
  assertDateNotBeforeUserCreated(date, createdAt);

  return { description, amount, categoryId, paymentMethodId, date };
}

async function relabelSubscriptionOccurrences(
  supabase: SupabaseClient,
  userId: string,
  occurrences: SubscriptionOccurrenceRow[],
) {
  const occurrenceIds = occurrences.map((occurrence) => occurrence.id);
  const { error } = await supabase
    .from("transactions")
    .update({ notes: encryptField(`subscription ${occurrences.length}/12`) })
    .in("id", occurrenceIds)
    .eq("user_id", userId);

  if (error) {
    throw new Error(`Unable to update subscription: ${error.message}`);
  }
}

async function applySubscriptionOccurrenceUpdates({
  supabase,
  userId,
  occurrences,
  baseDate,
  fields,
}: {
  supabase: SupabaseClient;
  userId: string;
  occurrences: SubscriptionOccurrenceRow[];
  baseDate: Date;
  fields: {
    amount: number;
    categoryId: string | null;
    description: string;
    paymentMethodId: string | null;
  };
}) {
  const encryptedDescription = encryptDescription(fields.description);
  const results = await Promise.all(
    occurrences.map((occurrence, index) =>
      supabase
        .from("transactions")
        .update({
          amount: fields.amount,
          category_id: fields.categoryId,
          date: toDateValue(addMonthsClamped(baseDate, index)),
          description: encryptedDescription,
          payment_method_id: fields.paymentMethodId,
        })
        .eq("id", occurrence.id)
        .eq("user_id", userId),
    ),
  );
  const error = results.find((result) => result.error)?.error;

  if (error) {
    throw new Error(`Unable to update subscription: ${error.message}`);
  }
}

export async function updateSubscription(input: UpdateSubscriptionInput) {
  const { createdAt } = await getUserContext();
  const { description, amount, categoryId, paymentMethodId, date } =
    resolveUpdateSubscriptionInput(input, createdAt);
  const { occurrences, supabase, userId } = await getSubscriptionOccurrences(
    input.id,
  );

  await Promise.all([
    assertUserCategory(supabase, userId, categoryId),
    assertUserPaymentMethod(supabase, userId, paymentMethodId),
  ]);

  const [year, month, day] = date.split("-").map(Number);
  const baseDate = new Date(year, month - 1, day);
  await relabelSubscriptionOccurrences(supabase, userId, occurrences);
  await applySubscriptionOccurrenceUpdates({
    supabase,
    userId,
    occurrences,
    baseDate,
    fields: { amount, categoryId, description, paymentMethodId },
  });
}

export async function setSubscriptionPaused(
  subscriptionId: string,
  paused: boolean,
) {
  const { occurrences, supabase, userId } =
    await getSubscriptionOccurrences(subscriptionId);
  const updates = occurrences.map((occurrence, index) =>
    supabase
      .from("transactions")
      .update({
        notes: encryptField(
          paused
            ? `subscription paused ${index + 1}/12`
            : `subscription ${index + 1}/12`,
        ),
      })
      .eq("id", occurrence.id)
      .eq("user_id", userId),
  );
  const results = await Promise.all(updates);
  const error = results.find((result) => result.error)?.error;

  if (error) {
    throw new Error(`Unable to update subscription status: ${error.message}`);
  }
}

export async function deleteSubscription(subscriptionId: string) {
  const { occurrences, supabase, userId } =
    await getSubscriptionOccurrences(subscriptionId);
  const occurrenceIds = occurrences.map((occurrence) => occurrence.id);
  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("user_id", userId)
    .in("id", occurrenceIds);

  if (error) {
    throw new Error(`Unable to delete subscription: ${error.message}`);
  }
}

export async function createPaymentMethod(
  input: CreatePaymentMethodInput,
  userContext?: AuthenticatedUserContext,
) {
  const { supabase, userId } = userContext ?? (await getUserContext());
  const name = assertNonEmptyString(input.name, "Payment method name");
  const creditLimit = Number(input.creditLimit ?? 0);
  const dueDay = input.type === "credit" ? (input.dueDay ?? null) : null;
  const closingDay =
    input.type === "credit" ? (input.closingDay ?? null) : null;

  if (!isEditablePaymentMethodType(input.type)) {
    throw new Error("Payment method type is invalid.");
  }

  if (!Number.isFinite(creditLimit) || creditLimit < 0) {
    throw new Error("Payment method credit limit is invalid.");
  }

  assertValidMonthDay(dueDay, "Payment method due day");
  assertValidMonthDay(closingDay, "Payment method closing day");

  const { error } = await supabase.from("payment_methods").insert({
    balance_tracking_enabled: input.balanceTrackingEnabled ?? false,
    closing_day: closingDay,
    credit_limit: creditLimit,
    due_day: dueDay,
    ...(input.id ? { id: input.id } : {}),
    name,
    type: input.type,
    user_id: userId,
  });

  if (error) {
    throw new Error(`Unable to save payment method: ${error.message}`);
  }
}

function resolveUpdatePaymentMethodInput(input: UpdatePaymentMethodInput) {
  const name = assertNonEmptyString(input.name, "Payment method name");
  const creditLimit = Number(input.creditLimit ?? 0);
  const dueDay = input.type === "credit" ? (input.dueDay ?? null) : null;
  const closingDay =
    input.type === "credit" ? (input.closingDay ?? null) : null;

  if (!isEditablePaymentMethodType(input.type)) {
    throw new Error("Payment method type is invalid.");
  }

  if (!Number.isFinite(creditLimit) || creditLimit < 0) {
    throw new Error("Payment method credit limit is invalid.");
  }

  assertValidMonthDay(dueDay, "Payment method due day");
  assertValidMonthDay(closingDay, "Payment method closing day");

  return { name, creditLimit, dueDay, closingDay, type: input.type };
}

export async function updatePaymentMethod(
  input: UpdatePaymentMethodInput,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(input.id, "Payment method");
  const { name, creditLimit, dueDay, closingDay, type } =
    resolveUpdatePaymentMethodInput(input);
  const { supabase, userId } = await getPaymentMethodForMutation(
    input.id,
    userContext,
  );

  const { error } = await supabase
    .from("payment_methods")
    .update({
      ...(input.balanceTrackingEnabled === undefined
        ? {}
        : { balance_tracking_enabled: input.balanceTrackingEnabled }),
      closing_day: closingDay,
      credit_limit: creditLimit,
      due_day: dueDay,
      name,
      type,
    })
    .eq("id", input.id)
    .eq("user_id", userId);

  if (error) {
    throw new Error(`Unable to update payment method: ${error.message}`);
  }
}

export async function deletePaymentMethod(
  paymentMethodId: string,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(paymentMethodId, "Payment method");
  const { supabase } = await getPaymentMethodForMutation(
    paymentMethodId,
    userContext,
  );
  const { error } = await supabase.rpc("delete_payment_method_if_empty", {
    p_payment_method_id: paymentMethodId,
  });

  if (error) {
    if (error.message.includes("Payment method cannot be deleted")) {
      throw new Error(error.message);
    }
    if (error.message.includes("Payment method not found")) {
      throw new Error("Payment method not found.");
    }
    throw new Error(`Unable to delete payment method: ${error.message}`);
  }
}

function resolveGoalMetadata(
  input: CreateGoalInput | UpdateGoalInput,
  createdAt: string | null,
) {
  const name = assertNonEmptyString(input.name, "Goal name");
  const icon = assertNonEmptyString(input.icon, "Goal icon", 32);
  const targetAmount = Number(input.targetAmount);
  const deadline = toIsoDate(input.deadline);

  assertPositiveFiniteAmount(targetAmount, "Target amount");
  assertValidIsoDate(deadline);
  assertDateNotBeforeUserCreated(deadline, createdAt);
  assertValidColor(input.color);

  return { name, icon, targetAmount, deadline };
}

export async function createGoal(
  input: CreateGoalInput,
  userContext?: AuthenticatedUserContext,
) {
  const { createdAt, supabase, userId } =
    userContext ?? (await getUserContext());
  const { name, icon, targetAmount, deadline } = resolveGoalMetadata(
    input,
    createdAt,
  );
  const currentAmount = Number(input.currentAmount ?? 0);
  if (!Number.isFinite(currentAmount) || currentAmount < 0) {
    throw new Error("Current amount is invalid.");
  }

  const { error } = await supabase.from("goals").insert({
    ...(input.id ? { id: input.id } : {}),
    color: input.color,
    current_amount: Math.min(currentAmount, targetAmount),
    deadline,
    icon,
    name,
    target_amount: targetAmount,
    user_id: userId,
  });

  if (error) {
    throw new Error(`Unable to save goal: ${error.message}`);
  }
}

export async function updateGoal(
  input: UpdateGoalInput,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(input.id, "Goal");
  const { createdAt, supabase, userId } =
    userContext ?? (await getUserContext());
  const { name, icon, targetAmount, deadline } = resolveGoalMetadata(
    input,
    createdAt,
  );

  const { error } = await supabase
    .from("goals")
    .update({
      color: input.color,
      deadline,
      icon,
      name,
      target_amount: targetAmount,
    })
    .eq("id", input.id)
    .eq("user_id", userId);

  if (error) {
    throw new Error(`Unable to update goal: ${error.message}`);
  }
}

export async function addGoalFunds(
  goalId: string,
  amount: number,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(goalId, "Goal");
  assertPositiveFiniteAmount(amount, "Amount");
  const { supabase, userId } = userContext ?? (await getUserContext());

  const { data, error } = await supabase.rpc("add_goal_funds", {
    p_goal_id: goalId,
    p_user_id: userId,
    p_amount: amount,
  });

  if (error) {
    throw new Error(`Unable to add goal funds: ${error.message}`);
  }

  if (!data) {
    throw new Error("Goal not found.");
  }
}

export async function deleteGoal(
  goalId: string,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(goalId, "Goal");
  const { supabase, userId } = userContext ?? (await getUserContext());
  const { error } = await supabase
    .from("goals")
    .delete()
    .eq("id", goalId)
    .eq("user_id", userId);

  if (error) {
    throw new Error(`Unable to delete goal: ${error.message}`);
  }
}

export async function archiveGoal(
  goalId: string,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(goalId, "Goal");
  const { supabase, userId } = userContext ?? (await getUserContext());
  const { error } = await supabase
    .from("goals")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", goalId)
    .eq("user_id", userId)
    .is("deleted_at", null);

  if (error) {
    throw new Error(`Unable to archive goal: ${error.message}`);
  }
}

export async function createCategory(
  input: CreateCategoryInput,
  userContext?: AuthenticatedUserContext,
) {
  const { supabase, userId } = userContext ?? (await getUserContext());
  const name = assertNonEmptyString(input.name, "Category name");
  const monthlyLimit = Number(input.monthlyLimit ?? 0);

  if (!isCategoryGroup(input.group)) {
    throw new Error("Category group is invalid.");
  }

  if (!Number.isFinite(monthlyLimit) || monthlyLimit < 0) {
    throw new Error("Category monthly limit is invalid.");
  }

  const { error } = await supabase.from("categories").insert({
    ...(input.id ? { id: input.id } : {}),
    group_type: input.group,
    icon: toCategoryIcon(input.name, input.icon),
    is_default: false,
    monthly_limit: monthlyLimit,
    name,
    user_id: userId,
  });

  if (error) {
    throw new Error(`Unable to save category: ${error.message}`);
  }
}

export async function updateCategory(
  input: UpdateCategoryInput,
  userContext?: AuthenticatedUserContext,
) {
  const name = assertNonEmptyString(input.name, "Category name");
  const monthlyLimit = Number(input.monthlyLimit ?? 0);

  if (!isCategoryGroup(input.group)) {
    throw new Error("Category group is invalid.");
  }

  if (!Number.isFinite(monthlyLimit) || monthlyLimit < 0) {
    throw new Error("Category monthly limit is invalid.");
  }

  const { supabase, userId } = await getCategoryForMutation(
    input.id,
    userContext,
  );

  const { error } = await supabase
    .from("categories")
    .update({
      group_type: input.group,
      icon: toCategoryIcon(input.name, input.icon),
      monthly_limit: monthlyLimit,
      name,
    })
    .eq("id", input.id)
    .eq("user_id", userId);

  if (error) {
    throw new Error(`Unable to update category: ${error.message}`);
  }
}

export async function archiveCategory(
  categoryId: string,
  userContext?: AuthenticatedUserContext,
) {
  const { supabase, userId } = await getCategoryForMutation(
    categoryId,
    userContext,
  );
  const { error } = await supabase
    .from("categories")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", categoryId)
    .eq("user_id", userId);
  if (error) throw new Error(`Unable to archive category: ${error.message}`);
}

export async function deleteCategory(
  categoryId: string,
  userContext?: AuthenticatedUserContext,
) {
  const { supabase, userId } = await getCategoryForMutation(
    categoryId,
    userContext,
  );
  const references = await Promise.all([
    supabase
      .from("transactions")
      .select("id")
      .eq("user_id", userId)
      .eq("category_id", categoryId)
      .limit(1),
    supabase
      .from("fixed_commitments")
      .select("id")
      .eq("user_id", userId)
      .eq("category_id", categoryId)
      .limit(1),
    supabase
      .from("installment_retirement_allocations")
      .select("id")
      .eq("user_id", userId)
      .eq("target_type", "category")
      .eq("target_id", categoryId)
      .limit(1),
  ]);
  const referenceError = references.find((result) => result.error)?.error;
  if (referenceError) {
    throw new Error(
      `Unable to check category references: ${referenceError.message}`,
    );
  }
  if (references.some((result) => (result.data ?? []).length > 0)) {
    throw new Error("Category has history; archive it instead of deleting it.");
  }

  const { error } = await supabase
    .from("categories")
    .delete()
    .eq("id", categoryId)
    .eq("user_id", userId);
  if (error) throw new Error(`Unable to delete category: ${error.message}`);
}

function resolveUpdateTransactionInput(input: UpdateTransactionInput) {
  const amount = Math.abs(input.amount);
  const date = toIsoDate(input.date);
  const description = assertNonEmptyString(input.description, "Description");

  assertPositiveFiniteAmount(amount, "Amount");
  assertValidIsoDate(date);

  if (!isTransactionKind(input.type)) {
    throw new Error("Transaction type is invalid.");
  }

  const categoryId =
    input.type === "income" || input.category === "none"
      ? null
      : input.category;
  const paymentMethodId =
    input.paymentMethod === "none" ? null : input.paymentMethod;

  return {
    amount,
    date,
    description,
    categoryId,
    paymentMethodId,
    kind: input.type,
    countsTowardFunMoney:
      input.type === "expense" && input.countsTowardFunMoney === true,
  };
}

export async function updateTransaction(
  input: UpdateTransactionInput,
  userContext?: AuthenticatedUserContext,
) {
  const { supabase, userId } = userContext ?? (await getUserContext());
  assertUuid(input.id, "Transaction");
  const {
    amount,
    date,
    description,
    categoryId,
    paymentMethodId,
    kind,
    countsTowardFunMoney,
  } = resolveUpdateTransactionInput(input);

  await Promise.all([
    assertUserCategory(supabase, userId, categoryId),
    assertUserPaymentMethod(supabase, userId, paymentMethodId),
  ]);

  const { error } = await supabase
    .from("transactions")
    .update({
      amount,
      category_id: categoryId,
      counts_toward_fun_money: countsTowardFunMoney,
      date,
      description: encryptDescription(description),
      kind,
      notes: encryptField(input.notes?.trim() || null),
      payment_method_id: paymentMethodId,
    })
    .eq("id", input.id)
    .eq("user_id", userId);

  if (error) {
    throw new Error(`Unable to update transaction: ${error.message}`);
  }
}

export async function deleteTransaction(
  transactionId: string,
  userContext?: AuthenticatedUserContext,
) {
  await setTransactionDeletedState(transactionId, true, userContext);
}

function parseInstallmentDeletePreview(
  value: unknown,
): InstallmentDeletePreview {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Unable to preview installment deletion.");
  }
  const preview = value as Record<string, unknown>;
  if (
    typeof preview.planId !== "string" ||
    typeof preview.canDelete !== "boolean" ||
    typeof preview.occurrenceCount !== "number" ||
    !Array.isArray(preview.blockers) ||
    !preview.blockers.every((blocker) => typeof blocker === "string")
  ) {
    throw new Error("Unable to preview installment deletion.");
  }
  return preview as InstallmentDeletePreview;
}

export async function previewDeleteInstallment(
  planId: string,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(planId, "Installment plan");
  const { supabase } = userContext ?? (await getUserContext());
  const { data, error } = await supabase.rpc("preview_delete_installment", {
    p_plan_id: planId,
  });
  if (error)
    throw new Error(`Unable to preview installment deletion: ${error.message}`);
  return parseInstallmentDeletePreview(data);
}

async function runInstallmentLifecycleRpc(
  operation: "delete" | "restore",
  planId: string,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(planId, "Installment plan");
  const { supabase } = userContext ?? (await getUserContext());
  const functionName =
    operation === "delete" ? "delete_installment" : "restore_installment";
  const { error } = await supabase.rpc(functionName, { p_plan_id: planId });
  if (error)
    throw new Error(`Unable to ${operation} installment: ${error.message}`);
}

export async function deleteInstallment(
  planId: string,
  userContext?: AuthenticatedUserContext,
) {
  await runInstallmentLifecycleRpc("delete", planId, userContext);
}

export async function restoreInstallment(
  planId: string,
  userContext?: AuthenticatedUserContext,
) {
  await runInstallmentLifecycleRpc("restore", planId, userContext);
}

export async function restoreTransaction(
  transactionId: string,
  userContext?: AuthenticatedUserContext,
) {
  await setTransactionDeletedState(transactionId, false, userContext);
}

async function setTransactionDeletedState(
  transactionId: string,
  deleted: boolean,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(transactionId, "Transaction");
  const { supabase, userId } = userContext ?? (await getUserContext());
  const operation = deleted ? "delete" : "restore";
  let update = supabase
    .from("transactions")
    .update({ deleted_at: deleted ? new Date().toISOString() : null })
    .eq("id", transactionId)
    .eq("user_id", userId);
  update = deleted
    ? update.is("deleted_at", null)
    : update.not("deleted_at", "is", null);
  const { error } = await update.select("id").maybeSingle();

  if (error)
    throw new Error(`Unable to ${operation} transaction: ${error.message}`);
  const { data: persisted, error: readError } = await supabase
    .from("transactions")
    .select("id, deleted_at")
    .eq("id", transactionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (readError) {
    throw new Error(
      `Unable to verify transaction ${operation}: ${readError.message}`,
    );
  }
  if (!persisted) throw new Error("Transaction not found.");
  if ((persisted.deleted_at !== null) !== deleted) {
    throw new Error(`Unable to verify transaction ${operation}.`);
  }
}

async function getUserTransactionById(
  supabase: SupabaseClient,
  userId: string,
  transactionId: string,
) {
  const { data, error } = await supabase
    .from("transactions")
    .select(transactionSelect)
    .eq("id", transactionId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Unable to load transaction: ${error.message}`);
  }

  if (!data) {
    throw new Error("Transaction not found.");
  }

  return toTransaction(data as unknown as TransactionRow);
}

export async function getTransactionById(
  transactionId: string,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(transactionId, "Transaction");
  const context = userContext ?? (await getUserContext());
  return getUserTransactionById(
    context.supabase,
    context.userId,
    transactionId,
  );
}

async function getInstallmentGroupTransactions(
  supabase: SupabaseClient,
  userId: string,
  installmentGroupId: string,
) {
  const { data, error } = await supabase
    .from("transactions")
    .select(transactionSelect)
    .eq("user_id", userId)
    .eq("installment_group_id", installmentGroupId);

  if (error) {
    throw new Error(`Unable to load installments: ${error.message}`);
  }

  return ((data ?? []) as unknown as TransactionRow[]).map(toTransaction);
}

async function resolveInstallmentIdsToDelete({
  supabase,
  userId,
  input,
  selectedTransaction,
}: {
  supabase: SupabaseClient;
  userId: string;
  input: DeleteInstallmentsInput;
  selectedTransaction: Transaction;
}) {
  const installments = await getInstallmentGroupTransactions(
    supabase,
    userId,
    selectedTransaction.installmentGroupId as string,
  );
  const selectedInstallments = selectInstallmentsForDeletion({
    scope: input.scope,
    selectedTransaction,
    transactions: installments,
  });

  return selectedInstallments.map((transaction) => transaction.id);
}

async function deleteInstallmentsByIds({
  supabase,
  userId,
  installmentGroupId,
  ids,
}: {
  supabase: SupabaseClient;
  userId: string;
  installmentGroupId: string;
  ids: string[];
}) {
  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("user_id", userId)
    .eq("installment_group_id", installmentGroupId)
    .in("id", ids);

  if (error) {
    throw new Error(`Unable to delete installments: ${error.message}`);
  }
}

export async function deleteInstallments(input: DeleteInstallmentsInput) {
  assertUuid(input.transactionId, "Transaction");
  const { supabase, userId } = await getUserContext();

  if (input.scope === "single") {
    await deleteTransaction(input.transactionId);
    return;
  }

  const selectedTransaction = await getUserTransactionById(
    supabase,
    userId,
    input.transactionId,
  );

  if (!isInstallmentTransaction(selectedTransaction)) {
    await deleteTransaction(input.transactionId);
    return;
  }

  const selectedIds = await resolveInstallmentIdsToDelete({
    supabase,
    userId,
    input,
    selectedTransaction,
  });

  if (!selectedIds.length) {
    return;
  }

  await deleteInstallmentsByIds({
    supabase,
    userId,
    installmentGroupId: selectedTransaction.installmentGroupId as string,
    ids: selectedIds,
  });
}

export async function advanceInstallments(
  input: AdvanceInstallmentsInput,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(input.transactionId, "Transaction");

  if (!/^\d{4}-\d{2}$/.exec(input.targetMonth)) {
    throw new Error("Target month is invalid.");
  }

  const { supabase, userId } = userContext ?? (await getUserContext());
  const selectedTransaction = await getUserTransactionById(
    supabase,
    userId,
    input.transactionId,
  );

  if (!isInstallmentTransaction(selectedTransaction)) {
    throw new Error("Transaction is not an installment.");
  }

  const installments = await getInstallmentGroupTransactions(
    supabase,
    userId,
    selectedTransaction.installmentGroupId as string,
  );
  const selectedInstallments = selectInstallmentsForPrepayment({
    count: input.count,
    currentMonth: input.targetMonth,
    scope: input.scope ?? "remaining",
    selectedTransaction,
    transactions: installments,
  });
  const selectedIds = selectedInstallments.map((transaction) => transaction.id);

  if (!selectedIds.length) {
    throw new Error("No remaining future installments to advance.");
  }

  const { error } = await supabase
    .from("transactions")
    .update({
      advanced_at: new Date().toISOString(),
      advanced_to_month: input.targetMonth,
    })
    .eq("user_id", userId)
    .eq(
      "installment_group_id",
      selectedTransaction.installmentGroupId as string,
    )
    .in("id", selectedIds);

  if (error) {
    throw new Error(`Unable to advance installments: ${error.message}`);
  }
}

export async function completeInstallment(
  transactionId: string,
  userContext?: AuthenticatedUserContext,
) {
  assertUuid(transactionId, "Transaction");
  const ctx = userContext ?? (await getUserContext());
  const selected = await getUserTransactionById(
    ctx.supabase,
    ctx.userId,
    transactionId,
  );
  if (!isInstallmentTransaction(selected)) {
    throw new Error("Transaction is not an installment.");
  }
  const { error } = await ctx.supabase
    .from("transactions")
    .update({ installment_completed_at: new Date().toISOString() })
    .eq("user_id", ctx.userId)
    .eq("installment_group_id", selected.installmentGroupId as string)
    .is("deleted_at", null);
  if (error)
    throw new Error(`Unable to complete installments: ${error.message}`);
}

export async function previewInstallmentPrepayment(
  input: AdvanceInstallmentsInput,
): Promise<InstallmentPrepaymentPreview> {
  assertUuid(input.transactionId, "Transaction");

  if (!/^\d{4}-\d{2}$/.exec(input.targetMonth)) {
    throw new Error("Target month is invalid.");
  }

  const { supabase, userId } = await getUserContext();
  const selectedTransaction = await getUserTransactionById(
    supabase,
    userId,
    input.transactionId,
  );

  if (!isInstallmentTransaction(selectedTransaction)) {
    throw new Error("Transaction is not an installment.");
  }

  const installments = await getInstallmentGroupTransactions(
    supabase,
    userId,
    selectedTransaction.installmentGroupId as string,
  );
  const selectedInstallments = selectInstallmentsForPrepayment({
    currentMonth: input.targetMonth,
    scope: input.scope ?? "remaining",
    selectedTransaction,
    transactions: installments,
  });
  const summary = getInstallmentPrepaymentSummary(selectedInstallments);

  return {
    count: summary.count,
    installments: selectedInstallments.map((transaction) => ({
      amount: Math.abs(transaction.amount),
      date: transaction.date,
      id: transaction.id,
    })),
    targetMonth: input.targetMonth,
    totalAmount: summary.totalAmount,
  };
}

function getSubscriptionGroupQuery(
  supabase: SupabaseClient,
  userId: string,
  subscription: SubscriptionReferenceRow,
) {
  let query = supabase
    .from("transactions")
    .select("id, date, notes")
    .eq("user_id", userId)
    .eq("description", subscription.description);

  query = subscription.category_id
    ? query.eq("category_id", subscription.category_id)
    : query.is("category_id", null);

  query = subscription.payment_method_id
    ? query.eq("payment_method_id", subscription.payment_method_id)
    : query.is("payment_method_id", null);

  return query;
}

async function resolveSubscriptionOccurrenceIdsToDelete({
  supabase,
  userId,
  subscription,
  input,
}: {
  supabase: SupabaseClient;
  userId: string;
  subscription: SubscriptionReferenceRow;
  input: DeleteSubscriptionOccurrencesInput;
}) {
  const { data, error } = await getSubscriptionGroupQuery(
    supabase,
    userId,
    subscription,
  ).order("date", { ascending: true });

  if (error) {
    throw new Error(`Unable to load subscription charges: ${error.message}`);
  }

  const rows = (data ?? []) as Array<
    SubscriptionOccurrenceRow & { notes: string | null }
  >;
  const occurrences: SubscriptionOccurrenceRow[] = rows
    .filter((row) => decryptField(row.notes)?.startsWith("subscription"))
    .map(({ id, date }) => ({ id, date }));
  const selectedOccurrence = occurrences.find(
    (occurrence) => occurrence.id === input.transactionId,
  );

  if (!selectedOccurrence) {
    throw new Error("Subscription occurrence not found.");
  }

  return selectSubscriptionOccurrencesForDeletion({
    occurrences,
    scope: input.scope,
    selectedOccurrence,
    today: getTodayValue(),
  }).map((occurrence) => occurrence.id);
}

async function deleteSubscriptionOccurrencesByIds(
  supabase: SupabaseClient,
  userId: string,
  ids: string[],
) {
  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("user_id", userId)
    .in("id", ids);

  if (error) {
    throw new Error(`Unable to delete subscription charges: ${error.message}`);
  }
}

export async function deleteSubscriptionOccurrences(
  input: DeleteSubscriptionOccurrencesInput,
) {
  assertUuid(input.transactionId, "Transaction");
  const { supabase, userId } = await getUserContext();
  const subscription = await loadSubscriptionReference(
    supabase,
    userId,
    input.transactionId,
  );

  if (input.scope === "single") {
    await deleteTransaction(input.transactionId);
    return;
  }

  const selectedIds = await resolveSubscriptionOccurrenceIdsToDelete({
    supabase,
    userId,
    subscription,
    input,
  });

  await deleteSubscriptionOccurrencesByIds(supabase, userId, selectedIds);
}

function resolveMonthRange(month: string | undefined, includeFuture: boolean) {
  if (!month) return null;
  return includeFuture ? getMonthRange(month) : getCollectedMonthRange(month);
}

function resolveQueryStart(
  monthRange: ReturnType<typeof getMonthRange> | null,
  useFinancialMonth: boolean,
  includeCreditCardInvoices: boolean,
) {
  if (!monthRange) return null;
  if (useFinancialMonth) {
    return `${getPreviousMonthValue(monthRange.month)}-01`;
  }
  if (includeCreditCardInvoices) {
    // The selected invoice may use an earlier closing day, and its immediately
    // preceding invoice can therefore start in the third prior calendar month.
    return `${getMonthOffsetValue(monthRange.month, -3)}-01`;
  }
  return monthRange.start;
}

function finalizeTransactionRows(
  rows: TransactionRow[],
  params: {
    balanceAdjustments: CreditCardBalanceAdjustment[];
    filterByMonth: typeof filterByFinancialMonth;
    includeCreditCardInvoices: boolean;
    includeFuture: boolean;
    includePausedSubscriptions?: boolean;
    includePrevious: boolean;
    monthRange: ReturnType<typeof getMonthRange> | null;
    preserveCreditCardInvoicePurchases: boolean;
  },
) {
  const transactions = rows.map(toTransaction).filter(
    (transaction) =>
      !transaction.notes?.startsWith("subscription") ||
      shouldShowSubscriptionOccurrenceInTransactionHistory({
        includePausedSubscriptions: params.includePausedSubscriptions,
        occurrence: transaction,
      }),
  );
  const filteredTransactions = params.monthRange
    ? params.filterByMonth(
        transactions,
        params.monthRange.month,
        params.includePrevious,
      )
    : transactions;
  const resultTransactions =
    params.includeCreditCardInvoices && params.monthRange
      ? withCreditCardInvoiceTransactions({
          balanceAdjustments: params.balanceAdjustments,
          month: params.monthRange.month,
          preservePurchases: params.preserveCreditCardInvoicePurchases,
          sourceTransactions: transactions,
          visibleTransactions: filteredTransactions,
        })
      : filteredTransactions;

  return params.includeFuture
    ? markPlannedTransactions(resultTransactions)
    : resultTransactions;
}

function needsReimbursementContext(transaction: Transaction) {
  return (
    transaction.entryKind === "reimbursement" ||
    transaction.entryIdempotencyKey?.endsWith(":expense") === true
  );
}

async function enrichTransactionsWithReimbursementContext(
  transactions: Transaction[],
  supabase: SupabaseClient,
) {
  const persistedTransactions = transactions.filter(({ id }) => isUuid(id));
  if (!persistedTransactions.some(needsReimbursementContext))
    return transactions;

  const { data, error } = await supabase.rpc(
    "get_transaction_reimbursement_context",
    { p_transaction_ids: persistedTransactions.map(({ id }) => id) },
  );
  if (error) {
    throw new Error(`Unable to load reimbursement context: ${error.message}`);
  }

  const contexts = new Map(
    ((Array.isArray(data) ? data : []) as ReimbursementContextRow[]).map(
      (context) => [context.transaction_id, context],
    ),
  );

  return transactions.map((transaction) => {
    const context = contexts.get(transaction.id);
    if (!context) return transaction;

    return {
      ...transaction,
      originalExpenseSummary: {
        amount: Number(context.original_amount),
        description: decryptDescription(context.original_description) ?? "",
        id: context.original_transaction_id,
      },
      reimbursementGroupId: context.reimbursement_group_id,
      reimbursementSummary: {
        grossAmount: Number(context.gross_amount),
        netAmount: Number(context.net_amount),
        pendingAmount: Number(context.pending_amount),
        reimbursedAmount: Number(context.reimbursed_amount),
      },
      sharedExpenseMembers: (context.members ?? []).map((member) => ({
        amount: Number(member.amount),
        id: member.id,
        name: decryptField(member.name) ?? "",
        notes: decryptField(member.notes),
        receivedAt: member.receivedAt ?? null,
        reimbursementTransactionId: member.reimbursementTransactionId ?? null,
        status: member.status,
      })),
    };
  });
}

function applyTransactionDateRange<
  Query extends {
    gte: (column: string, value: string) => Query;
    lte: (column: string, value: string) => Query;
  },
>(
  query: Query,
  params: {
    dateFrom?: string;
    dateTo?: string;
    includeFuture: boolean;
    includePrevious: boolean;
    monthRange: ReturnType<typeof getMonthRange> | null;
    queryStart: string | null;
  },
): Query {
  let rangedQuery = query;

  if (params.dateFrom) {
    rangedQuery = rangedQuery.gte("date", params.dateFrom);
  }
  if (params.dateTo) {
    rangedQuery = rangedQuery.lte("date", params.dateTo);
  }

  if (!params.monthRange) {
    return params.includeFuture
      ? rangedQuery
      : rangedQuery.lte("date", getTodayValue());
  }

  const rangeQuery = rangedQuery.lte("date", params.monthRange.end);
  return !params.includePrevious && params.queryStart
    ? rangeQuery.gte("date", params.queryStart)
    : rangeQuery;
}

async function fetchAdvancedInstallmentRows(
  supabase: SupabaseClient,
  userId: string,
  targetMonth: string,
) {
  const { data, error } = await supabase
    .from("transactions")
    .select(transactionSelect)
    .eq("user_id", userId)
    .eq("advanced_to_month", targetMonth)
    .is("deleted_at", null)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error && error.code !== "42703") {
    throw new Error(`Unable to load advanced installments: ${error.message}`);
  }

  return (data ?? []) as unknown as TransactionRow[];
}

function mergeAdvancedInstallmentRows(
  rows: TransactionRow[],
  advancedRows: TransactionRow[],
) {
  const merged = [...rows];
  const existingIds = new Set(merged.map((row) => row.id));

  for (const row of advancedRows) {
    if (!existingIds.has(row.id)) {
      merged.push(row);
      existingIds.add(row.id);
    }
  }

  return merged;
}

type FetchTransactionRowsParams = {
  categoryId?: string;
  dateFrom?: string;
  dateTo?: string;
  includeFuture: boolean;
  includePrevious: boolean;
  limit?: number;
  monthRange: ReturnType<typeof getMonthRange> | null;
  offset?: number;
  paymentMethodId?: string;
  queryStart: string | null;
  type?: TransactionType;
};

async function resolvePrimaryTransactionRows({
  supabase,
  userId,
  params,
  data,
}: {
  supabase: SupabaseClient;
  userId: string;
  params: FetchTransactionRowsParams;
  data: unknown;
}) {
  const rows = [...((data ?? []) as unknown as TransactionRow[])];

  if (!params.monthRange || !params.includeFuture) {
    return rows;
  }

  const advancedRows = await fetchAdvancedInstallmentRows(
    supabase,
    userId,
    params.monthRange.month,
  );
  return mergeAdvancedInstallmentRows(rows, advancedRows);
}

async function fetchLegacyTransactionRows(
  supabase: SupabaseClient,
  userId: string,
  params: FetchTransactionRowsParams,
) {
  let fallbackQuery = applyTransactionDateRange(
    supabase
      .from("transactions")
      .select(transactionSelectWithoutAdvancedMetadata)
      .eq("user_id", userId)
      .is("deleted_at", null)
      .order("date", { ascending: false })
      .order("created_at", { ascending: false }),
    params,
  );
  if (params.type) fallbackQuery = fallbackQuery.eq("kind", params.type);
  if (params.categoryId) {
    fallbackQuery = fallbackQuery.eq("category_id", params.categoryId);
  }
  if (params.paymentMethodId) {
    fallbackQuery = fallbackQuery.eq(
      "payment_method_id",
      params.paymentMethodId,
    );
  }
  if (params.offset !== undefined && params.limit) {
    fallbackQuery = fallbackQuery.range(
      params.offset,
      params.offset + params.limit - 1,
    );
  } else if (params.limit) {
    fallbackQuery = fallbackQuery.limit(params.limit);
  }
  const { data, error } = await fallbackQuery;

  if (error) {
    throw new Error(`Unable to load transactions: ${error.message}`);
  }

  return (data ?? []) as unknown as TransactionRow[];
}

async function fetchTransactionRows(
  supabase: SupabaseClient,
  userId: string,
  params: FetchTransactionRowsParams,
) {
  let query = applyTransactionDateRange(
    supabase
      .from("transactions")
      .select(transactionSelect)
      .eq("user_id", userId)
      .is("deleted_at", null)
      .order("date", { ascending: false })
      .order("created_at", { ascending: false }),
    params,
  );

  if (params.type) query = query.eq("kind", params.type);
  if (params.categoryId) query = query.eq("category_id", params.categoryId);
  if (params.paymentMethodId) {
    query = query.eq("payment_method_id", params.paymentMethodId);
  }
  if (params.offset !== undefined && params.limit) {
    query = query
      .order("id")
      .range(params.offset, params.offset + params.limit - 1);
  } else if (params.limit) {
    query = query.limit(params.limit);
  }

  const { data, error } = await query;

  if (!error) {
    return resolvePrimaryTransactionRows({ supabase, userId, params, data });
  }

  if (error.code !== "42703") {
    throw new Error(`Unable to load transactions: ${error.message}`);
  }

  return fetchLegacyTransactionRows(supabase, userId, params);
}

async function fetchCreditCardBalanceAdjustments(
  supabase: SupabaseClient,
  userId: string,
  options: {
    end: string;
    start: string;
  },
): Promise<CreditCardBalanceAdjustment[]> {
  const { data, error } = await supabase
    .from("account_balance_entries")
    .select("amount, effective_date, payment_method_id")
    .eq("user_id", userId)
    .eq("entry_type", "adjustment")
    .gte("effective_date", options.start)
    .lte("effective_date", options.end);

  if (error) {
    throw new Error(
      `Unable to load credit card balance adjustments: ${error.message}`,
    );
  }

  return (data ?? []).map((adjustment) => ({
    amount: Number(adjustment.amount),
    effectiveDate: adjustment.effective_date,
    paymentMethodId: adjustment.payment_method_id,
  }));
}

export type ListTransactionsOptions = {
  categoryId?: string;
  from?: string;
  includeCreditCardInvoices?: boolean;
  includePausedSubscriptions?: boolean;
  preserveCreditCardInvoicePurchases?: boolean;
  includePrevious?: boolean;
  includeFuture?: boolean;
  month?: string;
  offset?: number;
  paymentMethodId?: string;
  to?: string;
  type?: TransactionType;
  useFinancialMonth?: boolean;
  limit?: number;
  userContext?: Awaited<ReturnType<typeof getUserContext>>;
};

function resolveListTransactionsRangeFlags(options?: ListTransactionsOptions) {
  return {
    includePrevious: options?.includePrevious ?? false,
    includeFuture: options?.includeFuture ?? false,
  };
}

function resolveListTransactionsInvoiceFlags(
  options?: ListTransactionsOptions,
) {
  return {
    includeCreditCardInvoices: options?.includeCreditCardInvoices ?? false,
    useFinancialMonth: options?.useFinancialMonth ?? false,
    preserveCreditCardInvoicePurchases:
      options?.preserveCreditCardInvoicePurchases ?? false,
  };
}

function resolveListTransactionsFlags(options?: ListTransactionsOptions) {
  return {
    ...resolveListTransactionsRangeFlags(options),
    ...resolveListTransactionsInvoiceFlags(options),
  };
}

function resolveListTransactionsQueryPlan(
  options: ListTransactionsOptions | undefined,
  flags: ReturnType<typeof resolveListTransactionsFlags>,
) {
  const monthRange = resolveMonthRange(options?.month, flags.includeFuture);
  const queryStart = resolveQueryStart(
    monthRange,
    flags.useFinancialMonth,
    flags.includeCreditCardInvoices,
  );
  const filterByMonth = flags.useFinancialMonth
    ? filterByFinancialMonth
    : filterByTransactionMonth;

  return { monthRange, queryStart, filterByMonth };
}

export async function listTransactions(options?: ListTransactionsOptions) {
  const ctx = options?.userContext ?? (await getUserContext());
  const { supabase, userId } = ctx;
  const flags = resolveListTransactionsFlags(options);
  const { monthRange, queryStart, filterByMonth } =
    resolveListTransactionsQueryPlan(options, flags);

  const rows = await fetchTransactionRows(supabase, userId, {
    categoryId: options?.categoryId,
    dateFrom: options?.from,
    dateTo: options?.to,
    includeFuture: flags.includeFuture,
    includePrevious: flags.includePrevious,
    limit: options?.limit,
    monthRange,
    offset: options?.offset,
    paymentMethodId: options?.paymentMethodId,
    queryStart,
    type: options?.type,
  });
  const balanceAdjustments =
    flags.includeCreditCardInvoices && monthRange && queryStart
      ? await fetchCreditCardBalanceAdjustments(supabase, userId, {
          end: monthRange.end,
          start: queryStart,
        })
      : [];

  const transactions = finalizeTransactionRows(rows, {
    balanceAdjustments,
    filterByMonth,
    includeCreditCardInvoices: flags.includeCreditCardInvoices,
    includeFuture: flags.includeFuture,
    includePausedSubscriptions: options?.includePausedSubscriptions,
    includePrevious: flags.includePrevious,
    monthRange,
    preserveCreditCardInvoicePurchases:
      flags.preserveCreditCardInvoicePurchases,
  });

  return enrichTransactionsWithReimbursementContext(transactions, supabase);
}

async function getTotalSavedForMonth(
  selectedMonth: string,
  userContext: Awaited<ReturnType<typeof getUserContext>>,
) {
  const { data, error } = await userContext.supabase.rpc(
    "calculate_total_saved",
    {
      p_selected_month: `${selectedMonth}-01`,
    },
  );

  if (error) {
    throw new Error(`Unable to calculate total saved: ${error.message}`);
  }

  return Number(data ?? 0);
}

function sumTransactionsByType(
  transactions: Transaction[],
  type: TransactionType,
) {
  return transactions.reduce((sum, transaction) => {
    if (type === "income") return sum + getIncomeAmount(transaction);
    if (type === "expense") {
      return sum + getPersonalSpendingAmount(transaction, transactions);
    }
    if (transaction.type !== type || isRepaymentTransaction(transaction))
      return sum;
    return sum + Math.abs(transaction.amount);
  }, 0);
}

export async function getMonthlySummary(
  month?: string,
  userContext?: Awaited<ReturnType<typeof getUserContext>>,
): Promise<{
  totalIncome: number;
  totalExpenses: number;
  totalSavings: number;
  incomeRefunds?: number;
}> {
  const selectedMonth = normalizeMonthValue(month);
  const ctx = userContext ?? (await getUserContext());
  const transactions = await listTransactions({
    month: selectedMonth,
    userContext: ctx,
  });

  const incomeRefunds = transactions.reduce(
    (total, transaction) => total + getIncomeRefundAmount(transaction),
    0,
  );
  return {
    totalIncome: sumTransactionsByType(transactions, "income"),
    ...(incomeRefunds > 0 ? { incomeRefunds } : {}),
    totalExpenses: sumTransactionsByType(transactions, "expense"),
    totalSavings: sumTransactionsByType(transactions, "saving"),
  };
}

function mergeLatestTransactions(
  actualTransactions: Transaction[],
  scheduledTransactions: Transaction[],
  today: string,
) {
  const byId = new Map<string, Transaction>();

  for (const transaction of actualTransactions) {
    byId.set(transaction.id, transaction);
  }

  for (const transaction of scheduledTransactions) {
    if (!byId.has(transaction.id)) {
      byId.set(transaction.id, {
        ...transaction,
        isPlanned: transaction.date > today,
      });
    }
  }

  return [...byId.values()]
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 10);
}

function getPercentageChange(currentValue: number, previousValue: number) {
  if (previousValue === 0) {
    return currentValue === 0 ? 0 : 100;
  }

  return Number(
    (((currentValue - previousValue) / Math.abs(previousValue)) * 100).toFixed(
      1,
    ),
  );
}

async function fetchDashboardTransactionSets(
  selectedMonth: string,
  previousMonth: string,
  ctx: Awaited<ReturnType<typeof getUserContext>>,
) {
  const [
    transactions,
    previousTransactions,
    scheduledTransactions,
    trendTransactions,
    displayTransactions,
    displayScheduledTransactions,
  ] = await Promise.all([
    listTransactions({ month: selectedMonth, userContext: ctx }),
    listTransactions({ month: previousMonth, userContext: ctx }),
    listTransactions({
      includeFuture: true,
      month: selectedMonth,
      userContext: ctx,
    }),
    listTransactions({
      includePrevious: true,
      month: selectedMonth,
      userContext: ctx,
    }),
    listTransactions({
      includeCreditCardInvoices: true,
      month: selectedMonth,
      userContext: ctx,
    }),
    listTransactions({
      includeCreditCardInvoices: true,
      includeFuture: true,
      month: selectedMonth,
      userContext: ctx,
    }),
  ]);

  return {
    transactions,
    previousTransactions,
    scheduledTransactions,
    trendTransactions,
    displayTransactions,
    displayScheduledTransactions,
  };
}

async function fetchDashboardSourceData(
  selectedMonth: string,
  previousMonth: string,
  ctx: Awaited<ReturnType<typeof getUserContext>>,
) {
  const [
    transactionSets,
    totalSaved,
    previousTotalSaved,
    formOptions,
    monthlyBudgetResult,
  ] = await Promise.all([
    fetchDashboardTransactionSets(selectedMonth, previousMonth, ctx),
    getTotalSavedForMonth(selectedMonth, ctx),
    getTotalSavedForMonth(previousMonth, ctx),
    getTransactionFormOptions({ userContext: ctx }),
    ctx.supabase
      .from("monthly_budgets")
      .select("needs_limit, wants_limit, savings_limit")
      .eq("user_id", ctx.userId)
      .eq("month", `${selectedMonth}-01`)
      .is("deleted_at", null)
      .maybeSingle(),
  ]);
  if (monthlyBudgetResult.error) {
    throw new Error(
      `Unable to load monthly budget: ${monthlyBudgetResult.error.message}`,
    );
  }

  return {
    ...transactionSets,
    totalSaved,
    previousTotalSaved,
    categories: formOptions.categories,
    paymentMethods: formOptions.paymentMethods,
    monthlyBudget: monthlyBudgetResult.data,
  };
}

function buildDashboardSummaryData({
  transactions,
  previousTransactions,
  scheduledExpenseTransactions,
  totalSaved,
  previousTotalSaved,
}: {
  transactions: Transaction[];
  previousTransactions: Transaction[];
  scheduledExpenseTransactions: Transaction[];
  totalSaved: number;
  previousTotalSaved: number;
}) {
  const totalIncome = sumTransactionsByType(transactions, "income");
  const totalExpenses = sumTransactionsByType(transactions, "expense");
  const totalMonthSavings = sumTransactionsByType(transactions, "saving");
  const previousTotalIncome = sumTransactionsByType(
    previousTransactions,
    "income",
  );
  const previousTotalExpenses = sumTransactionsByType(
    previousTransactions,
    "expense",
  );
  const predictedExpenses = scheduledExpenseTransactions.reduce(
    (sum, transaction) =>
      sum +
      getPersonalSpendingAmount(transaction, scheduledExpenseTransactions),
    0,
  );

  return {
    currentBalance:
      totalIncome -
      transactions.reduce(
        (total, entry) => total + getIncomeRefundAmount(entry),
        0,
      ) -
      totalExpenses -
      totalMonthSavings,
    predictedExpenses,
    totalExpenses,
    totalIncome,
    totalSaved,
    trends: {
      totalExpenses: getPercentageChange(totalExpenses, previousTotalExpenses),
      totalIncome: getPercentageChange(totalIncome, previousTotalIncome),
      totalSaved: getPercentageChange(totalSaved, previousTotalSaved),
    },
  };
}

function buildExpensesOverTimeData(
  monthBuckets: ReturnType<typeof getLastSixMonthKeys>,
  trendExpenseTransactions: Transaction[],
  scheduledExpenseTransactions: Transaction[],
) {
  return monthBuckets.map((monthBucket) => ({
    amount: trendExpenseTransactions
      .filter(
        (transaction) =>
          getFinancialMonth(transaction) === monthBucket.key &&
          getSpendingAmount(transaction) > 0,
      )
      .reduce(
        (sum, transaction) =>
          sum +
          getPersonalSpendingAmount(transaction, trendExpenseTransactions),
        0,
      ),
    plannedAmount: scheduledExpenseTransactions
      .filter(
        (transaction) =>
          getFinancialMonth(transaction) === monthBucket.key &&
          getSpendingAmount(transaction) > 0,
      )
      .reduce(
        (sum, transaction) =>
          sum +
          getPersonalSpendingAmount(transaction, scheduledExpenseTransactions),
        0,
      ),
    monthKey: monthBucket.monthKey,
  }));
}

function buildDailyExpensesOverTime(transactions: Transaction[]) {
  return transactions
    .filter((transaction) => getSpendingAmount(transaction) > 0)
    .map((transaction) => ({
      amount: getPersonalSpendingAmount(transaction, transactions),
      date: transaction.date,
    }))
    .sort((left, right) => left.date.localeCompare(right.date));
}

function buildDashboardBudgetContext({
  transactions,
  scheduledTransactions,
  trendTransactions,
  monthlyBudget,
}: {
  transactions: Transaction[];
  scheduledTransactions: Transaction[];
  trendTransactions: Transaction[];
  monthlyBudget?: {
    needs_limit?: number | null;
    savings_limit?: number | null;
    wants_limit?: number | null;
  } | null;
}) {
  const trendExpenseTransactions = trendTransactions;
  const scheduledExpenseTransactions = scheduledTransactions;
  const budgetData = calculateBudgetData(
    sumTransactionsByType(transactions, "income"),
    sumBudgetUsageByGroup(transactions),
    {
      configuredBudgets: monthlyBudget
        ? {
            needs: monthlyBudget.needs_limit,
            savings: monthlyBudget.savings_limit,
            wants: monthlyBudget.wants_limit,
          }
        : undefined,
      plannedSpentByGroup: sumBudgetUsageByGroup(scheduledTransactions),
    },
  );

  return { trendExpenseTransactions, scheduledExpenseTransactions, budgetData };
}

function buildDashboardBudgetSplitData(
  budgetData: ReturnType<typeof calculateBudgetData>,
) {
  const totalBudget =
    budgetData.needs.budget +
    budgetData.wants.budget +
    budgetData.savings.budget;
  const budgetShare = (amount: number) =>
    totalBudget > 0 ? Math.round((amount / totalBudget) * 100) : 0;
  return [
    {
      amount: budgetData.needs.spent,
      color: groupColors.needs,
      maxAmount: budgetData.needs.budget,
      nameKey: "data.group.needs",
      spentAmount: budgetData.needs.spent,
      plannedSpentAmount: budgetData.needs.plannedSpent,
      value: budgetShare(budgetData.needs.budget),
    },
    {
      amount: budgetData.wants.spent,
      color: groupColors.wants,
      maxAmount: budgetData.wants.budget,
      nameKey: "data.group.wants",
      spentAmount: budgetData.wants.spent,
      plannedSpentAmount: budgetData.wants.plannedSpent,
      value: budgetShare(budgetData.wants.budget),
    },
    {
      amount: budgetData.savings.spent,
      color: groupColors.savings,
      maxAmount: budgetData.savings.budget,
      nameKey: "data.group.savings",
      spentAmount: budgetData.savings.spent,
      plannedSpentAmount: budgetData.savings.plannedSpent,
      value: budgetShare(budgetData.savings.budget),
    },
  ];
}

function assembleDashboardData({
  monthBuckets,
  sourceData,
  budgetContext,
}: {
  monthBuckets: ReturnType<typeof getLastSixMonthKeys>;
  sourceData: Awaited<ReturnType<typeof fetchDashboardSourceData>>;
  budgetContext: ReturnType<typeof buildDashboardBudgetContext>;
}): DashboardData {
  const {
    transactions,
    previousTransactions,
    scheduledTransactions,
    displayTransactions,
    displayScheduledTransactions,
    totalSaved,
    previousTotalSaved,
    categories,
    paymentMethods,
  } = sourceData;
  const { trendExpenseTransactions, scheduledExpenseTransactions, budgetData } =
    budgetContext;

  return {
    budgetData,
    budgetSplitData: buildDashboardBudgetSplitData(budgetData),
    categories,
    dailyExpensesOverTime: buildDailyExpensesOverTime(transactions),
    expensesByCategory: buildExpensesByCategoryData(scheduledTransactions),
    expensesOverTime: buildExpensesOverTimeData(
      monthBuckets,
      trendExpenseTransactions,
      scheduledExpenseTransactions,
    ),
    latestTransactions: mergeLatestTransactions(
      displayTransactions,
      displayScheduledTransactions,
      getTodayValue(),
    ),
    paymentMethods,
    summaryData: buildDashboardSummaryData({
      transactions,
      previousTransactions,
      scheduledExpenseTransactions,
      totalSaved,
      previousTotalSaved,
    }),
  };
}

export async function getDashboardData(
  month?: string,
  userContext?: Awaited<ReturnType<typeof getUserContext>>,
): Promise<DashboardData> {
  const selectedMonth = normalizeMonthValue(month);
  const previousMonth = getPreviousMonthValue(selectedMonth);
  const monthBuckets = getLastSixMonthKeys(selectedMonth);
  const ctx = userContext ?? (await getUserContext());
  const sourceData = await fetchDashboardSourceData(
    selectedMonth,
    previousMonth,
    ctx,
  );
  const budgetContext = buildDashboardBudgetContext({
    monthlyBudget: sourceData.monthlyBudget,
    scheduledTransactions: sourceData.scheduledTransactions,
    transactions: sourceData.transactions,
    trendTransactions: sourceData.trendTransactions,
  });

  return assembleDashboardData({ monthBuckets, sourceData, budgetContext });
}

function buildMonthlyReports({
  periodBuckets,
  transactionMonthPairs,
  bucketNetWorths,
}: {
  periodBuckets: ReturnType<typeof getLastMonthKeys>;
  transactionMonthPairs: { financialMonth: string; transaction: Transaction }[];
  bucketNetWorths: number[];
}) {
  return periodBuckets.map((bucket, index) => {
    const monthTransactions = transactionMonthPairs
      .filter((pair) => pair.financialMonth === bucket.key)
      .map((pair) => pair.transaction);
    const summary = getMonthlyFinanceSummary(monthTransactions);
    const netWorth = bucketNetWorths[index];

    return {
      ...summary,
      month: bucket.key,
      monthKey: bucket.monthKey,
      netWorth,
      year: bucket.year,
    };
  });
}

function getStatementMetadata(transaction: Transaction) {
  if (
    transaction.paymentMethodType !== "credit" ||
    transaction.paymentMethodDueDay == null
  ) {
    return null;
  }

  const purchaseMonth = transaction.date.slice(0, 7);
  for (const offset of [-1, 0, 1, 2]) {
    const candidateMonth = getMonthOffsetValue(purchaseMonth, offset);
    const cycle = getCreditCardInvoiceCycle({
      closingDay: transaction.paymentMethodClosingDay,
      dueDay: transaction.paymentMethodDueDay,
      month: candidateMonth,
    });
    if (
      transaction.date >= cycle.startsAt &&
      transaction.date <= cycle.closingDate
    ) {
      return { dueDate: cycle.dueDate, period: candidateMonth };
    }
  }

  return null;
}

function buildReportTransactions(
  transactionMonthPairs: { financialMonth: string; transaction: Transaction }[],
  periodMonthSet: Set<string>,
) {
  const transactions = transactionMonthPairs.map((pair) => pair.transaction);
  return transactionMonthPairs
    .filter((pair) => periodMonthSet.has(pair.financialMonth))
    .map(({ financialMonth, transaction }) => {
      const entryKind = transaction.entryKind ?? "purchase";
      const repayment = entryKind === "repayment";
      const statement = getStatementMetadata(transaction);
      let amount = Math.abs(transaction.amount);
      let grossAmount = amount;
      let reimbursedAmount = 0;
      if (entryKind === "income_refund") {
        grossAmount = 0;
      } else if (transaction.type === "expense" && !repayment) {
        grossAmount = getSpendingAmount(transaction);
        amount = getPersonalSpendingAmount(transaction, transactions);
        reimbursedAmount = Number((grossAmount - amount).toFixed(2));
      } else if (entryKind === "reimbursement") {
        grossAmount = 0;
        reimbursedAmount = amount;
      }
      return {
        amount,
        category: transaction.categoryKey,
        date: transaction.date,
        description: transaction.descriptionKey,
        entryKind,
        financialMonth,
        grossAmount,
        paymentMethod: transaction.paymentMethodKey ?? null,
        purchaseMonth:
          repayment || entryKind === "income_refund"
            ? null
            : transaction.date.slice(0, 7),
        reimbursedAmount,
        relatedTransactionId: transaction.relatedTransactionId ?? null,
        statementDueDate: statement?.dueDate ?? null,
        statementPeriod: statement?.period ?? null,
        type: transaction.type,
      };
    })
    .sort((left, right) => right.date.localeCompare(left.date));
}

export async function getReportsData(
  month?: string,
  periodMonths?: number,
  userContext?: AuthenticatedUserContext,
): Promise<ReportsData> {
  const selectedMonth = normalizeMonthValue(month);
  const safePeriodMonths = getSafeReportPeriod(periodMonths);
  const periodBuckets = getLastMonthKeys(selectedMonth, safePeriodMonths);
  const periodMonthSet = new Set(periodBuckets.map((bucket) => bucket.key));
  const ctx = userContext ?? (await getUserContext());
  const [transactions, bucketNetWorths] = await Promise.all([
    listTransactions({
      includePrevious: true,
      month: selectedMonth,
      userContext: ctx,
    }),
    Promise.all(
      periodBuckets.map((bucket) => getTotalSavedForMonth(bucket.key, ctx)),
    ),
  ]);
  const transactionMonthPairs = transactions.map((transaction) => ({
    financialMonth: transaction.date.slice(0, 7),
    transaction,
  }));

  const monthlyReports = buildMonthlyReports({
    periodBuckets,
    transactionMonthPairs,
    bucketNetWorths,
  });

  return {
    monthlyReports: monthlyReports.toReversed(),
    periodMonths: safePeriodMonths,
    selectedMonth,
    transactions: buildReportTransactions(
      transactionMonthPairs,
      periodMonthSet,
    ),
  };
}

export async function getBudgetOverviewData(
  month?: string,
  userContext?: Awaited<ReturnType<typeof getUserContext>>,
): Promise<BudgetOverviewData> {
  const ctx = userContext ?? (await getUserContext());
  const [dashboardData, categories] = await Promise.all([
    getDashboardData(month, ctx),
    listCategoryOverview(month, ctx),
  ]);

  return {
    budgetData: dashboardData.budgetData,
    budgetSplitData: dashboardData.budgetSplitData,
    categories,
  };
}
