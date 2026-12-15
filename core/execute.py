"""Bộ thực thi cố định. Không eval, không đọc lệnh shell từ JSON."""
from .catalog import *
from importlib.metadata import version
import traceback,struct
from collections import Counter
from PIL import Image
def tool_info(n):
    if n=='python':
        path=Path(sys.executable).resolve()
        require(sys.version_info[:2]==(3,12),'Python 3.12 required')
        return dict(path=str(path),sha256=digest(path),version=sys.version.split()[0])
    require(n in ('node','rg'),'Unsupported tool')
    from .tool_provisioning import ToolProvisioner
    info=ToolProvisioner(HOME).status(n)
    require(info['state']=='READY',n+' unavailable; check or link in AST: '+info['reason'])
    return info
def binary(n):return tool_info(n)['path']
def three_root():
    root=os.environ.get('AST_THREE_ROOT', str(ROOT/'vendor/three'))
    package=Path(root)
    require(package.is_absolute() and package.resolve()==package and package.is_dir(),'Invalid Three.js folder')
    for n,h in read(ROOT/'registry/three.lock.json').items():
        p=package/n
        require(p.resolve()==p and p.is_file() and digest(p)==h,'Three.js integrity mismatch: '+n)
    return package
def signature(wf):
    code=['core/base.py','core/catalog.py','core/execute.py']
    if wf['tool'] in ('node','rg'):code.append('core/tool_provisioning.py')
    if 'node' in wf['dependencies']:code+=['adapters/nodejs/review.mjs','registry/three.lock.json']
    if 'blender' in wf['dependencies']:code.append('adapters/blender/produce.py')
    if wf['module']=='errors':code.append('knowledge/solutions.json')
    if wf['module']=='routes':code.append('adapters/unity/check.py')
    deps={'python':sys.version,'platform':platform.platform(),'psutil':psutil.__version__}
    for n in wf['dependencies']:
        if n=='three': deps[n]=read(three_root()/'package.json')['version']
        elif n=='Pillow':deps[n]=version(n)
        else:deps[n]=tool_info(n)['sha256']
    return dict(ast=VERSION,workflow=wf['id'],recipe=wf['version'],dependencies=deps,modules={f:digest(ROOT/f) for f in code})
def cache_key(sig,pin,opts):
    return key([sig,pin['sha256'],pin['checkpoint'],pin['format'],pin['category'],{k:v for k,v in opts.items() if k!='assets'}])
def pixels(p):
    with Image.open(p) as im:
        require(im.format in ['JPEG','PNG'] and im.width*im.height<40_000_000,'Định dạng hoặc kích thước ảnh')
        im.load();rgba=im.convert('RGBA')
        box=rgba.getbbox()
        require(box and any(x!=y for x,y in rgba.getextrema()),'Ảnh trống hoặc đồng màu')
        return dict(size=im.size,mode=im.mode,rgba_sha256=hashlib.sha256(rgba.tobytes()).hexdigest(),range=rgba.getextrema(),bbox=box)
def node_check(path,mode,out,log,temp):
    spawn([binary('node'),'--max-old-space-size=384',str(ROOT/'adapters/nodejs/review.mjs'),str(path),str(three_root()),mode,str(out)],log,temp,60)
    info=read(out);require(info['triangles']>0 and info['meshes']>0,'Thiếu mesh GLB')
    return info
def symbols(p,query,log,temp):
    require(p.stat().st_size<=2*1024**2,'C# text exceeds 2 MiB')
    p.read_text(encoding='utf-8-sig')  # No binary or alternate encoding mode.
    # Fixed literal word, one registered file. No regex, recursive discovery, or config file.
    spawn([binary('rg'),'--no-config','--no-heading','--color','never',
                  '--line-number','--only-matching','--fixed-strings','--word-regexp',
                  '--max-count','500','--text','--',query,str(p)],log,temp,25,allowed=(0,1))
    rows = log.read_text(encoding='utf-8').splitlines()
    require(all(re.fullmatch(r'[0-9]+:'+re.escape(query),line) for line in rows),'Invalid symbol result')
    return dict(query=query, lines=sorted({int(line.partition(':')[0]) for line in rows}),
                match_rows=len(rows), truncated= len(rows)>=500, scope='Literal text, not C# parsing or compilation')
