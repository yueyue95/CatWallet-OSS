import { describe, expect, it, vi } from "vitest";

const { revalidatePath } = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath }));

const {
  advanceInstallments,
  createAccountTransferWithResult,
  createCategory,
  createInvoiceAdvancePayment,
  createPaymentMethod,
  createReimbursementWithResult,
  createSharedExpenseWithResult,
  createSubscription,
  createTransaction,
  deleteCategory,
  deleteAccountTransfer,
  deleteInstallment,
  deleteInstallments,
  deletePaymentMethod,
  deleteSubscription,
  deleteSubscriptionOccurrences,
  deleteTransaction,
  previewInstallmentPrepayment,
  previewDeleteInstallment,
  setSubscriptionPaused,
  restoreAccountTransfer,
  restoreInstallment,
  updateCategory,
  updateAccountTransfer,
  updatePaymentMethod,
  updateSubscription,
  updateTransaction,
  markCoolingItemPurchased,
} = vi.hoisted(() => ({
  advanceInstallments: vi.fn().mockResolvedValue(undefined),
  createAccountTransferWithResult: vi.fn().mockResolvedValue({
    replayed: false,
    revision: 1,
    transferId: "11111111-1111-4111-8111-111111111111",
  }),
  createCategory: vi.fn().mockResolvedValue(undefined),
  createInvoiceAdvancePayment: vi.fn().mockResolvedValue(undefined),
  createPaymentMethod: vi.fn().mockResolvedValue(undefined),
  createReimbursementWithResult: vi.fn().mockResolvedValue({
    replayed: false,
    transactionId: "11111111-1111-4111-8111-111111111111",
  }),
  createSharedExpenseWithResult: vi.fn().mockResolvedValue({
    replayed: false,
    sharedExpenseId: "11111111-1111-4111-8111-111111111111",
    transactionId: "22222222-2222-4222-8222-222222222222",
  }),
  createSubscription: vi.fn().mockResolvedValue(undefined),
  createTransaction: vi
    .fn()
    .mockResolvedValue("11111111-1111-4111-8111-111111111111"),
  deleteCategory: vi.fn().mockResolvedValue(undefined),
  deleteAccountTransfer: vi.fn().mockResolvedValue(2),
  deleteInstallment: vi.fn().mockResolvedValue(undefined),
  deleteInstallments: vi.fn().mockResolvedValue(undefined),
  deletePaymentMethod: vi.fn().mockResolvedValue(undefined),
  deleteSubscription: vi.fn().mockResolvedValue(undefined),
  deleteSubscriptionOccurrences: vi.fn().mockResolvedValue(undefined),
  deleteTransaction: vi.fn().mockResolvedValue(undefined),
  previewInstallmentPrepayment: vi.fn().mockResolvedValue({
    count: 1,
    installments: [],
    targetMonth: "2026-07",
    totalAmount: 0,
  }),
  previewDeleteInstallment: vi.fn().mockResolvedValue({
    blockers: [],
    canDelete: true,
    occurrenceCount: 2,
    planId: "11111111-1111-4111-8111-111111111111",
  }),
  setSubscriptionPaused: vi.fn().mockResolvedValue(undefined),
  restoreAccountTransfer: vi.fn().mockResolvedValue(3),
  restoreInstallment: vi.fn().mockResolvedValue(undefined),
  updateCategory: vi.fn().mockResolvedValue(undefined),
  updateAccountTransfer: vi.fn().mockResolvedValue(2),
  updatePaymentMethod: vi.fn().mockResolvedValue(undefined),
  updateSubscription: vi.fn().mockResolvedValue(undefined),
  updateTransaction: vi.fn().mockResolvedValue(undefined),
  markCoolingItemPurchased: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/finance/transactions", () => ({
  advanceInstallments,
  createAccountTransferWithResult,
  createCategory,
  createInvoiceAdvancePayment,
  createPaymentMethod,
  createReimbursementWithResult,
  createSharedExpenseWithResult,
  createSubscription,
  createTransaction,
  deleteCategory,
  deleteAccountTransfer,
  deleteInstallment,
  deleteInstallments,
  deletePaymentMethod,
  deleteSubscription,
  deleteSubscriptionOccurrences,
  deleteTransaction,
  previewInstallmentPrepayment,
  previewDeleteInstallment,
  setSubscriptionPaused,
  restoreAccountTransfer,
  restoreInstallment,
  updateCategory,
  updateAccountTransfer,
  updatePaymentMethod,
  updateSubscription,
  updateTransaction,
}));

