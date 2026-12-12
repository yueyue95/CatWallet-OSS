import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ReceiveSharedExpenseDialog } from "@/components/dashboard/receive-shared-expense-dialog";

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

describe("ReceiveSharedExpenseDialog", () => {
  it("creates one reimbursement only after a pending member is confirmed received", async () => {
    const user = userEvent.setup();
    const receiveAction = vi.fn().mockResolvedValue({
      transactionId: "77777777-7777-4777-8777-777777777777",
    });

    render(
      <ReceiveSharedExpenseDialog
        members={[
          {
            amount: 1.5,
            id: "11111111-1111-4111-8111-111111111111",
            name: "Alice",
            notes: null,
            receivedAt: null,
            reimbursementTransactionId: null,
            status: "pending",
          },
        ]}
        onOpenChange={vi.fn()}
        open
        paymentMethods={[
          {
            id: "22222222-2222-4222-8222-222222222222",
            label: "Demo Wallet",
            type: "bank",
          },
        ]}
        receiveAction={receiveAction}
      />,
    );

    fireEvent.change(screen.getByLabelText("sharedExpenses.receivingAccount"), {
      target: { value: "22222222-2222-4222-8222-222222222222" },
    });
    await user.click(
      screen.getByRole("button", { name: "sharedExpenses.confirmReceived" }),
    );

    await waitFor(() => expect(receiveAction).toHaveBeenCalledTimes(1));
    expect(receiveAction).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "Alice reimbursement",
        memberId: "11111111-1111-4111-8111-111111111111",
        paymentMethodId: "22222222-2222-4222-8222-222222222222",
      }),
    );
  });
});
