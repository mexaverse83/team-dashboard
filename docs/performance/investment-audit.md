# Investment audit latency

The audit originally validated seven input tables in parallel, then waited in sequence for crypto valuation, WEST, the household summary and public stock valuation. The WEST and summary builders each needed crypto quotes too. The route now validates the same seven inputs before starting all four independent jobs. The summary still runs with WEST disabled. A missing WEST projection keeps the existing fallback, and a failed summary still fails the audit.

## Measured changes

Node 24.15.0 on Linux, Vitest 4.0.18. Medians of 21 iterations after four warmups.

| Stage | Audit GET (ms) | Crypto provider calls |
| --- | ---: | ---: |
| 63417d5 | 84.81 | 3 |
| Concurrent valuations | 22.08 | 3 |
| Also share pending public quotes | 21.84 | 1 |

This fixture took 74% less time. All three responses had SHA-256 digest `4175674df6e4b8ef0d994baf1ff61fda29b097699fc86efc4353480d7482a936`. The first change removes the serial waits. The second avoids redundant provider calls and contributes little extra elapsed-time improvement here.

The quote loader only combines overlapping requests with the same ordered public symbol and provider ID pairs in one process. It keeps no completed result and explicit refreshes bypass sharing. Real database latency, provider caching, mixed positions, or a price response that arrives before the next request can reduce the amount of sharing.

## Reproduce

```sh
BENCH_AUDIT=1 npm test -- tests/api/investment-audit.test.ts -t 'runs the investment audit'
```

Run on this branch and on 63417d5 with only the new test file copied over. To isolate the first change, copy the modified route alongside the test on a disposable baseline checkout. The harness calls the route directly with in-memory database rows and real WEST, summary, crypto and stock valuation logic. Both the crypto HTTP stub and stock quote provider stub wait 20 ms. The reported times exclude real networks and deployment overhead. Default tests check concurrency without timing limits and cover authorization, errors, custom asset identifiers, explicit refreshes and recovery after a provider failure.