vi.mock("@/lib/finance/cooling", () => ({ markCoolingItemPurchased }));

const { addAccountBalanceAdjustment, setAccountOpeningBalance } = vi.hoisted(
  () => ({
    addAccountBalanceAdjustment: vi.fn().mockResolvedValue(undefined),
    setAccountOpeningBalance: vi.fn().mockResolvedValue(undefined),
  }),
);

vi.mock("@/lib/finance/account-balances", () => ({
  addAccountBalanceAdjustment,
  setAccountOpeningBalance,
}));

import {
  advanceInstallmentsAction,
  createAccountTransferAction,
  createCategoryAction,
  createInvoiceAdvancePaymentAction,
  createPaymentMethodAction,
  createReimbursementAction,
  createSharedExpenseAction,
  createSubscriptionAction,
  createTransactionAction,
  deleteCategoryAction,
  deleteAccountTransferAction,
  deleteInstallmentsAction,
  deleteInstallmentAction,
  deletePaymentMethodAction,
  deleteSubscriptionAction,
  deleteSubscriptionOccurrencesAction,
  deleteTransactionAction,
  pauseSubscriptionAction,
  previewInstallmentPrepaymentAction,
  previewDeleteInstallmentAction,
  resumeSubscriptionAction,
  restoreAccountTransferAction,
  restoreInstallmentAction,
  setAccountOpeningBalanceAction,
  addAccountBalanceAdjustmentAction,
  updateCategoryAction,
  updateAccountTransferAction,
  updatePaymentMethodAction,
  updateSubscriptionAction,
  updateTransactionAction,
} from "@/app/transactions/actions";

const uuid = "11111111-1111-4111-8111-111111111111";
const secondUuid = "22222222-2222-4222-8222-222222222222";

describe("linked ledger actions", () => {
  const transfer = {
    amount: 150,
    date: "2026-09-30",
    description: "Synthetic transfer",
    destinationAccountId: secondUuid,
    idempotencyKey: uuid,
    sourceAccountId: uuid,
  };

  it("validates and delegates the transfer lifecycle", async () => {
    await expect(createAccountTransferAction(transfer)).resolves.toMatchObject({
      revision: 1,
      transferId: uuid,
    });
    await expect(
      updateAccountTransferAction({
        amount: transfer.amount,
        date: transfer.date,
        description: transfer.description,
        destinationAccountId: transfer.destinationAccountId,
        expectedRevision: 1,
        id: uuid,
        sourceAccountId: transfer.sourceAccountId,
      }),
    ).resolves.toBe(2);
    await expect(
      deleteAccountTransferAction({ expectedRevision: 1, id: uuid }),
    ).resolves.toBe(2);
    await expect(
      restoreAccountTransferAction({ expectedRevision: 2, id: uuid }),
    ).resolves.toBe(3);
  });

  it("delegates an owner-linked reimbursement", async () => {
    await expect(
      createReimbursementAction({
        amount: 18.25,
        date: "2030-04-14",
        description: "Synthetic reimbursement",
        idempotencyKey: uuid,
        originalTransactionId: uuid,
        paymentMethod: secondUuid,
      }),
    ).resolves.toMatchObject({ transactionId: uuid });
  });

  it("validates and delegates one atomic shared expense", async () => {
    await expect(
      createSharedExpenseAction({
        amount: 9.5,
        categoryId: uuid,
        countsTowardFunMoney: false,
        date: "2026-09-30",
        description: "Breakfast",
        idempotencyKey: uuid,
        members: [
          { amount: 1.5, name: "Alice", status: "pending" },
          {
            amount: 1.5,
            name: "Bob",
            paymentMethodId: secondUuid,
            receivedDate: "2026-09-30",
            status: "received",
          },
        ],
        paymentMethodId: secondUuid,
      }),
    ).resolves.toMatchObject({ sharedExpenseId: uuid });
    expect(createSharedExpenseWithResult).toHaveBeenCalledOnce();
  });

  it("delegates installment group lifecycle and account balance actions", async () => {
    await expect(
      previewDeleteInstallmentAction({ planId: uuid }),
    ).resolves.toMatchObject({ canDelete: true });
    await deleteInstallmentAction({ planId: uuid });
    await restoreInstallmentAction({ planId: uuid });
    await setAccountOpeningBalanceAction({
      amount: 1000,
      effectiveDate: "2026-09-30",
      paymentMethodId: uuid,
    });
    await addAccountBalanceAdjustmentAction({
      amount: -5,
      effectiveDate: "2026-09-30",
      note: "Correction",
      paymentMethodId: uuid,
    });

    expect(deleteInstallment).toHaveBeenCalledWith(uuid);
    expect(restoreInstallment).toHaveBeenCalledWith(uuid);
    expect(setAccountOpeningBalance).toHaveBeenCalledOnce();
    expect(addAccountBalanceAdjustment).toHaveBeenCalledOnce();
  });
});

