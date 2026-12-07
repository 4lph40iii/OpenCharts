"""
OpenCharts MT5 bridge: a small, read-only price server for your own
MetaTrader 5 terminal.

It runs on your Windows PC next to MT5 and answers only on 127.0.0.1, so
nothing leaves your machine. It reads the symbols in your MT5 Market Watch,
their bars and their live bid/ask. It cannot place, change or close orders and
it never sees your password: it talks to the MT5 terminal that is already
logged in.

    pip install MetaTrader5
    python opencharts_mt5_bridge.py

Options:
    --port 8765                 Port to listen on (127.0.0.1 only).
    --allow-origin URL          Extra site allowed to read prices (repeatable).
    --server-offset-hours N     Your broker's server-time offset from UTC, if the
                                automatic detection gets it wrong (e.g. 2 or 3).
    --terminal PATH             Path to terminal64.exe, if MT5 is not found.

Endpoints (all GET, JSON):
    /status                     Bridge, terminal and account (login, server, broker).
    /symbols                    Market Watch symbols with their specifications.
    /candles?symbol=&timeframe=&limit=&to=   Bars, oldest first; `to` is epoch ms.
    /ticks                      Latest bid/ask for every Market Watch symbol.
"""

from __future__ import annotations

import argparse
import json
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

VERSION = "1.0.0"

DEFAULT_ORIGINS = {
    "https://4lph40iii.github.io",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
}

try:
    import MetaTrader5 as mt5  # type: ignore
except ImportError:  # pragma: no cover - depends on the user's machine
    print("The MetaTrader5 package is missing. Install it with:\n\n    pip install MetaTrader5\n")
    sys.exit(1)

LOCK = threading.Lock()  # the MetaTrader5 package is not thread-safe

TIMEFRAMES = {
    "1m": mt5.TIMEFRAME_M1,
    "5m": mt5.TIMEFRAME_M5,
    "15m": mt5.TIMEFRAME_M15,
    "30m": mt5.TIMEFRAME_M30,
    "1h": mt5.TIMEFRAME_H1,
    "4h": mt5.TIMEFRAME_H4,
    "1d": mt5.TIMEFRAME_D1,
    "1w": mt5.TIMEFRAME_W1,
}

MAX_BARS = 5000


class State:
    origins: set[str] = set(DEFAULT_ORIGINS)
    manual_offset: int | None = None  # seconds
    offset: int = 0
    offset_checked: float = 0.0
    terminal_path: str | None = None


def ensure_connected() -> None:
    """(Re)attach to the running MT5 terminal."""
    if mt5.terminal_info() is not None:
        return
    ok = mt5.initialize(State.terminal_path) if State.terminal_path else mt5.initialize()
    if not ok:
        code, msg = mt5.last_error()
        raise RuntimeError(
            f"Cannot reach MetaTrader 5 ({code}: {msg}). Open the MT5 desktop terminal and log in "
            "to your broker account. If MT5 is installed somewhere unusual, start the bridge with "
            "--terminal \"C:\\path\\to\\terminal64.exe\"."
        )


def server_offset() -> int:
    """
    MT5 reports bar and tick times in the broker's server time, not UTC.
    Estimate the offset from the newest tick in Market Watch (rounded to 30 min).
    """
    if State.manual_offset is not None:
        return State.manual_offset
    now = time.time()
    if now - State.offset_checked < 60:
        return State.offset
    newest = 0
    for s in mt5.symbols_get() or ():
        if not s.visible:
            continue
        tick = mt5.symbol_info_tick(s.name)
        if tick and tick.time > newest:
            newest = tick.time
    State.offset_checked = now
    if newest:
        diff = newest - now
        # Only trust a fresh tick (markets open); otherwise keep the last value.
        if -14 * 3600 <= diff <= 14 * 3600:
            rounded = int(round(diff / 1800.0)) * 1800
            if abs(diff - rounded) < 300:
                State.offset = rounded
    return State.offset


def category_of(info) -> str:
    path = (getattr(info, "path", "") or "").lower()
    name = info.name.lower()
    desc = (getattr(info, "description", "") or "").lower()
    text = f"{path} {name} {desc}"
    if any(k in text for k in ("crypto", "btc", "eth", "bitcoin", "ethereum", "coin")):
        return "Crypto"
    if any(k in text for k in ("metal", "gold", "silver", "xau", "xag", "xpt", "xpd", "oil", "brent",
                               "wti", "energy", "commodit", "natgas", "ngas", "copper", "agri")):
        return "Commodities"
    if any(k in text for k in ("indic", "index", "indices", "us30", "us500", "nas", "ger", "uk100",
                               "spx", "dax", "jp225")):
        return "Indices"
    if any(k in text for k in ("stock", "share", "equit", "nyse", "nasdaq")):
        return "Stocks"
    if "forex" in text or "fx" in path or getattr(info, "trade_calc_mode", -1) == 0:
        return "Forex"
    return "Other"


