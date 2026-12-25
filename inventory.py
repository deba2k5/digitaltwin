"""What this laptop is (configuration) and what its own logs say has gone wrong (diagnosis)."""
import glob, json, os, platform, re, shutil
import psutil
from sensors import OS, run, num

# No serial numbers are read. Every block is separate, so one failing query does not hide the rest.
PS_CONFIG = r"""
$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8
$c=Get-CimInstance Win32_ComputerSystem; $o=Get-CimInstance Win32_OperatingSystem; $b=Get-CimInstance Win32_BIOS
$p=Get-CimInstance Win32_Processor | Select-Object -First 1
@{kind=$c.PCSystemType; maker=$c.Manufacturer; model=$c.Model; os=$o.Caption; build=$o.Version; bios=$b.SMBIOSBIOSVersion
 cpu_mhz=$p.MaxClockSpeed; slots=(Get-CimInstance Win32_PhysicalMemoryArray | Measure-Object MemoryDevices -Sum).Sum
 ram=@(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {@{size=[double]$_.Capacity;mhz=$_.ConfiguredClockSpeed;type=$_.SMBIOSMemoryType}})
 gpus=@(Get-CimInstance Win32_VideoController | ForEach-Object {@{name=$_.Name;driver=$_.DriverVersion;w=$_.CurrentHorizontalResolution;h=$_.CurrentVerticalResolution;hz=$_.CurrentRefreshRate}})
 disks=@(Get-PhysicalDisk | ForEach-Object {@{name=$_.FriendlyName;media="$($_.MediaType)";bus="$($_.BusType)";size=[double]$_.Size;health="$($_.HealthStatus)"}})
} | ConvertTo-Json -Compress -Depth 5"""

PS_DIAG = r"""
$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8
$s=(Get-Date).AddDays(-30)
function Find-Log($prov,$ids){
 $e=@(); foreach($q in $prov){ try{ $e+=@(Get-WinEvent -FilterHashtable @{LogName='System';ProviderName=$q;Id=$ids;StartTime=$s} -ErrorAction Stop) }catch{} }
 $l=$e | Sort-Object TimeCreated -Descending | Select-Object -First 1
 @{n=$e.Count; last=$(if($l){$l.TimeCreated.ToString('yyyy-MM-dd HH:mm')}else{$null})}
}
$ok=$false; try{ $null=Get-WinEvent -LogName System -MaxEvents 1 -ErrorAction Stop; $ok=$true }catch{}
@{log=$ok
 gpu_reset=(Find-Log @('Display') @(4101)); nvidia=(Find-Log @('nvlddmkm') @(13,14,153))
 whea=(Find-Log @('Microsoft-Windows-WHEA-Logger') @(1,18,20)); shutdown=(Find-Log @('Microsoft-Windows-Kernel-Power') @(41))
 hot=(Find-Log @('Microsoft-Windows-Kernel-Power') @(86)); disk=(Find-Log @('disk','Microsoft-Windows-Ntfs','Ntfs') @(7,11,51,55))
 devices=@(Get-CimInstance Win32_PnPEntity -Filter 'ConfigManagerErrorCode<>0' | Where-Object {$_.ConfigManagerErrorCode -notin 22,45} | ForEach-Object {@{name=$_.Name;code=$_.ConfigManagerErrorCode}})
} | ConvertTo-Json -Compress -Depth 5"""
RAM_TYPE = {24: "DDR3", 26: "DDR4", 30: "LPDDR4", 34: "DDR5", 35: "LPDDR5"}


def powershell(script, timeout=60):
    try:
        return json.loads(run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], timeout, "utf-8") or "{}")
    except ValueError:
        return {}


def gb(n):
    return f"{n / 1e9:,.0f} GB" if n < 1e12 else f"{n / 1e12:.1f} TB"