describe("createTransactionAction", () => {
  const input = {
    amount: 50,
    category: "",
    date: "2026-07-07",
    description: "Test transaction",
    installmentCount: 1,
    paymentMethod: "",
    type: "expense" as const,
  };

  it("returns the committed transaction id on success", async () => {
    createTransaction.mockResolvedValueOnce(uuid);
    await expect(createTransactionAction(input)).resolves.toEqual({
      ok: true,
      transactionId: uuid,
    });
  });

  it("returns success with a warning when revalidation fails after insert", async () => {
    createTransaction.mockResolvedValueOnce(uuid);
    revalidatePath.mockImplementationOnce(() => {
      throw new Error("cache unavailable");
    });
    await expect(createTransactionAction(input)).resolves.toEqual({
      ok: true,
      transactionId: uuid,
      warnings: ["revalidate"],
    });
  });

  it("links a cooling item after insert without passing that field to the transaction service", async () => {
    createTransaction.mockResolvedValueOnce(uuid);

    await expect(
      createTransactionAction({
        ...input,
        coolingItemId: "22222222-2222-4222-8222-222222222222",
      }),
    ).resolves.toEqual({ ok: true, transactionId: uuid });

    expect(createTransaction).toHaveBeenCalledWith(
      expect.not.objectContaining({
        coolingItemId: expect.anything(),
      }),
    );
    expect(markCoolingItemPurchased).toHaveBeenCalledWith(
      "22222222-2222-4222-8222-222222222222",
      uuid,
    );
  });

  it("returns a warning when the cooling item link fails after insert", async () => {
    createTransaction.mockResolvedValueOnce(uuid);
    markCoolingItemPurchased.mockRejectedValueOnce(new Error("link failed"));

    await expect(
      createTransactionAction({
        ...input,
        coolingItemId: "22222222-2222-4222-8222-222222222222",
      }),
    ).resolves.toEqual({
      ok: true,
      transactionId: uuid,
      warnings: ["cooling_link"],
    });
  });

  it("does not return success or revalidate when the database create fails", async () => {
    revalidatePath.mockClear();
    createTransaction.mockRejectedValueOnce(new Error("insert failed"));
    await expect(createTransactionAction(input)).rejects.toThrow(
      "insert failed",
    );
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("preserves a non-Error transaction failure", async () => {
    createTransaction.mockRejectedValueOnce("insert failed");
    await expect(createTransactionAction(input)).rejects.toBe("insert failed");
  });

  it("accepts investment (saving) transactions", async () => {
    await createTransactionAction({
      amount: 100,
      category: "some-category-id",
      date: "2026-07-07",
      description: "Aporte",
      installmentCount: 1,
      notes: "monthly contribution",
      paymentMethod: "some-payment-method-id",
      type: "saving",
    });

    expect(createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "some-category-id",
        paymentMethod: "some-payment-method-id",
        type: "saving",
      }),
    );
  });

  it("falls back to 'none' when category/paymentMethod are blank", async () => {
    await createTransactionAction({
      amount: 50,
      category: "",
      date: "2026-07-07",
      description: "Sem categoria",
      installmentCount: 1,
      paymentMethod: "",
      type: "expense",
    });

    expect(createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ category: "none", paymentMethod: "none" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/transactions");
    expect(revalidatePath).toHaveBeenCalledWith("/reports");
  });
});

describe("createCategoryAction / updateCategoryAction / deleteCategoryAction", () => {
  it("creates a category", async () => {
    await createCategoryAction({
      group: "needs",
      icon: "🏠",
      monthlyLimit: 500,
      name: "Rent",
    });

    expect(createCategory).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Rent" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/categories");
  });

  it("updates a category", async () => {
    await updateCategoryAction({
      id: uuid,
      group: "wants",
      icon: "🎬",
      name: "Fun",
    });

    expect(updateCategory).toHaveBeenCalledWith(
      expect.objectContaining({ id: uuid, name: "Fun" }),
    );
  });

  it("deletes a category", async () => {
    await deleteCategoryAction(uuid);

    expect(deleteCategory).toHaveBeenCalledWith(uuid);
    expect(revalidatePath).toHaveBeenCalledWith("/categories");
  });
});