def action(wf,p,opts,out,logs,temp):
    mode=wf['module']
    if mode=='pixels':data=pixels(p)
    elif mode in ('glb','rig','clip'):data=node_check(p,mode,out/'review.json',logs/'node.log',temp)
    elif mode=='symbols':data=symbols(p,opts['query'],logs/'rg.log',temp)
    else: raise Blocked('Bước chưa đăng ký')
    summary={'mode':mode,'technical_status':'VERIFIED','art_status':'REVIEW_REQUIRED' if mode in ('glb','pixels','rig','clip') else 'NOT_TESTED','result':data}
    save(out/'qa.json',summary)
def receipt(out):
    require((out/'qa.json').is_file(),'Thiếu QA')
    require(all(p.is_file() and p.stat().st_size>0 for p in out.iterdir()),'Tệp đầu ra lỗi')
    return {p.name:digest(within(p,out)) for p in out.iterdir()}
def verify(ref,expected):
    try:
        if not re.fullmatch('[a-f0-9]{64}',expected) or ref['cache_key']!=expected or ref['technical_status']!='VERIFIED':return False
        out=within(HOME/ref['dir'],HOME/'workspaces')
        if not out.is_dir() or not out.name=='output':return False
        if receipt(out)!=ref['files']:return False
        qa=read(out/'qa.json')
        return qa['technical_status']=='VERIFIED' and qa['result'] and qa['mode']==ref['module']
    except Exception:return False
def cache_path(k):return within(HOME/'cache'/k[:2]/(k+'.json'))
def cached(k):
    try:
        record=read(cache_path(k))
        if record['seal']==key(record['receipt']) and verify(record['receipt'],k):return record['receipt']
    except Exception:pass
def cache_info():
    total=0;valid=0;bad=0
    for p in (HOME/'cache').glob('*/*.json'):
        try:
            rec=read(within(p))['receipt']
            total+=rec['bytes'];valid+=1
        except Exception:bad+=1
    return dict(entries=valid,unreadable=bad,referenced_bytes=total,budget_bytes=LIMIT,policy='Chỉ tham chiếu đầu ra đã kiểm tra, xác minh lại khi dùng')
def publish(ref):
    with lock('publish',10):
        if cache_info()['referenced_bytes']+ref['bytes']<=LIMIT:
            save(cache_path(ref['cache_key']),dict(receipt=ref,seal=key(ref)))
def find_job(jid):
    require(re.fullmatch('J[0-9a-f]{14}',jid or ''),'Mã job không hợp lệ')
    found=list((HOME/'workspaces').glob('*/'+jid+'/state.json'))
    require(len(found)==1,'Không tìm thấy job')
    return within(found[0]).parent
def reserve(name,opts,agent):
    wf=workflow(name);opts=parse(wf,opts);agent=token(agent)
    job='J'+uuid.uuid4().hex[:14]
    folder=mkdir(HOME/'workspaces'/agent/job)
    for n in ('input','outputs','logs','temp'):mkdir(folder/n)
    spec={'workflow':wf['id'],'input':opts,'version':VERSION,'agent':agent,'job_id':job}
    save(folder/'input/spec.json',spec)
    save(folder/'state.json',dict(**spec,state='QUEUED',started=utc(),seal=key(spec),pid=None,items={},attempts=0,cache_hits=0,skipped=0,errors=[],budget=wf['budget']))
    return job
def spec_of(folder):
    state=read(within(folder/'state.json'));spec=read(within(folder/'input/spec.json'))
    require(key(spec)==state['seal'] and all(state[k]==v for k,v in spec.items()),'Checkpoint bị đổi')
    require(spec['job_id']==folder.name and spec['agent']==folder.parent.name and spec['version']==VERSION,'Sai job, agent hoặc phiên bản')
    wf=workflow(state['workflow']);parse(wf,state['input'])
    return state,wf
def validate(jid):
    folder=find_job(jid);s,w=spec_of(folder);sig=signature(w)
    require(s['state'] in ('DONE','REVIEW_REQUIRED'),'Job chưa hoàn tất')
    report=within(folder/s['manifest'],folder)
    require(s['manifest_sha256']==digest(report),'Manifest đã thay đổi')
    m=read(report);require(m['items']==s['items'] and m['job_id']==jid,'Manifest không khớp')
    for name in s['input']['assets']:
        p,a=source(name);ref=s['items'].get(name)
        require(verify(ref,cache_key(sig,a,s['input'])),'Kiểm tra đầu ra thất bại '+name)
    return dict(job_id=jid,verified=len(s['items']),state=s['state'],manifest=str(report))
def brief(s):
    return dict(job_id=s['job_id'],state=s['state'],total=len(s['input']['assets']),success=len(s['items']),error_count=len(s['errors']),cache_hits=s['cache_hits'],telemetry=s.get('telemetry',{}),resumed=s['skipped'],last_error=s['errors'][-1:] or None,evidence=str(find_job(s['job_id'])/s.get('manifest','state.json')))
