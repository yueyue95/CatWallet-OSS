# Income refunds

An income refund is a debit linked to an existing income receipt. The stored `kind` is `expense` for cash direction. The `entry_kind` is `income_refund` and `related_transaction_id` references the original income. The current version supports bank, cash and other non-credit payout accounts. Transactions and MCP expose the flow type separately from cash direction.

The refund month records the actual payout. The original month retains its gross receipt. Monthly report clients can continue to read `core.income` as gross income. New clients can use `core.grossIncome`, `core.incomeRefunds` and `core.netIncome`; `core.netBalance` uses net income. The refund is outside category spend, budgets, reimbursements and long-term savings. Safe to spend reflects the debit through income refunds once.

The authenticated `create_income_refund` RPC accepts an idempotency key. The database serializes refunds against their source and rejects a different operation with the same key. Eligible refunds can be soft-deleted and restored. Changes to the original income that would invalidate an active refund are blocked. Descriptions supplied to the RPC must use the existing server-side encrypted field format.

## Release and rollback

Migration `20261212031006` broadens the two existing shape checks and adds a trigger and invoker RPC. It changes no historical rows. Apply the migration before deploying the candidate. Keep historical conversions behind separate approval because old app versions would otherwise display new income-refund rows as expenses.

For a historical conversion, capture the exact source and debit rows plus financial readbacks. Keep the source unchanged. Within one transaction, verify owner, revision, date, amount and payout account against the snapshot; update only the debit's entry kind, income link and expense-only classification fields. Check the revision and affected row count before commit.

Without converted rows, rolling back the application leaves the additive migration harmless. If a conversion was already applied, restore the exact captured classification and original link in a single controlled database transaction before rolling back the application. The rollback must temporarily remove and restore only the new income-refund trigger inside that transaction so generic users cannot reclassify refunds. Recheck the captured balances and roll back the repair on any mismatch. Keep the additive migration in place. A full schema rollback requires first resolving all income-refund rows, including soft-deleted ones, then restoring the two original checks from migration `20260930081212`, dropping the new trigger and functions in the same transaction.
