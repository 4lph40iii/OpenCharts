"""
OpenCharts MT5 bridge: a small price and account server for your own
MetaTrader 5 terminal.

It runs on your Windows PC next to MT5 and answers only on 127.0.0.1, so
nothing leaves your machine. It reads the symbols in your MT5 Market Watch,
their bars, their live bid/ask, and your account, open positions and closed
deals. It never sees your password: it talks to the MT5 terminal that is
already logged in.

By default it is READ-ONLY: it cannot place, change or close orders. Trading
from OpenCharts needs --allow-trading, and then only on a DEMO account unless
--allow-real-account is also given. Each trading request must carry the key
the bridge prints at start-up, which you paste into OpenCharts once.

    pip install MetaTrader5
    python opencharts_mt5_bridge.py

Options:
    --port 8765                 Port to listen on (127.0.0.1 only).
    --allow-origin URL          Extra site allowed to read prices (repeatable).
    --server-offset-hours N     Your broker's server-time offset from UTC, if the
                                automatic detection gets it wrong (e.g. 2 or 3).
    --terminal PATH             Path to terminal64.exe, if MT5 is not found.
    --allow-trading             Let OpenCharts place and close orders (demo accounts only).
    --allow-real-account        With --allow-trading: also on a real-money account.

Endpoints (all GET, JSON):
    /status                     Bridge, terminal and account (login, server, broker).
    /symbols                    Market Watch symbols with their specifications.
    /candles?symbol=&timeframe=&limit=&to=   Bars, oldest first; `to` is epoch ms.
    /ticks                      Latest bid/ask for every Market Watch symbol.
    /account                    Balance, equity, margin, leverage, demo or real.
    /positions                  Open positions.
    /deals?from=&to=            Closed trades in a time range (epoch ms), one per position.

Trading endpoints (POST, JSON, need --allow-trading and the X-Bridge-Key header):
    /order   {symbol, side: "buy"|"sell", volume, sl?, tp?}   Market order.
    /close   {ticket}                                         Close a position.
"""

from __future__ import annotations

import argparse
import hmac
import json
import secrets
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

VERSION = "1.1.0"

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
    allow_trading: bool = False
    allow_real: bool = False
    key: str = ""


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


ACCOUNT_MODES = {0: "demo", 1: "contest", 2: "real"}
MAX_BODY = 4096


