#!/usr/bin/env python3
"""Twinge: live digital twin and fault detector. Run it, then open the printed address."""
import argparse, csv, io, json, os, sqlite3, sys, threading, time, webbrowser
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from engine import Engine
from simulate import SimLaptop, FAULTS

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2"}


def clean(o):
    """JSON without NaN, long decimals or numpy types."""
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if hasattr(o, "item"):
        o = o.item()
    if isinstance(o, float):
        return round(o, 2) if o == o and abs(o) != float("inf") else None
    return o


def point(st):
    s, t = st["s"], st["twin"]
    return [round(st["t"], 1), (s["gpu"] or {}).get("temp"), t["gpu"].get("expected"), s["cpu"].get("temp"),
            t["cpu"].get("expected"), st["heat"]["gpu"], st["heat"]["cpu"]]


class Store:
    """History on this laptop only: one row every 10 seconds, kept 30 days."""
    COLS = "t gpu_temp gpu_expected gpu_power gpu_util gpu_clock cpu_temp cpu_expected cpu_util ram_gb battery health".split()

    def __init__(self, folder):
        self.path, self.last = os.path.join(folder, "history.db"), 0
        self.db = sqlite3.connect(self.path, check_same_thread=False)
        self.lock = threading.Lock()
        self.db.execute(f"create table if not exists log ({','.join(self.COLS)})")
        self.db.execute("create table if not exists events (t, what, level, title)")
        self.seen = 0

    def add(self, st):
        s, t = st["s"], st["twin"]
        g, c = s["gpu"] or {}, s["cpu"]
        with self.lock:
            for e in reversed(st["log"]):
                if e["t"] > self.seen:
                    self.db.execute("insert into events values (?,?,?,?)", (e["t"], e["what"], e["level"], e["title"]))
            if st["log"]:
                self.seen = max(self.seen, st["log"][0]["t"])
            if st["t"] - self.last >= 10:
                self.last = st["t"]
                self.db.execute(f"insert into log values ({','.join('?' * len(self.COLS))})", clean([
                    st["t"], g.get("temp"), t["gpu"].get("expected"), g.get("power"), g.get("util"), g.get("clock"),
                    c.get("temp"), t["cpu"].get("expected"), c["util"], s["ram"]["used"], (s["battery"] or {}).get("pct"), st["health"]]))
                self.db.execute("delete from log where t < ?", (st["t"] - 30 * 86400,))
            self.db.commit()

    def csv(self):
        f = io.StringIO()
        w = csv.writer(f)
        w.writerow(self.COLS)
        with self.lock:
            w.writerows(self.db.execute("select * from log order by t"))
        return f.getvalue()


class App:
    def __init__(self, a):
        self.demo, self.interval, self.lock = a.demo, a.interval, threading.Lock()
        self.hist, self.state, self.store = deque(maxlen=3600), None, None
        if a.demo:
            self.src, self.engine = SimLaptop(7, 1.0), Engine()
            print("Teaching the twin on 90 simulated minutes...")
            for _ in range(5400):
                st = self.engine.step(self.src.read())
                self.hist.append(point(st))
            self.engine.log.clear()
        else:
            from sensors import Laptop
            home = os.path.expanduser("~")
            folder, old = a.data or os.path.join(home, ".twinge"), os.path.join(home, ".laptop-twin")
            if not a.data and os.path.isdir(old) and not os.path.exists(folder):
                os.rename(old, folder)          # keep what an earlier version already learned
            os.makedirs(folder, exist_ok=True)
            self.src, self.engine, self.store = Laptop(a.interval), Engine(folder), Store(folder)
            self.raw, self.diag_lock = {}, threading.Lock()
            threading.Thread(target=self.inventory, daemon=True).start()

    def inventory(self):
        import inventory
        self.raw = inventory.read_raw()

    def loop(self):
        while True:
            t0 = time.time()
            try:
                for _ in range(10 if self.demo else 1):     # the demo runs ten times faster than real time
                    s = self.src.read()
                    with self.lock:
                        st = self.engine.step(s)
                        self.hist.append(point(st))
                if not self.demo:
                    from inventory import configuration
                    self.src.info["config"] = configuration(self.raw, self.src.info, s)
                st.update(info=self.src.info, mode="demo" if self.demo else "live",
                          fault=getattr(self.src, "fault", None), faults_available=FAULTS if self.demo else None)
                self.state = clean(st)
                if self.store:
                    self.store.add(st)
            except Exception as e:
                print("Reading failed, trying again:", repr(e), file=sys.stderr)
            time.sleep(max(.05, self.interval - (time.time() - t0)))


