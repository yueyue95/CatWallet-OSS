import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { SharedExpenseDialog } from "@/components/dashboard/shared-expense-dialog";
import type { Transaction } from "@/lib/data";

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const categories = [
  {
    group: "needs" as const,
    icon: "🍜",
    id: "11111111-1111-4111-8111-111111111111",
    label: "Food",
    monthlyLimit: 100,
  },
];
const paymentMethods = [
  {
    id: "22222222-2222-4222-8222-222222222222",
    label: "Demo Wallet",
    type: "ewallet" as const,
  },
];
const duplicate: Transaction = {
  amount: -9.5,
  categoryKey: "Food",
  date: "2026-10-05",
  descriptionKey: "Breakfast",
  group: "needs",
  icon: "🍜",
  id: "33333333-3333-4333-8333-333333333333",
  paymentMethodId: paymentMethods[0].id,
  type: "expense",
};

describe("SharedExpenseDialog", () => {
  it("warns about a possible duplicate and submits pending/received members once", async () => {
    const user = userEvent.setup();
    const createAction = vi.fn().mockResolvedValue({
      sharedExpenseId: "44444444-4444-4444-8444-444444444444",
      transactionId: duplicate.id,
    });
    render(
      <SharedExpenseDialog
        categories={categories}
        createAction={createAction}
        onOpenChange={vi.fn()}
        open
        paymentMethods={paymentMethods}
        transactions={[duplicate]}
      />,
    );

    await user.type(
      screen.getByLabelText("transaction.description"),
      "Breakfast",
    );
    await user.type(
      screen.getByLabelText("sharedExpenses.grossAmount"),
      "9.50",
    );
    fireEvent.change(screen.getByLabelText("transaction.date"), {
      target: { value: "2026-10-05" },
    });
    fireEvent.change(screen.getByLabelText("transaction.category"), {
      target: { value: categories[0].id },
    });
    fireEvent.change(screen.getByLabelText("sharedExpenses.paymentAccount"), {
      target: { value: paymentMethods[0].id },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "sharedExpenses.duplicateWarning",
    );

    await user.type(
      screen.getByLabelText("sharedExpenses.memberName"),
      "Alice",
    );
    await user.type(
      screen.getByLabelText("sharedExpenses.memberAmount"),
      "1.50",
    );
    await user.click(
      screen.getByRole("button", { name: /sharedExpenses.addMember/ }),
    );
    const names = screen.getAllByLabelText("sharedExpenses.memberName");
    const amounts = screen.getAllByLabelText("sharedExpenses.memberAmount");
    const statuses = screen.getAllByLabelText("sharedExpenses.status");
    await user.type(names[1], "Bob");
    await user.type(amounts[1], "1.50");
    fireEvent.change(statuses[1], { target: { value: "received" } });
    const receivingAccount = screen.getByLabelText(
      "reimbursements.receivingAccount",
    );
    fireEvent.change(receivingAccount, {
      target: { value: paymentMethods[0].id },
    });

    await user.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(createAction).toHaveBeenCalledOnce());
    expect(createAction).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 9.5,
        description: "Breakfast",
        members: [
          expect.objectContaining({
            amount: 1.5,
            name: "Alice",
            paymentMethodId: null,
            receivedDate: null,
            status: "pending",
          }),
          expect.objectContaining({
            amount: 1.5,
            name: "Bob",
            paymentMethodId: paymentMethods[0].id,
            status: "received",
          }),
        ],
      }),
    );
  });
});