def execute(jid,stop_after=None):
    folder=find_job(jid)
    with lock(jid):
        s,w=spec_of(folder)
        if s['state']=='CANCELLED':raise Blocked('Job đã hủy')
        if s['state'] in ('DONE','REVIEW_REQUIRED'):
            try: validate(jid);return brief(s)
            except Exception: pass
        require(s.get('failures',0)<3,'Đã đạt giới hạn ba lần lỗi')
        s.update(state='RUNNING',pid=os.getpid(),attempts=s['attempts']+1,errors=[],skipped=0,cache_hits=0)
        checkpoint=lambda:save(folder/'state.json',s)
        checkpoint();current=None;started=time.perf_counter()
        try:
            sig=signature(w);opts=s['input'];heavy=w['tool']=='blender'
            for idx,current in enumerate(opts['assets']):
                p,a=source(current);k=cache_key(sig,a,opts)
                if verify(s['items'].get(current),k):
                    s['skipped']+=1;continue
                s['items'].pop(current,None);checkpoint()
                with lock(k[:48],12):
                    ref=cached(k)
                    if ref:s['cache_hits']+=1
                    else:
                        with lock('heavy') if heavy else contextlib.nullcontext():
                            # Đầu vào nhẹ chỉ phụ thuộc RAM và đĩa, không cần liệt kê toàn máy.
                            resources=monitor(False) if heavy else dict(ram_free=psutil.virtual_memory().available,disk_free=psutil.disk_usage(str(HOME)).free)
                            budget(resources,heavy)
                            tag=current+'_'+uuid.uuid4().hex[:8]
                            logs=mkdir(folder/'logs'/tag)
                            out=mkdir(folder/'outputs'/tag/'output')
                            temp=mkdir(folder/'temp'/tag)
                            action(w,p,opts,out,logs,temp)
                            require(digest(p)==a['sha256'],'Nguồn thay đổi trong lúc chạy')
                            files=receipt(out)
                            ref=dict(cache_key=k,source_job=jid,dir=str(out.relative_to(HOME)),files=files,bytes=sum(f.stat().st_size for f in out.iterdir()),
                                module=w['module'],tool_id=w['tool'],tool_version=tool_info(w['tool'])['version'],source_checkpoint=a['checkpoint'],input_hash=a['sha256'],output_hash=key(files),
                                technical_status='VERIFIED',art_status=read(out/'qa.json')['art_status'])
                            require(verify(ref,k),'Đầu ra không hợp lệ');publish(ref)
                    s['items'][current]=ref;checkpoint()
                    if stop_after==idx+1 and len(opts['assets'])>idx+1:
                        s['state']='QUEUED';checkpoint();return brief(s)
            state='REVIEW_REQUIRED' if any(v['art_status']=='REVIEW_REQUIRED' for v in s['items'].values()) else 'DONE'
            manifest=folder/('manifest-'+str(s['attempts'])+'.json')
            save(manifest,dict(schema_version='1.0',job_id=jid,agent=s['agent'],workflow_id=w['id'],signature=sig,items=s['items'],
                 sources=[assets()[name] for name in opts['assets']],mapping={'coordinate_system':'glTF Y-up' if w['module'] in ('glb','rig','clip') else None,'materials':'Counts and names; no appearance test','textures':'Embedded texture count only','read_only':True,'rig_certified':False,'LOD':None},state=state))
            s.update(state=state,manifest=manifest.name,manifest_sha256=digest(manifest),finished=utc())
        except Exception as ex:
            msg=str(ex);log=folder/'logs'/('error-'+str(s['attempts'])+'.txt')
            within(log).write_text(traceback.format_exc(),encoding='utf8')
            s.update(state='BLOCKED' if isinstance(ex,Blocked) else 'FAILED')
            if s['state']=='FAILED':s['failures']=s.get('failures',0)+1
            s['errors'].append(dict(id=key([type(ex).__name__,re.sub(r'\b[0-9a-f]{8,}\b','?',msg)])[:16],asset=current,reason=msg[:240],log=str(log),next='Kiểm tra điều kiện và resume đúng job'))
            s.pop('manifest',None)
        finally:
            s['pid']=None
            s['telemetry']={'ai_calls':0,'ai_seconds':0,'provider_quota':'NOT_MEASURABLE','provider_tokens':'NOT_MEASURABLE','seconds':time.perf_counter()-started,'retries':s['attempts']-1,'external_process_logs':len(list((folder/'logs').glob('*/*.log')))}
            checkpoint()
        return brief(s)
