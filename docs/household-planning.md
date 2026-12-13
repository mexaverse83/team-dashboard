# Mona household planning

## Release order

1. Use the existing single-household Supabase project with the October installment idempotency and atomic MSI migrations installed. If those were skipped, apply the [MSI prerequisite](../supabase-2026-12-msi-prerequisite.sql) before switching the app. It also works after the December planning SQL and leaves existing rows untouched. The API uses the existing server-only `SUPABASE_SERVICE_ROLE_KEY`.
2. Apply [the December migration](../supabase-2026-12-household-plan.sql) before releasing the matching app. The same SQL is included in the aggregate migration file. Run one path. The new table starts empty and reapplying the migration preserves its existing contents.
3. Verify the authenticated planner read returns a revision and entries. An unavailable table or missing service role should show a load error. A conflicting revision should refresh the shared data and ask the editor to review it.
4. Release the matching app. If a rollback is needed, restore the prior build and retain the planning records. No historical ledger correction runs as part of this migration.

The new table uses a singleton record because the installation serves one household. Its contents are shared between both household members. It has row-level security enabled and grants no client role access. The finance API validates inputs and checks the revision on update. The SQL payment function runs under the invoking service role and locks the debt or installment before posting. An update trigger on the transaction table invalidates old undo receipts when a row is edited.

## How to read the numbers

- **Today** shows everyday spending through Sunday or month-end, whichever comes first. Overruns reduce the combined budget. The ring shows the fraction of the monthly budget left. A deficit belongs to the whole month.
- **Cash outlook** uses today's confirmed opening account balances less protected amounts, the dated forecast, typical daily spending and additional payments entered in Accounts. Only add obligations missing from the forecast. The low point is the minimum of opening and end-of-day balances. Same-day payment order, unrecorded debts and actual bank availability can change the result.
- **Activity** reviews BBVA credit card PDFs and CSV files locally. Card payments stay outside income. A matching transfer can be confirmed independently. Check credits and refunds separately. Confirm the selected expenses against a statement subtotal. Undo applies to unchanged rows in that batch while the receipt is open.
- **Calendar** uses posted dates for the card statement when available. The 9th cutoff and 29th payment day are estimates, clamped to the calendar. Confirm the actual date and amount from the issuer and add any missing obligation in Accounts.
- **Scenarios** use the current forecast as a baseline. Mark purchases already allowed for to avoid deducting the same expense twice. A single BBVA purchase affects the budget on the purchase date and extra cash outflow on the estimated payment date. Installments assume no interest. FX and monthly adjustments repeat, starting today. The WEST comparison models contributions through delivery without investment returns. The assistant gets an editable scenario draft. Sending it shares it with the household chat.
- **Review** compares saved projections with recorded month closes. Logging a completed transfer is a separate confirmation. It never moves bank funds or posts another expense.
- **Wealth** uses the latest stored snapshot. Its cash figure covers the emergency fund. The manually entered checking accounts are separate. The long-term illustration uses adjustable assumptions in today's MXN.

## Local verification

Run `npm run typecheck`, `npm run lint -- --max-warnings 27`, `npm test` and `npm run build`. The isolated PostgreSQL tests in `tests/lib/household-db.test.ts` exercise rollback, retries, row changes and role grants. API tests cover failed reads, access checks, stale revisions and Mexico City dates. Use synthetic fixtures for browser checks and block every write.

## WEST payoff in October 2027

The WEST apartment page and Mona use the same calculation. The October payoff is separate from the later handover. The calculation starts with estimated GBM cash or the current month's net withdrawal amount. The default savings pace uses the lower of budget headroom and median clean net savings for up to three complete months. It deducts monthly extras, education once due and the proposed retirement transfer. Partial months and October income contribute nothing.

- **Projected October cash** includes entered additional funds and deducts baby bills, furnishing and entered closing costs. A balloon before October reduces both cash and the developer balance. This includes a current-month payment still marked pending in the summary. Verify it against the seller statement. Regular instalments stay in ordinary spending. A written payoff replaces the estimated debt.
- **Possible gains** use the recorded net GBM rate only on existing funds left after planned costs, deficits, reserve and loan fees. There is no assumed growth on manually entered cash or new deposits. A lower savings example repeats the weakest of the recent complete months with zero growth. Neither is a guarantee.
- **Available for WEST** excludes all future gains, the part of the reserve held in these funds, and the opening fee. The reserve includes mortgage payments. Home equity, crypto, retirement, pending sales and unconfirmed credits are excluded.
- **Payment choice** favors cash if both the reserve and stressed monthly budget survive. Otherwise compare qualifying fixed terms by total interest, fees and monthly charges. If the example goals fail, defer optional furnishing first. If still necessary, find the cheapest feasible term with no extra retirement transfer, then restore as much of that transfer as fits the term. The comparison keeps the same family budget across terms. Explicit commitments are preserved. This prioritizes financing cost and does not value forgone retirement growth. Revisit retirement saving after settlement.
- **Hold off** if neither option fits. During October, a recommendation also requires the written payoff, net cash, closing costs, a full offer if borrowing, and same-day checks. Missing charges in planning are modeled at zero. Recheck the [full mortgage cost](https://revista.condusef.gob.mx/credito/2026/09/la-cuenta-finalde-tu-hipoteca/) and [emergency reserve](https://www.condusef.gob.mx/index.php/conoces-la-condusef?idc=2596&idcat=3&p=contenido) before committing.

After updating the checkout used by the local chat worker, restart that worker to pick up the revised advice. No new database migration, environment variable or cron change is needed.
