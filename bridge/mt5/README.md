# MetaTrader 5 bridge

Lets OpenCharts chart and paper-trade on the prices from **your own MetaTrader 5
account**. It's a small read-only helper that runs on your Windows PC next to MT5.

## Where does the data come from?

From your MetaTrader 5 terminal. The bridge reads the prices your broker already
sends to MT5 on your computer and hands them to the OpenCharts page in your
browser. Nothing is resold, nothing goes through a server of ours, and your
broker's terms for its data apply.

The bridge:

- answers only on `127.0.0.1` (this computer), and only to the OpenCharts site
  (other websites are refused);
- reads Market Watch symbols, bars and bid/ask, and nothing else: it **cannot
  place, change or close orders**, and it never sees your MT5 password;
- needs no account with us.

Orders in OpenCharts are paper trades, kept in your browser.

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
