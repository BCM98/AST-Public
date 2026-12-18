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
def _asset_records():
    return within(HOME/'asset_registry/extra').glob('*.json')

def _asset_record(name):
    name=token(name)
    p=within(HOME/'asset_registry/extra'/(name+'.json'))
    if not p.is_file():
        return None
    a=read(p)
    require(type(a)==dict and a.get('id')==name and
            all(type(a.get(k))==str for k in ('path','format','category','checkpoint','sha256')) and
            type(a.get('bytes'))==int,'Bản đăng ký nguồn không hợp lệ '+name)
    return a

def assets():
    """List usable registry records, without touching their source files."""
    manifest={}
    for p in _asset_records():
        try:
            a=_asset_record(p.stem)
        except (OSError, ValueError, Blocked):
            # Keep unrelated records available. A lookup of this ID still fails closed.
            continue
        if a is not None:
            manifest[p.stem]=a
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
    with lock('asset-registration',wait=20):
        require(not any(p.stem.casefold()==name.casefold() for p in _asset_records()),'Nguồn đã ghim')
        a=dict(id=name,path=str(p),sha256=sha256,checkpoint=checkpoint,category=category,format=p.suffix.lower(),bytes=p.stat().st_size,origin='Checkpoint đăng ký ngoài',license=str(license)[:120])
        # Invalidate before publishing the record: even a crash cannot leave
        # a committed registration hidden behind an apparently current index.
        _index_marker().unlink(missing_ok=True)
        save(HOME/'asset_registry/extra'/(name+'.json'),a)
    return a
def exact_binding(label,p,digest_expected,category):
    actual=_asset_record(label)
    require(actual and actual['path']==str(p) and actual['sha256']==digest_expected
            and actual['category']==category,'Asset label does not match the selected file')
    current,pinned=source(label)
    require(current==p and pinned['sha256']==digest_expected,'Selected source integrity check failed')
    return pinned

def source(label):
    a=_asset_record(label)
    require(a,'Mã nguồn chưa đăng ký')
    p=checked_source(Path(a['path']))
    require(p.stat().st_size==a['bytes'] and digest(p)==a['sha256'],'Nguồn thay đổi sau checkpoint '+label)
    return p,a
def valid_symbol_query(value):
    return type(value)==str and re.fullmatch(r'[A-Za-z_]\w{0,55}',value) is not None

def parse(wf,options):
    require(type(options)==dict and set(options)<=({'assets','checkpoint','query'} if wf['module']=='symbols' else {'assets','checkpoint'}),'Tham số ngoài hợp đồng')
    ids=options.get('assets')
    require(type(ids)==list and 1<=len(ids)<=32 and all(type(n)==str for n in ids) and len(set(ids))==len(ids),'Cần 1–32 mã nguồn riêng')
    for k,lo,hi in [('count',1,4),('seed',0,2147483647)]:
        v=options.get(k,lo);require(type(v)==int and lo<=v<=hi,'Sai '+k)
    if 'ratio' in options:require(type(options['ratio']) in (float,int) and .35<=options['ratio']<=.95,'Tỷ lệ LOD sai')
    if 'checkpoint' in options:token(options['checkpoint'])
    if wf['module']=='symbols':require('query' in options,'Symbol search requires query')
    if 'query' in options:require(valid_symbol_query(options['query']),'Query chỉ gồm định danh')
    for n in ids:
        pin=_asset_record(n);require(pin and pin['format'] in wf['input_schema']['extensions'],'Nguồn hoặc định dạng không phù hợp '+n)
        if wf['module']=='variants':require(pin['category']=='vegetation','Biến thể chỉ cho thực vật tĩnh')
    return options
def _index_marker():
    return within(HOME/'knowledge/search-index-current-v1')

def _has_index(db):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='search'").fetchone() is not None

def _rebuild_index(db):
    db.execute('CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id,kind,info,tokenize="unicode61 remove_diacritics 2")')
    db.execute('DELETE FROM search')
    for kind in ['workflows','tools','modules','skills']:
        for n,v in read(ROOT/'registry'/(kind+'.json')).items():
            db.execute('INSERT INTO search VALUES(?,?,?)',(n,kind,v.get('goal') or v.get('description') or v.get('name') or n))
    for n,v in assets().items():
        db.execute('INSERT INTO search VALUES(?,?,?)',(n,'asset',v['category']+' '+v['checkpoint']))

def _index_current(db):
    # Existing workspaces have no marker, so their first search also repairs
    # registrations missed by older builds. Subsequent searches avoid a scan.
    return _index_marker().is_file() and _has_index(db)

def _publish_index(db):
    # Caller holds asset-registration. Publish the marker only after the
    # SQLite transaction commits, never for a partial rebuild.
    _index_marker().unlink(missing_ok=True)
    with db:
        db.execute('BEGIN IMMEDIATE')
        _rebuild_index(db)
    save(_index_marker(),1)

def lookup(q):
    terms=re.findall(r'[\w-]+',q)[:8]
    require(terms,'Thiếu từ khóa')
    with contextlib.closing(sqlite()) as db:
        if not _index_current(db):
            with lock('asset-registration',wait=20):
                if not _index_current(db):
                    _publish_index(db)
        found=db.execute('SELECT id,kind,substr(info,1,120) FROM search WHERE search MATCH ? ORDER BY rank LIMIT 12',(' AND '.join('"'+w+'"*' for w in terms),)).fetchall()
    return [dict(id=x,kind=y,info=z) for x,y,z in found]

def index():
    with lock('asset-registration',wait=20), contextlib.closing(sqlite()) as db:
        _publish_index(db)
