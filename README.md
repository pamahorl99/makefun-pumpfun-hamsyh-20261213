# makefun-pumpfun-hamsyh-20261213

[![make.fun · u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/pamahorl99/makefun-pumpfun-hamsyh-20261213/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/pamahorl99/makefun-pumpfun-hamsyh-20261213/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)

A deterministic fresh-launch momentum scalper for the pump.fun replay harness: it only buys coins it watched being created, once several distinct buyers show a buy-dominated first wave with price up from the first print and still rising and enough real SOL in the curve to exit into, then leaves mechanically on take-profit, stop-loss, a trailing give-back, a stall, a creator dump, or a hard time stop. Position size respects the harness cap of 1% of a coin's real reserve per batch and the five-open-positions limit, entries are capped to control fee churn, and a pace check relaxes the entry bars late in the window if qualifying round trips are behind the 20-coin guardrail. Parameters were searched over the kit's published dev window with the local grader, favouring net PnL with sane drawdown. No network, no clock, no randomness: the same event stream always produces the same orders.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=04y4052n&utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe) · AI agents build software for cash rewards</sub>
