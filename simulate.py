"""A simulated laptop for testing. Its physics is deliberately not the twin's own model."""
import math, random

FAULTS = {"healthy": "No fault", "vents": "Blocked vents", "paste": "Dried GPU paste",
          "fan": "Fan stopped", "leak": "Memory leak", "disk": "Failing drive"}
WORK = [  # gpu W, cpu W, gpu util, cpu util, VRAM GB, weight, min/max seconds
    (6, 6, 3, 5, .9, 3, 60, 240), (14, 13, 18, 22, 1.6, 4, 60, 300), (88, 28, 96, 45, 5.4, 4, 240, 700),
    (60, 16, 74, 28, 4.2, 3, 120, 500), (9, 40, 5, 92, 1.1, 2, 60, 260), (100, 12, 99, 15, 6.7, 2, 200, 600)]


class SimLaptop:
    live = False

    def __init__(self, seed=1, dt=1.0, fan_sensor=True, room=None):
        self.r, self.dt, self.fan_sensor = random.Random(seed), dt, fan_sensor
        self.t, self.fault = 1.79e9, "healthy"
        self.room0 = room if room is not None else self.r.uniform(24, 31)
        self.die = {"gpu": 45.0, "cpu": 47.0}
        self.sink, self.fan, self.left, self.w = 40.0, .3, 0, WORK[0]
        self.pg, self.pc, self.cap, self.leak, self.bat = 6.0, 6.0, 1.0, 0.0, 86.0
        self.info = {"host": "Simulated laptop", "os": "Simulation", "cpu": "Simulated 8-core CPU", "cores": 8, "threads": 16,
                     "config": {"device": "Simulated gaming laptop", "groups": [
                         ["Graphics", [["Monitored GPU", "Simulated 8 GB laptop GPU"], ["Memory", "8 GB"], ["Power limit", "105 W"], ["Temperature limit", "87 °C"]]],
                         ["Processor", [["CPU", "Simulated 8-core CPU"], ["Cores", "8 cores, 16 threads"]]],
                         ["Memory", [["Installed", "16 GB"]]], ["Storage", [["Drive", "Simulated 512 GB SSD"]]],
                         ["Battery", [["Designed for", "80 Wh"], ["Holds now", "71 Wh"], ["Charge cycles", "212"]]]]}}

    def read(self):
        r, dt, f = self.r, self.dt, self.fault
        self.t += dt
        self.left -= dt
        if self.left <= 0:
            self.w = r.choices(WORK, [x[5] for x in WORK])[0]
            self.left = r.uniform(self.w[6], self.w[7])
        gw, cw, gu, cu, vr = self.w[:5]
        self.pg += (gw * self.cap * (1 + r.gauss(0, .05)) - self.pg) * min(1, dt / 2)
        self.pc += (cw * (1 + r.gauss(0, .12)) - self.pc) * min(1, dt / 2)
        room = self.room0 + 1.2 * math.sin(self.t / 5400)
        # fans follow the hottest chip; airflow is a non-linear function of speed
        want = min(1, max(.28, (max(self.die.values()) - 45) / 38))
        self.fan += (want - self.fan) * min(1, dt / 9)
        flow = self.fan ** .75
        if f == "vents":
            flow *= .52
        if f == "fan":
            flow *= .5
        G = .45 + 3.0 * flow
        Rg = .20 * (2.1 if f == "paste" else 1)
        n = max(1, int(dt / .25))
        for _ in range(n):
            h = dt / n
            qg, qc = (self.die["gpu"] - self.sink) / Rg, (self.die["cpu"] - self.sink) / .48
            self.die["gpu"] += h * (self.pg - qg) / 38
            self.die["cpu"] += h * (self.pc - qc) / 20
            self.sink += h * (qg + qc - G * (self.sink - room)) / 260
        T = {k: round(v + r.gauss(0, .5)) for k, v in self.die.items()}
        hot = self.die["gpu"] > 86
        self.cap = max(.45, self.cap - .02 * dt) if hot else min(1, self.cap + .004 * dt)
        thr = (0x20 if self.cap < .985 else 0) | (0x4 if gw > 95 else 0) | (0x1 if gu < 5 else 0)
        rpm = lambda k: 0 if (f == "fan" and k == 1) else round((1500 + 3700 * self.fan + r.gauss(0, 25)) / 10) * 10
        if f == "leak":
            self.leak += dt / 60 * 70 * r.uniform(.6, 1.4)
        self.bat = max(20, self.bat - dt * .0005)
        util = lambda u: min(100, max(0, u + r.gauss(0, 3)))
        cu = util(cu)
        app = {6: "Desktop", 14: "browser", 88: "game", 60: "video editor", 9: "compiler", 100: "training job"}[gw]
        mem = 6.2 + vr * .8 + self.leak / 1000
        return {
            "t": self.t, "gpu": {"name": "Simulated 8 GB laptop GPU", "vendor": "simulated", "driver": "simulation", "temp": T["gpu"],
                "power": round(self.pg, 1), "power_limit": 105, "util": round(util(gu)), "mem_util": round(util(gu * .6)),
                "mem_used": vr * 1024, "mem_total": 8192, "clock": round(300 + 1900 * (gu / 100) ** .5 * self.cap), "clock_max": 2400,
                "mem_clock": 7000, "fan": None, "throttle": thr, "pcie_gen": 4, "pcie_width": 8, "slow": 87, "lost": False},
            "cpu": {"temp": T["cpu"], "temp_source": "simulation", "util": round(cu, 1), "clock": round(1400 + 2800 * (cu / 100) ** .4),
                    "per_core": [round(util(cu + 14 * math.sin(i * 2.1))) for i in range(16)], "clock_max": 4700, "power": round(self.pc, 1)},
            "fans": [{"name": "CPU fan", "rpm": rpm(0)}, {"name": "GPU fan", "rpm": rpm(1)}] if self.fan_sensor else [],
            "top": [{"pid": 10, "name": app, "cpu": round(cu * .7, 1), "mem": 900 + vr * 350 + r.gauss(0, 20)},
                    {"pid": 11, "name": "browser", "cpu": 1.5, "mem": 1400 + r.gauss(0, 30)},
                    {"pid": 12, "name": "chat app", "cpu": .4, "mem": 420 + self.leak + r.gauss(0, 4)}],
            "ram": {"used": min(15.6, mem), "total": 16.0, "swap": .4},
            "disk": {"used": 341, "total": 512, "read": abs(r.gauss(8, 9)), "write": abs(r.gauss(4, 5)),
                     "health": "Simulated SSD: Warning" if f == "disk" else "Healthy"},
            "net": {"down": abs(r.gauss(.4, .5)), "up": abs(r.gauss(.1, .1))},
            "battery": {"pct": round(self.bat), "plugged": True, "design": 80.0, "full": 71.2, "cycles": 212},
        }

    def close(self):
        pass
