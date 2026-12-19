// Install this trusted Editor source once in Assets/Editor. This does not belong in packets.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Bcm98.Ast.UnityBridge
{
    public sealed class ASTBridgeImporter : EditorWindow
    {
        private const string Schema = "ast.unity.scene/1", PlanSchema = "ast.unity.plan/1";
        private const string SceneSchema = "ast.unity.scene/2", MeshSchema = "ast.unity.meshes/2";
        private const string SceneFile = "scene.json", PlaytestFile = "Playtest.unity";
        private const int SceneLimit = 16 * 1024 * 1024, VertexLimit = 800000, IndexLimit = 2400000;
        private const int ManifestLimit = 2 * 1024 * 1024;
        private const int WavLimit = 8 * 1024 * 1024;
        private const string TargetRoot = "Assets/ASTBridge";
        private const string PrefabName = "Scene.prefab";
        private const string ReceiptName = "AST-Receipt.txt";
        private static readonly Regex SafeId = new Regex(@"\A[a-z][a-z0-9_-]{0,47}\z", RegexOptions.CultureInvariant);
        private static readonly Regex SafeSha = new Regex(@"\A[a-f0-9]{64}\z", RegexOptions.CultureInvariant);
        private static readonly Regex Reserved = new Regex(@"\A(con|prn|aux|nul|com[1-9]|lpt[1-9])\z", RegexOptions.CultureInvariant);
        private static readonly UTF8Encoding StrictUtf8 = new UTF8Encoding(false, true);
        private static StringComparison PathComparison
            => Path.DirectorySeparatorChar == '\\' ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        private static string Project => Directory.GetParent(Application.dataPath).FullName;
        private static string Inbox => Path.Combine(Project, "ASTInbox");
        [Serializable] private sealed class Surface { public string id, kind; public float[] center, size; }
        [Serializable] private sealed class PlanGrid { public float[] origin; public float cellSize; public string[] rows; }
        [Serializable] private sealed class Point { public float[] position; }
        [Serializable] private sealed class AudioItem { public string file, sha256; public bool loop; public float volume; }
        [Serializable] private sealed class ControllerSettings
        {
            public float speed, jumpSpeed, gravity, eyeHeight;
        }
        [Serializable] private sealed class MeshLayer
        {
            public string name;
            public float[] color, positions;
            public int[] indices;
        }
        [Serializable] private sealed class MeshPackage { public string schema; public MeshLayer[] layers; }
        [Serializable] private sealed class Manifest
        {
            public string schema, id, title, name, units, axes, winding, sceneFile, sceneSha256;
            public ControllerSettings controller;
            public Surface[] surfaces;
            public PlanGrid plan;
            public float[] spawn, goal;
            public Point[] route;
            public AudioItem[] audio;
        }
        private sealed class Packet
        {
            public string Folder, Sha;
            public byte[] ManifestBytes, AudioBytes, SceneBytes;
            public MeshPackage Geometry;
            public Manifest Data;
        }
        private Packet preview;
        private string status = "";
        private bool includePlaytest = true;
        [MenuItem("Tools/AST/Import Map Packet")]
        private static void Open() => GetWindow<ASTBridgeImporter>("AST Map Packet");

        private static void Require(bool condition, string error)
        {
            if (!condition) throw new InvalidDataException(error);
        }
        private static string Canonical(string path)
            => Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        private static void NoLinks(string path)
        {
            Require((File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0, "Symbolic links / junctions are not supported: " + path);
        }
        private static bool Exists(string path)
        {
            try { File.GetAttributes(path); return true; }
            catch (FileNotFoundException) { return false; }
            catch (DirectoryNotFoundException) { return false; }
        }
        private static byte[] ReadBounded(string path, int max)
        {
            NoLinks(path);
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                Require(stream.Length > 0 && stream.Length <= max, "Missing or oversized file: " + Path.GetFileName(path));
                var bytes = new byte[(int)stream.Length];
                int pos = 0;
                while (pos < bytes.Length)
                {
                    int count = stream.Read(bytes, pos, bytes.Length - pos);
                    Require(count > 0, "File changed while reading.");
                    pos += count;
                }
                Require(stream.ReadByte() < 0, "File changed while reading.");
                return bytes;
            }
        }
        private static string Hash(byte[] bytes)
        {
            using (var sha = SHA256.Create())
            {
                var output = new StringBuilder(64);
                foreach (byte b in sha.ComputeHash(bytes)) output.Append(b.ToString("x2", CultureInfo.InvariantCulture));
                return output.ToString();
            }
        }
        private static bool Finite(float f) => !float.IsNaN(f) && !float.IsInfinity(f);
        private static Vector3 Vec(float[] raw, bool size = false)
        {
            Require(raw != null && raw.Length == 3, "Expected a 3D vector.");
            foreach (float f in raw)
                Require(Finite(f) && (size ? (f >= .001f && f <= 6500f) : Mathf.Abs(f) <= 10000f), "Vector out of range.");
            return new Vector3(raw[0], raw[1], raw[2]);
        }
        private static uint U32(byte[] b, int i)
            => (uint)b[i] | (uint)b[i + 1] << 8 | (uint)b[i + 2] << 16 | (uint)b[i + 3] << 24;
        private static int U16(byte[] b, int i) => b[i] | b[i + 1] << 8;
        private static bool Tag(byte[] b, int i, string s)
        {
            for (int n = 0; n < s.Length; n++) if (b[i + n] != s[n]) return false;
            return true;
        }
        private static void ValidateWav(byte[] b)
        {
            Require(b.Length >= 46 && Tag(b, 0, "RIFF") && Tag(b, 8, "WAVE") && (long)U32(b, 4) + 8 == b.Length,
                "Only RIFF WAV is accepted.");
            bool fmt = false, data = false;
            int align = 0;
            for (int at = 12; at < b.Length;)
            {
                Require(at + 8 <= b.Length, "Truncated WAV.");
                uint length = U32(b, at + 4);
                int start = at + 8;
                long next = (long)start + length + (length % 2);
                Require(next <= b.Length, "Truncated WAV data.");
                if (Tag(b, at, "fmt "))
                {
                    Require(!fmt && length >= 16 && length <= 40 && U16(b, start) == 1, "Only uncompressed PCM.");
                    int ch = U16(b, start + 2), bits = U16(b, start + 14);
                    uint hz = U32(b, start + 4);
                    align = ch * bits / 8;
                    Require((ch == 1 || ch == 2) && (bits == 16 || bits == 24) && hz >= 8000 && hz <= 48000
                        && U16(b, start + 12) == align && U32(b, start + 8) == hz * (uint)align, "Unsupported WAV format.");
                    fmt = true;
                }
                else if (Tag(b, at, "data"))
                {
                    Require(!data && fmt && length >= (uint)align && length % (uint)align == 0, "Invalid WAV frames.");
                    data = true;
                }
                at = (int)next;
            }
            Require(fmt && data, "Missing WAV data.");
        }
        // A plan has an exact grid-to-world contract, not reconstructed terrain.
        private static Vector3 PlanCell(int x, int z) => new Vector3(-236 + 8*x, 0, -236 + 8*z);
        private static void ValidatePlan(Manifest m)
        {
            var plan = m.plan;
            Require(plan != null && plan.cellSize == 8 && Vec(plan.origin).Equals(new Vector3(-240,0,-240))
                && plan.rows != null && plan.rows.Length == 64, "Invalid plan grid or origin.");
            int startCount = 0, goalCount = 0, span = 0;
            for (int z = 0; z < 64; z++)
            {
                string row = plan.rows[z];
                Require(row != null && row.Length == 64, "Invalid plan row.");
                int start = -1;
                for (int x = 0; x <= 64; x++)
                {
                    char tile = x == 64 ? '#' : row[x];
                    Require(".#SG".IndexOf(tile) >= 0, "Unknown plan tile.");
                    if (tile == 'S') { startCount++; Require(Vec(m.spawn).Equals(PlanCell(x,z)), "Plan spawn mismatch."); }
                    if (tile == 'G') { goalCount++; Require(Vec(m.goal).Equals(PlanCell(x,z)), "Plan goal mismatch."); }
                    if (tile != '#') { if (start < 0) start = x; continue; }
                    if (start < 0) continue;
                    Require(span < m.surfaces.Length, "Missing visual span.");
                    var b = m.surfaces[span++];
                    Require(b.id == "plan-" + z.ToString(CultureInfo.InvariantCulture) + "-" + start.ToString(CultureInfo.InvariantCulture)
                        && Vec(b.center).Equals(new Vector3(-240 + 4*(start+x), -.025f, -236 + 8*z))
                        && Vec(b.size, true).Equals(new Vector3(8*(x-start), .05f, 8)), "Visual span disagrees with plan grid.");
                    start = -1;
                }
            }
            Require(startCount == 1 && goalCount == 1 && span == m.surfaces.Length, "Invalid plan markers or span count.");
            int lastX = -1, lastZ = -1;
            foreach (var waypoint in m.route)
            {
                var pos = Vec(waypoint.position);
                int x = Mathf.RoundToInt((pos.x + 236)/8), z = Mathf.RoundToInt((pos.z + 236)/8);
                Require(x >= 0 && x < 64 && z >= 0 && z < 64 && plan.rows[z][x] != '#'
                    && pos.Equals(PlanCell(x,z)) && (lastX < 0 || Math.Abs(lastX-x) + Math.Abs(lastZ-z) == 1),
                    "Waypoints must occupy adjacent walkable plan cells.");
                lastX = x; lastZ = z;
            }
        }
        private static bool ColliderLayer(string name) =>
            name == "walkable-terrain" || name == "walkable-deck" || name == "walls";
        private static bool WalkableLayer(string name) => ColliderLayer(name) && name != "walls";
        private static Vector3 MeshPoint(MeshLayer layer, int i)
        {
            int j = 3 * i;
            return new Vector3(layer.positions[j], layer.positions[j + 1], layer.positions[j + 2]);
        }
        private static bool SurfaceSupports(MeshPackage scene, Vector3 marker)
        {
            foreach (var layer in scene.layers)
            {
                if (!WalkableLayer(layer.name)) continue;
                for (int i = 0; i < layer.indices.Length; i += 3)
                {
                    Vector3 a = MeshPoint(layer, layer.indices[i]), b = MeshPoint(layer, layer.indices[i + 1]),
                        c = MeshPoint(layer, layer.indices[i + 2]);
                    var n = Vector3.Cross(b - a, c - a);
                    if (n.y < n.magnitude * .64f || n.y <= 1e-6f) continue; // under 50-degree walkable slope
                    var q = marker - a;
                    float u = (q.z * (c.x-a.x) - q.x * (c.z-a.z)) / n.y;
                    float v = ((b.z-a.z) * q.x - (b.x-a.x) * q.z) / n.y;
                    if (u >= -.0001f && v >= -.0001f && u + v <= 1.0001f &&
                        Mathf.Abs(a.y + u * (b.y-a.y) + v * (c.y-a.y) - marker.y) <= .08f)
                        return true;
                }
            }
            return false;
        }
        private static bool Between(float v, float min, float max) => Finite(v) && v >= min && v <= max;
        private static void ValidateName(string name)
        {
            Require(!string.IsNullOrWhiteSpace(name) && name.Length <= 160 && name == name.Trim(), "Invalid title.");
            foreach (char c in name) Require(!char.IsControl(c), "Invalid title character.");
        }
        private static Packet ReadScenePacket(string folder, byte[] manifestBytes, Manifest m)
        {
            Require(m.units == "m" && m.axes == "x-east-y-up-z-south" && m.winding == "ccw-right-handed",
                "Unsupported scene unit, axes or source winding.");
            ValidateName(m.name);
            m.title = m.name;
            Require(m.sceneFile == SceneFile && m.sceneSha256 != null && SafeSha.IsMatch(m.sceneSha256), "Invalid scene file binding.");
            foreach (var entry in Directory.EnumerateFileSystemEntries(folder))
            {
                string file = Path.GetFileName(entry);
                Require(file == "manifest.json" || file == SceneFile, "A 3D packet can contain only manifest.json and scene.json.");
            }
            var bytes = ReadBounded(Path.Combine(folder, SceneFile), SceneLimit);
            Require(Hash(bytes) == m.sceneSha256, "Scene SHA-256 mismatch.");
            var scene = JsonUtility.FromJson<MeshPackage>(StrictUtf8.GetString(bytes));
            Require(scene != null && scene.schema == MeshSchema && scene.layers != null &&
                scene.layers.Length >= 4 && scene.layers.Length <= 64, "Unsupported 3D layer data.");
            var names = new HashSet<string>(StringComparer.Ordinal);
            long totalVertices = 0, totalIndices = 0;
            foreach (var layer in scene.layers)
            {
                Require(layer != null && (layer.name == "terrain" || layer.name == "bridge" || layer.name == "props" || layer.name == "water" ||
                    ColliderLayer(layer.name)), "Unknown 3D mesh layer.");
                names.Add(layer.name);
                Require(layer.color != null && layer.color.Length == 3 &&
                    Array.TrueForAll(layer.color, x => Between(x, 0, 1)), "Invalid mesh color.");
                Require(layer.positions != null && layer.positions.Length >= 9 && layer.positions.Length % 3 == 0 &&
                    layer.indices != null && layer.indices.Length >= 3 && layer.indices.Length % 3 == 0, "Invalid mesh buffers.");
                int vertices = layer.positions.Length / 3;
                totalVertices += vertices; totalIndices += layer.indices.Length;
                Require(totalVertices <= VertexLimit && totalIndices <= IndexLimit, "3D packet exceeds geometry budget.");
                foreach (float value in layer.positions) Require(Between(value, -10000, 10000), "Invalid vertex position.");
                foreach (int index in layer.indices) Require(index >= 0 && index < vertices, "Mesh index outside its positions.");
                if (ColliderLayer(layer.name))
                {
                    for (int i = 0; i < layer.indices.Length; i += 3)
                    {
                        var a = MeshPoint(layer, layer.indices[i]);
                        var b = MeshPoint(layer, layer.indices[i + 1]);
                        var c = MeshPoint(layer, layer.indices[i + 2]);
                        Require(Vector3.Cross(b - a, c - a).sqrMagnitude > 1e-12f, "Degenerate collider triangle.");
                    }
                }
            }
            Require(names.Contains("terrain") && names.Contains("bridge") && names.Contains("walkable-terrain") &&
                names.Contains("walkable-deck"), "Terrain and bridge render/collision layers are required.");
            var spawn = Vec(m.spawn); var goal = Vec(m.goal);
            Require((goal - spawn).sqrMagnitude > .001f && SurfaceSupports(scene, spawn) && SurfaceSupports(scene, goal),
                "Spawn and goal need different, supported points on exported terrain or deck.");
            Require(m.route != null && m.route.Length <= 4096 && m.route.Length != 1, "Invalid semantic route.");
            foreach (var point in m.route) { Require(point != null, "Invalid route point."); Vec(point.position); }
            if (m.route.Length > 0)
                Require(Vec(m.route[0].position).Equals(spawn) && Vec(m.route[m.route.Length-1].position).Equals(goal),
                    "Semantic route endpoints must match spawn and goal.");
            var controls = m.controller;
            Require(controls != null && Between(controls.speed, 1, 10) && Between(controls.jumpSpeed, 0, 8)
                && Between(controls.gravity, 5, 40) && Between(controls.eyeHeight, 1.1f, 2.1f), "Invalid playtest settings.");
            return new Packet { Folder = folder, Sha = Hash(manifestBytes), ManifestBytes = manifestBytes,
                SceneBytes = bytes, Data = m, Geometry = scene };
        }
        private static Packet ReadPacket(string folder)
        {
            folder = Canonical(folder);
            Require(string.Equals(Path.GetDirectoryName(folder), Canonical(Inbox), PathComparison),
                "Pick one packet folder immediately inside this Unity project's ASTInbox.");
            NoLinks(Project); NoLinks(Inbox); NoLinks(folder);
            var bytes = ReadBounded(Path.Combine(folder, "manifest.json"), ManifestLimit);
            var m = JsonUtility.FromJson<Manifest>(StrictUtf8.GetString(bytes));
            Require(m != null && m.id != null && SafeId.IsMatch(m.id) && !Reserved.IsMatch(m.id), "Invalid packet ID.");
            if (m.schema == SceneSchema) return ReadScenePacket(folder, bytes, m);
            Require((m.schema == Schema || m.schema == PlanSchema) && m.units == "m" && m.axes == "x-right,y-up,z-forward",
                "Unsupported packet schema/axes.");
            ValidateName(m.title);
            Require(m.surfaces != null && m.surfaces.Length > 0 && m.surfaces.Length <= 4096, "Invalid surface count.");
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (var surface in m.surfaces)
            {
                Require(surface != null && surface.id != null && SafeId.IsMatch(surface.id) && ids.Add(surface.id)
                    && (m.schema == PlanSchema ? surface.kind == "plan" : surface.kind == "ground" || surface.kind == "bridge" || surface.kind == "wall"), "Invalid or duplicate surface.");
                Vec(surface.center); Vec(surface.size, true);
            }
            Vec(m.spawn); Vec(m.goal);
            Require(m.route != null && m.route.Length <= 4096 && m.route.Length != 1, "Invalid route.");
            foreach (var point in m.route) { Require(point != null, "Invalid route point."); Vec(point.position); }
            if (m.route.Length > 0)
            {
                Require(Vec(m.route[0].position) == Vec(m.spawn) && Vec(m.route[m.route.Length - 1].position) == Vec(m.goal),
                    "Route and marker positions do not match.");
            }
            if (m.schema == PlanSchema) ValidatePlan(m);
            Require(m.audio != null && m.audio.Length <= 1, "Accepts at most one optional WAV.");
            byte[] wav = null;
            if (m.audio.Length == 1)
            {
                var item = m.audio[0];
                Require(item != null && item.file == "ambient.wav" && item.sha256 != null && SafeSha.IsMatch(item.sha256)
                    && Finite(item.volume) && item.volume >= 0 && item.volume <= 1, "Invalid WAV settings.");
                wav = ReadBounded(Path.Combine(folder, "ambient.wav"), WavLimit);
                Require(Hash(wav) == item.sha256, "WAV SHA-256 mismatch.");
                ValidateWav(wav);
            }
            return new Packet { Folder = folder, Sha = Hash(bytes), ManifestBytes = bytes, AudioBytes = wav, Data = m };
        }
        private void OnGUI()
        {
            EditorGUILayout.HelpBox("Local only. Pick a packet in this project's ASTInbox. Preview makes no edits. Import creates a new prefab and scoped generated assets only under Assets/ASTBridge. The running scene and project settings are not modified.", MessageType.Info);
            EditorGUILayout.TextField("Unity project", Project);
            if (GUILayout.Button("1. Select packet and preview"))
            {
                var folder = EditorUtility.OpenFolderPanel("Pick a packet inside ASTInbox", Inbox, "");
                if (!string.IsNullOrEmpty(folder))
                {
                    preview = null;
                    try { preview = ReadPacket(folder); status = "Validated; no files written."; }
                    catch (Exception error) { status = error.Message; }
                }
            }
            if (preview != null)
            {
                var m = preview.Data;
                EditorGUILayout.LabelField(m.title, EditorStyles.boldLabel);
                if (m.schema == PlanSchema) EditorGUILayout.HelpBox("512 m semantic plan at Y=0: markers, route, visual spans only. No colliders, terrain, materials or NavMesh.", MessageType.Info);
                EditorGUILayout.LabelField("Destination", TargetRoot + "/" + m.id + "/");
                if (preview.Geometry != null)
                {
                    EditorGUILayout.LabelField("3D layers / Grid route points", preview.Geometry.layers.Length + " / " + m.route.Length);
                    EditorGUILayout.HelpBox("Terrain/deck colliders and edited barriers only. Grid route is not NavMesh. Colors are fallback materials, not Three.js shaders.", MessageType.Info);
                    bool walkReady = FindPlaytestConfigurator() != null;
                    using (new EditorGUI.DisabledScope(!walkReady))
                    {
                        bool enabled = EditorGUILayout.ToggleLeft("Create separate optional Playtest.unity", walkReady && includePlaytest);
                        if (walkReady) includePlaytest = enabled;
                    }
                    if (!walkReady) EditorGUILayout.LabelField("Optional Playtest needs ASTMapWalkTest.cs from the trusted AST source.");
                }
                else EditorGUILayout.LabelField("Surfaces / route points / WAV", m.surfaces.Length + " / " + m.route.Length + " / " + m.audio.Length);
                EditorGUILayout.LabelField("Manifest SHA-256");
                EditorGUILayout.SelectableLabel(preview.Sha, EditorStyles.textField, GUILayout.Height(EditorGUIUtility.singleLineHeight));
                using (new EditorGUI.DisabledScope(EditorApplication.isPlayingOrWillChangePlaymode))
                if (GUILayout.Button("2. Import into current project"))
                {
                    if (!EditorUtility.DisplayDialog("Import AST map?", "Create generated assets under " + TargetRoot + "/" + m.id + "/ only. No existing packet is overwritten.", "Import", "Cancel")) return;
                    try
                    {
                        var fresh = ReadPacket(preview.Folder);
                        Require(fresh.Sha == preview.Sha, "Packet changed after preview. Select it again.");
                        status = ImportPacket(fresh, fresh.Geometry != null && includePlaytest ? FindPlaytestConfigurator() : null);
                    }
                    catch (Exception error) { status = "Import did not finish. " + error.Message; }
                }
            }
            if (!string.IsNullOrEmpty(status)) EditorGUILayout.HelpBox(status, MessageType.None);
        }
        private static string Absolute(string assetPath)
            => Path.Combine(Project, assetPath.Replace('/', Path.DirectorySeparatorChar));
        private static void CreateAssetFolder(string parent, string name)
        {
            var path = parent + "/" + name;
            var guid = AssetDatabase.CreateFolder(parent, name);
            Require(!string.IsNullOrEmpty(guid) && AssetDatabase.GUIDToAssetPath(guid) == path,
                "Could not reserve exact destination: " + path);
            NoLinks(Absolute(path));
        }
        private static void WriteNew(string assetPath, byte[] bytes)
        {
            using (var s = new FileStream(Absolute(assetPath), FileMode.CreateNew, FileAccess.Write, FileShare.None))
                s.Write(bytes, 0, bytes.Length);
            AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceSynchronousImport);
        }
        private static Transform Child(string n, Transform parent, Vector3 pos)
        {
            var go = new GameObject(n);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = pos;
            return go.transform;
        }
        private static void RequireNewAsset(string path)
        {
            Require(!Exists(Absolute(path)) && !Exists(Absolute(path) + ".meta"),
                "Asset appeared during import; it was not overwritten: " + path);
        }
        private static string LayerFile(string target, string prefix, int index, string ext)
            => target + "/" + prefix + "-" + index.ToString("D2", CultureInfo.InvariantCulture) + ext;
        private static Shader DefaultLit()
        {
            var rp = UnityEngine.Rendering.GraphicsSettings.currentRenderPipeline;
            string pipeline = rp == null ? "" : rp.GetType().Name;
            var shader = pipeline.IndexOf("Universal", StringComparison.OrdinalIgnoreCase) >= 0
                ? Shader.Find("Universal Render Pipeline/Lit")
                : pipeline.IndexOf("HDRender", StringComparison.OrdinalIgnoreCase) >= 0 ? Shader.Find("HDRP/Lit") : Shader.Find("Standard");
            if (shader == null || !shader.isSupported) shader = Shader.Find("Unlit/Color");
            Require(shader != null && shader.isSupported, "No supported local Lit/Color shader. No packages were changed.");
            return shader;
        }
        private static void AddGeometry(Packet packet, string target, Transform root, Shader shader)
        {
            Transform visuals = Child("Exported 3D", root, Vector3.zero);
            Transform colliders = Child("Terrain and deck collision", root, Vector3.zero);
            for (int i = 0; i < packet.Geometry.layers.Length; i++)
            {
                var layer = packet.Geometry.layers[i];
                var positions = new Vector3[layer.positions.Length / 3];
                for (int j = 0; j < positions.Length; j++) positions[j] = MeshPoint(layer, j);
                var meshPath = LayerFile(target, "mesh", i, ".asset");
                RequireNewAsset(meshPath);
                var mesh = new Mesh { name = layer.name };
                if (positions.Length > 65535) mesh.indexFormat = UnityEngine.Rendering.IndexFormat.UInt32;
                mesh.vertices = positions;
                // The raw world axes are unchanged: preserve index order, so Cross(b-a,c-a)
                // still points up on terrain/deck in Unity's left-handed camera projection.
                mesh.triangles = layer.indices;
                mesh.RecalculateBounds();
                bool collider = ColliderLayer(layer.name);
                if (!collider) mesh.RecalculateNormals();
                AssetDatabase.CreateAsset(mesh, meshPath);
                var go = Child(layer.name + " " + i, collider ? colliders : visuals, Vector3.zero).gameObject;
                if (collider)
                {
                    var body = go.AddComponent<MeshCollider>();
                    body.convex = false;
                    body.sharedMesh = mesh;
                    Require(body.sharedMesh == mesh, "Unity did not assign the collider mesh.");
                    continue;
                }
                var materialPath = LayerFile(target, "color", i, ".mat");
                RequireNewAsset(materialPath);
                var m = new Material(shader) { name = "AST " + layer.name };
                var rgba = new Color(layer.color[0], layer.color[1], layer.color[2], 1);
                if (m.HasProperty("_BaseColor")) m.SetColor("_BaseColor", rgba);
                if (m.HasProperty("_Color")) m.SetColor("_Color", rgba);
                AssetDatabase.CreateAsset(m, materialPath);
                go.AddComponent<MeshFilter>().sharedMesh = mesh;
                go.AddComponent<MeshRenderer>().sharedMaterial = m;
            }
        }
        // Only a project-installed first-party runtime of the exact type/signature is optional.
        // Unlike a static assembly reference, this leaves legacy one-file imports usable.
        private static MethodInfo FindPlaytestConfigurator()
        {
            var signature = new[] { typeof(Camera), typeof(Vector3), typeof(Vector3), typeof(Vector3),
                typeof(float), typeof(float), typeof(float), typeof(float) };
            MethodInfo match = null;
            foreach (var type in TypeCache.GetTypesDerivedFrom<MonoBehaviour>())
            {
                if (type.FullName != "Bcm98.Ast.UnityBridge.ASTMapWalkTest" || type.IsAbstract || type.ContainsGenericParameters)
                    continue;
                if (match != null) return null;
                match = type.GetMethod("Configure", BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly,
                    null, signature, null);
                if (match == null || match.ReturnType != typeof(void)) return null;
            }
            return match;
        }
        private static void SavePlaytest(Packet p, string target, Scene scene, GameObject prefab, GameObject source, MethodInfo configure)
        {
            string file = target + "/" + PlaytestFile;
            RequireNewAsset(file);
            UnityEngine.Object.DestroyImmediate(source);
            Require(PrefabUtility.InstantiatePrefab(prefab, scene) != null, "Could not add the imported prefab to Playtest.");
            var rig = new GameObject("AST optional walk test");
            var walker = rig.AddComponent(configure.DeclaringType);
            Require(walker != null, "Could not create the optional AST test controller.");
            var camera = new GameObject("Playtest camera").AddComponent<Camera>();
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(.59f, .68f, .70f);
            camera.farClipPlane = 1000;
            camera.gameObject.AddComponent<AudioListener>();
            var sun = new GameObject("Playtest daylight").AddComponent<Light>();
            sun.type = LightType.Directional;
            sun.intensity = 1.25f;
            sun.transform.rotation = Quaternion.Euler(45, -35, 0);
            var m = p.Data;
            var spawn = Vec(m.spawn);
            var focus = m.route.Length > 1 ? Vec(m.route[1].position) : Vec(m.goal);
            configure.Invoke(walker, new object[] { camera, spawn, Vec(m.goal), focus, m.controller.speed,
                m.controller.jumpSpeed, m.controller.gravity, m.controller.eyeHeight });
            Require(EditorSceneManager.SaveScene(scene, file), "Could not save the optional test scene.");
        }
        private static bool InstalledSceneMatches(Packet p, string target, bool includePlaytest)
        {
            if (p.Geometry == null) return true;
            var source = Absolute(target + "/" + SceneFile);
            if (!Exists(source) || Hash(ReadBounded(source, SceneLimit)) != p.Data.sceneSha256) return false;
            for (int i = 0; i < p.Geometry.layers.Length; i++)
            {
                var mesh = LayerFile(target, "mesh", i, ".asset");
                if (!Exists(Absolute(mesh))) return false;
                NoLinks(Absolute(mesh));
                if (AssetDatabase.LoadAssetAtPath<Mesh>(mesh) == null) return false;
                if (!ColliderLayer(p.Geometry.layers[i].name))
                {
                    var material = LayerFile(target, "color", i, ".mat");
                    if (!Exists(Absolute(material))) return false;
                    NoLinks(Absolute(material));
                    if (AssetDatabase.LoadAssetAtPath<Material>(material) == null) return false;
                }
            }
            if (includePlaytest)
            {
                var test = target + "/" + PlaytestFile;
                if (!Exists(Absolute(test))) return false;
                NoLinks(Absolute(test));
                if (AssetDatabase.LoadAssetAtPath<SceneAsset>(test) == null) return false;
            }
            return true;
        }
        private static string ImportPacket(Packet p, MethodInfo configure)
        {
            bool includePlaytest = configure != null;
            Require(!EditorApplication.isPlayingOrWillChangePlaymode, "Stop Play mode before importing.");
            Require(PrefabStageUtility.GetCurrentPrefabStage() == null, "Exit Prefab Mode before importing.");
            NoLinks(Application.dataPath);
            string root = Absolute(TargetRoot), target = TargetRoot + "/" + p.Data.id;
            if (Exists(root)) { NoLinks(root); Require(AssetDatabase.IsValidFolder(TargetRoot), "ASTBridge folder is not a Unity asset folder."); }
            else CreateAssetFolder("Assets", "ASTBridge");
            if (Exists(Absolute(target)) || Exists(Absolute(target) + ".meta"))
            {
                NoLinks(Absolute(target));
                var receipt = Absolute(target + "/" + ReceiptName);
                var prefab = Absolute(target + "/" + PrefabName);
                if (Exists(receipt) && Exists(prefab))
                {
                    NoLinks(prefab);
                    var installedManifest = Absolute(target + "/manifest.json");
                    var installedAudio = Absolute(target + "/ambient.wav");
                    bool sameManifest = Exists(installedManifest) && Hash(ReadBounded(installedManifest, ManifestLimit)) == p.Sha;
                    bool sameAudio = p.AudioBytes == null ? !Exists(installedAudio) :
                        (Exists(installedAudio) && Hash(ReadBounded(installedAudio, WavLimit)) == p.Data.audio[0].sha256);
                    if (StrictUtf8.GetString(ReadBounded(receipt, 128)) == p.Sha + "\n" && sameManifest && sameAudio && InstalledSceneMatches(p, target, includePlaytest)
                        && AssetDatabase.LoadAssetAtPath<GameObject>(target + "/" + PrefabName) != null)
                        return "Already imported; no files changed.";
                }
                throw new IOException("Destination exists. Choose a new packet ID; existing assets were not changed.");
            }
            Shader shader = p.Geometry == null ? null : DefaultLit();
            CreateAssetFolder(TargetRoot, p.Data.id);
            AudioClip clip = null;
            if (p.AudioBytes != null)
            {
                string wav = target + "/ambient.wav";
                WriteNew(wav, p.AudioBytes);
                clip = AssetDatabase.LoadAssetAtPath<AudioClip>(wav);
                Require(clip != null, "Unity did not import the WAV. A partial output folder may remain.");
            }
            var before = SceneManager.GetActiveScene();
            var scratch = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Additive);
            try
            {
                Require(scratch.IsValid() && SceneManager.SetActiveScene(scratch), "Could not open scratch scene.");
                var sceneRoot = new GameObject(p.Data.title);
                bool isPlan = p.Data.schema == PlanSchema;
                if (p.Geometry != null) AddGeometry(p, target, sceneRoot.transform, shader);
                else
                {
                    var geometry = Child(isPlan ? "Semantic grid - no colliders" : "Blockout surfaces", sceneRoot.transform, Vector3.zero);
                    foreach (var b in p.Data.surfaces)
                    {
                        var shape = GameObject.CreatePrimitive(PrimitiveType.Cube);
                        if (isPlan) UnityEngine.Object.DestroyImmediate(shape.GetComponent<Collider>());
                        shape.name = b.id;
                        shape.transform.SetParent(geometry, false);
                        shape.transform.localPosition = Vec(b.center);
                        shape.transform.localScale = Vec(b.size, true);
                    }
                }
                var points = Child("Markers", sceneRoot.transform, Vector3.zero);
                var spawn = Child("Spawn", points, Vec(p.Data.spawn));
                Child("Goal", points, Vec(p.Data.goal));
                var route = Child("Grid route (not a NavMesh)", sceneRoot.transform, Vector3.zero);
                for (int i = 0; i < p.Data.route.Length; i++)
                    Child("Waypoint " + i.ToString("D4", CultureInfo.InvariantCulture), route, Vec(p.Data.route[i].position));
                if (clip != null)
                {
                    var audio = spawn.gameObject.AddComponent<AudioSource>();
                    audio.clip = clip; audio.loop = p.Data.audio[0].loop; audio.volume = p.Data.audio[0].volume;
                    audio.playOnAwake = false; audio.spatialBlend = 0;
                }
                if (isPlan) Require(sceneRoot.GetComponentsInChildren<Collider>(true).Length == 0, "A semantic plan must not add colliders.");
                var output = target + "/" + PrefabName;
                RequireNewAsset(output);
                var prefab = PrefabUtility.SaveAsPrefabAsset(sceneRoot, output, out bool saved);
                Require(saved && prefab != null, "Unity could not save the prefab. A partial output folder may remain.");
                if (includePlaytest) SavePlaytest(p, target, scratch, prefab, sceneRoot, configure);
            }
            finally
            {
                if (before.IsValid() && before.isLoaded) SceneManager.SetActiveScene(before);
                if (scratch.IsValid()) EditorSceneManager.CloseScene(scratch, true);
            }
            if (p.SceneBytes != null) WriteNew(target + "/" + SceneFile, p.SceneBytes);
            WriteNew(target + "/manifest.json", p.ManifestBytes);
            WriteNew(target + "/" + ReceiptName, StrictUtf8.GetBytes(p.Sha + "\n"));
            return "Imported " + target + "/" + PrefabName + (includePlaytest
                ? ". Open Playtest.unity standalone to try movement." : ". Drag the prefab into a scene when ready.");
        }
    }
}
