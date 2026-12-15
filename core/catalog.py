"""Nguồn ổn định và đồ thị thực thi cho các bước đã đăng ký."""
from .base import *
WORK={
'WF-IMAGE':('04','Kiểm tra ảnh, pixel, độ trong suốt và nội dung trùng','pixels','python',['.png','.jpg','.jpeg']),
'WF-CHARACTER':('01','Kiểm tra skin và chỉ số khớp trong GLB','rig','node',['.glb']),
'WF-ANIMATION':('03','Kiểm tra clip GLB có dịch chuyển xương','clip','node',['.glb']),
'WF-GAMEPLAY':('06','Tra cứu định danh C# trong tệp đã chọn','symbols','rg',['.cs']),
'WF-GLB':('10','Kiểm tra cấu trúc GLB, số tam giác, vật liệu, UV và tài nguyên nhúng','glb','node',['.glb']),
}
def contracts():
    result={}
    for name,(num,title,mode,tool,ext) in WORK.items():
        steps=[{'id':'pin','needs':[]},{'id':mode,'needs':['pin']},{'id':'validate','needs':[mode]},{'id':'manifest','needs':['validate']}]
        deps=[tool]+(['three'] if tool=='node' or mode in ('variants','lod') else [])+(['node'] if mode in ('variants','lod') else [])+(['Pillow'] if mode=='pixels' else [])
        result[name]=dict(id=name,alias='WF'+num,version=VERSION,goal=title,module=mode,skill='ast-'+mode,tool=tool,dependencies=deps,steps=steps,parallel='Mỗi đầu vào là nhánh độc lập, tổng hợp sau khi mọi nhánh hoàn tất',
             input_schema={'assets':'1..32 approved asset IDs','extensions':ext,'checkpoint':'optional checkpoint label'},output_schema={'items':'mã, khóa, báo cáo QA và mã băm từng tệp','state':'DONE hoặc REVIEW_REQUIRED'},
             condition='Đúng hash, dependency và ngân sách',skip='Cache có QA và SHA-256 hợp lệ',cache='Nguồn, phiên bản mã, recipe, tham số, seed, phụ thuộc và môi trường',budget='CPU nặng, 1 worker' if tool=='blender' else 'CPU nhẹ',timeout_s=120,checkpoint='state.json sau mỗi nhánh',qa='Xác thực định dạng, dữ liệu và SHA-256',recovery='resume theo job, không tự thử lại lỗi chưa biết',acceptance='Phạm vi kỹ thuật nêu trong mục tiêu, không tự nghiệm thu mỹ thuật',status='NOT_TESTED')
    return result
def workflow(name):
    for k,v in contracts().items():
        if name in (v['alias'],k):return v
    raise Blocked('Workflow chưa đăng ký')
def assets():
    manifest={}
    for p in (HOME/'asset_registry/extra').glob('*.json'):
        extra=read(within(p));name=token(p.stem)
        require(name not in manifest and extra['id']==name,'Mã nguồn trùng')
        checked_source(Path(extra['path']))
        manifest[name]=extra
    return manifest
def checked_source(path):
    path=within(path,HOME/'inputs')
    require(path.is_file() and path.suffix.lower() in ('.glb','.jpg','.png','.jpeg','.cs'),'Unsupported source')
    require(0<path.stat().st_size<=40*1024**2,'Source exceeds size limit')
    return path
def register_asset(name,source_path,checkpoint,sha256,category,license='user-provided; not verified',*,internal=False):
    token(name);token(checkpoint)
    require(internal or not name.casefold().startswith(('astdemo','upload')),'Reserved internal asset label')
    p=checked_source(Path(source_path))
    require(sha256==digest(p),'Mã băm đăng ký không đúng')
    require(category in ('character','vegetation','mesh','evidence','code','error'),'Nhóm nguồn không hợp lệ')
    with lock('asset-registration'):
        require(name.lower() not in {k.lower() for k in assets()},'Nguồn đã ghim')
        a=dict(id=name,path=str(p),sha256=sha256,checkpoint=checkpoint,category=category,format=p.suffix.lower(),bytes=p.stat().st_size,origin='Checkpoint đăng ký ngoài',license=str(license)[:120])
        save(HOME/'asset_registry/extra'/(name+'.json'),a)
    return a
def exact_binding(label,p,digest_expected,category):
    actual=assets().get(label)
    require(actual and actual['path']==str(p) and actual['sha256']==digest_expected
            and actual['category']==category,'Asset label does not match the selected file')
    current,pinned=source(label)
    require(current==p and pinned['sha256']==digest_expected,'Selected source integrity check failed')
    return pinned

def source(label):
    token(label);a=assets().get(label)
    require(a,'Mã nguồn chưa đăng ký')
    p=checked_source(Path(a['path']))
    require(p.stat().st_size==a['bytes'] and digest(p)==a['sha256'],'Nguồn thay đổi sau checkpoint '+label)
    return p,a
def parse(wf,options):
    require(type(options)==dict and set(options)<=({'assets','checkpoint','query'} if wf['module']=='symbols' else {'assets','checkpoint'}),'Tham số ngoài hợp đồng')
    ids=options.get('assets')
    require(type(ids)==list and 1<=len(ids)<=32 and all(type(n)==str for n in ids) and len(set(ids))==len(ids),'Cần 1–32 mã nguồn riêng')
    for k,lo,hi in [('count',1,4),('seed',0,2147483647)]:
        v=options.get(k,lo);require(type(v)==int and lo<=v<=hi,'Sai '+k)
    if 'ratio' in options:require(type(options['ratio']) in (float,int) and .35<=options['ratio']<=.95,'Tỷ lệ LOD sai')
    if 'checkpoint' in options:token(options['checkpoint'])
    if wf['module']=='symbols':require('query' in options,'Symbol search requires query')
    if 'query' in options:require(type(options['query'])==str and re.fullmatch(r'[A-Za-z_]\w{1,55}',options['query']),'Query chỉ gồm định danh')
    for n in ids:
        pin=assets().get(token(n));require(pin and pin['format'] in wf['input_schema']['extensions'],'Nguồn hoặc định dạng không phù hợp '+n)
        if wf['module']=='variants':require(pin['category']=='vegetation','Biến thể chỉ cho thực vật tĩnh')
    return options
def lookup(q):
    terms=re.findall(r'[\w-]+',q)[:8]
    require(terms,'Thiếu từ khóa')
    with sqlite() as db:
        found=db.execute('SELECT id,kind,substr(info,1,120) FROM search WHERE search MATCH ? ORDER BY rank LIMIT 12',(' AND '.join('"'+w+'"*' for w in terms),)).fetchall()
    return [dict(id=x,kind=y,info=z) for x,y,z in found]
def index():
    with sqlite() as db:
        db.execute('CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id,kind,info,tokenize="unicode61 remove_diacritics 2")')
        db.execute('DELETE FROM search')
        for kind in ['workflows','tools','modules','skills']:
            for n,v in read(ROOT/'registry'/(kind+'.json')).items():
                db.execute('INSERT INTO search VALUES(?,?,?)',(n,kind,v.get('goal') or v.get('description') or v.get('name') or n))
        for n,v in assets().items():db.execute('INSERT INTO search VALUES(?,?,?)',(n,'asset',v['category']+' '+v['checkpoint']))