describe("createInvoiceAdvancePaymentAction", () => {
  it("forwards the payment method when provided", async () => {
    await createInvoiceAdvancePaymentAction({
      amount: 100,
      date: "2026-07-07",
      invoiceId: `credit-card-invoice:${uuid}:2026-07`,
      paymentMethod: "pm-card",
    });

    expect(createInvoiceAdvancePayment).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethod: "pm-card" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/payments");
  });

  it("falls back to 'none' when the payment method is blank", async () => {
    await createInvoiceAdvancePaymentAction({
      amount: 100,
      date: "2026-07-07",
      invoiceId: `credit-card-invoice:${uuid}:2026-07`,
      paymentMethod: "",
    });

    expect(createInvoiceAdvancePayment).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethod: "none" }),
    );
  });
});

describe("createSubscriptionAction / updateSubscriptionAction", () => {
  it("creates a subscription with real category/payment method ids", async () => {
    await createSubscriptionAction({
      amount: 30,
      category: "cat-wants",
      description: "Streaming",
      nextDate: "2026-08-01",
      paymentMethod: "pm-card",
    });

    expect(createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "cat-wants",
        paymentMethod: "pm-card",
      }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/payments");
  });

  it("creates a subscription falling back to 'none' when blank", async () => {
    await createSubscriptionAction({
      amount: 30,
      category: "",
      description: "Streaming",
      nextDate: "2026-08-01",
      paymentMethod: "",
    });

    expect(createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ category: "none", paymentMethod: "none" }),
    );
  });

  it("updates a subscription with real category/payment method ids", async () => {
    await updateSubscriptionAction({
      id: uuid,
      amount: 30,
      category: "cat-wants",
      description: "Streaming",
      nextDate: "2026-08-01",
      paymentMethod: "pm-card",
    });

    expect(updateSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "cat-wants",
        paymentMethod: "pm-card",
      }),
    );
  });

  it("updates a subscription falling back to 'none' when blank", async () => {
    await updateSubscriptionAction({
      id: uuid,
      amount: 30,
      category: "",
      description: "Streaming",
      nextDate: "2026-08-01",
      paymentMethod: "",
    });

    expect(updateSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ category: "none", paymentMethod: "none" }),
    );
  });
});

