# Bank statement duplicate review

The CPU profile of `reviewImport` showed repeated history filtering and
`detectDuplicates` dominating a large batch. The dialog also invoked review
with an empty statement while loading transactions. The revised code skips an
empty review, scans the ledger once for merchants on the statement, and
checks amounts before parsing dates. Within each merchant it preserves
ledger order, then appends earlier candidates, even flagged duplicates.
Review still checks the owner, payment method, direction, ±3 days and ±1 MXN.
A statement and ledger entirely from one merchant still have a quadratic
worst case.

## Reproduce

With locked packages installed, run from the repository root. For comparison,
copy the same script into a checkout of `63417d5`.

```sh
node_modules/.bin/esbuild scripts/benchmark-statement-review.mjs --bundle --platform=node --packages=external |
  TZ=America/Mexico_City NODE_ENV=production node
```

Append `--cpu-prof` to Node to profile separately. The fixture has a repeating
mix of merchants, two owners, income and expenses, matching and nonmatching
amounts, and 20 category rules. Timings cover pure review only. They exclude
parsing the file, rendering the modal and sending transactions to the server.

## Results

Median milliseconds over 11 runs after warmup on Linux, Node 24.15.0.
Each row incorporates the optimization above it. Decision digests matched
the baseline at every step.

| Change | Empty statement, 10k ledger | 20 candidates, 500 ledger | 200 candidates, 10k ledger |
| --- | ---: | ---: | ---: |
| Baseline | 0.309 | 0.280 | 37.852 |
| Skip empty batches | <0.001 | 0.358 | 36.110 |
| Index by merchant | <0.001 | 0.171 | 3.764 |
| Filter amounts before dates | <0.001 | 0.178 | 1.977 |
| Index only merchants from this statement | <0.001 | 0.133 | 1.735 |

The smaller review took 52% less time, the larger 95% less. Tests exercise
the inclusive match boundaries, legacy description fallback, owner casing,
card and direction exclusions, significant whitespace, the first matching
date, and duplicates chained within a batch.
