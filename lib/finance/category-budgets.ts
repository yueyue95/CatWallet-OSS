import "server-only";

import { z } from "zod";
import {
  calculateCategoryBudget,
  summarizeCategorySpending,
  type CategoryBudgetReceipt,
} from "@/lib/finance/budget";
import {
  getPurchaseMonth,
  getSpendingAmount,
} from "@/lib/finance/transaction-semantics";
import {
  listTransactions,
  type AuthenticatedUserContext,
} from "@/lib/finance/transactions";

export const categoryBudgetMonthSchema = z
  .string()
  .regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
export const categoryBudgetKeySchema = z.object({
  month: categoryBudgetMonthSchema,
  categoryId: z.uuid(),
});
export const categoryBudgetSetSchema = categoryBudgetKeySchema.extend({
  amountCents: z.int().min(0).max(2147483647),
});

export function categoryBudgetToday(timeZone: string, now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

type ReimbursementRow = {
  id: string;
  amount: number;
  date: string;
  related_transaction_id: string;
  payment_methods: { name: string } | null;
};

async function getReceipts(
  context: AuthenticatedUserContext,
  purchaseIds: string[],
  today: string,
) {
  const receipts: CategoryBudgetReceipt[] = [];
  for (let offset = 0; offset < purchaseIds.length; offset += 80) {
    const ids = purchaseIds.slice(offset, offset + 80);
    for (let page = 0; ; page += 500) {
      const { data, error } = await context.supabase
        .from("transactions")
        .select(
          "id, amount, date, related_transaction_id, payment_methods(name)",
        )
        .eq("user_id", context.userId)
        .eq("entry_kind", "reimbursement")
        .is("deleted_at", null)
        .in("related_transaction_id", ids)
        .lte("date", today)
        .order("id")
        .range(page, page + 499);
      if (error) throw new Error("Unable to read linked reimbursements.");
      const rows = data as unknown as ReimbursementRow[];
      receipts.push(
        ...rows.map((row) => ({
          id: row.id,
          originalTransactionId: row.related_transaction_id,
          amount: Number(row.amount),
          date: row.date,
          accountName: row.payment_methods?.name ?? "",
        })),
      );
      if (rows.length < 500) break;
    }
  }
  return receipts;
}

async function getPurchases(
  context: AuthenticatedUserContext,
  month: string,
  today: string,
) {
  const end = new Date(`${month}-01T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const from = `${month}-01`;
  const monthEnd = end.toISOString().slice(0, 10);
  const to = today < monthEnd ? today : monthEnd;
  if (to < from) return [];
  const { count, error } = await context.supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("user_id", context.userId)
    .is("deleted_at", null)
    .eq("kind", "expense")
    .gte("date", from)
    .lte("date", to);
  if (error || count === null)
    throw new Error("Unable to count category purchases.");
  const transactions: Awaited<ReturnType<typeof listTransactions>> = [];
  for (let offset = 0; offset < count; offset += 500) {
    transactions.push(
      ...(await listTransactions({
        from,
        to,
        type: "expense",
        includeFuture: true,
        limit: 500,
        offset,
        userContext: context,
      })),
    );
  }
  return transactions
    .filter(
      (item) =>
        getPurchaseMonth(item) === month &&
        item.date <= today &&
        item.group !== "savings" &&
        getSpendingAmount(item) > 0,
    )
    .map((item) => ({ ...item, categoryId: item.categoryId ?? null }));
}

export async function listCategoryBudgets(
  context: AuthenticatedUserContext,
  monthValue: string,
  today: string,
) {
  const month = categoryBudgetMonthSchema.parse(monthValue);
  const { supabase, userId } = context;
  const [categories, budgets, purchases] = await Promise.all([
    supabase
      .from("categories")
      .select("id, name")
      .eq("user_id", userId)
      .in("group_type", ["needs", "wants"])
      .is("deleted_at", null)
      .order("name"),
    supabase
      .from("category_budgets")
      .select("category_id, amount_cents")
      .eq("user_id", userId)
      .eq("month", `${month}-01`)
      .is("deleted_at", null),
    getPurchases(context, month, today),
  ]);
  if (categories.error || budgets.error)
    throw new Error("Unable to read category budgets.");
  const spending = summarizeCategorySpending(
    purchases,
    await getReceipts(
      context,
      purchases.map(({ id }) => id),
      today,
    ),
  );
  const amounts = new Map<string, number>(
    budgets.data.map((row) => [row.category_id, row.amount_cents]),
  );
  return categories.data.map(({ id, name }) => {
    const budgetCents = amounts.get(id) ?? null;
    const totals = spending.get(id);
    const grossCents = totals?.grossCents ?? 0;
    const reimbursedCents = totals?.reimbursedCents ?? 0;
    return {
      categoryId: id as string,
      name: name as string,
      budgetCents,
      grossCents,
      reimbursedCents,
      count: totals?.count ?? 0,
      receipts: totals?.receipts ?? [],
      adjustedAfterMonth: totals?.adjustedAfterMonth ?? false,
      ...calculateCategoryBudget({
        month,
        today,
        budgetCents,
        grossCents,
        reimbursedCents,
      }),
    };
  });
}

export type CategoryBudget = Awaited<
  ReturnType<typeof listCategoryBudgets>
>[number];

export async function writeCategoryBudget(
  context: AuthenticatedUserContext,
  key: z.input<typeof categoryBudgetKeySchema>,
  amountCents: number | null,
) {
  const { month, categoryId } = categoryBudgetKeySchema.parse(key);
  const { supabase, userId } = context;
  const category = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("id", categoryId)
    .in("group_type", ["needs", "wants"])
    .is("deleted_at", null)
    .maybeSingle();
  if (category.error) throw new Error("Unable to read category.");
  if (!category.data) throw new Error("Category not found.");
  const { error } =
    amountCents === null
      ? await supabase
          .from("category_budgets")
          .update({ deleted_at: new Date().toISOString() })
          .eq("user_id", userId)
          .eq("month", `${month}-01`)
          .eq("category_id", categoryId)
          .is("deleted_at", null)
      : await supabase.rpc("set_category_budget", {
          p_month: `${month}-01`,
          p_category_id: categoryId,
          p_amount_cents: categoryBudgetSetSchema.parse({ ...key, amountCents })
            .amountCents,
        });
  if (error) throw new Error("Unable to save category budget.");
}

export async function changeCategoryBudget(
  context: AuthenticatedUserContext,
  key: z.input<typeof categoryBudgetKeySchema>,
  amountCents: number | null,
  today: string,
) {
  await writeCategoryBudget(context, key, amountCents);
  return readCategoryBudget(context, key, today);
}

export async function readCategoryBudget(
  context: AuthenticatedUserContext,
  key: z.input<typeof categoryBudgetKeySchema>,
  today: string,
) {
  const result = (await listCategoryBudgets(context, key.month, today)).find(
    ({ categoryId }) => categoryId === key.categoryId,
  );
  if (!result) throw new Error("Category not found.");
  return result;
}
