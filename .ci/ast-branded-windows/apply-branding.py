#!/usr/bin/env python3
"""Rebuild from locked base media and the approved SVGs, with no binary asset upload. Fails on a single differing byte."""
from __future__ import annotations
import argparse,hashlib,io,json,os,re,shutil,struct,subprocess
from pathlib import Path
from xml.etree import ElementTree as ET
from PIL import Image

RECIPE=Path(__file__).resolve().parent
SVG = "http://www.w3.org/2000/svg"
ET.register_namespace("", SVG)
FORM = "{"+SVG+"}"
TAGS = frozenset("svg g path rect circle ellipse line polygon polyline defs linearGradient radialGradient stop clipPath mask title desc".split())
ALLOWED = frozenset("viewBox width height preserveAspectRatio id d x y rx ry x1 y1 x2 y2 cx cy r fx fy fr points fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset clip-path clip-rule mask maskUnits maskContentUnits opacity transform gradientUnits gradientTransform spreadMethod offset stop-color stop-opacity vector-effect".split())
OLD_WIN = "9872c3a568f6801ee098bf32162e0fb6446a32c68b7ae2f777b15d2d023503ba"

def sha(obj: bytes | Path) -> str:
    return hashlib.sha256(obj if isinstance(obj, bytes) else obj.read_bytes()).hexdigest()

def replace(text: str, old: str, new: str) -> str:
    assert text.count(old)==1,old
    return text.replace(old,new,1)

def glyph(path: Path, size: int) -> str:
    raw = path.read_bytes()
    assert len(raw) <= 100_000 and not re.search(rb"<!DOCTYPE|<!ENTITY",raw,re.I)
    node=ET.fromstring(raw)
    assert node.tag==FORM+"svg" and "viewBox" in node.attrib and len(list(node))>0
    for n in node.iter():
        assert n.tag.startswith(FORM) and n.tag.removeprefix(FORM) in TAGS,n.tag
        for a,v in n.attrib.items():
            assert a in ALLOWED,a
            if re.search("url\\s*\\(",v,re.I):
                assert re.fullmatch(r"url\(#[-\w]+\)",v),(a,v)
            assert not re.search(r"javascript:|https?://|@",v,re.I),(a,v)
    node.set("width",str(size))
    node.set("height",str(size))
    node.set("aria-hidden","true")
    node.set("focusable","false")
    return ET.tostring(node,encoding="unicode").replace("\n","").replace("\r","")

PINS={'ast.svg': '983cf4f1e459d5f754349da7443efffa70152d97dd2ec0d0e44086bee1a7abb8', 'ast-setup.svg': '8f62fa196d5ce6623e8d97e59c8f08c0fda8b51101b8a580850e3b7cbb837981', 'app_icon': 'd62d3cb3ff43145b8a227b3ac8ee8191075c2d2c0d1ed5e71fbd8bf2495c93d7', 'setup_icon': '87ad7a033ac6e41c7267a7636ecb91af981eb3c5d8c8b7994a27edd89b184746', 'index.html': '8844a9efce86d24cc3e6fb12dfea890753f9c75df8cea81f818b50e2629bbcde', 'style.css': '62ead84a6ad6a7eca2555a44a66840395dc228412db504807e36cffbf397a545'}

