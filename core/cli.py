import sys
import argparse
from .execute import *
def init_data():
    require(HOME.parent!=HOME,'A filesystem root is not a workspace')
    for d in ('inputs','asset_registry','config','workspaces'):
        mkdir(HOME/d)
    return {'state':'DONE','inputs':str(HOME/'inputs')}

def doctor():
    results={}
    for name,w in contracts().items():
        try:
            signature(w)
            results[name]='AVAILABLE'
        except Exception:
            results[name]='BLOCKED'
    return {'version':VERSION,'workflows':results,'agent_ready':{
        name:readiness(name) for name in contracts()},'external_agent_authorized':False}

def sample_inputs(name):
    name=workflow(name)['id']
    sample = {
        'WF-IMAGE': ('ASTDemoImage','sample.png','evidence'),
        'WF-GLB': ('ASTDemoGLB','sample.glb','mesh'),
        'WF-CHARACTER': ('ASTDemoRig','rig.glb','mesh'),
        'WF-ANIMATION': ('ASTDemoRig','rig.glb','mesh'),
        'WF-GAMEPLAY': ('ASTDemoSymbol','sample.cs','code'),
    }
    label,file,category=sample[name]
    b=ROOT/'samples'/file
    expected=read(ROOT/'samples/manifest.json')[b.name]
    require(digest(b)==expected,'Built-in sample integrity failed')
    p=within(HOME/'inputs'/b.name,HOME/'inputs')
    return label,p,b,expected,category

def sample_options(name,label):
    return {'assets':[label],**({'query':'Awake'} if name=='WF-GAMEPLAY' else {})}

def expected_sample_result(name, item):
    expected=read(ROOT/'samples/expected-self-tests.json')[name]
    result=read(within(HOME/item['dir']/'qa.json',HOME/'workspaces'))['result']
    return all(k in result and result[k]==v for k,v in expected.items())

def readiness(name):
    try:
        label,p,_,expected,category=sample_inputs(name)
        exact_binding(label,p,expected,category)
        rec=read(within(HOME/'config'/('test-'+name+'.json')))
        s,w=spec_of(find_job(rec['job']))
        require(w['id']==name and s['agent']=='ASTCheck' and s['input']==sample_options(name,label),'Wrong self-test job')
        proof=validate(rec['job'])
        manifest=read(within(proof['manifest'],find_job(rec['job'])))
        return (rec['signature']==key(signature(w)) and proof['verified']==1
                and manifest['items'][label]['input_hash']==expected
                and expected_sample_result(name,manifest['items'][label]))
    except Exception:return False

def self_test(name):
    wf=workflow(name)
    name=wf['id']
    init_data()
    label,p,b,expected,category=sample_inputs(name)
    with lock('built-in-sample',5):
        if not p.exists():
            with p.open('xb') as out:out.write(b.read_bytes())
        require(digest(p)==expected,'An existing fixture changed')
        if label not in assets():
            register_asset(label,p,'BuiltInV1',expected,category,'CC0-1.0 synthetic sample',internal=True)
        exact_binding(label,p,expected,category)
    job=reserve(name,sample_options(name,label),'ASTCheck')
    result=execute(job)
    if result['state'] in ('DONE','REVIEW_REQUIRED'):
        evidence=validate(job)
        manifest=read(within(evidence['manifest'],find_job(job)))
        require(manifest['items'][label]['input_hash']==expected,'Wrong self-test input proof')
        require(expected_sample_result(name,manifest['items'][label]),'Sample check output did not match the expected result')
        save(HOME/'config'/('test-'+name+'.json'),{'signature':key(signature(wf)),'job':job})
        result.update(verified=evidence['verified'],agent_ready=readiness(name),external_agent_authorized=False)
    return result

def status():
    counts=Counter();recent=[]
    for p in sorted((HOME/'workspaces').glob('*/*/state.json'),key=lambda a:a.stat().st_mtime,reverse=True):
        try:
            s=read(within(p));counts[s['state']]+=1
            if len(recent)<8:recent.append([s['job_id'],s['workflow'],s['state']])
        except Exception:counts['INVALID']+=1
    return dict(version=VERSION,counts=counts,recent=recent)
def read_job_input(path):
    p=within(path,HOME/'inputs')
    message='Cần job JSON dưới 64 KiB'
    require(p.suffix=='.json' and p.is_file(),message)
    # Apply the strict byte limit to the actual content before decoding.
    limit=64*1024
    with p.open('rb') as f:
        raw=f.read(limit)
    require(len(raw)<limit,message)
    return json.loads(raw.decode('utf-8-sig'))

