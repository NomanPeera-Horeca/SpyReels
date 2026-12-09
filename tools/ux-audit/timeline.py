import json, sys, collections, re
from urllib.parse import unquote
d = json.load(open(sys.argv[1]))
evs = sorted([e for w in d.values() for e in w], key=lambda e: e['timestamp'])
# Session start = earliest event (was hard-coded to the first audited session).
t0 = evs[0]['timestamp'] if evs else 0
def t(ms): s=(ms-t0)/1000; return f"{int(s//60):02d}:{s%60:05.2f}"
plug = collections.Counter(e['data'].get('plugin') for e in evs if e['type']==6)
print('plugins', plug)
for e in evs:
    ty=e['type']; dd=e['data']
    if ty==4: print(t(e['timestamp']),'META',dd.get('href'),dd.get('width'),dd.get('height'))
    elif ty==2: print(t(e['timestamp']),'FULL_SNAPSHOT')
    elif ty==5:
        p=dd.get('payload',{}); tag=dd.get('tag')
        extra = p.get('href') or p.get('url') or (p.get('properties') or {}).get('$current_url') if isinstance(p,dict) else ''
        print(t(e['timestamp']),'CUSTOM',tag, str(extra)[:90] if extra else json.dumps(p)[:140])
    elif ty==6:
        pl=dd.get('plugin'); p=dd.get('payload',{})
        if pl=='rrweb/console@1':
            print(t(e['timestamp']),'CONSOLE',p.get('level'),' '.join(map(str,p.get('payload',[])))[:220])
        elif pl=='rrweb/network@1':
            for r in p.get('requests',[]):
                n=unquote(r.get('name',''))
                n=re.sub(r'input=.*','input=…',n)
                if any(x in n for x in ('.js','.css','.woff','.png','.svg','.webp','.jpg','posthog','/flags','clarity','logrocket','/e/?','/i/v0','google')): continue
                print(t(e['timestamp']),'NET',r.get('method'),r.get('responseStatus'),f"{r.get('duration',0):.0f}ms" if r.get('duration') is not None else '',n[:150])