describe("subscription lifecycle actions", () => {
  it("pauses a subscription", async () => {
    await pauseSubscriptionAction(uuid);

    expect(setSubscriptionPaused).toHaveBeenCalledWith(uuid, true);
  });

  it("resumes a subscription", async () => {
    await resumeSubscriptionAction(uuid);

    expect(setSubscriptionPaused).toHaveBeenCalledWith(uuid, false);
  });

  it("deletes a subscription", async () => {
    await deleteSubscriptionAction(uuid);

    expect(deleteSubscription).toHaveBeenCalledWith(uuid);
  });
});

describe("payment method actions", () => {
  it("creates a payment method", async () => {
    await createPaymentMethodAction({
      name: "Card",
      type: "credit",
    });

    expect(createPaymentMethod).toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/payments");
  });

  it("updates a payment method", async () => {
    await updatePaymentMethodAction({
      id: uuid,
      name: "Card",
      type: "credit",
    });

    expect(updatePaymentMethod).toHaveBeenCalledWith(
      expect.objectContaining({ id: uuid }),
    );
  });

  it("deletes a payment method", async () => {
    await deletePaymentMethodAction(uuid);

    expect(deletePaymentMethod).toHaveBeenCalledWith(uuid);
  });
});

describe("updateTransactionAction / deleteTransactionAction", () => {
  it("updates a transaction with real category/payment method ids", async () => {
    await updateTransactionAction({
      id: uuid,
      amount: 100,
      category: "cat-wants",
      date: "2026-07-07",
      description: "Updated",
      paymentMethod: "pm-card",
      type: "expense",
    });

    expect(updateTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "cat-wants",
        paymentMethod: "pm-card",
      }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/reports");
  });

  it("updates a transaction falling back to 'none' when blank", async () => {
    await updateTransactionAction({
      id: uuid,
      amount: 100,
      category: "",
      date: "2026-07-07",
      description: "Updated",
      paymentMethod: "",
      type: "expense",
    });

    expect(updateTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ category: "none", paymentMethod: "none" }),
    );
  });

  it("deletes a transaction", async () => {
    await deleteTransactionAction(uuid);

    expect(deleteTransaction).toHaveBeenCalledWith(uuid);
    expect(revalidatePath).toHaveBeenCalledWith("/payments");
    expect(revalidatePath).toHaveBeenCalledWith("/reports");
  });
});

describe("installment actions", () => {
  it("deletes installments with the given scope", async () => {
    await deleteInstallmentsAction({ scope: "single", transactionId: uuid });

    expect(deleteInstallments).toHaveBeenCalledWith({
      scope: "single",
      transactionId: uuid,
    });
  });

  it("advances installments", async () => {
    await advanceInstallmentsAction({
      targetMonth: "2026-07",
      transactionId: uuid,
    });

    expect(advanceInstallments).toHaveBeenCalledWith(
      expect.objectContaining({ targetMonth: "2026-07", transactionId: uuid }),
    );
  });

  it("previews an installment prepayment and returns the preview", async () => {
    const preview = await previewInstallmentPrepaymentAction({
      targetMonth: "2026-07",
      transactionId: uuid,
    });

    expect(previewInstallmentPrepayment).toHaveBeenCalledWith(
      expect.objectContaining({ targetMonth: "2026-07", transactionId: uuid }),
    );
    expect(preview).toEqual({
      count: 1,
      installments: [],
      targetMonth: "2026-07",
      totalAmount: 0,
    });
  });
});

describe("deleteSubscriptionOccurrencesAction", () => {
  it("deletes subscription occurrences with the given scope", async () => {
    await deleteSubscriptionOccurrencesAction({
      scope: "single",
      transactionId: uuid,
    });

    expect(deleteSubscriptionOccurrences).toHaveBeenCalledWith({
      scope: "single",
      transactionId: uuid,
    });
  });
});
