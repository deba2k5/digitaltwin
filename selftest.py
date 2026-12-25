"""Runs the detector on simulated laptops with known faults and counts hits, misses and false alarms."""
import sys
from multiprocessing import Pool
from engine import Engine
from simulate import SimLaptop, FAULTS

WANT = {"vents": {"airflow"}, "paste": {"paste_gpu"}, "fan": {"fan", "airflow"}, "leak": {"leak"}, "disk": {"disk_health"}}


def job(a):
    early, seen, _ = one(*a)
    return early, seen, None


def one(seed, fault, fan_sensor=True, learn=5400, minutes=40):
    lap, eng = SimLaptop(seed, 2.0, fan_sensor), Engine()
    early = set()
    for _ in range(int(learn / 2)):
        early |= {f["key"] for f in eng.step(lap.read())["faults"]}
    lap.fault, start, seen = fault, lap.t, {}
    for _ in range(int(minutes * 30)):
        for f in eng.step(lap.read())["faults"]:
            seen.setdefault(f["key"], (lap.t - start) / 60)
    return early, seen, eng


if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 20
    BASE = int(sys.argv[2]) if len(sys.argv) > 2 else 1000
    pool = Pool()
    side = {"gpu_throttle", "gpu_hot", "cpu_hot", "room", "ram_full", "hog"}     # true consequences, not wrong causes
    print(f"{'fault':22}{'fan sensor':12}{'caught':>8}{'right cause':>13}{'median min':>12}")
    for sensor in (True, False):
        for f in FAULTS:
            res = pool.map(job, [(BASE + i, f, sensor) for i in range(n)])
            if f == "healthy":
                bad = [sorted((e | set(s)) - {"room"}) for e, s, _ in res if (e | set(s)) - {"room"}]
                print(f"{'no fault':22}{'yes' if sensor else 'no':12}{'':>8}  false alarms in {len(bad)} of {n} runs {bad[:4]}")
                continue
            hit = [min(s[k] for k in WANT[f] if k in s) for _, s, _ in res if WANT[f] & set(s)]
            clean = sum(1 for _, s, _ in res if WANT[f] & set(s) and not set(s) - WANT[f] - side)
            print(f"{FAULTS[f]:22}{'yes' if sensor else 'no':12}{len(hit):>5}/{n}{clean:>10}/{n}{sorted(hit)[len(hit) // 2] if hit else 0:>12.1f}")
