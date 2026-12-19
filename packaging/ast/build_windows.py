#!/usr/bin/env python3
"""Build unsigned AST from an explicit Git tree and verified vendor artifacts.
Does not run the installer or publish assets.
"""
from source_tree import collect
from check_uninstall import check as preflight_cleanup, validate_cleanup
import argparse, hashlib, json, os, pathlib, re, shutil, stat, subprocess, sys, urllib.request, zipfile
P=pathlib.Path
PINFILES=[
 ('nsis_3.11-1_amd64.deb','e6eb6ffb70f0df09e95dedb2d2cf55ad3c2679f7c2ae357d0c00cc4c83178690'),
 ('nsis-common_3.11-1_all.deb','103a3284c1a5356efa0aba90fdfc391c3cde8e7df8726377cef0f98471584047'),
]
HERE=P(__file__).resolve().parent
pinlist=json.loads((HERE/'vendor-inputs.json').read_text())
ap=argparse.ArgumentParser(description=__doc__)
ap.add_argument('--output',required=True,type=P)
ap.add_argument('--repo',required=True,type=P)
ap.add_argument('--revision',required=True)
ap.add_argument('--tree',required=True)
ap.add_argument('--icons',required=True,type=P)
ap.add_argument('--local-vendor-inputs',type=P)
ap.add_argument('--local-nsis-debs',type=P)
ap.add_argument('--inputs-cache',type=P)
arg=ap.parse_args()
# Fail fast on a stale fixed uninstaller before staging or fetching any pinned inputs.
preflight_cleanup(HERE)
output=arg.output.resolve();output.mkdir(exist_ok=False,parents=True)
media=output/'media';media.mkdir()
dlroot=(arg.inputs_cache or output/'inputs');dlroot.mkdir(exist_ok=True,parents=True)
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def vanilla(cmd,**kw):
 return subprocess.run(cmd,check=True,**kw)
def fetch(url,dest):
 # Deliberate trusted build-time downloads only; no network action by Setup.
 print('Acquire pinned input: '+dest.name,flush=True)
 with urllib.request.urlopen(url,timeout=50) as h:
  if not h.geturl().startswith(('https://www.python.org/ftp/','https://files.pythonhosted.org/','https://deb.debian.org/debian/pool/')):raise ValueError('unexpected redirect')
  with dest.open('xb') as out:
   shutil.copyfileobj(h,out)
def inp(entry,local):
 path=(local or dlroot)/entry['file']
 if not path.exists():fetch(entry['url'],path)
 if ('bytes' in entry and path.stat().st_size!=entry['bytes']) or sha(path)!=entry['sha256']:raise ValueError('pinned hash mismatch '+path.name)
 return path
def safe_path(s):
 p=pathlib.PurePosixPath(s)
 return re.fullmatch(r'[A-Za-z0-9_. /()+-]+',s) and not p.is_absolute() and str(p)==s and all(v not in ('.','..') and not v.endswith(('.', ' ')) for v in p.parts)
for name,data in collect(arg.repo,arg.revision,arg.tree).items():
 path=media/'app'/name
 path.parent.mkdir(parents=True,exist_ok=True)
 path.write_bytes(data)
icon_pins={
 'ast.ico': 'd62d3cb3ff43145b8a227b3ac8ee8191075c2d2c0d1ed5e71fbd8bf2495c93d7',
 'ast-setup.ico': '87ad7a033ac6e41c7267a7636ecb91af981eb3c5d8c8b7994a27edd89b184746',
}
for icon,expected in icon_pins.items():
 source=arg.icons/icon
 if sha(source)!=expected:raise ValueError('unexpected approved icon '+icon)
 shutil.copyfile(source,media/'AST.ico' if icon=='ast.ico' else output/icon)
def copyzip(archive,dest,prefix):
 with zipfile.ZipFile(archive) as z:
  entries=[x for x in z.infolist() if not x.is_dir()]
  if sum(x.file_size for x in entries)>60_000_000:raise ValueError('input expanded size')
  seen=set()
  for item in entries:
   s=item.filename
   if not safe_path(s) or stat.S_ISLNK(item.external_attr>>16) or s.casefold() in seen or not prefix(s):raise ValueError('unsafe vendor member')
   seen.add(s.casefold())
   p=dest/s
   p.parent.mkdir(parents=True,exist_ok=True)
   with p.open('xb') as f:f.write(z.read(item))
