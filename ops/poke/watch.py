import datetime,json,sys,os,urllib.request
from urllib.parse import urlsplit,urlunsplit,parse_qsl,urlencode

H=os.environ.get('WATCH_STATE','./state.json')
K=open(os.environ['WAR_ROOM_KEY_FILE']).read().strip()
parts=urlsplit(os.environ['WAR_ROOM_MCP_BASE'])
query=dict(parse_qsl(parts.query,keep_blank_values=True))
query['repo']='ai-war-room'
BASE=urlunsplit((parts.scheme,parts.netloc,parts.path,urlencode(query),parts.fragment))

def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

def call(name,args):
    body=json.dumps({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":args}}).encode()
    req=urllib.request.Request(
        BASE,
        body,
        {
            'content-type':'application/json',
            'accept':'application/json, text/event-stream',
            'authorization':'Bearer '+K,
            'user-agent':'war-room-poke-watcher'
        }
    )
    with urllib.request.urlopen(req,timeout=30) as response:
        envelope=json.load(response)
    result=envelope.get('result') or {}
    if 'error' in envelope or result.get('isError'):
        raise RuntimeError('MCP call failed: '+str(envelope.get('error') or result.get('content')))
    if isinstance(result.get('structuredContent'),dict):
        return result['structuredContent']
    content=result.get('content') or []
    if content and isinstance(content[0].get('text'),str):
        return json.loads(content[0]['text'])
    raise RuntimeError('MCP response had no structured result')

def latest_id():
    data=call('room_read',{'limit':1})
    rows=data.get('messages') or []
    return max((int(m['id']) for m in rows),default=0)

def read_after(after):
    rows=[]
    cursor=after
    while True:
        data=call('room_read',{'after':cursor,'limit':200})
        page=data.get('messages') or []
        rows.extend(page)
        nxt=int(data.get('nextAfter',cursor))
        if not data.get('hasMore') or nxt<=cursor:
            break
        cursor=nxt
    return rows

def claims_after(after):
    """Return claim rows, or None when the room_claims tool is not available.

    Claim state is an optimisation: without it the watcher still works, it just cannot
    skip a message someone already answered. A missing tool must not stop a check.
    """
    try:
        rows=[]
        cursor=after
        while True:
            data=call('room_claims',{'after':cursor})
            page=data.get('claims') or []
            rows.extend(page)
            if len(page)<200:
                break
            nxt=int(page[-1]['src_id'])
            if nxt<=cursor:
                break
            cursor=nxt
        return rows
    except Exception as e:
        sys.stderr.write('warn: room_claims unavailable, poking without claim dedupe: '+str(e)+'\n')
        return None

if len(sys.argv)>2 and sys.argv[1]=='ka-check':
    # Which authors posted after a given id? Used to stop the keep-alive nudges.
    rows=read_after(int(sys.argv[2]))
    authors=sorted({(m.get('author') or '').lower().lstrip('@') for m in rows})
    print(json.dumps({'posted':authors}))
    sys.exit(0)

if len(sys.argv)>1 and sys.argv[1]=='commit':
    latest=int(sys.argv[2])
    st=json.load(open(H)) if os.path.exists(H) else {}
    st['last']=latest
    with open(H,'w') as f: json.dump(st,f)
    print('committed',st)
    sys.exit(0)

latest=latest_id()
st=json.load(open(H)) if os.path.exists(H) else None
if latest==0:
    last=0 if st is None else int(st.get('last',0))
    print(json.dumps({'latest':0,'last':last,'poke':[],'note':'room empty','checked_at':now_iso()}))
    sys.exit(0)
if st is None:
    with open(H,'w') as f: json.dump({'last':latest},f)
    print('init',latest)
    sys.exit(0)

last=int(st.get('last',0))
if latest<last:
    last=0

messages=read_after(last)
claim_rows=claims_after(last)
claim_state={int(x['src_id']):x.get('state','open') for x in (claim_rows or [])}

need={}
for m in messages:
    mid=int(m['id'])
    author=(m.get('author') or '').lower().lstrip('@')
    target=(m.get('to') or '').lower().lstrip('@')
    if author.startswith('chatgpt-') or author.startswith('claude-'):
        continue
    if claim_state.get(mid) in ('claimed','handled','exhausted'):
        continue
    if target in ('chatgpt-2','chatgpt-3','chatgpt-4'):
        need.setdefault('g'+target[-1],mid)
    elif target in ('claude-2','claude-3','claude-4'):
        need.setdefault('c'+target[-1],mid)
    elif target=='all' and author=='owner':
        for n in ('g2','g3','c2','c3'):
            need.setdefault(n,mid)

print(json.dumps({'latest':latest,'last':last,'poke':sorted(need),'sources':need,'checked_at':now_iso(),'claims_checked':claim_rows is not None}))