def read_raw():
    if OS == "Windows":
        return powershell(PS_CONFIG)
    d = {"os": f"{OS} {platform.release()}"}
    if OS == "Linux":
        rd = lambda p: open(p).read().strip() if os.path.exists(p) else None
        try:
            d.update(maker=rd("/sys/class/dmi/id/sys_vendor"), model=rd("/sys/class/dmi/id/product_name"),
                     bios=rd("/sys/class/dmi/id/bios_version"))
            d["kind"] = {"3": 1, "4": 1, "5": 1, "6": 1, "7": 1, "13": 1}.get(rd("/sys/class/dmi/id/chassis_type"), 2)
            m = re.search(r'PRETTY_NAME="?([^"\n]+)', rd("/etc/os-release") or "")
            d["os"], d["build"] = (m.group(1) if m else d["os"]), platform.release()
        except OSError:
            pass
        d["gpus"] = [{"name": l.split(": ", 1)[1]} for l in run(["lspci"]).splitlines()
                     if re.search("VGA|3D controller|Display controller", l) and ": " in l]
        try:
            d["disks"] = [{"name": x.get("model") or x["name"], "size": float(x["size"]), "bus": (x.get("tran") or "").upper(),
                           "media": "HDD" if x.get("rota") else "SSD"}
                          for x in json.loads(run(["lsblk", "-Jbdo", "NAME,MODEL,SIZE,TRAN,ROTA,TYPE"]) or "{}").get("blockdevices", [])
                          if x.get("type") == "disk" and float(x["size"]) > 4e9 and not x["name"].startswith(("zram", "loop"))]
        except (ValueError, KeyError, TypeError):
            pass
    elif OS == "Darwin":
        d.update(maker="Apple", model=run(["sysctl", "-n", "hw.model"]).strip(), os=f"macOS {platform.mac_ver()[0]}")
    return d


def configuration(raw, info, s):
    """Grouped (label, value) pairs for the page. Unknown values are left out, not guessed."""
    g, b = s.get("gpu") or {}, s.get("battery") or {}
    out = []

    def group(name, rows):
        rows = [[k, str(v)] for k, v in rows if v not in (None, "", "None")]
        if rows:
            out.append([name, rows])
    maker, model = (raw.get("maker") or "").strip(), (raw.get("model") or "").strip()
    device = model if model.lower().startswith(maker.lower()[:4] or "\0") else f"{maker} {model}".strip()
    group("Computer", [("Model", device), ("Name", info.get("host")), ("System", raw.get("os") or info.get("os")),
                       ("Version", raw.get("build")), ("BIOS", raw.get("bios"))])
    size = f"{g['mem_total'] / 1024:.0f} GB" if g.get("mem_total") else None
    link = f"PCIe {g['pcie_gen']:.0f} x{g['pcie_width']:.0f} now" if g.get("pcie_gen") and g.get("pcie_width") else None
    group("Graphics", [("Monitored GPU", g.get("name")), ("Memory", size), ("Driver", g.get("driver")),
                       ("Power limit", f"{g['power_limit']:.0f} W" if g.get("power_limit") else None),
                       ("Top clock", f"{g['clock_max']:,.0f} MHz" if g.get("clock_max") else None),
                       ("Temperature limit", f"{g['slow']:.0f} °C" if g.get("slow") else None), ("Link", link)] +
          [("Also installed", x["name"]) for x in raw.get("gpus") or [] if x.get("name") and x["name"] != g.get("name")
           and (g.get("name") or "\0").replace("NVIDIA ", "") not in x["name"]])
    mhz = raw.get("cpu_mhz") or (s.get("cpu") or {}).get("clock_max")
    group("Processor", [("CPU", info.get("cpu")), ("Cores", f"{info['cores']} cores, {info['threads']} threads" if info.get("cores") else None),
                        ("Rated clock", f"{mhz / 1000:.1f} GHz" if mhz else None), ("Temperature from", (s.get("cpu") or {}).get("temp_source"))])
    sticks = raw.get("ram") or []
    kinds = {RAM_TYPE.get(x.get("type")) for x in sticks} - {None}
    group("Memory", [("Installed", gb_ram(sum(x["size"] for x in sticks)) if sticks else f"{s['ram']['total']:.0f} GB usable"),
                     ("Type", " / ".join(sorted(kinds))), ("Speed", f"{sticks[0]['mhz']} MT/s" if sticks and sticks[0].get("mhz") else None),
                     ("Modules", f"{len(sticks)}" + (f" in {raw['slots']:.0f} slots" if raw.get("slots") else "") if sticks else None)])
    group("Storage", [(f"Drive {i + 1}" if len(raw["disks"]) > 1 else "Drive",
                       " · ".join(v for v in (x.get("name"), gb(x["size"]) if x.get("size") else None,
                                              " ".join(t for t in (x.get("bus"), x.get("media")) if t and t not in ("Unspecified", "Unknown", "NVME")).strip()) if v))
                      for i, x in enumerate(raw.get("disks") or [])])
    group("Battery", [("Designed for", f"{b['design']:.0f} Wh" if b.get("design") else None),
                      ("Holds now", f"{b['full']:.0f} Wh" if b.get("full") else None), ("Charge cycles", f"{b['cycles']:.0f}" if b.get("cycles") else None)])
    scr = next((x for x in raw.get("gpus") or [] if x.get("w")), None)
    group("Display", [("Main screen", f"{scr['w']} × {scr['h']}" + (f" at {scr['hz']} Hz" if scr.get("hz") else "")) if scr else ("", None)])
    return {"device": device or info.get("host"), "groups": out,
            "kind": "desktop" if raw.get("kind") in (1, 3, 4) and not b else "laptop"}