def iso(sec_server: float, offset: int) -> str:
    return datetime.fromtimestamp(sec_server - offset, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def account_mode() -> str:
    acct = mt5.account_info()
    return ACCOUNT_MODES.get(acct.trade_mode, "real") if acct else "unknown"


def trading_state() -> dict:
    """Whether this bridge may trade on the logged-in account, and if not why."""
    if not State.allow_trading:
        return {"enabled": False, "reason": "The bridge is read-only. Start it with --allow-trading to trade from OpenCharts."}
    mode = account_mode()
    if mode != "demo" and not State.allow_real:
        return {
            "enabled": False,
            "reason": f"This is a {mode} account. The bridge only trades demo accounts unless started with --allow-real-account.",
        }
    term = mt5.terminal_info()
    if term is not None and not term.trade_allowed:
        return {"enabled": False, "reason": "Algo trading is switched off in MT5 (the 'Algo Trading' button)."}
    return {"enabled": True, "reason": None}


def get_account() -> dict:
    ensure_connected()
    a = mt5.account_info()
    if a is None:
        raise RuntimeError("MT5 is not logged in to an account")
    return {
        "login": a.login,
        "name": a.name,
        "server": a.server,
        "company": a.company,
        "currency": a.currency,
        "balance": a.balance,
        "equity": a.equity,
        "margin": a.margin,
        "freeMargin": a.margin_free,
        "marginLevel": a.margin_level,
        "leverage": a.leverage,
        "profit": a.profit,
        "mode": ACCOUNT_MODES.get(a.trade_mode, "real"),
        "trading": trading_state(),
    }


def get_positions() -> list[dict]:
    ensure_connected()
    offset = server_offset()
    out = []
    for p in mt5.positions_get() or ():
        out.append(
            {
                "ticket": p.ticket,
                "symbol": p.symbol,
                "side": "buy" if p.type == mt5.POSITION_TYPE_BUY else "sell",
                "volume": p.volume,
                "priceOpen": p.price_open,
                "priceCurrent": p.price_current,
                "sl": p.sl or None,
                "tp": p.tp or None,
                "profit": p.profit,
                "swap": p.swap,
                "openedAt": iso(p.time, offset),
                "comment": p.comment,
            }
        )
    return out


def get_deals(q: dict) -> list[dict]:
    """Closed positions in [from, to): entry and exit merged from MT5's deals."""
    ensure_connected()
    offset = server_offset()
    now_ms = int(time.time() * 1000)
    to_ms = int(q.get("to", [now_ms])[0] or now_ms)
    from_ms = int(q.get("from", [to_ms - 90 * 86_400_000])[0] or 0)
    # MT5 wants server time; widen by a day either side and filter after.
    lo = datetime.fromtimestamp(max(0, from_ms / 1000 + offset - 86_400), tz=timezone.utc)
    hi = datetime.fromtimestamp(to_ms / 1000 + offset + 86_400, tz=timezone.utc)
    deals = mt5.history_deals_get(lo, hi) or ()
    by_pos: dict[int, dict] = {}
    for d in deals:
        if d.type not in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL) or not d.position_id:
            continue  # balance, credit, commission rows
        t = by_pos.setdefault(
            d.position_id,
            {"position": d.position_id, "symbol": d.symbol, "in": [], "out": [], "commission": 0.0, "swap": 0.0, "fee": 0.0, "profit": 0.0},
        )
        t["commission"] += d.commission
        t["swap"] += d.swap
        t["fee"] += getattr(d, "fee", 0.0)
        t["profit"] += d.profit
        (t["in"] if d.entry == mt5.DEAL_ENTRY_IN else t["out"]).append(d)
    out = []
    for t in by_pos.values():
        if not t["in"] or not t["out"]:
            continue  # still open, or opened before the range
        vol_in = sum(d.volume for d in t["in"])
        vol_out = sum(d.volume for d in t["out"])
        if vol_out + 1e-9 < vol_in:
            continue  # partly closed: wait for the rest
        first = t["in"][0]
        closed_at = max(d.time_msc for d in t["out"]) / 1000 - offset
        if not (from_ms / 1000 <= closed_at < to_ms / 1000):
            continue
        out.append(
            {
                "position": t["position"],
                "symbol": t["symbol"],
                "side": "buy" if first.type == mt5.DEAL_TYPE_BUY else "sell",
                "volume": vol_in,
                "entryPrice": sum(d.price * d.volume for d in t["in"]) / vol_in,
                "exitPrice": sum(d.price * d.volume for d in t["out"]) / vol_out,
                "openedAt": iso(min(d.time_msc for d in t["in"]) / 1000, offset),
                "closedAt": iso(closed_at + offset, offset),
                "profit": t["profit"],
                "commission": t["commission"],
                "swap": t["swap"],
                "fee": t["fee"],
                "net": t["profit"] + t["commission"] + t["swap"] + t["fee"],
                "reason": {mt5.DEAL_REASON_SL: "stop-loss", mt5.DEAL_REASON_TP: "take-profit"}.get(t["out"][-1].reason, "manual"),
            }
        )
    out.sort(key=lambda x: x["closedAt"], reverse=True)
    return out


def _require_trading() -> None:
    st = trading_state()
    if not st["enabled"]:
        raise PermissionError(st["reason"])


def _result(r) -> dict:
    if r is None:
        code, msg = mt5.last_error()
        raise RuntimeError(f"MT5 rejected the request ({code}: {msg})")
    if r.retcode != mt5.TRADE_RETCODE_DONE:
        raise RuntimeError(f"MT5 rejected the order: {r.comment} (code {r.retcode})")
    return {"ok": True, "order": r.order, "deal": r.deal, "price": r.price, "volume": r.volume}


def _filling(symbol_info) -> int:
    modes = symbol_info.filling_mode
    if modes & 1:
        return mt5.ORDER_FILLING_FOK
    if modes & 2:
        return mt5.ORDER_FILLING_IOC
    return mt5.ORDER_FILLING_RETURN


def place_order(body: dict) -> dict:
    ensure_connected()
    _require_trading()
    symbol = str(body.get("symbol", ""))
    side = body.get("side")
    volume = float(body.get("volume", 0))
    if side not in ("buy", "sell") or volume <= 0:
        raise ValueError("side must be buy or sell and volume above zero")
    info = mt5.symbol_info(symbol)
    if info is None:
        raise ValueError(f"Unknown symbol {symbol}")
    if volume < info.volume_min or volume > info.volume_max:
        raise ValueError(f"Volume must be between {info.volume_min} and {info.volume_max} lots")
    step = info.volume_step or 0.01
    volume = round(round(volume / step) * step, 8)
    tick = mt5.symbol_info_tick(symbol)
    if tick is None:
        raise RuntimeError("No price for this symbol right now")
    req = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": symbol,
        "volume": volume,
        "type": mt5.ORDER_TYPE_BUY if side == "buy" else mt5.ORDER_TYPE_SELL,
        "price": tick.ask if side == "buy" else tick.bid,
        "deviation": 20,
        "magic": 70777,
        "comment": "OpenCharts",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": _filling(info),
    }
    for k in ("sl", "tp"):
        v = body.get(k)
        if v:
            req[k] = float(v)
    return _result(mt5.order_send(req))


