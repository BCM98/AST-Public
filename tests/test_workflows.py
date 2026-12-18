from hashlib import sha256
import json, os, pathlib, shutil, struct, subprocess, sys, tempfile, unittest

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

    @unittest.skipUnless(shutil.which("node"),"Requires an existing compatible Node application")
    def test_animation_samples_late_keys_endpoints_and_spline_segments(self):
        import struct

        # Reuse only the sample's rig/mesh; create deterministic animation tracks.
        original=(ROOT/"samples"/"rig.glb").read_bytes()
        json_end=20+struct.unpack_from("<I",original,12)[0]
        cases=[
            ("late_linear","LINEAR",(0,.85,.9,1),(0,0,1,0),1,True),
            ("last_step","STEP",(0,1),(0,1),1,True),
            # Each spline key stores in tangent, value, and out tangent.
            ("late_spline","CUBICSPLINE",(0,.8,1),(0,0,0, 0,0,6, -6,0,0),1,True),
            ("static","LINEAR",(0,.85,1),(0,0,0),1,False),
            ("mesh_only","LINEAR",(0,.85,1),(0,0,1),0,False),
        ]
        self.home.mkdir()
        for name,interpolation,times,xs,target,moving in cases:
            with self.subTest(name=name):
                gltf=json.loads(original[20:json_end])
                binary=bytearray(original[json_end+8:])

                def append_accessor(values,kind,width,**extra):
                    offset=len(binary)
                    binary.extend(struct.pack("<"+"f"*len(values),*values))
                    view=len(gltf["bufferViews"])
                    gltf["bufferViews"].append({"buffer":0,"byteOffset":offset,
                                                "byteLength":len(binary)-offset})
                    gltf["accessors"].append({"bufferView":view,"componentType":5126,
                                              "count":len(values)//width,"type":kind,**extra})
                    return len(gltf["accessors"])-1

                time_key=append_accessor(times,"SCALAR",1,min=[0],max=[1])
                pose_key=append_accessor([v for x in xs for v in (x,0,0)],"VEC3",3)
                gltf["buffers"][0]["byteLength"]=len(binary)
                gltf["animations"]=[{"name":name,
                    "samplers":[{"input":time_key,"output":pose_key,"interpolation":interpolation}],
                    "channels":[{"sampler":0,"target":{"node":target,"path":"translation"}}]}]
                metadata=json.dumps(gltf,separators=(",",":")).encode()
                metadata+=b" "*(-len(metadata)%4)
                source=self.home/(name+".glb")
                source.write_bytes(struct.pack("<III",0x46546c67,2,28+len(metadata)+len(binary))+
                                   struct.pack("<II",len(metadata),0x4e4f534a)+metadata+
                                   struct.pack("<II",len(binary),0x004e4942)+binary)
                report=self.home/(name+".json")
                p=subprocess.run([shutil.which("node"),str(ROOT/"adapters"/"nodejs"/"review.mjs"),
                                  str(source),str(ROOT/"vendor"/"three"),"clip",str(report)],
                                 cwd=ROOT,env=self.environ,capture_output=True,text=True,timeout=15)
                if moving:
                    self.assertEqual(p.returncode,0,p.stderr)
                    result=json.loads(report.read_bytes())
                    self.assertEqual(result["moving"],1)
                    self.assertTrue(result["clips"][0]["changed"])
                else:
                    self.assertNotEqual(p.returncode,0)
                    self.assertIn("Không có chuyển động",p.stderr)
                    self.assertFalse(report.exists())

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


def morph_fixture(interpolation, weights, targets=1, end=1):
    original = (ROOT / "samples/rig.glb").read_bytes()
    json_end = 20 + struct.unpack_from("<I", original, 12)[0]
    gltf = json.loads(original[20:json_end])
    binary = bytearray(original[json_end + 8:])

    def append(values, kind, width, **bounds):
        start = len(binary)
        binary.extend(struct.pack(f"<{len(values)}f", *values))
        view = len(gltf["bufferViews"])
        gltf["bufferViews"].append(
            {"buffer": 0, "byteOffset": start, "byteLength": len(binary) - start},
        )
        gltf["accessors"].append(
            {"bufferView": view, "componentType": 5126, "count": len(values) // width,
             "type": kind, **bounds},
        )
        return len(gltf["accessors"]) - 1

    mesh = gltf["meshes"][0]
    mesh["weights"] = [0] * targets
    for primitive in mesh["primitives"]:
        count = gltf["accessors"][primitive["attributes"]["POSITION"]]["count"]
        primitive["targets"] = [
            {"POSITION": append([.01, 0, 0] * count, "VEC3", 3, min=[.01, 0, 0], max=[.01, 0, 0])}
            for _ in range(targets)
        ]

    # Keep the independent bone motion so clip QA can complete.
    target = next(i for i, node in enumerate(gltf["nodes"]) if node.get("mesh") == 0)
    animation = gltf["animations"][0]
    animation["channels"].append(
        {"sampler": len(animation["samplers"]), "target": {"node": target, "path": "weights"}},
    )
    animation["samplers"].append(
        {"input": append([0, end], "SCALAR", 1, min=[0], max=[end]), "interpolation": interpolation,
         "output": append(weights, "SCALAR", 1)},
    )
    gltf["buffers"][0]["byteLength"] = len(binary)
    metadata = json.dumps(gltf, separators=(",", ":")).encode()
    metadata += b" " * (-len(metadata) % 4)
    return (struct.pack("<IIIII", 0x46546C67, 2, 28 + len(metadata) + len(binary),
                        len(metadata), 0x4E4F534A) + metadata +
            struct.pack("<II", len(binary), 0x004E4942) + binary)


@unittest.skipUnless(shutil.which("node"), "Requires a compatible Node application")
class MorphReviewTests(unittest.TestCase):
    def review(self, interpolation, values, targets=1, *, end=1, error=None):
        with tempfile.TemporaryDirectory(prefix="ast-morph-") as tmp:
            path = pathlib.Path(tmp) / "probe.glb"
            output = pathlib.Path(tmp) / "review.json"
            path.write_bytes(morph_fixture(interpolation, values, targets, end))
            proc = subprocess.run(
                [shutil.which("node"), str(ROOT / "adapters/nodejs/review.mjs"), str(path),
                 str(ROOT / "vendor/three"), "clip", str(output)],
                cwd=ROOT, text=True, capture_output=True, timeout=30,
            )
            if error:
                self.assertNotEqual(proc.returncode, 0)
                self.assertIn(error, proc.stderr)
                self.assertFalse(output.exists())
                return
            self.assertEqual(proc.returncode, 0, proc.stderr)
            return json.loads(output.read_bytes())

    def assert_motion(self, result, expected):
        self.assertEqual(result["moving"], 1)
        self.assertEqual(result["expressions"], int(expected))
        self.assertEqual(result["clips"][0]["morph"], expected)
        self.assertEqual(result["staticMorph"], [] if expected else ["Demo_ArmWave"])
        self.assertEqual(result["warnings"], [] if expected else [
            "Morph tracks are present but no value changed.",
        ])

    def test_unused_boundary_tangents_do_not_animate_weight(self):
        self.assert_motion(self.review("CUBICSPLINE", [1, 0, 0, 0, 0, 1]), False)

    def test_identical_key_triples_with_interior_motion(self):
        self.assert_motion(self.review("CUBICSPLINE", [1, .5, 1, 1, .5, 1]), True)

    def test_extrema_and_threshold_between_keys(self):
        # The cubic peaks at 4/27 times the outgoing tangent, at u=1/3.
        for tangent, moving in [(7e-5, True), (6e-5, False)]:
            with self.subTest(tangent=tangent):
                self.assert_motion(self.review("CUBICSPLINE", [0, 0, tangent, 0, 0, 0]), moving)

    def test_linear_step_and_cubic_multiple_targets(self):
        for interpolation in ("LINEAR", "STEP", "CUBICSPLINE"):
            with self.subTest(interpolation=interpolation):
                # In cubic only the second target's outgoing/incoming tangents are used.
                values = ([0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0] if interpolation == "CUBICSPLINE"
                          else [0, 0, 0, .5])
                self.assert_motion(self.review(interpolation, values, 2), True)

    def test_bad_morph_width_and_nonfinite_interpolation(self):
        self.review("CUBICSPLINE", [1, 0, 0, 0, 0, 1], 2, error="Morph weight count")
        self.review("CUBICSPLINE", [0, 0, 1e38, 0, 0, 0], end=1e38,
                    error="Morph interpolation is not finite")


    def test_verified_morph_results_through_launcher(self):
        # Existing Node; this only links a local binary in an isolated test workspace.
        with tempfile.TemporaryDirectory(prefix="ast-morph-cli-") as tmp:
            home = pathlib.Path(tmp).resolve() / "workspace"
            env = {**os.environ, "AST_HOME": str(home)}

            def ast(*args):
                proc = subprocess.run(
                    [sys.executable, "-I", "-B", "-X", "utf8", str(ROOT / "launcher.py"), *args],
                    cwd=ROOT, env=env, text=True, capture_output=True, timeout=45,
                )
                self.assertEqual(proc.returncode, 0, (proc.stdout, proc.stderr))
                return json.loads(proc.stdout.strip().splitlines()[-1])

            ast("init")
            node = pathlib.Path(shutil.which("node")).resolve()
            self.assertEqual(ast("tool-link", "--tool", "node", "--source", str(node),
                                 "--confirm-link")["state"], "READY")
            for label, weights, expected in [
                ("StaticMorph", [1, 0, 0, 0, 0, 1], False),
                ("MovingMorph", [1, .5, 1, 1, .5, 1], True),
            ]:
                with self.subTest(label=label):
                    payload = morph_fixture("CUBICSPLINE", weights)
                    source = home / "inputs" / (label + ".glb")
                    source.write_bytes(payload)
                    ast("register", "--asset", label, "--source", str(source), "--checkpoint", "Audit",
                        "--category", "character", "--sha256", sha256(payload).hexdigest())
                    job = home / "inputs" / (label + ".json")
                    job.write_text(json.dumps({"assets": [label]}), encoding="utf-8")
                    result = ast("run", "--workflow", "WF-ANIMATION", "--input", str(job))
                    self.assertEqual(result["state"], "REVIEW_REQUIRED")
                    proof = ast("validate", "--job", result["job_id"])
                    self.assertEqual(proof["verified"], 1)
                    manifest = json.loads(pathlib.Path(proof["manifest"]).read_bytes())
                    report = home / manifest["items"][label]["dir"] / "qa.json"
                    self.assert_motion(json.loads(report.read_bytes())["result"], expected)
