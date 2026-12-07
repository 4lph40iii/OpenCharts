# MetaTrader 5 bridge

Lets OpenCharts chart and paper-trade on the prices from **your own MetaTrader 5
account**, and see that account (balance, positions, closed trades) in the app.
It's a small helper that runs on your Windows PC next to MT5, read-only unless
you start it with `--allow-trading`.

## Where does the data come from?

From your MetaTrader 5 terminal. The bridge reads the prices your broker already
sends to MT5 on your computer and hands them to the OpenCharts page in your
browser. Nothing is resold, nothing goes through a server of ours, and your
broker's terms for its data apply.

The bridge:

- answers only on `127.0.0.1` (this computer), and only to the OpenCharts site
  (other websites are refused);
- reads Market Watch symbols, bars and bid/ask, plus your account balance,
  open positions and closed deals; it never sees your MT5 password;
- by default **cannot place, change or close orders** (see *Trading from
  OpenCharts* below to turn that on);
- needs no account with us.

The order ticket in OpenCharts places paper trades, kept in your browser. The
**MT5 account** panel (bank icon in the toolbar) shows your real account and
imports its closed trades into the journal.

## Start it (Windows)

1. Open **MetaTrader 5** and log in to your broker account (demo or live).
   Put the symbols you want in **Market Watch** (right-click → *Show All*, or add
   them one by one).
2. Install **Python 3** from <https://www.python.org/downloads/>. In the
   installer, tick **"Add python.exe to PATH"**.
3. Double-click **`start-bridge.bat`** in this folder. The first run installs the
   `MetaTrader5` Python package. Leave the black window open.
4. In OpenCharts, open the wallet menu (top right) → **Prices → MT5**. If Chrome
   asks to let the site access devices on your local network, click **Allow**.

## Options

```
python opencharts_mt5_bridge.py --port 8765 --allow-origin https://your-site.example --server-offset-hours 2
```

- `--allow-origin`: also allow another site (e.g. your own copy of OpenCharts).
- `--server-offset-hours`: your broker's server time vs UTC. Detected
  automatically while markets are open; set it if candle times look shifted.
- `--terminal`: path to `terminal64.exe` if MT5 is not found.

The MetaTrader5 Python package only works on Windows, so the bridge does too.

## Trading from OpenCharts (optional, off by default)

Start the bridge with `--allow-trading` to place market orders and close
positions on your MT5 account from the **MT5 account** panel:

```
python opencharts_mt5_bridge.py --allow-trading
```

- It works on **demo accounts only**. For a real-money account you must also
  add `--allow-real-account`.
- The bridge prints a **bridge key** at start-up (a new one each time). Paste it
  into the panel; requests without it are refused.
- Every order and close asks you to confirm, naming the account (demo or real)
  it goes to. Orders are tagged `OpenCharts` (magic 70777) in MT5.
- MT5's own **Algo Trading** button must be on.

Try it on a demo account first.
