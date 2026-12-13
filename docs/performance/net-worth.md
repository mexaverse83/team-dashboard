# Net worth snapshot

The writer was waiting for crypto quotes, then stock inputs, then a full WEST projection
including another round of crypto prices. Only the target and payments to date affect
property equity. The projection and snapshot now share those calculations. A household
without WEST skips both reads. Stock quotes, crypto quotes and the ledger can overlap
after the initial tables have been checked.

| Writer on Node 24.15.0 | Median ms | Mock table calls including upsert | Quote batches |
| --- | ---: | ---: | ---: |
| 63417d5 | 77.82 | 17 | 3 |
| Read WEST balance only | 52.35 | 11 | 2 |
| Parallel valuations | 27.06 | 11 | 2 |

The 65% reduction is for 11 in-process POSTs with a fixed 25 ms per quote batch,
an immediate fake database and mocked automation log. Run
`PROFILE_SNAPSHOT=1 npm test -- tests/api/snapshot-profile.test.ts` here and copy
the same test into a clean baseline checkout for comparison. The fixture checks all three
valuations, including the manual payment anchor, every run. Default tests check overlap
and query counts without a timing threshold. Network latency and provider cache hits
will affect actual cron times.

A failure reading the target or ledger still warns and uses the stored mortgage.
Failures in unrelated projection inputs no longer hide a valid payment balance.