def dispatch(a):
    cmd=a.command
    if cmd=='version':return {'AST':VERSION,'distribution':'independent source preview'}
    if cmd=='init':return init_data()
    if cmd=='self-test':return self_test(a.workflow)
    if cmd in ('tool-status','tool-link'):
        from .tool_provisioning import ToolProvisioner
        require(a.tool in ('node','rg'),'Only Node.js and Ripgrep can be linked in this preview')
        if cmd=='tool-status':return ToolProvisioner(HOME).status(a.tool)
        init_data()
        return ToolProvisioner(HOME).link(a.tool,a.source,confirmed=a.confirm_link)
    if cmd=='doctor':return doctor()
    if cmd=='toolbox':
        from .toolbox import Toolbox
        from .tool_provisioning import ToolProvisioner
        return Toolbox(ToolProvisioner(HOME)).summary()
    if cmd=='register':return register_asset(a.asset,a.source,a.checkpoint,a.sha256,a.category)
    if cmd=='status':return brief(spec_of(find_job(a.job))[0]) if a.job else status()
    if cmd=='search':return lookup(a.query or '')
    if cmd.startswith('list-'):
        kind=cmd[5:]
        data=assets() if kind=='assets' else read(ROOT/'registry'/(kind+'.json'))
        return {'count':len(data),'rows':[{'id':k,'status':v.get('status','PINNED')} for k,v in list(data.items())[a.offset:a.offset+a.limit]]}
    if cmd=='describe':
        for key,kind in [('tool','tools'),('skill','skills'),('module','modules'),('workflow','workflows')]:
            term=getattr(a,key)
            if term:
                data=read(ROOT/'registry'/(kind+'.json'))
                if kind=='workflows':term=workflow(term)['id']
                require(term in data,'Không tìm thấy '+term)
                return data[term]
        raise Blocked('Thiếu đối tượng')
    if cmd=='plan':
        wf=workflow(a.workflow) if a.workflow else None
        if not wf:
            candidates=lookup(a.query or '')
            wf=next((workflow(item['id']) for item in candidates if item['kind']=='workflows'),None)
            require(wf,'Không khớp workflow')
        require(a.input,'Plan requires a job file under the workspace inputs')
        opts=parse(wf,read_job_input(a.input))
        sig=signature(wf)
        wf['existing']={n:bool(cached(cache_key(sig,source(n)[1],opts))) for n in opts['assets']}
        wf['available_ram']=psutil.virtual_memory().available
        wf['recommendation']='Chạy cục bộ, không gọi AI. Chuyển người phụ trách nếu có ngoại lệ chưa xác định.'
        return wf
    if cmd in ('run','enqueue'):
        require(a.input and a.workflow,'Cần --workflow và --input')
        jid=reserve(a.workflow,read_job_input(a.input),a.agent)
        return execute(jid) if cmd=='run' else brief(spec_of(find_job(jid))[0])
    if cmd=='drain':
        results=[]
        for f in sorted((HOME/'workspaces'/token(a.agent)).glob('*/state.json')):
            s=read(within(f))
            if s['state']=='QUEUED' and s['version']==VERSION:
                try:results.append(execute(f.parent.name))
                except Blocked as ex:results.append({'job_id':f.parent.name,'state':'BLOCKED','why':str(ex)})
        return results
    if cmd=='resume':return execute(a.job)
    if cmd=='validate':return validate(a.job)
    if cmd=='cancel':
        d=find_job(a.job)
        with lock(a.job):
            s,_=spec_of(d);require(s['state'] in ('QUEUED','FAILED','BLOCKED'),'Chỉ hủy job chưa hoàn tất đang nghỉ')
            s['state']='CANCELLED';save(d/'state.json',s);return brief(s)
    if cmd=='resource-status':return monitor()
    if cmd=='cache-status':return cache_info()
    if cmd=='release':
        require(not a.create,'Source release creation is not a runtime command')
        return {'version':VERSION,'distribution':'source-preview','windows_native':'NOT_RUN'}
    if cmd=='index':
        index();return {'state':'DONE'}
    raise Blocked('Lệnh không hợp lệ')
def main():
    ap=argparse.ArgumentParser(description='AST • Công cụ sản xuất dùng chung',
        epilog='map3d-preview --help : build a local Three.js map editor bundle')
    ap.add_argument('command',choices='version init doctor self-test toolbox tool-status tool-link register status list-tools list-skills list-modules list-workflows list-assets search describe plan run enqueue drain cancel validate resume resource-status cache-status release index ui'.split())
    for arg in 'tool query job input skill module workflow asset source checkpoint sha256 category'.split():ap.add_argument('--'+arg)
    ap.add_argument('--agent',default='OTHER_AGENTS');ap.add_argument('--limit',type=int,choices=range(1,101),default=20)
    ap.add_argument('--offset',type=int,default=0);ap.add_argument('--create',action='store_true');ap.add_argument('--execute',action='store_true');ap.add_argument('--confirm-link',action='store_true')
    ap.add_argument('--open-browser', action=argparse.BooleanOptionalAction, default=False,
                    help='UI only: open the default local browser')
    a=ap.parse_args()
    if a.open_browser and a.command != 'ui':
        ap.error('--open-browser requires the ui command')
    try:
        if a.command == 'ui':
            from .ui import main as ui_main
            return ui_main(open_browser=a.open_browser)
        ans=dispatch(a)
        print(encoded(ans).decode())
        return 2 if any(isinstance(v,dict) and v.get('state') in ('FAILED','BLOCKED') for v in (ans if isinstance(ans,list) else [ans])) else 0
    except Exception as ex:
        if a.open_browser:
            raise
        if sys.stdout is not None:
            print(encoded({'state':'BLOCKED','error':str(ex)[:240],'id':key([type(ex).__name__,str(ex)])[:14]}).decode())
        return 2
