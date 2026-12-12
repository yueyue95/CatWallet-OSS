# Upgrading the ledger

Back up the database and test on a disposable instance. From the previous OSS tree with 36 migrations, apply the next nine files in order, ending at `20261212031006`. Check migration history before starting. Never reset an existing database. Keep writes paused until the application and database agree.

- Shared expenses and category budgets introduce separate monthly records. Existing category limits are not copied. Category usage follows the original purchase. The monthly cash report may differ after a later refund.
- Reconciliation requires PostgreSQL with pgsodium and permission to create the restricted NOLOGIN role. Stop if your host cannot support these protections. Use a fresh Ed25519 key pair per environment. Store the PKCS#8 PEM private key only in the server secret `CATWALLET_RECONCILIATION_SIGNING_KEY`. Using a trusted database admin channel, register the matching raw 32-byte public key in the singleton `private.reconciliation_verification_key.public_key` (bytea). Never grant clients direct access. Verify with synthetic data before enabling reconciliation. Resolve pending batches before rotating keys.
- Reconcile up to 100 normalized rows for a single MYR account. Review exceptions separately. Do not resubmit an unverified batch as a new batch. Use the original receipt to verify again.
- Review prior manual card credits for duplicate treatment before switching. Check account balances, statement dates and installment reserves against your snapshot. Do not infer links from matching amounts. See [income refunds](income-refunds.md) for reporting fields and rollback constraints.
- Local tests and maintenance scripts use `SUPABASE_SECRET_KEY` server-side. Never expose it in public variables. Keep your original field encryption key for existing records.

If validation fails, stop writes. Reconcile any incompatible new rows before restoring an older application. Retain migrations and audit history.
