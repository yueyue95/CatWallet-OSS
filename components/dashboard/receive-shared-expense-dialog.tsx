"use client";

import { useRef, useState, useTransition } from "react";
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
import type { SharedExpenseMemberSummary } from "@/lib/data";
import type {
  ReceiveSharedExpenseMemberInput,
  TransactionFormPaymentMethod,
} from "@/lib/finance/transactions";
import { useI18n } from "@/lib/i18n";

type ReceiveSharedExpenseDialogProps = {
  readonly members: SharedExpenseMemberSummary[];
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly paymentMethods: TransactionFormPaymentMethod[];
  readonly receiveAction: (
    input: ReceiveSharedExpenseMemberInput,
  ) => Promise<{ transactionId: string }>;
};

export function ReceiveSharedExpenseDialog(
  props: ReceiveSharedExpenseDialogProps,
) {
  const { t } = useI18n();
  const pendingMembers = props.members.filter(
    (member) => member.status === "pending",
  );
  const [memberId, setMemberId] = useState(pendingMembers[0]?.id ?? "");
  const [paymentMethodId, setPaymentMethodId] = useState("");
  const [receivedDate, setReceivedDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [notes, setNotes] = useState("");
  const [isPending, startTransition] = useTransition();
  const idempotencyKey = useRef(crypto.randomUUID());
  const member = pendingMembers.find((candidate) => candidate.id === memberId);
  const receivingAccounts = props.paymentMethods.filter(
    (account) => account.id !== "none" && account.type !== "credit",
  );

  const submit = () => {
    if (!member || !paymentMethodId || !receivedDate) {
      toast.error(t("sharedExpenses.receiveError"));
      return;
    }
    startTransition(async () => {
      try {
        await props.receiveAction({
          description: `${member.name} reimbursement`,
          idempotencyKey: idempotencyKey.current,
          memberId: member.id,
          notes: notes.trim() || undefined,
          paymentMethodId,
          receivedDate,
        });
        idempotencyKey.current = crypto.randomUUID();
        props.onOpenChange(false);
        toast.success(t("sharedExpenses.receivedSaved"));
      } catch {
        toast.error(t("sharedExpenses.receiveError"));
      }
    });
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        className="w-[calc(100dvw-2rem)] max-w-md pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        formHeader={
          <DialogHeader>
            <DialogTitle>{t("sharedExpenses.markReceived")}</DialogTitle>
            <DialogDescription>
              {t("sharedExpenses.markReceivedDescription")}
            </DialogDescription>
          </DialogHeader>
        }
      >
        <DialogFormBody>
          <div className="grid gap-3">
            <Label htmlFor="shared-receive-member">
              {t("sharedExpenses.memberName")}
            </Label>
            <select
              id="shared-receive-member"
              className="h-9 rounded-md border bg-background px-3"
              value={memberId}
              onChange={(event) => setMemberId(event.target.value)}
            >
              {pendingMembers.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </option>
              ))}
            </select>
            <Label htmlFor="shared-receive-date">
              {t("sharedExpenses.receivedDate")}
            </Label>
            <Input
              id="shared-receive-date"
              type="date"
              value={receivedDate}
              onChange={(event) => setReceivedDate(event.target.value)}
            />
            <Label htmlFor="shared-receive-account">
              {t("sharedExpenses.receivingAccount")}
            </Label>
            <select
              id="shared-receive-account"
              className="h-9 rounded-md border bg-background px-3"
              value={paymentMethodId}
              onChange={(event) => setPaymentMethodId(event.target.value)}
            >
              <option value="">{t("common.select")}</option>
              {receivingAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {t(account.label)}
                </option>
              ))}
            </select>
            <Label htmlFor="shared-receive-notes">
              {t("transaction.notes")}
            </Label>
            <Textarea
              id="shared-receive-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        </DialogFormBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => props.onOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={isPending} onClick={submit}>
            {t("sharedExpenses.confirmReceived")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