def png(svg,n):
 dst=svg.parent/('tmp-'+svg.stem+'-'+str(n)+'.png')
 if not dst.exists():
  subprocess.run(['/usr/bin/inkscape',str(svg),'--export-type=png','--export-width='+str(n),'--export-height='+str(n),'--export-filename='+str(dst)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 return dst.read_bytes()
def ico(svg,path):
 sizes=[16,20,24,32,40,48,64,128,256];entries=[];body=b''; off=6+16*len(sizes)
 for n in sizes:
  p=png(svg,n)
  if n<256:
   im=Image.open(io.BytesIO(p)).convert('RGBA')
   pix=im.tobytes('raw','BGRA',0,-1)
   mask=b'\x00'*(((n+31)//32)*4*n)
   p=struct.pack('<IIIHHIIIIII',40,n,n*2,1,32,0,len(pix),0,0,0,0)+pix+mask
  entries.append(struct.pack('<BBBBHHII',n%256,n%256,0,0,1,32,len(p),off));body+=p;off+=len(p)
 path.write_bytes(struct.pack('<HHH',0,1,len(sizes))+b''.join(entries)+body)
def visual(b: Path, dest: Path, ast: Path):
    out=dest/'ast-visual';out.mkdir(exist_ok=True)
    html=(b/'index.html').read_text()
    assert sha(b/'index.html')=='605d77834af5f6306cdfacbcd42a158818dc8d87d3d0770dacaf6c9558dc5716'
    html=replace(html,'<header><div><h1 data-t="app.title">AST Public</h1>', '<header><div><div class="brand-title">'+glyph(ast,44)+'<h1 data-t="app.title">AST Public</h1></div>')
    (out/'index.html').write_text(html)
    css=b/'style.css'
    assert sha(css)=='8d32467a92863eb8f5b098b04b932473d19a372ff0823d0ff373ed4f572b5a60'
    (out/'style.css').write_text(css.read_text().rstrip('\n')+'\n.brand-title{display:flex;align-items:center;gap:.65rem}.brand-title svg{flex:none}\n')
    assert sha(out/'index.html')==PINS['index.html'] and sha(out/'style.css')==PINS['style.css']

def sha_tree(root):
    return {p.relative_to(root).as_posix():sha(p) for p in root.rglob('*') if p.is_file()}

def ast_win(base: Path, dest: Path, app_icon: Path, setup_icon: Path):
    out=dest/'ast-win'
    out.mkdir()
    oldsetup=next(base.glob('*.exe'))
    assert sha(oldsetup)==OLD_WIN
    media=out/'media'
    shutil.copytree(base/'media',media)
    ref=json.loads((RECIPE/'expected-payload-sha256.json').read_bytes())
    assert sha_tree(media)==ref
    for n in ('index.html','style.css'):
        shutil.copyfile(dest/'ast-visual'/n,media/'app/ui'/n)
    icon=media/'AST.ico'
    shutil.copyfile(app_icon,icon)
    mfile=media/'WINDOWS-DRAFT-SHA256.json'
    m=json.loads(mfile.read_bytes())
    m['branding']={'base_setup_sha256':OLD_WIN, 'app_icon_sha256':sha(icon),'setup_icon_sha256':sha(setup_icon),'native_after_branding':'NOT_RUN','scope':'Inline logo, installer/uninstaller and installed app icons only'}
    m['files']={n:h for n,h in sorted(sha_tree(media).items()) if n!=mfile.name}
    mfile.write_text(json.dumps(m,indent=2)+'\n')
    changed={n for n,h in sha_tree(media).items() if ref.get(n)!=h}
    assert changed=={'AST.ico','app/ui/index.html','app/ui/style.css','WINDOWS-DRAFT-SHA256.json'},changed
    for p in media.rglob('*'):
        if p.is_file(): os.utime(p,(1797361659,1797361659))
    setup=out/'AST-1.2.0-preview.2-Windows-x64-Branded-Setup.exe'
    nsi=out/'build.nsi'
    clean=RECIPE/'uninstall-fixed.nsh'
    text=(RECIPE/'ast-draft.nsi.template').read_text().replace('@OUT@',setup.as_posix()).replace('@MEDIA@',media.as_posix()).replace('@CLEAN@',clean.as_posix())
    text=replace(text,'!insertmacro MUI_PAGE_WELCOME',f'!define MUI_ICON "{setup_icon}"\n!define MUI_UNICON "{icon}"\n!insertmacro MUI_PAGE_WELCOME')
    text=replace(text,'  CreateShortCut "$SMPROGRAMS\\AST 1.2 Preview.lnk" "$INSTDIR\\AST-Preview.cmd" "ui"','  CreateShortCut "$SMPROGRAMS\\AST 1.2 Preview.lnk" "$INSTDIR\\AST-Preview.cmd" "ui" "$INSTDIR\\AST.ico" 0\n  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ASTPreview12" "DisplayIcon" \'"$INSTDIR\\AST.ico"\'')
    text=replace(text,'  Delete "$SMPROGRAMS\\AST 1.2 Preview.lnk"','  Delete "$SMPROGRAMS\\AST 1.2 Preview.lnk"\n  Delete "$INSTDIR\\AST.ico"')
    nsi.write_text(text)
    nsis=base/'nsis-tool/usr'
    subprocess.run([str(nsis/'bin/makensis'),'-V2',str(nsi)],env={**os.environ,'NSISDIR':str(nsis/'share/nsis'),'SOURCE_DATE_EPOCH':'1797370000','TZ':'UTC'},check=True)
    return setup

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--base',type=Path,required=True,help='Base build directory from the pinned rebuild-pinned.py')
    ap.add_argument('--out',type=Path,required=True,help='Fresh build root')
    args = ap.parse_args()
    src=args.base.resolve()
    dest=args.out.resolve()
    dest.mkdir(exist_ok=False)
    icons=dest/'icons'
    icons.mkdir()
    asset_dir=RECIPE/'branding'
    artwork=('ast.svg','ast-setup.svg')
    for asset in artwork:
        svg=asset_dir/asset
        assert sha(svg)==PINS[asset]
        shutil.copyfile(svg,icons/asset)
    app_icon=icons/'ast.ico'
    setup_icon=icons/'ast-setup.ico'
    ico(icons/'ast.svg',app_icon)
    ico(icons/'ast-setup.svg',setup_icon)
    assert sha(app_icon)==PINS['app_icon'],'app icon is not byte-identical'
    assert sha(setup_icon)==PINS['setup_icon'],'setup icon is not byte-identical'
    visual(src/'media/app/ui',dest,icons/'ast.svg')
    setup=ast_win(src,dest,app_icon,setup_icon)
    expected='1397a023e7a390592584fbb2f08a9ca3756f07a5a55ad0f17f8f6e45e537cb1a'
    print(json.dumps({'source':'116602931e6e0e04e11085ebcb608da0a4b39e9a','source_tree':'8e0f28af41682d37f576591e4269d2464e1cb953',
                      'sha256':sha(setup),'bytes':setup.stat().st_size,'setup_icon':sha(setup_icon),'app_icon':sha(app_icon)}))
    assert setup.stat().st_size==19603268 and sha(setup)==expected,'exact branded EXE mismatch'
if __name__=='__main__':
    main()
