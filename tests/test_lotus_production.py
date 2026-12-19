import hashlib, json, sys, subprocess, tempfile, unittest, shutil
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
class LotusProduction(unittest.TestCase):
    def test_preinstalled_dao_nguyen_and_legacy_export(self):
        with tempfile.TemporaryDirectory() as td:
            for name, args in (("default", []), ("alias", ["--preset","dao-nguyen"]), ("compact", ["--preset","lotus50"])):
                folder = Path(td)/name
                cp=subprocess.run([sys.executable, "-I","-B",str(ROOT/"launcher.py"),"map3d-preview",*args,"--output",str(folder)],capture_output=True,timeout=30)
                self.assertEqual(cp.returncode,0,cp.stderr+cp.stdout)
                report=json.loads((folder/"map-report.json").read_bytes())
                self.assertEqual(report["world_bounds_m"],{"min":[-7,-9],"max":[43,41]})
                self.assertEqual((report["rows"],report["columns"],report["cell_size"]), (50,50,1))
                self.assertEqual(len(report["route"])-1,30)
                self.assertEqual(report["colliders"],[])
                asset=report["art_preset"]["file"]
                self.assertEqual((ROOT/asset).read_bytes(),(folder/asset).read_bytes())
                self.assertEqual(json.loads((folder/asset).read_bytes())["seed"],7401)
                # The original 36×32 garden is not overwritten by the active recipe.
                self.assertEqual(len(json.loads((folder/"examples/map3d/lotus.json").read_bytes())["grid"]),32)
                self.assertEqual(len(json.loads((folder/"examples/map3d/lotus50.json").read_bytes())["grid"]),50)
                verified=subprocess.run([sys.executable,str(folder/"serve-preview.py"),"--verify"],capture_output=True)
                self.assertEqual(verified.returncode,0,verified.stdout)
            self.assertEqual((Path(td)/"default"/"map-report.json").read_bytes(),(Path(td)/"alias"/"map-report.json").read_bytes())

    def test_bundle_reproducible_and_complete(self):
        with tempfile.TemporaryDirectory() as d:
            outs=[]
            for name in ['one','two']:
                out=Path(d)/name
                cp=subprocess.run([sys.executable, '-B','-I',str(ROOT/'launcher.py'),'map3d-preview','--preset','lotus','--output',str(out)],capture_output=True,text=True,timeout=30)
                self.assertEqual(cp.returncode,0,cp.stderr+cp.stdout)
                self.assertEqual(json.loads(cp.stdout)['route_check'],'PASS_GRID')
                files={f.relative_to(out).as_posix():hashlib.sha256(f.read_bytes()).hexdigest() for f in out.rglob('*') if f.is_file()}
                for p in ['ui/map3d/quality-metrics.mjs','ui/map3d/quality-guidance.mjs','ui/map3d/quality-advisor.mjs','ui/production/unity.html','docs/UNITY_BRIDGE.md','unity/Editor/ASTBridgeImporter.cs','ui/production/index.html','ui/production/hud.html','ui/production/sfx.html','ui/production/vfx.html','ui/map3d/quality.html','ui/map3d/quality-water.mjs','examples/map3d/lotus-style.json']:
                    self.assertIn(p,files)
                report=json.loads((out/'map-report.json').read_bytes())
                self.assertEqual(report['runtime_check'],'NOT_RUN')
                self.assertEqual(len(report['route'])-1,24)
                self.assertEqual(report['sha256']['examples/map3d/lotus.json'],files['examples/map3d/lotus.json'])
                outs.append(files)
            self.assertEqual(outs[0],outs[1])
    @unittest.skipUnless(shutil.which("node"), "optional browser tooling uses Node")
    def test_external_hud_and_advisor_styles_match_export_sources(self):
        for module, name, css in [('ui/production/hud.mjs','HUD_STYLES','ui/production/hud-runtime.css'),('ui/map3d/quality-advisor.mjs','QUALITY_ADVISOR_CSS','ui/map3d/quality-advisor.css')]:
            out=subprocess.run(['node','--input-type=module','-e',f"import {{{name}}} from './{module}';process.stdout.write({name});"],cwd=ROOT,capture_output=True)
            self.assertEqual(out.returncode,0,out.stderr)
            self.assertEqual(out.stdout,(ROOT/css).read_bytes())

    def test_nondemo_dimensions_rejected_preserves_other_preset(self):
        with tempfile.TemporaryDirectory() as d:
            out=Path(d)/'out';cp=subprocess.run([sys.executable,'-B','-I',str(ROOT/'launcher.py'),'map3d-preview',str(ROOT/'examples/map3d/demo.json'),'--preset','lotus','--output',str(out)],capture_output=True,text=True)
            self.assertEqual(cp.returncode,2);self.assertFalse(out.exists())
    def test_windows_static_uninstall_parity(self):
        proc=subprocess.run([sys.executable,"-B",str(ROOT/"packaging/ast/check_uninstall.py")],
                            cwd=ROOT,capture_output=True,text=True)
        self.assertEqual(proc.returncode,0,proc.stderr)
        result=json.loads(proc.stdout)
        self.assertGreater(result["files"],0)
        self.assertGreater(result["directories"],0)

    def test_windows_cleanup_rejects_drift_and_early_removal(self):
        import runpy
        validate=runpy.run_path(str(ROOT/"packaging/ast/check_uninstall.py"))["validate_cleanup"]
        delete=r'Delete "$INSTDIR\app\ui\viewer.mjs"'
        rm_ui=r'RMDir "$INSTDIR\app\ui"'
        rm_app=r'RMDir "$INSTDIR\app"'
        expected={"app/ui/viewer.mjs"}
        good=[delete,rm_ui,rm_app]
        self.assertEqual(validate("\n".join(good),expected),{"files":1,"directories":2})
        for bad in ([rm_ui,rm_app], [delete,rm_app], [rm_ui,delete,rm_app],
                    [delete,rm_app,rm_ui], [delete,delete,rm_ui,rm_app],
                    [delete,rm_ui,rm_ui,rm_app], [delete,rm_ui,rm_app.replace("RMDir","RMDir /r")],
                    good+[r'Delete "$INSTDIR\unknown.txt"']):
            with self.subTest(bad=bad),self.assertRaises(ValueError):
                validate("\n".join(bad),expected)
