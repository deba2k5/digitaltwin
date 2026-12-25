# Device digital twin

A fault finder and digital twin for the device in front of you, in two parts:

- **Website (`web/`)** opens on phones, tablets, laptops, PCs and TVs. It names the device and GPU, tests the GPU, processor, screen and touch, and replays simulated faults. Nothing to install.
- **Laptop Twin agent (Python)** runs on your own computer and adds live temperature, fans, power, hardware logs and a model that learns what is normal.

## Host the website

Import this repository in Vercel and keep the default settings: `vercel.json` serves `web/` with no build step. Or run `npx vercel --prod` here. Any static host works too. To try it locally, run `python -m http.server -d web`.

## Laptop Twin agent

A live digital twin of your laptop and its GPU. It reads the real sensors, learns how hot each chip normally runs at each load, and names the likely fault when reality stops matching.

### Start

You need Python 3.9 or newer.

- **Windows:** double-click `start.bat`
- **Linux or macOS:** run `./start.sh`

The first run installs `psutil` and `numpy`. The page opens at http://localhost:8787.

| Command | What it does |
|---|---|
| `start.bat --check` | Lists sensors, configuration and hardware log checks |
| `start.bat --demo` | Simulated laptop with faults you can switch on |
| `start.bat --interval 5` | Reads every 5 seconds, lighter on battery |

On Linux or macOS use `./start.sh` with the same options.

## Find faults

Press **Find faults** on the page. In about 45 seconds it:

- loads the GPU for 24 seconds and checks every pixel of its answers, its speed, and whether the driver survives
- loads every processor thread for 14 seconds and checks answers and speed
- watches temperature and throttling during both tests, and stops if a limit is reached
- reads 30 days of hardware logs: graphics driver resets, hardware (WHEA) errors, sudden power-offs, drive errors, broken device drivers

On laptops with two GPUs, the browser may test the built-in one. The scan tells you if that happens. To test the dedicated GPU, open Windows **Settings > System > Display > Graphics** and set your browser to High performance.

The page also shows the full configuration. No serial numbers are read.

On phones and tablets the browser page runs a lighter 25-second test and adds a touch check. **Check by hand** also has a screen colour check for dead pixels. The agent itself runs on Windows, Linux and macOS computers only.

## Get CPU temperature and fan speed on Windows

Windows does not give these to normal programs. Install LibreHardwareMonitor, run it as administrator, and turn on **Options > Remote Web Server > Run** (port 8085). Laptop Twin finds it by itself. It also adds temperature for AMD and Intel GPUs. NVIDIA GPUs work without it.

## First hour

The twin needs about 30 minutes of mixed use, including one heavy task such as a game or a training run, before it judges temperature. Start when the laptop is clean and healthy, because this period defines "normal". After cleaning or re-pasting, press **Learn normal again**.

Limits that need no learning work at once: driver throttling, temperature limits, full memory or drive, drive health, battery wear.

## What it detects

| Fault | How |
|---|---|
| Blocked vents or dust | GPU and CPU both hotter than their load explains |
| Dried paste or loose heatsink | Only one chip hotter than its load explains |
| Stopped fan | One fan at 0 rpm while hot and the other spins (needs fan sensors) |
| Thermal throttling, power brake | NVIDIA driver flags |
| GPU lost, GPU memory full, narrower PCIe link | NVIDIA driver readings |
| Memory leak | One program growing for 10 minutes with almost no pauses |
| Drive failing or full, battery worn | Windows drive status and battery report |
| Warm room | Both chips shifted by the same amount, even at low load |

## How the twin works

Expected temperature = offset + Σ Rᵢ · lowpass(power, τᵢ), with τ of 4, 15, 60 and 240 seconds, for the chip's own power and its neighbour's. The resistances Rᵢ are fitted from your laptop with non-negative least squares, plus a small correction per load level. The gap between measured and expected is tracked in two ways: a 20-second average for sudden faults, and a 10-minute estimate that separates "room is warmer" from "cooling is worse". Without a power sensor, load is used in its place, which is less exact.

## Test results

`python selftest.py 12 47000` runs simulated laptops whose physics differs from the twin's own model. Each fault was tried on 24 laptops, half without fan sensors.

| Fault | Caught | Named the right cause | Median time |
|---|---|---|---|
| Blocked vents | 24 of 24 | 24 of 24 | about 3 min |
| Dried GPU paste | 24 of 24 | 23 of 24 | about 4 to 6 min |
| Fan stopped | 24 of 24 | 24 of 24 | 20 s with a fan sensor, 3 min without |
| Memory leak | 24 of 24 | 24 of 24 | about 11 min |
| Failing drive | 24 of 24 | 24 of 24 | at once |

One of 24 healthy laptops, watched for about two hours each, raised a false alarm.

These are simulations, not measurements on real broken laptops.

## Privacy

Everything stays on your laptop. The page is served only to this computer, and history (30 days) and the learned baseline are in the `.laptop-twin` folder in your home folder.

## Files

`sensors.py` reads hardware, `inventory.py` reads the configuration and hardware logs, `engine.py` is the twin and fault rules, `twin.py` is the local server, `simulate.py` and `selftest.py` are for testing, `web/` is the page, `tools/` rebuilds its recorded data. Third-party licences are in `THIRD_PARTY.md`.
