# Forecast route

The V8 profile for a 60-day forecast showed repeated month parsing in the
ledger loop. The route also waited for the last ledger page before looking
up USD pay. A personal schedule downloaded six months of household history
despite excluding household income adjustments, variable expenses, planned
payments and the combined payment board.

| Fixture | Baseline ms | One cutoff | Overlap FX and paging | Skip household reads for personal schedules |
|---|---:|---:|---:|---:|
| 7,200 rows, immediate reads | 2.16 | 1.29 | 1.31 | 1.34 |
| 1,250 rows, USD pay | 79.50 | 78.55 | 42.03 | 42.28 |
| 1,250 rows, personal, MXN | 42.80 | — | 42.62 | 0.40 |

Run `BENCH_FORECAST=1 npm test -- tests/api/forecast.test.ts` on Node 24.15
and on 63417d5 with the same test file. Each measurement includes route work,
JSON serialization and parsing. The first row uses a median of 101 requests
after five warmups. The others use 11 requests with 20 ms per fake ledger
page and 35 ms for a fake FX lookup. Other reads resolve immediately. This
deliberately isolates those waits. Actual network and cache times will vary.

The household and personal response digests matched the baseline. The FX
case verifies the converted salary on every iteration. Regular tests check
query order, owner scope, paging, month boundaries, scheduled exclusions,
and error responses without relying on a time threshold.
