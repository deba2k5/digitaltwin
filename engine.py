"""The digital twin: learns how this laptop behaves when healthy, then explains what differs."""
import json, math, os, time
from collections import deque
import numpy as np

TAUS = (4.0, 15.0, 60.0, 240.0)     # seconds: chip, spreader, heatsink, chassis


def nnls(A, b, ridge):
    """min |Aw-b|^2 + ridge|w|^2 with w>=0; the last column (room offset) is free."""
    G, h = A.T @ A, A.T @ b
    n = len(h)
    G = G + np.diag([ridge] * (n - 1) + [1e-6])
    w = np.zeros(n)
    w[-1] = b.mean()
    for _ in range(400):
        old = w.copy()
        for i in range(n):
            w[i] += (h[i] - G[i] @ w) / G[i, i]
            if i < n - 1 and w[i] < 0:
                w[i] = 0.0
        if np.abs(w - old).max() < 1e-7:
            break
    return w


class ThermalTwin:
    """Expected temperature = room offset + sum(resistance_i * low-pass_i(power)).

    A small thermal network identified from the laptop itself. Because it follows load, a hot
    chip under a heavy game is normal and a warm chip at idle is not.
    """
    LEARN_S, ROWS, QUOTA = 1800, 6000, 240

    def __init__(self, name, spread):
        self.name, self.spread = name, spread     # spread = load range (W) needed to learn
        self.rows, self.w, self.sigma, self.corr, self.count = [], None, 2.0, {}, {}
        self.learned, self.dead, self.new = 0.0, False, 0
        self.freeze = False                    # set while a heat fault is open: never learn a fault as normal
        self.reset_state()

    def reset_state(self):
        self.x, self.age, self.last_row, self.ew = None, 0.0, -9.0, 0.0
        self.P = np.diag([1 / 5.0 ** 2, 1 / .12 ** 2])      # prior: room +-5 C, resistance +-12%
        self.q = np.zeros(2)
        self.out = {}

    def _band(self, own, other):
        """Load level of this chip and, coarsely, of its neighbour: they heat each other."""
        return int(own // max(4.0, self.spread / 2)), int(other // 22)

    def fit(self):
        D = np.array(self.rows)
        A, b = np.c_[D[:, 1:], np.ones(len(D))], D[:, 0]
        self.w = nnls(A, b, 1.0)
        r = b - A @ self.w
        self.corr, self.count = {}, {}
        bands = [self._band(a, b) for a, b in zip(D[:, 3], D[:, 7])]
        for k in set(bands):          # fans make cooling non-linear: small per-load correction
            e = r[[v == k for v in bands]]
            self.corr[k], self.count[k] = float(e.sum() / (len(e) + 15)), len(e)
        left = r - np.array([self.corr[k] for k in bands])
        self.sigma = float(np.clip(1.3 * left.std(), 1.2, 4.0))   # allow for error on data not yet seen
        swing = float((A[:, :-1] @ self.w[:-1]).max() - (A[:, :-1] @ self.w[:-1]).min())
        self.dead = swing < 3                  # sensor does not follow load: do not judge with it
        self.new = 0

    def step(self, dt, own, other, T):
        """own/other: heat input of this chip and its neighbour, in W. T: measured temperature."""
        u = np.repeat([own, other], len(TAUS))
        if self.x is None:
            self.x = u.astype(float)
        k = 1 - np.exp(-dt / np.tile(TAUS, 2))
        self.x += (u - self.x) * k
        self.age += dt
        if T is None:
            self.out = {"state": "no sensor"}
            return self.out
        band = self._band(self.x[2], self.x[6])
        if self.age > 240:                     # let the slow filters settle after start-up
            n = self.count.get(band, 0)
            # Once learned, only thin load bands keep growing, only up to a quota, and only from
            # readings that already look normal. Otherwise a slow fault would be learned as healthy.
            normal = self.w is None or n < 45 or abs(self.ew) < max(3.0, 1.5 * self.sigma)
            if not self.freeze and (self.w is None or (n < self.QUOTA and normal)) and self.age - self.last_row >= 2:
                self.last_row = self.age
                self.rows.append([T, *self.x])
                self.new += 1
                self.count[band] = n + 1
                if self.w is None:
                    self.learned += 2
                    v = [r[3] for r in self.rows]
                    if self.learned >= self.LEARN_S and max(v) - min(v) >= self.spread:
                        self.fit()
                elif self.new >= 45 and len(self.rows) < self.ROWS:
                    self.fit()                 # met a new load level: extend the baseline
        if self.w is None:
            v = [r[3] for r in self.rows] or [0]
            self.out = {"state": "learning", "progress": min(1, self.learned / self.LEARN_S),
                        "needs_load": self.learned >= self.LEARN_S and max(v) - min(v) < self.spread}
            return self.out
        if self.dead:
            self.out = {"state": "sensor does not follow load"}
            return self.out
        rise = float(self.x @ self.w[:-1])
        near = min(self.corr, key=lambda k: abs(k[0] - band[0]) + abs(k[1] - band[1]))
        exp = float(self.w[-1]) + rise + self.corr[near]
        r = T - exp
        # A new load level is normally learned before it is judged. While overheating is already
        # confirmed, judge it from the nearest known level instead of staying silent.
        judged = self.age > 240 and (self.freeze or (self.count.get(band, 0) >= 45 and band in self.corr))
        if judged:
            self.ew += (r - self.ew) * (1 - math.exp(-dt / 20))
            f = .5 ** (dt / 600)               # 10-minute memory
            prior = np.diag([1 / 5.0 ** 2, 1 / .12 ** 2])
            v = np.array([1.0, rise])
            info = dt / 30 / self.sigma ** 2   # neighbouring samples are not independent
            self.P = prior + (self.P - prior) * f + np.outer(v, v) * info
            self.q = self.q * f + v * r * info
        room, dr = np.linalg.solve(self.P, self.q)
        sd = math.sqrt(np.linalg.inv(self.P)[1, 1])
        top = max(self.corr)
        self.out = {"state": "watching" if judged else ("settling" if self.age <= 240 else "new load level"),
                    "expected": exp, "residual": r, "smooth": self.ew, "sigma": self.sigma,
                    "r_base": float(self.w[:len(TAUS)].sum()), "drift": float(dr), "drift_sd": sd,
                    "room": float(room), "judged": judged,
                    # extra resistance needed to explain the current gap, when there is enough heat to tell
                    "extra": self.ew / rise if judged and rise > 12 else None,
                    "at_top": float(self.w[-1] + room + rise_at(self.w, self.rows) * (1 + dr) + self.corr[top])}
        return self.out

    def dump(self):
        return {"rows": np.round(self.rows, 2).tolist(), "learned": self.learned} if self.rows else None

    def load(self, d):
        self.rows, self.learned = [list(r) for r in d["rows"]], d["learned"]
        v = [r[3] for r in self.rows]
        if self.learned >= self.LEARN_S and max(v) - min(v) >= self.spread:
            self.fit()


def rise_at(w, rows):
    """Modelled rise at the heaviest load seen during learning."""
    A = np.array(rows)[:, 1:]
    return float(np.percentile(A @ w[:-1], 98))


# nvidia-smi event reason bits
POWER_CAP, HW_SLOW, SW_THERMAL, HW_THERMAL, BRAKE = 0x4, 0x8, 0x20, 0x40, 0x80
WEIGHT = {"note": 5, "warning": 30, "critical": 65}
ASSETS = ("gpu", "cpu", "cooling", "ram", "disk", "battery")


class Engine:
    def __init__(self, folder=None):
        self.folder = folder
        self.twins = {"gpu": ThermalTwin("gpu", 14), "cpu": ThermalTwin("cpu", 7)}
        self.pend, self.open, self.log = {}, {}, deque(maxlen=200)
        self.last_t, self.best_width, self.mem_hist, self.busy = None, 0, {}, {}
        self.saved = 0.0
        self.path = os.path.join(folder, "baseline.json") if folder else None
        if self.path and os.path.exists(self.path):
            try:
                d = json.load(open(self.path))
                for k, v in d["twins"].items():
                    if v:
                        self.twins[k].load(v)
            except Exception as e:
                print("Could not read the saved baseline, learning again:", e)

    def save(self):
        if not self.path:
            return
        tmp = self.path + ".tmp"
        with open(tmp, "w") as f:
            json.dump({"twins": {k: t.dump() for k, t in self.twins.items()}}, f)
        os.replace(tmp, self.path)

    def relearn(self):
        for k, t in self.twins.items():
            self.twins[k] = ThermalTwin(k, t.spread)
        self.pend, self.open = {}, {}
        self.save()

    # ---- fault bookkeeping: open only after a condition holds, close only after it stays away
    def check(self, now, key, cond, hold, asset, level, title, why, fix):
        f = self.open.get(key)
        if cond:
            first = self.pend.setdefault(key, now)
            if f:
                f.update(level=level, title=title, why=why, fix=fix, seen=now)
            elif now - first >= hold:
                self.open[key] = {"key": key, "asset": asset, "level": level, "title": title,
                                  "why": why, "fix": fix, "since": first, "seen": now}
                self.log.appendleft({"t": now, "what": "found", "title": title, "level": level})
        else:
            self.pend.pop(key, None)
            if f and now - f["seen"] > 60:
                self.log.appendleft({"t": now, "what": "cleared", "title": f["title"], "level": "note"})
                del self.open[key]

    def step(self, s):
        now = s["t"]
        dt = 1.0 if self.last_t is None else now - self.last_t
        self.last_t = now
        if dt <= 0:
            dt = .001
        if dt > 60:                            # laptop slept: thermal history is unknown
            for t in self.twins.values():
                t.reset_state()
            self.pend.clear()
            self.mem_hist.clear()
            dt = 1.0
        g, c = s["gpu"] or {}, s["cpu"]
        # Heat input. Real watts if the sensor exists, otherwise load as a stand-in.
        fr = (c.get("clock") or 1) / (c.get("clock_max") or c.get("clock") or 1)
        pc = c["power"] if c.get("power") is not None else 45 * c["util"] / 100 * min(1, fr)
        pg = g["power"] if g.get("power") is not None else 60 * (g.get("util") or 0) / 100
        sick = any(k in self.open for k in ("airflow", "paste_gpu", "paste_cpu", "fan", "gpu_throttle"))
        for t in self.twins.values():
            t.freeze = sick and t.w is not None
        if not g.get("lost"):
            self.twins["gpu"].step(dt, pg, pc, g.get("temp"))
        self.twins["cpu"].step(dt, pc, pg, c.get("temp"))
        self._thermal(now, s, g, c)
        self._gpu(now, g)
        self._rest(now, s, c)
        if now - self.saved > 120:
            self.saved = now
            self.save()
        return self.state(s, pg, pc)

    def _thermal(self, now, s, g, c):
        tw = {k: t.out for k, t in self.twins.items()}
        temp = {"gpu": g.get("temp"), "cpu": c.get("temp")}
        name = {"gpu": "GPU", "cpu": "CPU"}

        def drift(k):
            o = tw[k]
            return bool(o.get("judged") and o["drift"] > .2 and o["drift"] > 4 * o["drift_sd"])

        def jump(k):
            o = tw[k]
            return bool(o.get("judged") and o["smooth"] > max(7, 4 * o["sigma"]))

        def half(k):                            # neighbour clearly above normal, below alarm level
            o = tw[k]
            return bool(o.get("judged") and o["smooth"] > max(3, 1.5 * o["sigma"]))
        bad = {k: drift(k) or jump(k) for k in tw}
        stopped = [f for f in s["fans"] if f["rpm"] is not None and f["rpm"] < 200]
        hot = max([t for t in temp.values() if t is not None] or [0])
        spun = [f for f in s["fans"] if f["rpm"] and f["rpm"] > 1200]
        fan_fault = bool(stopped and hot > 68 and spun)
        self.check(now, "fan", fan_fault, 15, "cooling", "critical", "A fan has stopped",
                   f"{stopped[0]['name'] if stopped else 'Fan'} reads {stopped[0]['rpm'] if stopped else 0:.0f} rpm "
                   f"while the hottest chip is at {hot:.0f} °C and the other fan is spinning.",
                   "Shut down and look for something touching the blades. If it does not spin on the next start, replace the fan.")
        shared = (bad["gpu"] and (bad["cpu"] or half("cpu"))) or (bad["cpu"] and half("gpu"))
        worst = max(tw, key=lambda k: tw[k].get("smooth", -99) if tw[k].get("judged") else -99)
        o = tw[worst]
        both = " and ".join(f"{name[k]} is {tw[k]['smooth']:.0f} °C" for k in tw if tw[k].get("judged") and tw[k]["smooth"] > 1.5)
        limit = {"gpu": g.get("slow") or 87, "cpu": 97}
        near = any(temp[k] is not None and temp[k] > limit[k] - 4 for k in temp)
        cooling_open = "airflow" in self.open
        self.check(now, "airflow", not fan_fault and (shared or (cooling_open and any(bad.values()))), 60, "cooling",
                   "critical" if near else "warning", "Air is not carrying heat away",
                   f"{both or 'The chips are'} above what this load normally gives. Both chips share the fans and vents, so the common part is the likely cause.",
                   "Lift the laptop off fabric, clear the vents, then clean dust from the fans and fins.")
        for k in ("gpu", "cpu"):
            o = tw[k]
            only = bad[k] and not shared and not fan_fault and "airflow" not in self.open and "airflow" not in self.pend
            up = max(o.get("extra") or 0, o.get("drift", 0)) * 100
            self.check(now, f"paste_{k}", only, 180, k, "critical" if near else "warning",
                       f"{name[k]} is not passing heat to its cooler",
                       f"{name[k]} runs {max(o.get('smooth', 0), 0):.0f} °C above normal for this load, as if its path to the cooler resisted heat about "
                       f"{up:.0f}% more, while the other chip looks normal." if o else "",
                       "Points to dried thermal paste or a loose heatsink on this chip. If cleaning does not help, have it re-pasted.")
        room = [tw[k]["room"] for k in tw if tw[k].get("judged")]
        self.check(now, "room", bool(room) and min(room) > 6 and not any(bad.values()), 300, "cooling", "note",
                   "Warmer surroundings than usual", f"Everything sits about {min(room or [0]):.0f} °C above the learned baseline, even at low load.",
                   "Usually a hot room or a soft surface. No repair needed.")
        self.check(now, "cpu_hot", (temp["cpu"] or 0) >= 97, 20, "cpu", "critical", "CPU at its temperature limit",
                   f"CPU has been at {temp['cpu'] or 0:.0f} °C.", "Close heavy programs and check airflow.")

    def _gpu(self, now, g):
        T, lim, th = g.get("temp"), g.get("slow") or 87, g.get("throttle") or 0
        self.check(now, "gpu_lost", bool(g.get("lost")), 10, "gpu", "critical", "GPU stopped answering",
                   "The driver returned readings earlier and now returns none.",
                   "Save your work and restart. If it repeats, reinstall the driver, then test the GPU for hardware faults.")
        hot_bits = bool(th & (SW_THERMAL | HW_THERMAL))
        self.check(now, "gpu_throttle", hot_bits, 10, "gpu", "critical" if th & HW_THERMAL else "warning",
                   "GPU is slowing itself down to cool off",
                   f"The driver reports a thermal limit at {T or 0:.0f} °C; clock is {g.get('clock') or 0:.0f} MHz.",
                   "Improve airflow or cap the frame rate. If it happens at a load that used to be fine, see the cooling fault.")
        self.check(now, "gpu_hot", T is not None and T >= lim, 15, "gpu", "critical", "GPU at its temperature limit",
                   f"GPU is at {T or 0:.0f} °C; its limit is {lim:.0f} °C.", "Stop the heavy task now and check the fans.")
        self.check(now, "gpu_brake", bool(th & BRAKE), 10, "gpu", "warning", "Power supply is holding the GPU back",
                   "The driver reports an external power brake.", "Use the original charger at full wattage and check the plug.")
        mt, mu = g.get("mem_total"), g.get("mem_used")
        full = bool(mt and mu is not None and mu / mt > .95)
        self.check(now, "vram", full, 30, "gpu", "warning", "GPU memory is nearly full",
                   f"{(mu or 0) / 1024:.1f} of {(mt or 0) / 1024:.1f} GB in use.",
                   "Lower texture quality or batch size, or close other GPU programs.")
        w = g.get("pcie_width")
        if w:
            self.best_width = max(self.best_width, w)
        self.check(now, "pcie", bool(w and w < self.best_width and (g.get("util") or 0) > 40), 60, "gpu", "warning",
                   "GPU link is narrower than before", f"Running at x{w or 0:.0f}; this laptop has reached x{self.best_width:.0f}.",
                   "Restart first. If it stays, the connection or board may be at fault.")

    def _rest(self, now, s, c):
        r = s["ram"]
        self.check(now, "ram_full", r["used"] / r["total"] > .93, 60, "ram", "warning", "Memory is nearly full",
                   f"{r['used']:.1f} of {r['total']:.1f} GB in use.", "Close the largest programs listed below.")
        alive = set()
        leak = None
        for p in s["top"]:
            k = (p["pid"], p["name"])
            alive.add(k)
            h = self.mem_hist.setdefault(k, deque(maxlen=61))
            if not h or now - h[-1][0] >= 15:
                h.append((now, p["mem"]))
            if h[-1][0] - h[0][0] >= 600:       # ten minutes of nearly unbroken growth
                y = np.array([v for _, v in h])
                up = np.mean(np.diff(y) > 0)
                rate = (y[-1] - y[0]) / ((h[-1][0] - h[0][0]) / 60)
                if y[-1] - y[0] > 400 and rate > 25 and up > .85 and (not leak or rate > leak[1]):
                    leak = (p["name"], rate, y[-1])
        for k in list(self.mem_hist):
            if k not in alive and now - self.mem_hist[k][-1][0] > 60:
                del self.mem_hist[k]
        self.check(now, "leak", leak is not None, 0, "ram", "warning", f"{leak[0] if leak else 'A program'} keeps taking memory",
                   f"Growing about {leak[1]:.0f} MB a minute, now {leak[2] / 1000:.1f} GB, with almost no pauses." if leak else "",
                   "Save and restart that program. Update it if this repeats.")
        hog = max(s["top"], key=lambda p: p["cpu"], default=None)
        self.check(now, "hog", bool(hog and hog["cpu"] > 40 and c["util"] < hog["cpu"] + 15), 1800, "cpu", "note",
                   f"{hog['name'] if hog else 'A program'} has been busy for half an hour",
                   f"It is using {hog['cpu'] if hog else 0:.0f}% of the whole CPU.", "Fine if you started it. Otherwise close it.")
        d = s["disk"]
        self.check(now, "disk_full", d["used"] / d["total"] > .95, 5, "disk", "warning", "System drive is nearly full",
                   f"{d['total'] - d['used']:.0f} GB free of {d['total']:.0f} GB.", "Free some space; drives slow down when full.")
        self.check(now, "disk_health", d.get("health") not in (None, "Healthy"), 0, "disk", "critical", "Drive reports a health problem",
                   str(d.get("health")), "Back up your files today, then replace the drive.")
        b = s["battery"] or {}
        if b.get("design") and b.get("full"):
            h = b["full"] / b["design"]
            self.check(now, "battery", h < .8, 0, "battery", "warning" if h < .6 else "note", "Battery has aged",
                       f"Holds {b['full']:.0f} of its original {b['design']:.0f} Wh ({h * 100:.0f}%).",
                       "Plan a replacement when run time no longer suits you. Stop using it if the case bulges.")

    def state(self, s, pg, pc):
        faults = sorted(self.open.values(), key=lambda f: (-WEIGHT[f["level"]], f["since"]))
        score = {a: max(0, 100 - sum(WEIGHT[f["level"]] for f in faults if f["asset"] == a)) for a in ASSETS}
        tw = {k: t.out for k, t in self.twins.items()}
        return {"t": s["t"], "s": s, "twin": tw, "faults": faults, "score": score, "health": min(score.values()),
                "heat": {"gpu": pg, "cpu": pc}, "log": list(self.log)[:12]}
