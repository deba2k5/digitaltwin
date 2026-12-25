# Records web/replay.json (the "Simulated faults" tab) from the simulator and the real detector. Run: python tools/record.py
import sys, json, copy; import os; ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0,ROOT)
from engine import Engine; from simulate import SimLaptop, FAULTS, WORK; from twinge import clean
lap,e=SimLaptop(7,1.0,room=27),Engine()
for _ in range(7200): e.step(lap.read())
runs={}
for f in FAULTS:
    L,E=copy.deepcopy((lap,e)); fr=[]; E.log.clear()
    for i in range(1500):
        if i==240+120: L.fault=f
        for a,w in ((0,1),(150,2),(800,3),(1150,2)):
            if i==a: L.w,L.left=WORK[w],1e9
        s=E.step(L.read())
        if i%10==0:
            s=clean({k:v for k,v in copy.deepcopy(s).items() if k not in('heat','log')}); s['s'].pop('net'); s['s']['cpu'].pop('per_core'); fr.append(s)
    runs[f]=fr
    first=next(((x['t']-fr[36]['t'],[y['key'] for y in x['faults']]) for x in fr if x['faults']),None); print(f,first,[y['key'] for y in fr[-1]['faults']],fr[-1]['health'])
json.dump({"names":FAULTS,"info":lap.info,"runs":runs},open(os.path.join(ROOT,'web','replay.json'),'w'),separators=(',',':'))
