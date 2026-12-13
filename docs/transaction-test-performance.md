# Transactions page tests

A CPU profile showed 3,793 of 7,822 samples inside Testing Library’s `queryAllByRole`. Checking each button’s accessible name and visibility can trigger style calculations for the entire ledger. The tests now look up actions within the header, today's group, the import dialog or a status message. The header test verifies the only accessible Add transaction button on the page is the one in the header. Checks for removed rows still span the whole page.

All 25 tests use the existing fixtures and render the same components. Per-file isolation, timeouts and visibility checks stay enabled.

| Stage | Vitest duration, seconds | Median |
| --- | --- | ---: |
| Baseline at `63417d5` | 10.73, 8.52, 8.36 | 8.52 |
| Scope header searches | 6.80, 7.34, 6.63 | 6.80 |
| Also scope row, dialog and status searches | 6.07, 6.04, 6.02 | 6.04 |

This reduced the median duration of this suite by 29.1%. The final profile had 1,865 of 5,745 samples in `queryAllByRole`. These measurements used Linux, Node 22.21.1 and Vitest 4.0.18. Run after `npm ci` on both revisions. Profile separately from timed runs.

```sh
for run in 1 2 3; do
  npm test -- tests/pages/transactions.test.tsx --maxWorkers=4 || exit 1
done

profiles=$(mktemp -d)
npm test -- tests/pages/transactions.test.tsx --execArgv=--cpu-prof --execArgv=--cpu-prof-dir="$profiles"
```
