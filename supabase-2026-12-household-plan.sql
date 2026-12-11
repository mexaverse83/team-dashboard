-- One household per Mona installation. Only authenticated finance API handlers use this table.
BEGIN;
CREATE TABLE IF NOT EXISTS public.finance_household_plan (
  id smallint PRIMARY KEY CHECK (id=1),
  revision bigint NOT NULL DEFAULT 0,
  entries jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(entries)='array')
);
ALTER TABLE public.finance_household_plan ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_household_plan FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.finance_household_plan TO service_role;
INSERT INTO public.finance_household_plan (id) VALUES (1) ON CONFLICT DO NOTHING;
COMMIT;

-- An edit by either household member must invalidate a previous undo receipt.
CREATE OR REPLACE FUNCTION public.finance_touch_ledger()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS finance_touch_ledger_edit ON public.finance_transactions;
CREATE TRIGGER finance_touch_ledger_edit BEFORE UPDATE ON public.finance_transactions
FOR EACH ROW EXECUTE FUNCTION public.finance_touch_ledger();

-- Requires the October atomic MSI migration. Only the authenticated API
-- can request a change. Compute postings from the locked record.
BEGIN;
CREATE OR REPLACE FUNCTION public.finance_record_payment(p_request jsonb, p_today date)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  action text := p_request->>'action';
  record_id uuid := (p_request->>'id')::uuid;
  plan finance_installments%ROWTYPE;
  debt finance_debts%ROWTYPE;
  principal numeric;
  interest numeric;
  amount numeric;
  due date;
  n integer;
  term integer;
  start_day date;
BEGIN
  IF record_id IS NULL OR p_today IS NULL THEN RAISE EXCEPTION 'Invalid request'; END IF;
  IF action = 'debt' THEN
    SELECT * INTO debt FROM finance_debts WHERE id=record_id AND is_active FOR UPDATE;
    IF NOT FOUND OR debt.balance IS DISTINCT FROM (p_request->>'balance')::numeric THEN
      RAISE EXCEPTION 'Debt changed';
    END IF;
    amount := round((p_request->>'amount')::numeric,2);
    interest := round((p_request->>'interest')::numeric,2);
    principal := amount - interest;
    IF principal IS NULL OR interest < 0 OR principal < 0 OR amount <= 0 OR principal > debt.balance THEN
      RAISE EXCEPTION 'Invalid payment split';
    END IF;
    INSERT INTO finance_debt_payments(id,debt_id,payment_date,amount,principal_portion,interest_portion,remaining_balance)
      VALUES ((p_request->>'paymentId')::uuid,record_id,p_today,amount,principal,interest,debt.balance-principal);
    UPDATE finance_debts SET balance=debt.balance-principal, is_active=debt.balance>principal WHERE id=record_id;
    RETURN;
  END IF;

  IF action = 'create' THEN
    amount := round((p_request->>'total_amount')::numeric,2);
    term := (p_request->>'installment_count')::integer;
    start_day := (p_request->>'start_date')::date;
    IF term NOT BETWEEN 1 AND 120 OR amount < term * 0.01 THEN RAISE EXCEPTION 'Invalid plan'; END IF;
    INSERT INTO finance_installments(id,name,merchant,total_amount,installment_count,installment_amount,start_date,end_date,credit_card,category_id,notes,owner)
      VALUES (record_id,p_request->>'name',p_request->>'merchant',amount,term,round(amount/term,2),start_day,
        (start_day + make_interval(months => term-1))::date,p_request->>'credit_card',(p_request->>'category_id')::uuid,
        p_request->>'notes',p_request->>'owner') RETURNING * INTO plan;
  ELSE
    SELECT * INTO plan FROM finance_installments WHERE id=record_id FOR UPDATE;
    IF NOT FOUND OR plan.payments_made IS DISTINCT FROM (p_request->>'paid')::integer THEN RAISE EXCEPTION 'Plan changed'; END IF;
    IF action = 'remove' THEN
      DELETE FROM finance_transactions WHERE installment_id=record_id OR (recurring_id=record_id AND installment_id IS NULL);
      DELETE FROM finance_installments WHERE id=record_id;
      RETURN;
    END IF;
    IF action IS DISTINCT FROM 'post' OR NOT plan.is_active OR plan.payments_made>=plan.installment_count THEN
      RAISE EXCEPTION 'Payment unavailable';
    END IF;
  END IF;

  FOR n IN (coalesce(plan.payments_made,0)+1)..plan.installment_count LOOP
    due := (plan.start_date + make_interval(months => n-1))::date;
    EXIT WHEN action='create' AND due>p_today;
    PERFORM finance_post_msi_payment(record_id,n,jsonb_build_object(
      'amount',plan.installment_amount,'category_id',plan.category_id,'merchant','MSI: '||plan.name,
      'description',format('Auto-MSI: %s (%s/%s)',plan.name,n,plan.installment_count),
      'transaction_date',least(due,p_today),'owner',plan.owner,'payment_method',
      CASE WHEN plan.credit_card ILIKE '%infinit%' THEN 'bbva_infinite'
           WHEN plan.credit_card ILIKE '%amex%' OR plan.credit_card ILIKE '%american express%' THEN 'amex' END
    ));
    EXIT WHEN action='post';
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.finance_record_payment(jsonb,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finance_record_payment(jsonb,date) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