def close_position(body: dict) -> dict:
    ensure_connected()
    _require_trading()
    ticket = int(body.get("ticket", 0))
    found = mt5.positions_get(ticket=ticket)
    if not found:
        raise ValueError(f"No open position {ticket}")
    p = found[0]
    tick = mt5.symbol_info_tick(p.symbol)
    info = mt5.symbol_info(p.symbol)
    if tick is None or info is None:
        raise RuntimeError("No price for this symbol right now")
    buy = p.type == mt5.POSITION_TYPE_BUY
    req = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": p.symbol,
        "volume": p.volume,
        "type": mt5.ORDER_TYPE_SELL if buy else mt5.ORDER_TYPE_BUY,
        "position": p.ticket,
        "price": tick.bid if buy else tick.ask,
        "deviation": 20,
        "magic": 70777,
        "comment": "OpenCharts close",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": _filling(info),
    }
    return _result(mt5.order_send(req))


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
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Key")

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
                elif url.path == "/account":
                    body = get_account()
                elif url.path == "/positions":
                    body = get_positions()
                elif url.path == "/deals":
                    body = get_deals(q)
                else:
                    self._send(404, {"error": "not found"})
                    return
            self._send(200, body)
        except ValueError as e:
            self._send(400, {"error": str(e)})
        except Exception as e:  # noqa: BLE001 - report anything to the app
            self._send(503, {"error": str(e)})


    def do_POST(self):
        origin = self.headers.get("Origin")
        if origin and origin not in State.origins:
            self._send(403, {"error": f"Origin {origin} is not allowed."})
            return
        if not State.allow_trading:
            self._send(403, {"error": "The bridge is read-only. Start it with --allow-trading to trade from OpenCharts."})
            return
        key = self.headers.get("X-Bridge-Key", "")
        if not hmac.compare_digest(key.encode(), State.key.encode()):
            self._send(401, {"error": "Wrong or missing bridge key. Copy the key shown in the bridge window into OpenCharts."})
            return
        if (self.headers.get("Content-Type") or "").split(";")[0].strip() != "application/json":
            self._send(415, {"error": "JSON body required"})
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            self._send(400, {"error": "bad body"})
            return
        try:
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError("JSON object required")
            path = urlparse(self.path).path
            with LOCK:
                if path == "/order":
                    result = place_order(body)
                elif path == "/close":
                    result = close_position(body)
                else:
                    self._send(404, {"error": "not found"})
                    return
            print(f"[trade] {path} {json.dumps(body)} -> {json.dumps(result)}")
            self._send(200, result)
        except PermissionError as e:
            self._send(403, {"error": str(e)})
        except (ValueError, json.JSONDecodeError) as e:
            self._send(400, {"error": str(e)})
        except Exception as e:  # noqa: BLE001
            self._send(502, {"error": str(e)})


def main() -> None:
    p = argparse.ArgumentParser(description="MetaTrader 5 bridge for OpenCharts (read-only unless --allow-trading)")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--allow-origin", action="append", default=[])
    p.add_argument("--server-offset-hours", type=float, default=None)
    p.add_argument("--terminal", default=None)
    p.add_argument("--allow-trading", action="store_true")
    p.add_argument("--allow-real-account", action="store_true")
    a = p.parse_args()
    State.allow_trading = a.allow_trading
    State.allow_real = a.allow_trading and a.allow_real_account
    State.key = secrets.token_urlsafe(18)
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
    if State.allow_trading:
        print("\nTRADING ENABLED" + (" (demo and REAL-MONEY accounts)" if State.allow_real else " (demo accounts only)"))
        print(f"Bridge key (paste it into OpenCharts > MT5 account): {State.key}")
        print("A new key is made each time the bridge starts.")
    else:
        print("Read-only: OpenCharts can read prices and your account but cannot trade.")
    print("Leave this window open while you use OpenCharts. Press Ctrl+C to stop.\n")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
