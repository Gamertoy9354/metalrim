# Blender side of the people pipeline: reads the Rocketbox FBX files and dumps plain arrays for the Node tools. Run through
#   node tools/blender.mjs tools/people/extract.py -- avatars <out dir> <file.fbx> [...]
#   node tools/blender.mjs tools/people/extract.py -- clips   <out dir> <file.fbx> [...]
#
# Output per file: <name>.json (header) + <name>.bin (little-endian arrays in the order of header["arrays"]).
# Everything is converted to the axes of the game: metres, +Y up, the person looks along +Z, +X is the person's left.
import bpy, sys, json, time
import numpy as np
from mathutils import Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
mode, out, files = argv[0], argv[1], argv[2:]
# Blender: X = the person's left, -Y = forward, Z = up  ->  game: X, Y up, Z forward.
TO_GAME = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))


def write(name, header, arrays):
    header['arrays'] = [{'name': n, 'type': str(a.dtype), 'shape': list(a.shape)} for n, a in arrays]
    with open(f'{out}/{name}.bin', 'wb') as f:
        for _, a in arrays:
            f.write(a.astype(a.dtype.newbyteorder('<')).tobytes())
    with open(f'{out}/{name}.json', 'w') as f:
        json.dump(header, f)


def pose_arrays(matrices):
    """World matrices (n, 4, 4) with uniform scale -> joint positions and unit quaternions xyzw."""
    pos = np.array([m.translation[:] for m in matrices], dtype=np.float32)
    rot = np.array([(q.x, q.y, q.z, q.w) for q in (m.to_quaternion() for m in matrices)], dtype=np.float32)
    return pos, rot


for path in files:
    t0 = time.time(); name = path.replace('\\', '/').split('/')[-1].split('.')[0]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.wm.fbx_import(filepath=path)
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    if mode == 'avatars':
        ob = max((o for o in bpy.data.objects if o.type == 'MESH'), key=lambda o: len(o.data.polygons)); me = ob.data
        bones = [b.name.replace('Bip01 ', '') for b in arm.data.bones]; index = {b: i for i, b in enumerate(bones)}
        rest = [TO_GAME @ arm.matrix_world @ b.matrix_local for b in arm.data.bones]; jp, jr = pose_arrays(rest)
        # The mesh is stored in its bind pose; the armature modifier is not evaluated.
        w = np.array(TO_GAME @ ob.matrix_world, dtype=np.float64); n = len(me.vertices)
        co = np.empty(n * 3, dtype=np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
        pos = (co @ w[:3, :3].T + w[:3, 3]).astype(np.float32)
        me.calc_loop_triangles(); nt = len(me.loop_triangles)
        tri = np.empty(nt * 3, dtype=np.int32); me.loop_triangles.foreach_get('vertices', tri)
        loops = np.empty(nt * 3, dtype=np.int32); me.loop_triangles.foreach_get('loops', loops)
        mat = np.empty(nt, dtype=np.int32); me.loop_triangles.foreach_get('material_index', mat)
        uvs = np.empty(len(me.loops) * 2, dtype=np.float32); me.uv_layers[0].data.foreach_get('uv', uvs); uv = uvs.reshape(-1, 2)[loops]
        nor = np.empty(len(me.loops) * 3, dtype=np.float32); me.corner_normals.foreach_get('vector', nor)
        nw = np.linalg.inv(w[:3, :3]).T; nor = (nor.reshape(-1, 3)[loops] @ nw.T); nor /= np.linalg.norm(nor, axis=1, keepdims=True) + 1e-12
        groups = [index[g.name.replace('Bip01 ', '')] for g in ob.vertex_groups]
        bi = np.zeros((n, 4), dtype=np.uint8); bw = np.zeros((n, 4), dtype=np.float32)
        for i, v in enumerate(me.vertices):
            gs = sorted(((g.weight, groups[g.group]) for g in v.groups), reverse=True)[:4]; s = sum(g[0] for g in gs) or 1
            for k, (a, b) in enumerate(gs):
                bi[i, k] = b; bw[i, k] = a / s
        header = {'name': name, 'bones': bones, 'parents': [index[b.parent.name.replace('Bip01 ', '')] if b.parent else -1 for b in arm.data.bones], 'materials': [m.name for m in me.materials]}
        write(name, header, [('jointPos', jp), ('jointRot', jr), ('pos', pos), ('tri', tri.astype(np.uint32)), ('uv', uv.astype(np.float32)), ('normal', nor.astype(np.float32)), ('mat', mat.astype(np.uint8)), ('boneIndex', bi), ('boneWeight', bw)])
        print(name, n, 'vertices', nt, 'triangles', [m.name for m in me.materials], round(time.time() - t0, 2), 's')
    else:
        keep = [b for b in arm.pose.bones if not b.name.endswith('Nub') and not any(k in b.name for k in ('Eye', 'Mouth', 'Lip', 'lip', 'Jaw', 'Cheek', 'Masseter', 'Caninus', 'Tongue', 'Nose'))]
        bones = [b.name.replace('Bip01 ', '') for b in keep]; index = {b: i for i, b in enumerate(bones)}
        ranges = [a.frame_range for a in bpy.data.actions]; f0 = int(round(min(r[0] for r in ranges))); f1 = int(round(max(r[1] for r in ranges)))
        sc = bpy.context.scene; pos = np.empty((f1 - f0 + 1, len(keep), 3), dtype=np.float32); rot = np.empty((f1 - f0 + 1, len(keep), 4), dtype=np.float32)
        root = np.empty((f1 - f0 + 1, 7), dtype=np.float32); helper = bpy.data.objects.get('MotionExtractionHelper'); help_ = np.zeros((f1 - f0 + 1, 7), dtype=np.float32)
        for f in range(f0, f1 + 1):
            sc.frame_set(f); w = TO_GAME @ arm.matrix_world
            pos[f - f0], rot[f - f0] = pose_arrays([w @ b.matrix for b in keep])
            p, r = pose_arrays([w]); root[f - f0] = np.concatenate([p[0], r[0]])
            if helper: p, r = pose_arrays([TO_GAME @ helper.matrix_world]); help_[f - f0] = np.concatenate([p[0], r[0]])
        header = {'name': name, 'fps': sc.render.fps / sc.render.fps_base, 'frames': f1 - f0 + 1, 'bones': bones, 'parents': [index[b.parent.name.replace('Bip01 ', '')] if b.parent else -1 for b in keep]}
        write(name, header, [('pos', pos), ('rot', rot), ('root', root), ('helper', help_)])
        print(name, f1 - f0 + 1, 'frames', round(time.time() - t0, 2), 's')
