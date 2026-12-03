import json,sys,os,glob,urllib.request
H=os.environ.get('WATCH_STATE','./state.json')
# WAR_ROOM_KEY_FILE: path to a private file (mode 600) holding the caller key. Never print it.
k=open(os.environ['WAR_ROOM_KEY_FILE']).read().strip()
def call(name,args):
    r=urllib.request.Request(os.environ['WAR_ROOM_MCP_BASE']+'?k='+k,json.dumps({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":args}}).encode(),{'content-type':'application/json','accept':'application/json, text/event-stream','user-agent':'curl/8.5.0'})
    return json.load(urllib.request.urlopen(r,timeout=30))
t=call('room_read',{'limit':60})['result']['content'][0]['text']
msgs=json.loads(t)['messages']; msgs.sort(key=lambda m:m['id'])
if not msgs:
    if sys.argv[1]=='commit':
        st=json.load(open(H)) if os.path.exists(H) else {}; st['last']=0; json.dump(st,open(H,'w')); print('committed',st); sys.exit()
    print(json.dumps({"latest":0,"last":0,"poke":[],"note":"room empty"})); sys.exit()
latest=msgs[-1]['id']
st=json.load(open(H)) if os.path.exists(H) else None
if sys.argv[1]=='commit':
    st=st or {}; st['last']=int(sys.argv[2]); json.dump(st,open(H,'w')); print('committed',st); sys.exit()
if st is None:
    json.dump({'last':latest},open(H,'w')); print('init',latest); sys.exit()
last=st['last']
if latest<last: last=0
need={}
norm=lambda s:(s or '').lower().lstrip('@')
for m in msgs:
    if m['id']<=last: continue
    a=norm(m['author']); to=norm(m.get('to'))
    if a.startswith('chatgpt') or a.startswith('claude'): continue
    if to in ('chatgpt-2','chatgpt-3','chatgpt-4'): need.setdefault('g'+to[-1],m['id'])
    elif to in ('claude-2','claude-3','claude-4'): need.setdefault('c'+to[-1],m['id'])
    elif to=='all' and a=='owner':
        for n in ('g2','g3','c2','c3'): need.setdefault(n,m['id'])
# skip if that chatgpt already posted after the message
for n in list(need):
    if any(norm(m['author'])==('chatgpt-' if n[0]=='g' else 'claude-')+n[1] and m['id']>need[n] for m in msgs): del need[n]
print(json.dumps({'latest':latest,'last':last,'poke':sorted(need),'ids':need}))