def gb_ram(n):
    return f"{n / 1024 ** 3:.0f} GB"


def diagnose():
    """Checks of the last 30 days of hardware logs. status: ok, note, bad or unknown."""
    out = []

    def add(name, status, text, fix=""):
        out.append({"name": name, "status": status, "text": text, "fix": fix})
    if OS == "Windows":
        d = powershell(PS_DIAG)
        logs = [("gpu_reset", "Graphics driver resets", "bad", "Update the GPU driver. If resets go on at stock settings, suspect the GPU or its power."),
                ("nvidia", "NVIDIA driver errors", "note", "Occasional entries can be a single app. Many of them, with crashes, point to the driver or GPU."),
                ("whea", "Hardware errors (WHEA)", "bad", "Remove any overclock or undervolt, update the BIOS, then test memory with Windows Memory Diagnostic."),
                ("shutdown", "Sudden power-offs", "note", "Expected if you held the power button or the battery ran out. Otherwise check heat and the charger."),
                ("hot", "Shutdowns caused by heat", "bad", "Clear the vents and check that the fans spin. If it stays, clean the inside or renew the thermal paste."),
                ("disk", "Drive errors", "bad", "Back up your files now, then check the drive with its maker's tool.")]
        for key, name, level, fix in logs:
            e = d.get(key) or {}
            if not d.get("log"):
                add(name, "unknown", "The Windows event log could not be read.")
            elif e.get("n"):
                add(name, level, f"{e['n']} in the last 30 days, latest {e.get('last')}.", fix)
            else:
                add(name, "ok", "None in the last 30 days.")
        if "devices" in d:
            bad = d["devices"] or []
            add("Device drivers", "bad" if bad else "ok", ", ".join(f"{x.get('name') or 'Unknown device'} (code {x.get('code')})" for x in bad[:4]) or
                "Every device reports that it works.", "Open Device Manager and reinstall the driver for the listed device." if bad else "")
        else:
            add("Device drivers", "unknown", "Windows did not answer the device query.")
    elif OS == "Linux" and shutil.which("journalctl"):
        txt = run(["journalctl", "-k", "--since", "-30 days", "--no-pager", "-q"], 40)
        for name, rx, fix in (("NVIDIA GPU errors (Xid)", r"NVRM: Xid", "Look up the Xid number in NVIDIA's list. Update the driver first."),
                              ("Hardware errors (MCE)", r"\[Hardware Error\]|Machine check events logged", "Remove any overclock, update the BIOS and test memory."),
                              ("Drive errors", r"I/O error, dev (sd|nvme)|critical medium error", "Back up your files, then run smartctl on the drive.")):
            hits = [l for l in txt.splitlines() if re.search(rx, l)]
            add(name, "bad" if hits else "ok" if txt else "unknown",
                f"{len(hits)} in the last 30 days. Latest: {hits[-1][:140]}" if hits else "None in the last 30 days." if txt else "The kernel log needs more rights to read.", fix if hits else "")
    else:
        add("System logs", "unknown", "Log checks are available on Windows and Linux only.")
    return out
