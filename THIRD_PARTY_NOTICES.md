# Third-party notices

- **Three.js r187**, MIT: the selected upstream JavaScript code and package metadata are in vendor/three with its original [LICENSE](vendor/three/LICENSE). The six runtime file hashes are in registry/three.lock.json.
- **Samples**, CC0-1.0: newly created synthetic image and mesh checks, not game assets or private inputs. See samples/README.md.
- **Python / Pillow / psutil**: separate packages installed by the operator (Python Software Foundation license, [Pillow 13.0.0 MIT-CMU](https://github.com/python-pillow/Pillow/blob/13.0.0/LICENSE), and BSD-3-Clause respectively). No executable or wheel for these packages is included.
- **Node.js**: separately supplied, not in this archive. Only the user's explicit consent on compatible Windows x64 can trigger retrieving a specific official executable pinned by size/SHA-256. The upstream Windows artifact hash comes from the Node.js release SHA256 manifest; its signing key fingerprint is 5BE8A3F6C8A5C01D106C0AD820B1A390B168D356. This is distinct from Authenticode or native execution, which were not tested. See the [Node.js license notices](https://github.com/nodejs/node/blob/v26.15.0/LICENSE).
- No Blender or bpy code, proprietary models, user content or credentials are distributed by this preview.
