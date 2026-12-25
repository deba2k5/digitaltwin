<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo-light.svg" alt="TWINGE" width="380">
</picture>

**Feel the fault before it fails.**

Twinge is a digital twin that finds hardware faults. It learns how hot your machine should run for the work it is doing, notices when reality drifts away, and names the likely cause: blocked vents, dried thermal paste, a stopped fan, a memory leak, a failing drive.

[**Open Twinge at twinge-app.vercel.app**](https://twinge-app.vercel.app/) on any phone, tablet, laptop or PC. Nothing to install.

![Twinge finding blocked vents on a simulated laptop: both chips run about 15 °C above what their load explains](docs/blocked-vents.png)

*Simulated laptop, real detector output.*

## Why not just watch the temperature?

80 °C in a game is normal. 80 °C at idle is a fault. A fixed limit cannot tell them apart, and it only fires once things are already bad. Twinge compares each chip with **what this machine normally does at this load**, so it can also say why:

| What Twinge sees | What it concludes |
|---|---|
| GPU and CPU both hotter than their load explains | Air is not moving: vents, dust or fans |
| Only one chip hotter than its load explains | That chip's paste or heatsink |
| Everything warmer by the same amount, even at idle | A warm room, no repair needed |

## Two ways to use it

| | Website | Agent |
|---|---|---|
| Runs on | Phone, tablet, laptop, PC, TV | Windows, Linux, macOS |
| Install | None | Python 3.9+ |
| Device, GPU and configuration | What the browser shares | Full, including RAM, drives, driver, BIOS |
| GPU and processor fault test | Yes | Yes, with temperature watched |
| Screen and touch checks | Yes | Yes |
| Storage write and read test | Yes | Yes |
| Fan check by ear | Laptop, PC | Laptop, PC |
| Temperature, drive health, battery wear | Windows, once, with a pasted command | Yes, live temperature and power |
| Learns normal, explains drift | Simulated demo | Yes |
| 30 days of hardware error logs | Windows, with the same command | Windows, Linux |

<img src="docs/phone-scan.png" width="300" alt="Fault scan results on a phone-sized screen"> <img src="docs/gpu-chip.png" width="520" alt="Close view of the GPU chip, coloured by temperature">

*Left: emulated phone. Right: GPU view, where lit tiles show load and colour shows temperature.*

## Quick start

```bash
git clone https://github.com/deba2k5/digitaltwin.git
cd digitaltwin
```

- **Windows:** double-click `start.bat`
- **Linux or macOS:** run `./start.sh`

The first run installs `psutil` and `numpy`, then opens http://localhost:8787.

| Option | What it does |
|---|---|
| `--demo` | Simulated laptop with faults you can switch on |
| `--check` | Lists the sensors, configuration and log checks your machine offers |
| `--interval 5` | Reads every 5 seconds, lighter on battery |
| `--port 9000` | Uses another port |

**The first 30 minutes define "normal".** Start with a clean, healthy machine and include one heavy task, such as a game or a training run. After cleaning or re-pasting, press **Learn normal again**.

**CPU temperature and fans on Windows:** Windows hides these from normal programs. Run [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) as administrator and turn on *Options > Remote Web Server > Run* (port 8085). Twinge finds it by itself. NVIDIA readings work without it.

## Find faults

One button runs a check of about 45 seconds, or 25 on phones, tablets and TVs:

1. **GPU load.** Integer shaders have exactly one right answer, so any wrong pixel is a real error. Also checks for slowdowns and driver resets.
2. **Processor load** on every thread, with the same checks.
3. **Storage.** Writes a test file, reads it back and compares every byte. This tests saving files, not the drive's wear.
4. **Heat and throttling** during both tests, stopping at the temperature limit. *Agent only.*
5. **Hardware logs** for driver resets, WHEA errors, heat shutdowns, sudden power-offs, drive errors and broken drivers. *Agent, or the Windows command below.*

**On the website, in Windows:** browsers may not read temperature, drive health, battery wear or error logs. After a scan, Twinge offers one PowerShell command that reads them and copies the result, which you paste back into the page. It needs no administrator rights, changes no settings and sends nothing. Read it first in [`web/hardware.js`](web/hardware.js). Fan speed appears only if the NVIDIA driver reports it, so use **Check by hand > Fans** as well.

Every result is marked Pass, Look at this, Fault or Not checked, with a suggested fix. On laptops with two GPUs the browser may test the built-in one. To test the other, set your browser to High performance in *Windows Settings > System > Display > Graphics*.

## Reports and shop accounts

On [twinge-app.vercel.app](https://twinge-app.vercel.app/), **Save report** stores a test under a shop account and gives it a public page and a QR sticker to print. After a technician opens the device, the shop records what was really wrong and what the repair cost, so Twinge's accuracy is measured on real machines.

A report shows what the test found that day. It is not a warranty: the shop runs the test itself, so buyers should compare the listed configuration and run the test again.

Accounts and reports live in Supabase. [`supabase/schema.sql`](supabase/schema.sql) holds the tables and access rules: each account sees only its own data, saved reports cannot be edited, and strangers can open a report only with its code. To use your own project, run that file and change the URL and publishable key in `web/cloud.js`.

## How it works

```mermaid
flowchart LR
  S[Sensors<br/>nvidia-smi, psutil,<br/>LibreHardwareMonitor] --> T[Thermal twin<br/>expected temperature]
  S --> C{Compare}
  T --> C
  C --> D[Diagnosis<br/>which chip, how much,<br/>for how long]
  S --> R[Direct checks<br/>throttle flags, leaks,<br/>drive and battery]
  D --> W[Dashboard<br/>and 3D twin]
  R --> W
```

The twin is a small thermal network fitted to your own machine:

$$T_{expected} = T_0 + \sum_i R_i \cdot \mathrm{lowpass}(P, \tau_i) \qquad \tau = 4, 15, 60, 240\ \text{s}$$

- *P* is the chip's own power and its neighbour's, since they share heat pipes.
- The resistances *Rᵢ* come from non-negative least squares, plus a small correction per load level because fans make cooling non-linear.
- A 20-second average of the gap catches sudden faults. A 10-minute estimate separates "the room is warmer" from "cooling is worse".
- Learning pauses while a heat fault is open, so a fault is never learned as normal.

## Test results

Each fault was tried on 24 simulated laptops, half of them without fan sensors. The simulator uses different physics from the twin on purpose.

| Fault | Caught | Right cause | Median time |
|---|---|---|---|
| Blocked vents | 24 / 24 | 24 / 24 | about 3 min |
| Dried GPU paste | 24 / 24 | 23 / 24 | about 4 to 6 min |
| Fan stopped | 24 / 24 | 24 / 24 | 20 s with a fan sensor, 3 min without |
| Memory leak | 24 / 24 | 24 / 24 | about 11 min |
| Failing drive | 24 / 24 | 24 / 24 | at once |

One of 24 healthy laptops raised a false alarm. Repeat it with `python selftest.py 12 47000`.

> [!IMPORTANT]
> These are simulations. Twinge has not yet been validated on real machines with known faults. If you try it on one, please open an issue with what it said and what was actually wrong.

## Host the website

`vercel.json` serves `web/` with no build step. Import this repository at [vercel.com/new](https://vercel.com/new) and keep the default settings, or run `npx vercel --prod`. Any static host works. To try it locally:

```bash
python -m http.server -d web
```

## Privacy

- The website runs its tests in your browser and sends the results nowhere unless you press **Save report**. A saved report holds the results, the configuration, and your shop name and city, and anyone with its code can read it. The computer's own name is left out. You can delete a report or your whole account at any time.
- The agent answers only to your own computer. History (30 days) and the learned baseline stay in `.twinge` in your home folder.
- No serial numbers are read.

## Project layout

| Path | Purpose |
|---|---|
| `engine.py` | Thermal twin and fault rules |
| `sensors.py`, `inventory.py` | Live readings, configuration and hardware logs |
| `twinge.py` | Local server and command line |
| `simulate.py`, `selftest.py` | Simulated laptop and detection tests |
| `web/` | Dashboard, 3D models (`scene.js`), fault scan (`scan.js`), screen and touch checks (`checks.js`) |
| `tools/` | Rebuilds the recorded demo data |

## Known limits

- The 3D models are generic, not your exact device.
- Without a power sensor, Twinge uses load instead, which is less exact.
- Browsers cannot always tell a laptop from a desktop. You can correct it under Configuration.
- iPhones and iPads report only "Apple GPU".

## Author

Built by [Debangshu Chatterjee](https://github.com/deba2k5). Third-party files are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
