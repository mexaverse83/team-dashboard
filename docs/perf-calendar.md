# Calendar and history rendering

The baseline Node CPU profile put most samples in `dayLabel`, `formatDateShort`,
`mexicoCityDateParts` and `formatShares`. Repeated locale formatting created
new ICU formatters for each label. Reusing the formatters keeps the cache
bounded by style, independent of the number of transactions. Only formatter
instances are cached. Local labels read the device calendar on every call,
and the Mexico City clock always formats the supplied instant.

## Reproduce

With the locked packages installed, run from the repository root. Copy the
benchmark script into a checkout of `63417d5` to run the same workload there.

```sh
node_modules/.bin/esbuild scripts/benchmark-calendar.jsx --bundle --platform=node --packages=external --jsx=automatic |
  TZ=America/Mexico_City NODE_ENV=production node
```

Append `--cpu-prof` to the Node command to profile separately. The benchmark
compares 21 measured runs per workload after warmup. Output includes a digest
of each result. Compare both revisions with the same system date, locale data
and owner settings because the components label previous years and owners.

## Results

Median elapsed milliseconds on Node 24.15.0 under Linux. Each row adds one
optimization to the preceding row. The components use production React
static rendering, so timings exclude network, browser layout and paint.
Grouping includes serializing the result. The clock column measures 90
Mexico City date conversions in isolation.

| Revision | 90-day payment calendar | 100 stock trades | 1,000 transactions over 250 days | Household clock |
| --- | ---: | ---: | ---: | ---: |
| Baseline | 2.866 | 21.959 | 17.103 | 3.432 |
| Reuse date formatters | 0.286 | 8.281 | 16.839 | 3.517 |
| Format only the visible day label | 0.330 | 9.811 | 0.538 | 3.400 |
| Reuse share precision formatters | 0.322 | 5.497 | 0.508 | 3.445 |
| Reuse the Mexico City formatter | 0.301 | 4.798 | 0.634 | 0.211 |
| Overall reduction | 89% | 78% | 96% | 94% |

All four digests matched across revisions. Small changes to unrelated columns
reflect run-to-run noise. Tests cover a device time zone change after warmup,
leap day, a New Year’s Day transaction group, and shared precision settings.
