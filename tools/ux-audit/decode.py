import json, gzip, sys, collections
src, out = sys.argv[1], sys.argv[2]
def gz(s):
    return json.loads(gzip.decompress(bytes(ord(c) for c in s)).decode('utf-8'))
wins = collections.defaultdict(list); bad = 0
for line in open(src, encoding='utf-8'):
    line=line.strip()
    if not line: continue
    try: win, ev = json.loads(line)
    except Exception: bad += 1; continue
    if ev.get('cv'):
        d = ev['data']
        if ev['type'] == 2 and isinstance(d, str): ev['data'] = gz(d)
        elif ev['type'] == 3 and isinstance(d, dict):
            for k in ('texts','attributes','removes','adds'):
                if isinstance(d.get(k), str): d[k] = gz(d[k])
        del ev['cv']
    wins[win].append(ev)
summary = {}
for w, evs in wins.items():
    evs.sort(key=lambda e: e['timestamp'])
    c = collections.Counter(e['type'] for e in evs)
    summary[w] = {'events': len(evs), 'types': dict(c), 'start': evs[0]['timestamp'], 'end': evs[-1]['timestamp']}
json.dump({w: evs for w, evs in wins.items()}, open(out,'w'))
print(json.dumps({'bad_lines': bad, 'windows': summary}, indent=1))