def symbol_spec(info) -> dict:
    tick_size = info.trade_tick_size or info.point or 0.00001
    tick_value = info.trade_tick_value or 0.0
    # Account-currency value of a 1.0 price move on one lot: keeps paper P&L in
    # the account currency even for pairs like USDJPY.
    value_per_point = (tick_value / tick_size) if tick_value and tick_size else (info.trade_contract_size or 1)
    return {
        "name": info.name,
        "description": info.description or info.name,
        "category": category_of(info),
        "digits": info.digits,
        "tickSize": tick_size,
        "tickValue": tick_value,
        "contractSize": info.trade_contract_size or 1,
        "valuePerPoint": round(value_per_point, 6),
        "volumeMin": info.volume_min,
        "volumeStep": info.volume_step,
        "volumeMax": info.volume_max,
        "currencyProfit": info.currency_profit,
        "tradeMode": info.trade_mode,
    }


def get_status() -> dict:
    ensure_connected()
    term = mt5.terminal_info()
    acct = mt5.account_info()
    return {
        "bridge": VERSION,
        "connected": bool(term and term.connected),
        "terminal": {"name": term.name, "company": term.company, "build": term.build} if term else None,
        "account": (
            {"login": acct.login, "server": acct.server, "company": acct.company, "currency": acct.currency}
            if acct
            else None
        ),
        "serverOffsetSec": server_offset(),
    }


def get_symbols() -> list[dict]:
    ensure_connected()
    out = []
    for s in mt5.symbols_get() or ():
        if s.visible:
            out.append(symbol_spec(s))
    return out


def get_candles(q: dict) -> list[dict]:
    ensure_connected()
    symbol = q.get("symbol", [""])[0]
    tf = TIMEFRAMES.get(q.get("timeframe", ["1h"])[0])
    if not symbol or tf is None:
        raise ValueError("symbol and a valid timeframe are required")
    limit = max(1, min(MAX_BARS, int(q.get("limit", ["500"])[0] or 500)))
    to_ms = q.get("to", [None])[0]
    mt5.symbol_select(symbol, True)
    offset = server_offset()
    if to_ms:
        # `to` is exclusive UTC epoch ms; MT5 wants server time.
        to_server = datetime.fromtimestamp(int(to_ms) / 1000 + offset - 1, tz=timezone.utc)
        rates = mt5.copy_rates_from(symbol, tf, to_server, limit)
    else:
        rates = mt5.copy_rates_from_pos(symbol, tf, 0, limit)
    if rates is None:
        return []
    return [
        {
            "time": int(r["time"]) - offset,
            "open": float(r["open"]),
            "high": float(r["high"]),
            "low": float(r["low"]),
            "close": float(r["close"]),
            "volume": float(r["tick_volume"]),
        }
        for r in rates
    ]


def get_ticks() -> list[dict]:
    ensure_connected()
    offset = server_offset()
    out = []
    for s in mt5.symbols_get() or ():
        if not s.visible:
            continue
        t = mt5.symbol_info_tick(s.name)
        if t and t.bid > 0 and t.ask > 0:
            out.append({"symbol": s.name, "bid": t.bid, "ask": t.ask, "time": int(t.time_msc) - offset * 1000})
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = f"OpenChartsMT5Bridge/{VERSION}"

    def log_message(self, fmt, *args):  # quieter console
        pass

    def _cors(self) -> None:
        origin = self.headers.get("Origin")
        if origin and origin in State.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")

    def _send(self, code: int, body) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def do_GET(self):
        origin = self.headers.get("Origin")
        # Browsers send Origin on cross-site requests: refuse sites not on the list.
        if origin and origin not in State.origins:
            self._send(403, {"error": f"Origin {origin} is not allowed. Start the bridge with --allow-origin {origin}"})
            return
        url = urlparse(self.path)
        q = parse_qs(url.query)
        try:
            with LOCK:
                if url.path == "/status":
                    body = get_status()
                elif url.path == "/symbols":
                    body = get_symbols()
                elif url.path == "/candles":
                    body = get_candles(q)
                elif url.path == "/ticks":
                    body = get_ticks()
                else:
                    self._send(404, {"error": "not found"})
                    return
            self._send(200, body)
        except ValueError as e:
            self._send(400, {"error": str(e)})
        except Exception as e:  # noqa: BLE001 - report anything to the app
            self._send(503, {"error": str(e)})


def main() -> None:
    p = argparse.ArgumentParser(description="Read-only MetaTrader 5 price bridge for OpenCharts")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--allow-origin", action="append", default=[])
    p.add_argument("--server-offset-hours", type=float, default=None)
    p.add_argument("--terminal", default=None)
    a = p.parse_args()
    State.origins |= {o.rstrip("/") for o in a.allow_origin}
    if a.server_offset_hours is not None:
        State.manual_offset = int(a.server_offset_hours * 3600)
    State.terminal_path = a.terminal

    try:
        with LOCK:
            status = get_status()
        acct = status.get("account") or {}
        print(f"Connected to MetaTrader 5: {acct.get('company', '?')} / {acct.get('server', '?')} (login {acct.get('login', '?')})")
        print(f"Symbols in Market Watch: {len(get_symbols())}")
    except Exception as e:  # noqa: BLE001
        print(f"Warning: {e}\nThe bridge will keep trying when the app asks for data.")

    httpd = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    print(f"\nOpenCharts MT5 bridge {VERSION} running on http://127.0.0.1:{a.port}")
    print("Allowed sites: " + ", ".join(sorted(State.origins)))
    print("Leave this window open while you use OpenCharts. Press Ctrl+C to stop.\n")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
