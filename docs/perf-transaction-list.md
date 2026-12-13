# Transaction feed updates

The production React profile showed repeated date formatting and DOM updates
for previously mounted rows when loading more items or switching the revealed
delete action. The list now passes stable callbacks and uses React's default
shallow prop comparison per row. A changed transaction object, open state,
handler or local year still updates the row.

## Reproduce

After installing the locked packages, run the following command in both the
branch and a checkout of `63417d5` with the benchmark file copied over.

```sh
node_modules/.bin/esbuild scripts/benchmark-transaction-list.jsx --bundle --platform=node --packages=external --jsx=automatic |
  TZ=America/Mexico_City NODE_ENV=production node
```

For a CPU profile append `--cpu-prof` to Node. The synthetic list contains 500
transactions over 125 days. The script uses jsdom and production React DOM.
After one warmup pass, it measures 15 clicks growing the window from 250 to
500 and 21 swipes switching the active row at full length. Each pass validates
loaded row counts and that the swipe exposed the correct control. Compare
digests on the same date with the same environment. Browser paint, network
and real device touch latency are outside this measurement.

## Results

Three paired runs on Linux with Node 24.15.0. Each cell reports the three
medians in milliseconds. Reductions use the median across the three runs.

| Operation | Baseline | Memoized rows | Reduction |
| --- | --- | --- | ---: |
| Append 50 rows | 94.81, 87.05, 87.42 | 45.96, 47.97, 45.89 | 47% |
| Switch active swipe | 72.82, 59.56, 63.72 | 2.27, 2.97, 2.60 | 96% |

The final HTML digest matched for every run. New regression tests cover
incremental rendering, full-day totals across chunks, filter resets, swiping
between rows, deletion, and refreshed data, handlers and year labels.
