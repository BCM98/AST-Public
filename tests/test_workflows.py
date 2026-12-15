from hashlib import sha256
import json, os, pathlib, shutil, subprocess, sys, tempfile, unittest

ROOT=pathlib.Path(__file__).resolve().parents[1]


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        ws=tempfile.TemporaryDirectory(prefix="ast-proof-")
        self.addCleanup(ws.cleanup)
        self.home=pathlib.Path(ws.name).resolve()/"workspace"
        self.environ={**os.environ,"AST_HOME":str(self.home)}

    def ast(self,*args,good=True):
        p=subprocess.run([sys.executable,"-I","-B","-X","utf8",str(ROOT/"launcher.py"),*args],
                         cwd=ROOT,env=self.environ,text=True,capture_output=True,timeout=120)
        self.assertEqual(p.returncode,0 if good else 2,(p.stdout,p.stderr))
        return json.loads(p.stdout.strip().splitlines()[-1])

    def test_image_cache_verified_and_source_changed_rejected(self):
        self.ast("init")
        src=self.home/"inputs"/"image.png"
        shutil.copyfile(ROOT/"samples/sample.png",src)
        digest=sha256(src.read_bytes()).hexdigest()
        self.ast("register","--asset","Image","--checkpoint","Demo","--category","evidence",
                 "--source",str(src),"--sha256",digest)
        q=self.home/"inputs"/"job.json"
        q.write_text('{"assets":["Image"]}')
        args=("--workflow","WF-IMAGE","--input",str(q),"--agent","Test")
        first=self.ast("run",*args)
        self.assertEqual((first["state"],first["success"],first["cache_hits"]),("REVIEW_REQUIRED",1,0))
        second=self.ast("run",*args)
        self.assertEqual(second["cache_hits"],1)
        proof=self.ast("validate","--job",second["job_id"])
        self.assertEqual(proof["verified"],1)
        self.assertEqual(sha256(src.read_bytes()).hexdigest(),digest)
        self.assertFalse(self.ast("doctor")["agent_ready"]["WF-IMAGE"])
        self.assertTrue(self.ast("self-test","--workflow","WF-IMAGE")["agent_ready"])
        self.assertTrue(self.ast("doctor")["agent_ready"]["WF-IMAGE"])
        manifest=json.loads(pathlib.Path(proof["manifest"]).read_bytes())
        (self.home/manifest["items"]["Image"]["dir"]/"qa.json").write_bytes(b"changed")
        self.ast("validate","--job",second["job_id"],good=False)
        self.assertEqual(self.ast("run",*args)["cache_hits"],0)
        src.write_bytes(b"changed")
        self.ast("run",*args,good=False)

    @unittest.skipUnless(shutil.which("node"),"Requires an existing compatible Node application")
    def test_glb_real_node_and_three(self):
        self.ast("init")
        node=pathlib.Path(shutil.which("node")).resolve()
        linked=self.ast("tool-link","--tool","node","--source",str(node),"--confirm-link")
        self.assertEqual(linked["state"],"READY")
        receipt=self.ast("self-test","--workflow","WF-GLB")
        self.assertEqual((receipt["success"],receipt["verified"],receipt["external_agent_authorized"]),(1,1,False))
        evidence=json.loads(pathlib.Path(receipt["evidence"]).read_bytes())
        record=evidence["items"]["ASTDemoGLB"]
        data=json.loads((self.home/record["dir"]/"qa.json").read_bytes())["result"]
        self.assertEqual((data["triangles"],data["uvTriangles"],data["degenerateUV"],data["textures"]),(16796,16796,0,1))
        self.assertEqual(len(data["materials"]),2)
        self.assertEqual(data["three"],"187")

    def test_no_unauthorized_path_registration(self):
        self.ast("init")
        p=ROOT/"samples/sample.png"
        r=self.ast("register","--asset","Unsafe","--checkpoint","Demo","--category","evidence",
                   "--source",str(p),"--sha256",sha256(p.read_bytes()).hexdigest(),good=False)
        self.assertEqual(r["state"],"BLOCKED")

    def write_pin(self,label,p,category="evidence"):
        folder=self.home/"asset_registry"/"extra"
        folder.mkdir(parents=True,exist_ok=True)
        pin={"id":label,"path":str(p),"bytes":p.stat().st_size,"sha256":sha256(p.read_bytes()).hexdigest(),
             "format":p.suffix,"category":category,"checkpoint":"ImportedOld","license":"CC0-1.0"}
        (folder/(label+".json")).write_text(json.dumps(pin))

    def test_cannot_set_ready_using_same_bytes_at_wrong_reserved_path(self):
        self.ast("init")
        p=self.home/"inputs"/"not-the-sample.png"
        shutil.copyfile(ROOT/"samples/sample.png",p)
        h=sha256(p.read_bytes()).hexdigest()
        self.ast("register","--asset","astdemoimage","--checkpoint","Manual","--category","evidence",
                 "--source",str(p),"--sha256",h,good=False)
        self.write_pin("ASTDemoImage",p)
        r=self.ast("self-test","--workflow","WF-IMAGE",good=False)
        self.assertEqual(r["state"],"BLOCKED")
        self.assertFalse(self.ast("doctor")["agent_ready"]["WF-IMAGE"])
        self.assertFalse((self.home/"config"/"test-WF-IMAGE.json").exists())

    def test_old_upload_pin_cannot_lie_about_selected_file(self):
        import base64
        self.ast("init")
        sample=(ROOT/"samples"/"sample.png").read_bytes()
        p=self.home/"inputs"/"wrong-upload.png"
        p.write_bytes(sample)
        label="Upload"+sha256(sample).hexdigest()[:20]
        self.write_pin(label,p)
        code="\n".join([
            "from core.ui import register_browser",
            "from core.base import Blocked",
            "payload="+repr({"workflow":"WF-IMAGE","filename":"chosen.png",
                             "bytes":base64.b64encode(sample).decode()}),
            "try:",
            "    register_browser(payload)",
            "except Blocked:",
            "    print('blocked')",
            "else:",
            "    raise AssertionError('wrong binding accepted')",
        ])
        res=subprocess.run([sys.executable,"-B","-c",code],cwd=ROOT,env=self.environ,capture_output=True,text=True)
        self.assertEqual(res.returncode,0,res.stderr)
        self.assertEqual(res.stdout.strip(),"blocked")
        self.assertFalse(list((self.home/"workspaces"/"ASTUI").glob("*/manifest-*.json")))

    def test_locale_parity(self):
        locales=json.loads((ROOT/"registry/locales.json").read_bytes())
        self.assertEqual(set(locales),{"vi","en","zh-Hans"})
        self.assertEqual(set(locales["vi"]),set(locales["en"]))
        self.assertEqual(set(locales["en"]),set(locales["zh-Hans"]))
