"""Reads this laptop's real sensors. Anything it cannot read is None, never a guess."""
import csv, glob, json, os, platform, re, shutil, subprocess, tempfile, threading, time
import urllib.request
import xml.etree.ElementTree as ET
import psutil

OS = platform.system()
NOWIN = {"creationflags": 0x08000000} if OS == "Windows" else {}


def run(cmd, timeout=15, encoding=None):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout,
                           encoding=encoding, errors="replace", stdin=subprocess.DEVNULL, **NOWIN)
        return r.stdout if r.returncode == 0 else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def num(s):
    """First number in a string such as '45,0 °C', or None."""
    m = re.search(r"-?\d+(?:[.,]\d+)?", str(s or ""))
    return float(m.group().replace(",", ".")) if m else None


def find_smi():
    p = shutil.which("nvidia-smi")
    if not p and OS == "Windows":
        for c in (r"C:\Windows\System32\nvidia-smi.exe",
                  r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe"):
            if os.path.exists(c):
                return c
    return p


class Nvidia:
    """One long-running nvidia-smi, so we do not start a process every second."""
    WANT = {  # our name: nvidia-smi names to try in order
        "name": ["name"], "driver": ["driver_version"], "temp": ["temperature.gpu"],
        "power": ["power.draw.instant", "power.draw"],
        "power_limit": ["enforced.power.limit", "power.limit"],
        "util": ["utilization.gpu"], "mem_util": ["utilization.memory"],
        "mem_used": ["memory.used"], "mem_total": ["memory.total"],
        "clock": ["clocks.sm"], "clock_max": ["clocks.max.sm"], "mem_clock": ["clocks.mem"],
        "fan": ["fan.speed"], "pstate": ["pstate"],
        "throttle": ["clocks_event_reasons.active", "clocks_throttle_reasons.active"],
        "pcie_gen": ["pcie.link.gen.current"], "pcie_width": ["pcie.link.width.current"],
    }

    def __init__(self, exe, interval):
        self.exe, self.latest, self.at, self.proc = exe, None, 0.0, None
        self.interval, self.slow = interval, None
        self.fields = {}
        for k, names in self.WANT.items():
            for n in names:  # an unknown field makes the whole call fail, so probe each
                out = run([exe, f"--query-gpu={n}", "--format=csv,noheader,nounits", "-i", "0"])
                val = out.strip()
                if val and "not a valid field" not in val.lower():
                    if "n/a" in val.lower() and n != names[-1]:
                        continue
                    self.fields[k] = n
                    break
        self.ok = "temp" in self.fields
        if not self.ok:
            return
        for line in run([exe, "-q", "-d", "TEMPERATURE", "-i", "0"]).splitlines():
            m = re.match(r"\s*GPU (Slowdown Temp|Max Operating Temp)\s*:\s*(\d+)\s*C", line)
            if m:
                self.slow = min(self.slow or 999, float(m.group(2)))
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        keys = list(self.fields)
        cmd = [self.exe, "--query-gpu=" + ",".join(self.fields[k] for k in keys),
               "--format=csv,noheader,nounits", "-i", "0", f"--loop-ms={int(self.interval * 1000)}"]
        while True:
            try:
                self.proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                             stdin=subprocess.DEVNULL, text=True, bufsize=1,
                                             errors="replace", **NOWIN)
                for row in csv.reader(self.proc.stdout, skipinitialspace=True):
                    if len(row) == len(keys):
                        self.latest, self.at = self._parse(dict(zip(keys, row))), time.time()
            except OSError:
                pass
            time.sleep(5)

    @staticmethod
    def _parse(r):
        d = {}
        for k, v in r.items():
            v = v.strip()
            if k in ("name", "driver", "pstate"):
                d[k] = v
            elif k == "throttle":
                try:
                    d[k] = int(v, 16)
                except ValueError:
                    d[k] = None
            else:
                d[k] = None if "n/a" in v.lower() or "support" in v.lower() else num(v)
        return d

    def read(self):
        stale = time.time() - self.at > max(8, 5 * self.interval)
        d = dict(self.latest or {})
        if stale:
            for k in ("temp", "power", "util", "clock", "mem_used"):
                d[k] = None
        d.update(vendor="nvidia", slow=self.slow, lost=bool(self.latest) and stale)
        return d

    def close(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()


class LHM:
    """LibreHardwareMonitor's web server (Options > Remote Web Server), if it is running."""
    def __init__(self, url="http://127.0.0.1:8085/data.json"):
        self.url, self.data = url, {}
        self.open = urllib.request.build_opener(urllib.request.ProxyHandler({})).open
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while True:
            try:
                with self.open(self.url, timeout=3) as r:
                    self.data = self.parse(json.load(r))
                wait = 1.5
            except Exception:
                self.data, wait = {}, 15
            time.sleep(wait)

    @staticmethod
    def parse(tree):
        leaves = []

        def walk(n, hw):
            kids = n.get("Children") or []
            if kids:
                for c in kids:
                    walk(c, hw + [n.get("Text", "")])
            elif n.get("Value"):
                leaves.append((" / ".join(hw), n.get("Text", ""), n["Value"]))
        walk(tree, [])

        def pick(unit, names, inside=""):
            for want in names:
                for path, text, val in leaves:
                    if want == text.lower() and unit in val and inside in path.lower():
                        return num(val)
        gpu = {"temp": pick("°C", ["gpu core"]), "power": pick(" W", ["gpu package", "gpu power", "gpu core"]),
               "util": pick("%", ["gpu core", "d3d 3d"])}
        return {
            "cpu_temp": pick("°C", ["cpu package", "core (tctl/tdie)", "core (tctl)", "core average", "core max"]),
            "cpu_power": pick(" W", ["cpu package", "package"]),
            "gpu": gpu if gpu["temp"] is not None else None,
            "fans": [{"name": t, "rpm": num(v)} for _, t, v in leaves if "RPM" in v],
        }


class WinHelper:
    """One PowerShell kept open: GPU load for Intel/AMD, a fallback temperature, disk health."""
    SCRIPT = r"""
$ErrorActionPreference='SilentlyContinue'
$n=0; $name=(Get-CimInstance Win32_VideoController | Select-Object -First 1).Name
while($true){
 $o=@{gpu_name=$name}
 if($env:TWIN_GPU -eq '1'){
  $e=Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine
  $u=($e | Where-Object {$_.Name -like '*engtype_3D*'} | Measure-Object UtilizationPercentage -Sum).Sum
  $o.gpu_util=[math]::Min(100,[double]$u)
 }
 $z=(Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation | Measure-Object Temperature -Maximum).Maximum
 if($z -gt 273){$o.zone=[double]$z-273.15}
 if($n % 150 -eq 0){$o.disks=@(Get-PhysicalDisk | ForEach-Object {@{name=$_.FriendlyName;health="$($_.HealthStatus)"}})}
 $n++; [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush()
 Start-Sleep -Seconds 4
}"""

    def __init__(self, need_gpu):
        self.d, self.proc = {}, None
        self.env = dict(os.environ, TWIN_GPU="1" if need_gpu else "0")
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        try:
            self.proc = subprocess.Popen(["powershell", "-NoProfile", "-NonInteractive", "-Command", self.SCRIPT],
                                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL,
                                         text=True, errors="replace", env=self.env, **NOWIN)
            for line in self.proc.stdout:
                try:
                    self.d.update(json.loads(line))
                except ValueError:
                    pass
        except OSError:
            pass

    def close(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()


def battery_wear():
    """(design, full, cycles) in Wh, from Windows' own battery report or Linux sysfs."""
    try:
        if OS == "Windows":
            f = os.path.join(tempfile.gettempdir(), "laptop-twin-battery.xml")
            run(["powercfg", "/batteryreport", "/xml", "/output", f], 30)
            v = {}
            for e in ET.parse(f).iter():
                tag = e.tag.split("}")[-1]
                if tag in ("DesignCapacity", "FullChargeCapacity", "CycleCount") and tag not in v:
                    v[tag] = num(e.text)
            os.remove(f)
            if v.get("DesignCapacity"):
                return v["DesignCapacity"] / 1000, v["FullChargeCapacity"] / 1000, v.get("CycleCount") or None
        elif OS == "Linux":
            for b in glob.glob("/sys/class/power_supply/BAT*"):
                rd = lambda n: num(open(f"{b}/{n}").read()) if os.path.exists(f"{b}/{n}") else None
                for kind, div in (("energy", 1e6), ("charge", 1e6)):
                    if rd(kind + "_full_design"):
                        k = (rd("voltage_min_design") or 11.4e6) / 1e6 if kind == "charge" else 1
                        return rd(kind + "_full_design") / div * k, rd(kind + "_full") / div * k, rd("cycle_count") or None
    except Exception:
        pass
    return None, None, None


class Laptop:
    live = True

    def __init__(self, interval=1.0):
        exe = find_smi()
        self.nv = Nvidia(exe, interval) if exe else None
        if self.nv and not self.nv.ok:
            self.nv = None
        self.win = WinHelper(self.nv is None) if OS == "Windows" else None
        self.lhm = LHM()
        self.slow, self.top, self.wear = {}, [], (None, None, None)
        self.io = None
        psutil.cpu_percent(percpu=True)
        self.info = {"host": platform.node(), "os": f"{OS} {platform.release()}", "cpu": self._cpu_name(),
                     "cores": psutil.cpu_count(logical=False), "threads": psutil.cpu_count()}
        threading.Thread(target=self._slow_loop, daemon=True).start()

    @staticmethod
    def _cpu_name():
        try:
            if OS == "Linux":
                for l in open("/proc/cpuinfo"):
                    if l.startswith("model name"):
                        return l.split(":", 1)[1].strip()
            if OS == "Windows":
                import winreg
                k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
                return winreg.QueryValueEx(k, "ProcessorNameString")[0].strip()
            if OS == "Darwin":
                return run(["sysctl", "-n", "machdep.cpu.brand_string"]).strip()
        except Exception:
            pass
        return platform.processor() or "CPU"

    def _slow_loop(self):
        procs, n = {}, 0
        while True:
            if n % 4320 == 0:  # about every 6 hours
                self.wear = battery_wear()
            rows = []
            for p in psutil.process_iter(["pid", "name", "memory_info"]):
                try:
                    q = procs.setdefault(p.pid, p)
                    if q.create_time() != p.create_time():
                        q = procs[p.pid] = p
                    if p.pid in (0, 4) or not p.info["memory_info"]:
                        continue
                    rows.append({"pid": p.pid, "name": p.info["name"] or "?",
                                 "cpu": q.cpu_percent() / (psutil.cpu_count() or 1),
                                 "mem": p.info["memory_info"].rss / 1e6})
                except (psutil.Error, OSError):
                    procs.pop(p.pid, None)
            alive = {r["pid"] for r in rows}
            for pid in list(procs):
                if pid not in alive:
                    procs.pop(pid)
            by_mem = sorted(rows, key=lambda r: -r["mem"])[:12]
            by_cpu = sorted(rows, key=lambda r: -r["cpu"])[:6]
            self.top = list({r["pid"]: r for r in by_cpu + by_mem}.values())
            n += 1
            time.sleep(5)

    def _linux_gpu(self):
        for d in glob.glob("/sys/class/drm/card*/device"):
            try:
                if not os.path.exists(d + "/gpu_busy_percent"):
                    continue
                g = {"vendor": "amd", "name": "AMD GPU", "util": num(open(d + "/gpu_busy_percent").read())}
                for h in glob.glob(d + "/hwmon/hwmon*"):
                    for k, f, div in (("temp", "temp1_input", 1e3), ("power", "power1_average", 1e6),
                                      ("power", "power1_input", 1e6)):
                        if g.get(k) is None and os.path.exists(f"{h}/{f}"):
                            g[k] = num(open(f"{h}/{f}").read()) / div
                for k, f in (("mem_used", "mem_info_vram_used"), ("mem_total", "mem_info_vram_total")):
                    if os.path.exists(f"{d}/{f}"):
                        g[k] = num(open(f"{d}/{f}").read()) / 1048576
                return g
            except OSError:
                pass

    def read(self):
        t, lhm = time.time(), self.lhm.data
        w = self.win.d if self.win else {}
        # GPU
        if self.nv:
            gpu = self.nv.read()
        else:
            gpu = (self._linux_gpu() if OS == "Linux" else None) or {}
            if w.get("gpu_name"):
                gpu = {"name": w["gpu_name"], "vendor": "other", "util": w.get("gpu_util")}
            for k, v in (lhm.get("gpu") or {}).items():
                if v is not None:
                    gpu[k] = v
        # CPU
        per = psutil.cpu_percent(percpu=True)
        freq = psutil.cpu_freq()
        temp, src, fans = lhm.get("cpu_temp"), "LibreHardwareMonitor", lhm.get("fans") or []
        if temp is None and hasattr(psutil, "sensors_temperatures"):
            s = psutil.sensors_temperatures()
            for chip in ("coretemp", "k10temp", "zenpower", "cpu_thermal", "acpitz"):
                if s.get(chip):
                    best = [x for x in s[chip] if re.search("package|tctl|tdie", x.label, re.I)] or s[chip]
                    temp, src = best[0].current, chip
                    break
        if not fans and hasattr(psutil, "sensors_fans"):
            fans = [{"name": x.label or k, "rpm": x.current} for k, v in psutil.sensors_fans().items() for x in v]
        if temp is None and w.get("zone"):
            temp, src = w["zone"], "Windows thermal zone"
        cpu = {"temp": temp, "temp_source": src if temp is not None else None, "util": sum(per) / len(per),
               "per_core": per, "clock": freq.current if freq else None,
               "clock_max": (freq.max or None) if freq else None, "power": lhm.get("cpu_power")}
        # Memory, disk, network
        m, sw = psutil.virtual_memory(), psutil.swap_memory()
        du = psutil.disk_usage("C:\\" if OS == "Windows" else "/")
        io, net = psutil.disk_io_counters(), psutil.net_io_counters()
        now = (t, io.read_bytes if io else 0, io.write_bytes if io else 0, net.bytes_recv, net.bytes_sent)
        rate = [0, 0, 0, 0]
        if self.io and t > self.io[0]:
            rate = [max(0, (a - b) / (t - self.io[0]) / 1e6) for a, b in zip(now[1:], self.io[1:])]
        self.io = now
        bad = [d for d in w.get("disks") or [] if d.get("health") not in ("Healthy", "", None)]
        b = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
        design, full, cycles = self.wear
        return {
            "t": t, "gpu": gpu, "cpu": cpu, "fans": fans, "top": self.top,
            "ram": {"used": (m.total - m.available) / 1e9, "total": m.total / 1e9, "swap": sw.used / 1e9},
            "disk": {"used": du.used / 1e9, "total": du.total / 1e9, "read": rate[0], "write": rate[1],
                     "health": (f"{bad[0]['name']}: {bad[0]['health']}" if bad else "Healthy") if w.get("disks") else None},
            "net": {"down": rate[2], "up": rate[3]},
            "battery": {"pct": b.percent, "plugged": b.power_plugged, "design": design, "full": full,
                        "cycles": cycles} if b else None,
        }

    def close(self):
        for x in (self.nv, self.win):
            if x:
                x.close()
