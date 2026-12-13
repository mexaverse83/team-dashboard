# Summary aggregation CPU profile

The V8 profile of `buildSummary` on 63417d5 put recent activity sorting and repeated date parsing at the top of the sample list. All three activity lists sorted months of history to return five rows each. Every expense also parsed the same baby plan month.

## Results

The table compares the median of 251 timed summary calculations after 25 warmups per fixture, Node 24.15.0 and Vitest 4.0.18 on Linux. SHA-256 hashes of the entire serialized summary matched at each size.

| Ledger rows | Base (ms) | Optimized (ms) | Reduction |
| ---: | ---: | ---: | ---: |
| 63 | 0.381 | 0.335 | 12% |
| 630 | 1.046 | 0.582 | 44% |
| 6,300 | 8.954 | 3.222 | 64% |

The initial profiling series used the same 6,300-row fixture. Timings vary with machine load, so the final comparisons above use fresh baseline runs. The smaller changes below are primarily useful for eliminating redundant work as ledgers and budget counts grow.

| Cumulative change | Median ms |
| --- | ---: |
| Original | 8.155 |
| Stop collecting recent rows after the last eligible day | 6.318 |
| Calculate the baby ledger start once | 4.339 |
| Reuse spending history and the budget category set | 4.098 |
| Group transaction rows by budget and cycle | 3.963 |
| Partition income, expenses and spending totals in one pass | 3.417 |
| Populate current and cycle groups in the same loop | 3.222 |

The query still pages in descending transaction date and ascending ID. Recent activity includes the entire last eligible day before applying the original stable creation-time sort. Each owner's search has an independent cutoff. Billing cycles retain the original summation order and use the same calendar windows. Tests cover a cutoff day spanning multiple pages, creation-time ties, mixed owner casing, the quieter owner's older income and the separate history windows.

## Reproduce

Run on this branch and on 63417d5 with `tests/lib/summary-cpu.test.ts` copied over.

```sh
for rows in 63 630 6300; do
  BENCH_SUMMARY_CPU=$rows npm test -- tests/lib/summary-cpu.test.ts
done
```

The harness prints median milliseconds, the summary digest and the top V8 CPU samples. It uses presorted fixture pages across 209 days with 30 categories and 25 budgets. The test isolates summary computation by disabling optional WEST enrichment, network requests, database sorting and pricing. The measurements exclude network and client rendering time.
