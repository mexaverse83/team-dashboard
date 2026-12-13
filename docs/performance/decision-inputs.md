# WEST and Family decision inputs

Opening either planner used to fetch three full reports in parallel. Both the summary and the standalone projection computed WEST. The new authenticated `GET /api/finance/planner/decision-inputs` starts one mandatory projection, passes the pending result to the summary, and reads retirement rows concurrently. The same schedule determines both monthly payments and the summary's pending balloon. The response contains the household model, payment status and market inputs. It never caches a previous household's balances.

The separate saved plan, mortgage rates and net worth history keep their previous refresh and failure behavior. Family makes two requests instead of four. WEST makes four instead of six. A failure of the required projection, retirement or summary blocks the recommendation and preserves the retry control.

## Local benchmark

Run `BENCH_DECISIONS=1 npm test -- tests/api/decision-inputs.test.ts`. The test exercises the original three routes alongside the new route and compares the entire base, market context and payoff result. It uses a fixed date, a pending balloon, 1,080 transactions, 8 ms simulated database reads and 25 ms simulated crypto HTTP calls. Node 24.15.0, Vitest 4.0.18, Linux. Four warmup iterations precede 21 timed iterations. Other page requests and rendering are excluded.

| Metric | Three original reports | Combined decision inputs |
| --- | ---: | ---: |
| Uncompressed JSON bytes | 15,719 | 2,213 |
| Database reads | 30 | 22 |
| WEST projections | 2 | 1 |
| Quote provider calls | 3 | 2 |
| Median elapsed time | 36.43 ms | 35.51 ms |

The standalone comparison uses 63417d5 as the base. With the pending quote sharing, summary, calendar and October forecast branches combined, the same test measured 15,719 → 2,282 bytes, 29 → 22 reads and one quote in either case. Median elapsed time was 35.37 → 34.95 ms. These are primarily payload and service load savings. Both paths still wait for current market quotes. This benchmark does not predict production page latency.
