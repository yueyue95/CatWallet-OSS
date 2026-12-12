"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogFormBody,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Transaction } from "@/lib/data";
import type {
  CreateSharedExpenseInput,
  TransactionFormCategory,
  TransactionFormPaymentMethod,
} from "@/lib/finance/transactions";
import { useI18n } from "@/lib/i18n";

type MemberForm = {
  amount: string;
  name: string;
  notes: string;
  paymentMethodId: string;
  receivedDate: string;
  status: "pending" | "received";
};

type SharedExpenseDialogProps = {
  readonly categories: TransactionFormCategory[];
  readonly createAction: (
    input: CreateSharedExpenseInput,
  ) => Promise<{ sharedExpenseId: string; transactionId: string }>;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly paymentMethods: TransactionFormPaymentMethod[];
  readonly transactions: Transaction[];
};

function newMember(): MemberForm {
  return {
    amount: "",
    name: "",
    notes: "",
    paymentMethodId: "",
    receivedDate: new Date().toISOString().slice(0, 10),
    status: "pending",
  };
}

export function SharedExpenseDialog(props: SharedExpenseDialogProps) {
  const { t } = useI18n();
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [countsTowardFunMoney, setCountsTowardFunMoney] = useState(false);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [members, setMembers] = useState<MemberForm[]>([newMember()]);
  const [notes, setNotes] = useState("");
  const [paymentMethodId, setPaymentMethodId] = useState("");
  const [pending, startTransition] = useTransition();
  const idempotencyKey = useRef(crypto.randomUUID());
  const expenseCategories = props.categories.filter(
    (category) =>
      category.id !== "none" &&
      category.group !== "income" &&
      category.group !== "savings",
  );
  const paymentAccounts = props.paymentMethods.filter(
    (account) => account.id !== "none",
  );
  const receivingAccounts = paymentAccounts.filter(
    (account) => account.type !== "credit",
  );
  const possibleDuplicate = useMemo(() => {
    const numericAmount = Number(amount);
    const normalizedDescription = description.trim().toLocaleLowerCase();
    if (!numericAmount || !date || !paymentMethodId || !normalizedDescription) {
      return null;
    }
    return props.transactions.find(
      (transaction) =>
        transaction.type === "expense" &&
        transaction.date === date &&
        transaction.paymentMethodId === paymentMethodId &&
        Math.abs(transaction.amount) === numericAmount &&
        transaction.descriptionKey.trim().toLocaleLowerCase() ===
          normalizedDescription,
    );
  }, [amount, date, description, paymentMethodId, props.transactions]);

  const updateMember = (index: number, patch: Partial<MemberForm>) => {
    setMembers((current) =>
      current.map((member, memberIndex) =>
        memberIndex === index ? { ...member, ...patch } : member,
      ),
    );
  };
  const removeMember = (index: number) => {
    setMembers((current) =>
      current.filter((_, memberIndex) => memberIndex !== index),
    );
  };
  const submit = () => {
    const numericAmount = Number(amount);
    const parsedMembers = members.map((member) => ({
      amount: Number(member.amount),
      name: member.name.trim(),
      notes: member.notes.trim() || undefined,
      paymentMethodId:
        member.status === "received" ? member.paymentMethodId : null,
      receivedDate: member.status === "received" ? member.receivedDate : null,
      status: member.status,
    }));
    const memberTotal = parsedMembers.reduce(
      (total, member) => total + member.amount,
      0,
    );
    const valid =
      numericAmount > 0 &&
      Number(numericAmount.toFixed(2)) === numericAmount &&
      categoryId &&
      paymentMethodId &&
      date &&
      description.trim() &&
      parsedMembers.every(
        (member) =>
          member.amount > 0 &&
          Number(member.amount.toFixed(2)) === member.amount &&
          member.name &&
          (member.status === "pending" ||
            (member.paymentMethodId && member.receivedDate)),
      ) &&
      Number(memberTotal.toFixed(2)) <= numericAmount;
    if (!valid) return toast.error(t("sharedExpenses.invalid"));

    startTransition(async () => {
      try {
        await props.createAction({
          amount: numericAmount,
          categoryId,
          countsTowardFunMoney,
          date,
          description: description.trim(),
          idempotencyKey: idempotencyKey.current,
          members: parsedMembers,
          notes: notes.trim() || undefined,
          paymentMethodId,
        });
        idempotencyKey.current = crypto.randomUUID();
        props.onOpenChange(false);
        toast.success(t("sharedExpenses.saved"));
      } catch {
        toast.error(t("sharedExpenses.saveError"));
      }
    });
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        className="max-h-[90dvh] w-[calc(100dvw-2rem)] max-w-2xl overflow-y-auto pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        formHeader={
          <DialogHeader>
            <DialogTitle>{t("sharedExpenses.add")}</DialogTitle>
            <DialogDescription>
              {t("sharedExpenses.description")}
            </DialogDescription>
          </DialogHeader>
        }
      >
        <DialogFormBody>
          <div className="grid gap-3 sm:grid-cols-2">
            <Label htmlFor="shared-description">
              {t("transaction.description")}
            </Label>
            <Input
              id="shared-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
            <Label htmlFor="shared-amount">
              {t("sharedExpenses.grossAmount")}
            </Label>
            <Input
              id="shared-amount"
              min="0.01"
              step="0.01"
              type="number"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            <Label htmlFor="shared-date">{t("transaction.date")}</Label>
            <Input
              id="shared-date"
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
            <Label htmlFor="shared-category">{t("transaction.category")}</Label>
            <select
              id="shared-category"
              className="h-9 rounded-md border bg-background px-3"
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
            >
              <option value="">{t("common.select")}</option>
              {expenseCategories.map((category) => (
                <option key={category.id} value={category.id}>
                  {t(category.label)}
                </option>
              ))}
            </select>
            <Label htmlFor="shared-payment-account">
              {t("sharedExpenses.paymentAccount")}
            </Label>
            <select
              id="shared-payment-account"
              className="h-9 rounded-md border bg-background px-3"
              value={paymentMethodId}
              onChange={(event) => setPaymentMethodId(event.target.value)}
            >
              <option value="">{t("common.select")}</option>
              {paymentAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {t(account.label)}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input
                type="checkbox"
                checked={countsTowardFunMoney}
                onChange={(event) =>
                  setCountsTowardFunMoney(event.target.checked)
                }
              />
              {t("transaction.countsTowardFunMoney")}
            </label>
            <Label htmlFor="shared-notes">{t("transaction.notes")}</Label>
            <Textarea
              id="shared-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          {possibleDuplicate ? (
            <p
              role="alert"
              className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
            >
              {t("sharedExpenses.duplicateWarning")}
            </p>
          ) : null}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-medium">{t("sharedExpenses.members")}</h3>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setMembers((current) => [...current, newMember()])
                }
              >
                <Plus className="mr-2 size-4" />
                {t("sharedExpenses.addMember")}
              </Button>
            </div>
            {members.map((member, index) => (
              <div
                className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2"
                key={index}
              >
                <Label htmlFor={`shared-member-name-${index}`}>
                  {t("sharedExpenses.memberName")}
                </Label>
                <Input
                  id={`shared-member-name-${index}`}
                  value={member.name}
                  onChange={(event) =>
                    updateMember(index, { name: event.target.value })
                  }
                />
                <Label htmlFor={`shared-member-amount-${index}`}>
                  {t("sharedExpenses.memberAmount")}
                </Label>
                <Input
                  id={`shared-member-amount-${index}`}
                  min="0.01"
                  step="0.01"
                  type="number"
                  value={member.amount}
                  onChange={(event) =>
                    updateMember(index, { amount: event.target.value })
                  }
                />
                <Label htmlFor={`shared-member-status-${index}`}>
                  {t("sharedExpenses.status")}
                </Label>
                <select
                  id={`shared-member-status-${index}`}
                  className="h-9 rounded-md border bg-background px-3"
                  value={member.status}
                  onChange={(event) =>
                    updateMember(index, {
                      status: event.target.value as MemberForm["status"],
                    })
                  }
                >
                  <option value="pending">{t("sharedExpenses.pending")}</option>
                  <option value="received">
                    {t("sharedExpenses.received")}
                  </option>
                </select>
                {member.status === "received" ? (
                  <>
                    <Label htmlFor={`shared-member-date-${index}`}>
                      {t("sharedExpenses.receivedDate")}
                    </Label>
                    <Input
                      id={`shared-member-date-${index}`}
                      type="date"
                      value={member.receivedDate}
                      onChange={(event) =>
                        updateMember(index, {
                          receivedDate: event.target.value,
                        })
                      }
                    />
                    <Label htmlFor={`shared-member-account-${index}`}>
                      {t("reimbursements.receivingAccount")}
                    </Label>
                    <select
                      id={`shared-member-account-${index}`}
                      className="h-9 rounded-md border bg-background px-3"
                      value={member.paymentMethodId}
                      onChange={(event) =>
                        updateMember(index, {
                          paymentMethodId: event.target.value,
                        })
                      }
                    >
                      <option value="">{t("common.select")}</option>
                      {receivingAccounts.map((account) => (
                        <option key={account.id} value={account.id}>
                          {t(account.label)}
                        </option>
                      ))}
                    </select>
                  </>
                ) : null}
                <Label htmlFor={`shared-member-notes-${index}`}>
                  {t("transaction.notes")}
                </Label>
                <Input
                  id={`shared-member-notes-${index}`}
                  value={member.notes}
                  onChange={(event) =>
                    updateMember(index, { notes: event.target.value })
                  }
                />
                {members.length > 1 ? (
                  <Button
                    aria-label={t("common.delete")}
                    type="button"
                    variant="ghost"
                    onClick={() => removeMember(index)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                ) : null}
              </div>
            ))}
          </section>
        </DialogFormBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => props.onOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={pending} onClick={submit}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
