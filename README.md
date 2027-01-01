# Mosaic Trade Journal

Mosaic is a local-first trade journal. In a modern browser, open `index.html`; or run `npm install` followed by `npm start` for the Windows desktop app. Trades stay in local browser/app storage and do not sync between devices. Use **Export CSV** regularly to keep a backup.

## Build the Windows installer

Run `npm install` once, then `npm run dist`. The installer is written to `dist/Mosaic-Trade-Journal-Setup-1.5.0.exe`. To release an update, increment the version in `package.json`, rebuild, and run the new installer over the existing installation. Journal data stays in the app's local storage; export a CSV before updating as a backup. The installed app stores its journal separately from the browser version; import or export a CSV to move trades between them.

## CSV import

Select multiple CSV files together or drop them into the import area. TradingView paper-trading exports are supported: Mosaic creates completed round trips from the Trade History export, merges overlapping snapshots by symbol and trade number, and skips related order, position, balance, and activity exports to avoid duplicate or misleading trades.

For other brokers, import a CSV containing one completed trade per row. Mosaic matches common headers automatically; review the column mapping shown after selecting a file and choose the matching CSV columns if needed. Required trade fields are:

`symbol`, `date`, `side`, `entry`, `exit`, `quantity`

Optional columns are `fees`, `realized_pnl`, `setup`, and `notes`. Common alternatives such as `ticker`, `trade date`, `direction`, `entry price`, `exit price`, `shares`, and `commission` are recognized. If a header is different, select its matching column in the import dialog. Long/buy and short/sell are supported. Invalid rows are skipped and shown in the import preview. Download the sample CSV from the import dialog for a ready-to-fill template.

Net P&L is calculated as `(exit - entry) × quantity` for long trades and `(entry - exit) × quantity` for short trades, minus fees.

## Setup performance

The dashboard groups the selected period's trades by setup and shows trade count, win rate, and net P&L. Select a setup in the summary to open the trade list filtered to that setup; the trade list also has a setup filter.

The dashboard's focus on discovering patterns is informed by open-source journals such as [TradeNote](https://github.com/Eleven-Trading/TradeNote) and [tradingjournal](https://github.com/mransbro/tradingjournal). Mosaic's implementation is original and remains local-first.

## Quant tab

The **Quant** tab turns the journal into a small research desk. Everything is computed locally from your closed trades in the selected period (`quant.js`, unit-tested with `npm test`).

- **Edge statistics:** expectancy per trade, payoff ratio, per-trade Sharpe and Sortino, recovery factor, and the Kelly fraction.
- **Statistical edge:** a 95% confidence interval and t-statistic on average P&L per trade, plus how many trades you would need before the edge is distinguishable from luck. Fewer than 30 trades is flagged as a small sample.
- **Monte Carlo:** 1,000 seeded bootstrap reshuffles of your trades, drawn as a percentile fan against your actual equity, with chance of profit and typical / bad-case drawdown.
- **Drawdown:** underwater curve, current drawdown, and the longest stretch without a new equity high.
- **Distribution and streaks:** P&L histogram, longest win/loss streaks, standard deviation.
- **Segments:** expectancy by weekday, direction and symbol.
- **Volume surface:** a fully colored trade-volume heatmap across date buckets and entry/exit price ranges.
- **R-multiples and SQN:** add the optional **Planned risk** (your stop-loss amount in $) to a trade, or a `risk` column in your CSV. Trades with a risk value contribute R-multiples and the System Quality Number.

The Monte Carlo assumes trades are independent and that the future looks like your sample. It is a sanity check on variance, not a forecast.

## GitHub builds

`.github/workflows/build.yml` builds the Windows installer on every push to `main`, on pull requests and by hand (Actions tab, Run workflow). Download the installer from the run's **Artifacts**. Pushing a tag such as `v1.5.0` also attaches the installer to a GitHub Release.

## Accounts, calendar, playbook and market review

Mosaic 1.4.1 adds separate trading accounts, a monthly P&L calendar, pre-trade rules and discipline reporting, and a Market review workspace. The Market tab can fetch Yahoo Finance or Binance candles in the desktop app, import MT5/generic candle CSVs, overlay SMA and ATR indicators, and review a trade against the market context visible at its date.

The desktop app uses a restricted HTTPS bridge for live market data. Browser mode can still import candles from CSV, but direct live requests are blocked by browser CORS rules.

## Backtesting

The Backtest view accepts OHLC historical CSV files with `Date`, `Open`, `High`, `Low`, `Close`, and optional `Volume` columns. It runs a deterministic SMA crossover rule with configurable starting cash, quantity, commission, slippage, stop loss and take profit. The result includes final cash, return, win rate, profit factor, maximum drawdown, equity curve and simulated trades.

The implementation is original and dependency-light. Its workflow is inspired by open-source historical backtesting projects such as [kernc/backtesting.py](https://github.com/kernc/backtesting.py) and [mementum/backtrader](https://github.com/mementum/backtrader), adapted for browser and Electron use.

## Trading account connections

The Connections view supports read-only local export or bridge files for TradingView, MetaTrader 4 and MetaTrader 5.

- **TradingView:** completed Trade History or a bridge CSV is watched as a local file in the desktop app.
- **MetaTrader 4/5:** the broker terminal or a local expert advisor should export closed-deal rows to CSV/JSON in a watched folder.
- **On the fly:** the desktop app polls the chosen file every 1.5 seconds and merges new trades automatically.
- **Safety:** Mosaic never asks for broker passwords or private API credentials and never places, changes or closes orders.

Local bridge patterns were informed by open-source MetaTrader export and TradingView webhook projects. The implementation is intentionally read-only and uses the app's existing deduplicated CSV trade parser.
