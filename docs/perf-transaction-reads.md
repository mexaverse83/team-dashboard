# Transaction page startup reads

A cold transaction page issued three category queries and fetched recent
history separately for quick-add while already loading the full ledger.
The preview and ledger now share the initial category request. A rejected
request still gets a retry, and a queued refresh reads categories again.
Rules load alongside those requests and the quick-add host can join the
same in-flight rules fetch. Other pages still have a standalone history query.

## Read benchmark

The test mounts the page with a mocked Supabase client and 1,200 recent
transactions. It holds back the full ledger so the 200-row preview can render,
then releases both ledger pages. The fixture exercises the actual page,
paging, and quick-add modules. It excludes individual row DOM work. Run
with locked dependencies installed.

```sh
npm test -- tests/pages/transaction-reads.test.tsx -t "shares categories"
```

For the baseline, copy the test to `63417d5` and run the same command.
The read-count assertion will show the extra calls. Each revision also sends
one request for rules. The table counts only Supabase table reads, excluding
authentication and the rules endpoint.

| Stage | Categories | Preview | Ledger | Additional quick-add history | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline | 3 | 1 | 2 | 2 | 8 |
| Shared category request | 2 | 1 | 2 | 2 | 7 |
| Reuse the ledger for quick-add | 1 | 1 | 2 | 0 | 4 |

This workload issued 50% fewer database reads and returned 1,400 transaction
rows across all queries, down from 2,600 including narrow history rows. The
preview intentionally overlaps the full ledger to preserve fast access and
independent error handling. With all reads mocked, these counts measure work
saved. Live latency depends on request concurrency and connection speed.
Quick-add opened before the full read finishes, or after a failed full read,
uses its own history window when the cache is cold. The preview cannot
suppress a duplicate warning for a transaction beyond row 200.