def handler(app, port):
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def send(self, code, body, kind="application/json", extra=()):
            body = body if isinstance(body, bytes) else body.encode()
            self.send_response(code)
            for k, v in (("Content-Type", kind), ("Content-Length", len(body)), ("Cache-Control", "no-store"),
                         ("X-Content-Type-Options", "nosniff"), *extra):
                self.send_header(k, str(v))
            self.end_headers()
            self.wfile.write(body)

        def ok_host(self):     # other websites must not be able to read or control this laptop
            if self.headers.get("Host") in hosts:
                return True
            self.send(403, '{"error":"wrong host"}')

        def do_GET(self):
            if not self.ok_host():
                return
            p = self.path.split("?")[0]
            if p == "/api/state":
                return self.send(200, json.dumps(app.state) if app.state else "null")
            if p == "/api/history":
                with app.lock:
                    h = list(app.hist)
                return self.send(200, json.dumps(clean(h[::max(1, len(h) // 900)])))
            if p == "/api/export.csv" and app.store:
                return self.send(200, app.store.csv(), "text/csv", [("Content-Disposition", "attachment; filename=twinge.csv")])
            name = "index.html" if p == "/" else p[1:]
            if name in os.listdir(WEB):
                with open(os.path.join(WEB, name), "rb") as f:
                    return self.send(200, f.read(), TYPES.get(os.path.splitext(name)[1], "application/octet-stream"))
            self.send(404, '{"error":"not found"}')

        def do_POST(self):
            if not self.ok_host():
                return
            if (self.headers.get("Origin") or "").removeprefix("http://") not in hosts:
                return self.send(403, '{"error":"wrong origin"}')
            n = min(1000, int(self.headers.get("Content-Length") or 0))
            try:
                body = json.loads(self.rfile.read(n) or "{}")
            except ValueError:
                return self.send(400, '{"error":"bad json"}')
            if self.path == "/api/diagnose" and not app.demo:
                from inventory import diagnose
                with app.diag_lock:
                    return self.send(200, json.dumps(diagnose()))
            with app.lock:
                if self.path == "/api/relearn":
                    app.engine.relearn()
                elif self.path == "/api/inject" and app.demo and body.get("fault") in FAULTS:
                    app.src.fault, app.src.leak = body["fault"], 0.0
                else:
                    return self.send(400, '{"error":"not available"}')
            self.send(200, '{"ok":true}')
    return H


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--demo", action="store_true", help="simulated laptop with faults you can switch on")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--interval", type=float, default=1.0, help="seconds between readings (default 1)")
    ap.add_argument("--data", help="folder for the baseline and history (default ~/.twinge)")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--check", action="store_true", help="print which sensors this laptop offers, then stop")
    a = ap.parse_args()
    a.interval = min(10, max(.5, a.interval))
    if a.check:
        from sensors import Laptop
        lap = Laptop(1.0)
        print("Reading sensors for 12 seconds...")
        for _ in range(12):
            time.sleep(1)
            s = lap.read()
        s["top"], s["cpu"]["per_core"] = s["top"][:3], "..."
        print(json.dumps(clean({**lap.info, **s}), indent=1))
        from inventory import read_raw, configuration, diagnose
        print(json.dumps({"configuration": configuration(read_raw(), lap.info, s), "logs": diagnose()}, indent=1, ensure_ascii=False))
        lap.close()
        return
    app = App(a)
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", a.port), handler(app, a.port))
    except OSError:
        sys.exit(f"Port {a.port} is in use. Is Twinge already running? Otherwise try --port {a.port + 1}")
    srv.daemon_threads = True
    threading.Thread(target=app.loop, daemon=True).start()
    url = f"http://localhost:{a.port}"
    print(f"Twinge is running at {url}  (Ctrl+C to stop)")
    if not a.no_browser:
        threading.Timer(1.5, webbrowser.open, [url]).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if not app.demo:
            app.engine.save()
        app.src.close()


if __name__ == "__main__":
    main()
