-- Recurring income in USD, with an end date (Nov 2026).
--
-- From Dec 1 2026 Bernardo's salary is US$7,500/month. The processor posts a
-- USD row with amount = the USD amount, currency 'USD' and amount_mxn at the
-- live USD/MXN rate; projections convert it the same way. A salary that is
-- replaced stops at its end_date instead of being edited in place (editing an
-- active row's amount mid-month inflated the month's projection, Aug 2026).
--
--   1. currency TEXT NOT NULL DEFAULT 'MXN', 'MXN' or 'USD'. Existing rows
--      become MXN, which is what they always were.
--   2. end_date DATE NULL: the last day the row pays (inclusive). NULL means
--      open-ended. It may not precede start_date when both are set.
--
-- Idempotent: safe to run more than once. The app works before this runs
-- (missing columns read as MXN / no end date); saving a USD row or an end
-- date answers 409 "database update pending" until it does.

ALTER TABLE public.finance_recurring_income
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'MXN';

ALTER TABLE public.finance_recurring_income
  ADD COLUMN IF NOT EXISTS end_date DATE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'finance_recurring_income_currency_check'
      AND conrelid = 'public.finance_recurring_income'::regclass
  ) THEN
    ALTER TABLE public.finance_recurring_income
      ADD CONSTRAINT finance_recurring_income_currency_check CHECK (currency IN ('MXN', 'USD'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'finance_recurring_income_end_after_start'
      AND conrelid = 'public.finance_recurring_income'::regclass
  ) THEN
    ALTER TABLE public.finance_recurring_income
      ADD CONSTRAINT finance_recurring_income_end_after_start
      CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date);
  END IF;
END $$;

-- Ask PostgREST to pick up the new columns right away.
NOTIFY pgrst, 'reload schema';
