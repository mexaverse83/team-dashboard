# Shared chart download

Production builds generated nine differently ordered Recharts chunks, each
with its own URL. This prevented reuse between pages even with immutable
caching. Finance charts now destructure a shared namespace that exposes
only the 16 components the dashboard uses.

## Reproduce

Install the locked packages and build both this revision and `63417d5` with
the same environment. These measurements used Linux, Node 24.15.0, Next
16.1.6 and placeholder Supabase values. The build downloads Inter from Google.

```sh
NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=ci-placeholder NEXT_TELEMETRY_DISABLED=1 npm run build
node scripts/benchmark-chart-assets.mjs --check
```

Run the script against the baseline using `NEXT_BUILD_DIR=/path/to/baseline/.next node scripts/benchmark-chart-assets.mjs`.
Run both commands in alternating fresh Node processes 11 times for the cold
compile median. The optional `--check` regression test verifies one shared
Recharts implementation in the output, its inclusion on every measured chart
page and its absence from the home, login and transaction page scripts.
It identifies Recharts by its rendered `recharts-wrapper` class.

## Results

The script reads initial JavaScript URLs from the generated HTML for Reports,
Goals, Family, Debt, Installments and Emergency Fund. It counts each URL once
across the six pages, simulating a persistent browser cache. Gzip sizes are
computed per file. Timings use V8's `vm.Script` compilation only, excluding
file reads, decompression, execution, network latency and painting.

| Build | Recharts URLs across six pages | All unique JS bytes | Gzip bytes |
| --- | ---: | ---: | ---: |
| Baseline | 6 | 3,668,080 | 1,111,189 |
| Named re-exports only | 6 | 3,668,422 | 1,111,327 |
| Entire Recharts namespace | 1 | 1,852,415 | 576,190 |
| Shared namespace of used components | 1 | 1,728,466 | 548,106 |

The final version reduced cumulative JS by 53% and gzip size by 51%. Cold
compilation dropped from 41.10 to 24.13 ms (41%). The largest increase on a
single page was 62 gzip bytes for Emergency Fund. Reports saved 11,891 gzip
bytes on first visit. Across all emitted JS, including dynamic entries, the
build contained one Recharts chunk instead of nine.

A headless Chromium check loaded both sets of six production pages using
local files and mocked reads. The browser requested six distinct chart
assets before and one after. Reports rendered three chart SVGs and
Installments rendered one in each build. Other pages had empty or offline
data. No page exceptions occurred.
