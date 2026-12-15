#!/usr/bin/env python3
"""Reconstruct AST draft from pinned public Git, verified vendor artifacts and portable Debian NSIS.
No installer execution; the calling Windows job still gates exact/equivalent output.
"""
import argparse, hashlib, json, os, pathlib, re, shutil, stat, subprocess, sys, urllib.request, zipfile
P=pathlib.Path
TREE='46685e646cd2739ae724f622e38e5ff08e5fd334'
SOURCE_RELEASE_COMMIT='d4403fd2f3ae1c99b37389c7df9fe8eb19fa3bbe'
PUBLIC_COMMIT='008f71741af2a3eef65682c8e258aed7acf151bd'
SOURCE_ZIP_SHA='8b6ed053435d61fcd8fa54eb173684b118d36c856075298df6aba5e0540e5ab7'
EXE_SHA='2015f29bf4adac391339e4f1abbbbea6f37cdb6a765c0d50e16f93e392e0bd1f'
PINFILES=[
 ('nsis_3.11-1_amd64.deb','e6eb6ffb70f0df09e95dedb2d2cf55ad3c2679f7c2ae357d0c00cc4c83178690'),
 ('nsis-common_3.11-1_all.deb','103a3284c1a5356efa0aba90fdfc391c3cde8e7df8726377cef0f98471584047'),
]
HERE=P(__file__).resolve().parent
pinlist=json.loads((HERE/'vendor-inputs.json').read_text())
ap=argparse.ArgumentParser(description=__doc__)
ap.add_argument('--output',required=True,type=P)
ap.add_argument('--git-source',type=P)
ap.add_argument('--local-vendor-inputs',type=P)
ap.add_argument('--local-nsis-debs',type=P)
ap.add_argument('--inputs-cache',type=P)
arg=ap.parse_args()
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
if arg.git_source:
 gitroot=arg.git_source.resolve()
 find=lambda *a:subprocess.check_output(['git','-C',str(gitroot),*a])
 commit=find('rev-parse','HEAD').decode().strip()
 if commit not in (PUBLIC_COMMIT,SOURCE_RELEASE_COMMIT):raise ValueError('unexpected source commit')
else:
 gitroot=output/'git-pinned'
 vanilla(['git','init','-q',str(gitroot)])
 find=lambda *a:subprocess.check_output(['git','-C',str(gitroot),*a])
 vanilla(['git','-C',str(gitroot),'fetch','--no-tags','--depth=1','https://github.com/BCM98/AST-Public.git',PUBLIC_COMMIT])
 commit=find('rev-parse','FETCH_HEAD').decode().strip()
 if commit!=PUBLIC_COMMIT: raise ValueError('unexpected remote source commit')
if find('rev-parse',commit+'^{tree}').decode().strip()!=TREE:raise ValueError('source tree differs')
def safe_path(s):
 p=pathlib.PurePosixPath(s)
 return re.fullmatch(r'[A-Za-z0-9_. /()+-]+',s) and not p.is_absolute() and str(p)==s and all(v not in ('.','..') and not v.endswith(('.', ' ')) for v in p.parts)
used=set()
for line in find('ls-tree','-r','-z',commit).split(b'\0'):
 if not line:continue
 h,b=line.split(b'\t');mode,kind,obj=h.split();name=b.decode()
 if kind!=b'blob' or mode not in (b'100644',b'100755') or not safe_path(name) or name.casefold() in used:raise ValueError('unsafe application member')
 used.add(name.casefold())
 path=media/'app'/name
 path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(find('cat-file','blob',obj.decode()))
if len(used)!=43:raise ValueError('wrong app file count')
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
(media/'AST-Preview.cmd').write_bytes(b'@echo off\r\n"%~dp0runtime\\python.exe" -I -B -X utf8 "%~dp0app\\launcher.py" %*\r\n')
shutil.copyfile(tool/'share/doc/nsis/copyright',media/'NSIS-COPYRIGHT.txt')
shutil.copyfile(HERE/'WINDOWS-DRAFT.txt',media/'WINDOWS-DRAFT.txt')
files=lambda:{x.relative_to(media).as_posix():sha(x) for x in sorted(media.rglob('*')) if x.is_file()}
manifest={'source_commit':SOURCE_RELEASE_COMMIT,'source_tree':TREE,'source_zip_sha256':SOURCE_ZIP_SHA,'platform':'Windows x64','native':'NOT_RUN','authenticode':'UNSIGNED','vendor_artifacts':pinlist,'files':files()}
(media/'WINDOWS-DRAFT-SHA256.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf8')
paths=files()
reference=json.loads((HERE/'expected-payload-sha256.json').read_text())
if paths!=reference:
 dif=sorted(k for k in set(paths)|set(reference) if paths.get(k)!=reference.get(k))
 raise ValueError('reconstructed input hashes differ: '+', '.join(dif[:8]))
for p in media.rglob('*'):
 if p.is_file():os.utime(p,(1797361659,1797361659))
setup=output/'AST-1.1-Windows-x64-Draft-Setup.exe'
compile_script=(HERE/'ast-draft.nsi.template').read_text().replace('@OUT@',setup.as_posix()).replace('@MEDIA@',media.as_posix()).replace('@CLEAN@',(HERE/'uninstall-fixed.nsh').as_posix())
nsi=output/'build.nsi';nsi.write_text(compile_script,encoding='utf8')
env={**os.environ,'NSISDIR':str(tool/'share/nsis'),'SOURCE_DATE_EPOCH':'1797370000','TZ':'UTC'}
vanilla([str(tool/'bin/makensis'),'-V2',str(nsi)],env=env)
digest=sha(setup)
report={'hash_sha256':digest,'bytes':setup.stat().st_size,'exact_reference_sha_match':digest==EXE_SHA,'precompile_manifest_match':True,'approved_tree':TREE,'files':len(paths),'installer_never_executed':True}
(output/'build-result.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report),flush=True)

