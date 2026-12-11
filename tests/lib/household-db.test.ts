// @vitest-environment node
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

let db: PGlite
const id = '10000000-0000-4000-8000-000000000000'
const plan = {
  action: 'create',
  id,
  name: 'Laptop',
  total_amount: 300,
  start_date: '2026-01-31',
  installment_count: 3,
  credit_card: 'Infinite',
  owner: 'Laura',
}
const post = (data: object) =>
  db.query("select finance_record_payment($1::jsonb, '2026-03-01')", [JSON.stringify(data)])
const count = async (table: string) => (await db.query<{ n: number }>('select count(*)::int n from ' + table)).rows[0].n
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table finance_categories(id uuid primary key);
    create table finance_debts(id uuid primary key, balance numeric,is_active boolean default true);
    create table finance_transactions(updated_at timestamptz default now(), id uuid primary key default gen_random_uuid(), type text, amount numeric, currency text, amount_mxn numeric, category_id uuid, merchant text, description text, transaction_date date, is_recurring boolean,tags text[],owner text,payment_method text,installment_id uuid,recurring_id uuid);
    create table finance_debt_payments(id uuid primary key,debt_id uuid,payment_date date,amount numeric,principal_portion numeric,interest_portion numeric,remaining_balance numeric);
  `)
  const installments = readFileSync('supabase-installments.sql', 'utf8').split('-- Indexes')[0]
  await db.exec(installments + ' ALTER TABLE finance_installments ADD COLUMN owner text;')
  // Simulate upgrading a household that skipped the October migration.
  const migration = readFileSync('supabase-2026-12-household-plan.sql', 'utf8')
  await db.exec(migration)
  await db.exec(migration)
  const prerequisite = readFileSync('supabase-2026-12-msi-prerequisite.sql', 'utf8')
  await db.exec(prerequisite)
  await db.exec(prerequisite)
}, 30000)
afterAll(async () => {
  await db?.close()
})
describe('household SQL', () => {
  it('seeds one private plan and denies clients privileged RPC access', async () => {
    expect(await count('finance_household_plan')).toBe(1)
    for (const role of ['anon', 'authenticated']) {
      const { rows } = await db.query(
        "select has_table_privilege($1,'finance_household_plan','select') as readable, has_function_privilege($1,'finance_record_payment(jsonb,date)','execute') as callable",
        [role],
      )
      expect(rows[0]).toEqual({ readable: false, callable: false })
    }
  })
  it('rolls back the complete MSI creation when a later posting fails', async () => {
    await db.exec('alter table finance_transactions add constraint inject_failure check(installment_number<2)')
    await expect(post(plan)).rejects.toThrow(/inject_failure/)
    expect(await count('finance_installments')).toBe(0)
    expect(await count('finance_transactions')).toBe(0)
    await db.exec('alter table finance_transactions drop constraint inject_failure')
  })
  it('locks the payment count and posts exactly one transaction per installment', async () => {
    await post(plan)
    await expect(post(plan)).rejects.toThrow()
    expect(
      (
        await db.query(
          'select transaction_date::text as date,payment_method as card from finance_transactions order by installment_number',
        )
      ).rows,
    ).toEqual([
      { date: '2026-01-31', card: 'bbva_infinite' },
      { date: '2026-02-28', card: 'bbva_infinite' },
    ])
    await post({ id, paid: 2, action: 'post' })
    await expect(post({ id, paid: 2, action: 'post' })).rejects.toThrow(/changed/)
    expect(await count('finance_transactions')).toBe(3)
    expect((await db.query('select payments_made,is_active from finance_installments')).rows[0]).toEqual({
      payments_made: 3,
      is_active: false,
    })
    await post({ id, paid: 3, action: 'remove' })
    expect(await count('finance_transactions')).toBe(0)
  })
  it('protects changed transactions from an older undo receipt', async () => {
    await db.exec(
      "insert into finance_transactions(merchant, updated_at) values('Before','2026-01-01');update finance_transactions set merchant='After';delete from finance_transactions where updated_at='2026-01-01'",
    )
    expect(await count('finance_transactions')).toBe(1)
  })
  it('rolls back a debt receipt on failure and rejects stale balances', async () => {
    await db.query('insert into finance_debts(id,balance) values($1,500)', [id])
    const payment = { action: 'debt', id, paymentId: id, amount: 200, balance: 500, interest: 25 }
    await db.exec('alter table finance_debts add constraint inject_failure check(balance=500)')
    await expect(post(payment)).rejects.toThrow(/inject_failure/)
    expect(await count('finance_debt_payments')).toBe(0)
    await db.exec('alter table finance_debts drop constraint inject_failure')
    await post(payment)
    await expect(post(payment)).rejects.toThrow(/changed/)
    expect((await db.query('select balance::int as balance from finance_debts')).rows[0]).toEqual({ balance: 325 })
    expect(await count('finance_debt_payments')).toBe(1)
  })
})
