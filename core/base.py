import json, hashlib, sys, os, re, time, uuid, platform, shutil, subprocess, sqlite3, contextlib
from pathlib import Path
import psutil

ROOT=Path(__file__).resolve().parents[1]
HOME=Path(os.environ.get('AST_HOME', str(Path.home()/'AST-Workspace')))
if (not HOME.is_absolute() or HOME.resolve()!=HOME or HOME==Path.home()
    or HOME in ROOT.parents or HOME.is_relative_to(ROOT)):
    raise ValueError('AST_HOME must be a separate absolute, non-symlink data directory')
VERSION=(ROOT/'VERSION').read_text(encoding='utf8').strip()
GIB=1024**3
LIMIT=2*GIB
class Blocked(Exception): pass
def require(ok,msg):
    if not ok: raise Blocked(msg)
def read(p):return json.loads(Path(p).read_text(encoding='utf-8-sig'))
def encoded(obj):return json.dumps(obj,ensure_ascii=False,sort_keys=True,allow_nan=False,default=str).encode()
def key(obj):return hashlib.sha256(encoded(obj)).hexdigest()
def digest(p):
    with Path(p).open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def token(n):
    require(isinstance(n,str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,53}',n),'Mã không hợp lệ')
    require(not re.fullmatch(r'CON|AUX|NUL|PRN|COM[0-9]|LPT[0-9]',n,re.I),'Tên thiết bị')
    return n
def within(p,root=HOME):
    p=Path(os.path.abspath(p))
    root=Path(root)
    require(root.resolve()==root and (root==HOME or root.is_relative_to(HOME)),'Gốc không tin cậy')
    require(p.is_relative_to(root) and p.resolve().is_relative_to(root),'Đường dẫn ra ngoài vùng cho phép')
    for part in [p,*p.parents]:
        if part==root:break
        require(':' not in part.name and not part.is_symlink() and not part.is_junction(),'Cấm link, junction hoặc luồng phụ')
    if p.exists() and p.is_file():require(p.stat().st_nlink==1,'Cấm hard link')
    return p
def mkdir(p):
    p=within(p);p.mkdir(exist_ok=True,parents=True);return within(p)
def save(p,obj):
    p=within(p);mkdir(p.parent)
    temp=within(p.parent/('.'+uuid.uuid4().hex))
    with temp.open('xb') as f:
        f.write((json.dumps(obj,ensure_ascii=False,sort_keys=True,indent=2,default=str,allow_nan=False)+'\n').encode())
        f.flush();os.fsync(f.fileno())
    os.replace(temp,p)
def utc():return time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())
@contextlib.contextmanager
def lock(name,wait=0):
    p=within(mkdir(HOME/'locks')/(token(name)+'.lck'))
    with p.open('a+b') as f:
        if not f.tell():f.write(b'0');f.flush()
        f.seek(0);start=time.monotonic()
        while True:
            try:
                if os.name=='nt':
                    import msvcrt
                    msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
                else:
                    import fcntl
                    fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic()-start>=wait:raise Blocked('Khóa đang bận '+name)
                time.sleep(.06)
        yield
def sqlite():
    db=sqlite3.connect(within(mkdir(HOME/'knowledge')/'ast.sqlite'),timeout=20)
    db.execute('PRAGMA busy_timeout=20000')
    return db
def monitor(gpu=True):
    mem=psutil.virtual_memory();disk=psutil.disk_usage(str(HOME));io=psutil.disk_io_counters()
    procs={}
    for p in psutil.process_iter(['name','pid','memory_info']):
        n=(p.info.get('name') or '').lower().split('.')[0]
        if n in ('unity','node','blender','xce','agy','antigravity','codex'):
            procs.setdefault(n,[]).append([p.pid,getattr(p.info.get('memory_info'),'rss',0)//1048576])
    d=dict(time=utc(),cpu_pct=psutil.cpu_percent(.08),ram_free=mem.available,ram_total=mem.total,
        disk_free=disk.free,read_bytes=getattr(io,"read_bytes",None),write_bytes=getattr(io,"write_bytes",None),processes_pid_mb=procs,
        vram_used_mib=None,gpu_pct=None,commit_bytes=None,heavy_workers=1,cache_budget=LIMIT,ram_min_heavy=3*GIB)
    if os.name=='nt':
        import ctypes
        buf=(ctypes.c_ulonglong*16)()
        if ctypes.windll.psapi.GetPerformanceInfo(ctypes.byref(buf),ctypes.sizeof(buf)):
            d['commit_bytes']=buf[1]*buf[10]
    if gpu and shutil.which('nvidia-smi'):
        try:
            line=subprocess.check_output(['nvidia-smi','--query-gpu=name,memory.total,memory.used,utilization.gpu','--format=csv,noheader,nounits'],timeout=4,text=True,stderr=subprocess.DEVNULL).splitlines()[0]
            n,tot,used,pct=line.split(',')
            d.update(gpu=n,vram_total_mib=int(tot),vram_used_mib=int(used),gpu_pct=int(pct))
        except Exception:pass
    return d
def budget(s,heavy=False,gpu=False):
    require(s['disk_free']>GIB,'Ổ đĩa ít hơn 1 GiB trống')
    require(s['ram_free']>=(3 if heavy else 2)*GIB,'Thiếu RAM khả dụng')
    if heavy:
        require(s['cpu_pct']<93,'CPU đang bận')
        require(not any(m>800 for n in ['unity','blender'] for _,m in s['processes_pid_mb'].get(n,[])),'Có tác vụ sản xuất nặng đang chạy')
    if gpu:require(s['gpu_pct']!=None and s['gpu_pct']<60 and s['vram_total_mib']-s['vram_used_mib']>=768,'GPU chưa sẵn sàng')
def spawn(cmd,log,work,timeout=120,*,allowed=(0,)):
    """Chỉ dùng với tham số cố định do adapter tạo. Không chạy lệnh từ registry."""
    work=mkdir(work);log=within(log)
    env={k:v for k,v in os.environ.items() if k.upper() in ['PATH','PATHEXT','SYSTEMROOT','WINDIR','LOCALAPPDATA','APPDATA','USERPROFILE','COMSPEC','SYSTEMDRIVE','PROGRAMFILES','PROGRAMFILES(X86)','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','HOMEDRIVE','HOMEPATH']}
    env.update(TEMP=str(work),TMP=str(work),TMPDIR=str(work),HOME=str(work),PYTHONUTF8='1',OMP_NUM_THREADS='2')
    with log.open('xb') as stream:
        p=subprocess.Popen(cmd,cwd=work,env=env,stdin=subprocess.DEVNULL,stdout=stream,stderr=subprocess.STDOUT,shell=False,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        try:rc=p.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            p.kill();p.wait()
            raise Blocked('Quá hạn tiến trình AST '+str(p.pid))
    if rc not in allowed:raise RuntimeError('Tiến trình trả mã '+str(rc)+' • '+str(log))
    return p.pid