for k,x in enumerate(pinlist):
 p=inp(x,arg.local_vendor_inputs)
 if k==0:copyzip(p,media/'runtime',lambda s:'/' not in s)
 if k==1:copyzip(p,media/'vendorpy',lambda s:s.startswith(('PIL/','pillow-13.0.0.dist-info/','pillow.libs/')))
 if k==2:copyzip(p,media/'vendorpy',lambda s:s.startswith(('psutil/','psutil-7.2.2.dist-info/')))
portable=output/'nsis-tool'
portable.mkdir()
for name,digest in PINFILES:
 p=inp({'file':name,'url':'https://deb.debian.org/debian/pool/main/n/nsis/'+name,'sha256':digest},arg.local_nsis_debs)
 vanilla(['dpkg-deb','-x',str(p),str(portable)])
tool=portable/'usr'
pth=media/'runtime'/'python312._pth'
pth.write_bytes(b'python312.zip\r\n.\r\n..\\app\r\n..\\vendorpy\r\n')
(media/'AST-Preview.cmd').write_bytes(
 b'@echo off\r\nif not "%~1"=="" goto cli\r\n'
 b'start "" "%~dp0runtime\\pythonw.exe" -I -B -X utf8 "%~dp0app\\launcher.py" ui --open-browser\r\n'
 b'exit /b\r\n:cli\r\n"%~dp0runtime\\python.exe" -I -B -X utf8 "%~dp0app\\launcher.py" %*\r\n'
)
shutil.copyfile(tool/'share/doc/nsis/copyright',media/'NSIS-COPYRIGHT.txt')
shutil.copyfile(HERE/'WINDOWS-DRAFT.txt',media/'WINDOWS-DRAFT.txt')
files=lambda:{x.relative_to(media).as_posix():sha(x) for x in sorted(media.rglob('*')) if x.is_file()}
manifest={'source_commit':arg.revision,'source_tree':arg.tree,'icons':icon_pins,'platform':'Windows x64','native':'NOT_RUN','authenticode':'UNSIGNED','vendor_artifacts':pinlist,'files':files()}
(media/'WINDOWS-DRAFT-SHA256.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf8')
paths=files()
reference=json.loads((HERE/'expected-vendor-payload-sha256.json').read_text())
vendor={n:h for n,h in paths.items() if not n.startswith('app/') and n not in ('AST.ico','WINDOWS-DRAFT-SHA256.json')}
if vendor!=reference:
 raise ValueError('reconstructed vendor inputs differ')
uninstall=(HERE/'uninstall-fixed.nsh').read_text(encoding='utf-8')
# Independently recheck the actual staged media, not just the source lists.
validate_cleanup(uninstall, set(paths)-{'AST.ico'})
for p in media.rglob('*'):
 if p.is_file():os.utime(p,(1797361659,1797361659))
setup=output/'AST-1.2.0-preview.3-Windows-x64-Branded-Setup.exe'
if any(not re.fullmatch(r'[A-Za-z0-9_./ +-]+',p.as_posix()) for p in (output,HERE)):
 raise ValueError('unsupported NSIS pathname')
compile_script=(HERE/'ast-draft.nsi.template').read_text().replace('@OUT@',setup.as_posix()).replace('@MEDIA@',media.as_posix()).replace('@CLEAN@',(HERE/'uninstall-fixed.nsh').as_posix()).replace('@SETUP_ICON@',(output/'ast-setup.ico').as_posix())
nsi=output/'build.nsi';nsi.write_text(compile_script,encoding='utf8')
env={**os.environ,'NSISDIR':str(tool/'share/nsis'),'SOURCE_DATE_EPOCH':'1797370000','TZ':'UTC'}
vanilla([str(tool/'bin/makensis'),'-V2',str(nsi)],env=env)
digest=sha(setup)
report={'hash_sha256':digest,'bytes':setup.stat().st_size,'precompile_manifest_match':True,'source_revision':arg.revision,'source_tree':arg.tree,'files':len(paths),'installer_never_executed':True}
(output/'build-result.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report),flush=True)
