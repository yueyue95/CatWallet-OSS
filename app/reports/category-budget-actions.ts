"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  categoryBudgetToday,
  readCategoryBudget,
  writeCategoryBudget,
} from "@/lib/finance/category-budgets";
import { getUserContext } from "@/lib/finance/transactions";
import { DEFAULT_MCP_TIME_ZONE } from "@/mcp/timezone";

function traceCategoryBudget(correlationId: string, stage: string) {
  if (process.env.VERCEL_ENV === "preview") {
    console.info(
      JSON.stringify({ event: "category_budget", correlationId, stage }),
    );
  }
}

export async function saveCategoryBudget({
  month,
  categoryId,
  amountCents,
  requestId,
}: {
  month: string;
  categoryId: string;
  amountCents: number | null;
  requestId: string;
}) {
  const correlationId = z.uuid().safeParse(requestId).data ?? randomUUID();
  const today = categoryBudgetToday(DEFAULT_MCP_TIME_ZONE);
  try {
    const context = await getUserContext();
    traceCategoryBudget(correlationId, "write_started");
    await writeCategoryBudget(context, { month, categoryId }, amountCents);
  } catch {
    traceCategoryBudget(correlationId, "write_failed");
    return { success: false as const };
  }
  traceCategoryBudget(correlationId, "write_acknowledged");
  return { success: true as const, month, categoryId, amountCents, today };
}

export async function reloadCategoryBudget(
  month: string,
  categoryId: string,
  requestId: string,
) {
  const correlationId = z.uuid().parse(requestId);
  traceCategoryBudget(correlationId, "read_started");
  try {
    const context = await getUserContext();
    const today = categoryBudgetToday(DEFAULT_MCP_TIME_ZONE);
    const { budgetCents } = await readCategoryBudget(
      context,
      { month, categoryId },
      today,
    );
    traceCategoryBudget(correlationId, "read_acknowledged");
    return { amountCents: budgetCents, today };
  } catch (error) {
    traceCategoryBudget(correlationId, "read_failed");
    throw error;
  }
}
