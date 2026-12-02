# Reference results from Dark STL's Mesh and Displace geometry (subdivide.py,
# seams.py, integrate.py, room.py, textures/heightmap.py) on small models,
# written as JSON for relief-darkstl.test.ts to compare. The input meshes are
# written too, so the test starts from exactly what Dark STL started from.
# Run with Dark STL's source and tests on the path (numpy and scipy needed):
#   PYTHONPATH=<dark-stl>/src:<dark-stl>/tests python -s -P relief_darkstl.py > relief-darkstl.json
import json

import numpy as np
from scipy import ndimage

from darkstl.geometry.mesh import TriMesh
from darkstl.geometry.integrate import SlopeLayer, integrate_on_mesh
from darkstl.geometry.room import keep_thin_parts, measure_room, thickness
from darkstl.geometry.seams import seam_consistent_heights
from darkstl.geometry.subdivide import subdivide_max_edge, subdivide_to_vertex_count
from darkstl.textures import heightmap as H
from test_geometry import cube_trimesh, tube_trimesh


def flat(a, digits=None):
    a = np.asarray(a, np.float64).ravel()
    return [float(x) for x in (a if digits is None else np.round(a, digits))]


def dump(m: TriMesh):
    return {
        "v": flat(m.vertices), "f": [int(x) for x in m.faces.ravel()],
        "uv": None if m.corner_uvs is None else flat(m.corner_uvs),
        "n": None if m.corner_normals is None else flat(m.corner_normals),
        "mat": [int(x) for x in m.face_material],
    }


def volume(m: TriMesh) -> float:
    t = m.triangles()
    return float(np.einsum("ij,ij->i", t[:, 0], np.cross(t[:, 1], t[:, 2])).sum() / 6)


def stats(m: TriMesh):
    e = m.edge_lengths()
    return {"vertices": int(m.n_vertices), "faces": int(m.n_faces), "volume": volume(m),
            "sum": flat(m.vertices.sum(0)), "sq": float((m.vertices ** 2).sum()),
            "edge_max": float(e.max()), "edge_median": float(np.median(e))}


def radial(m):
    return np.linalg.norm(m.vertices[:, :2], axis=1)


out = {}

# --- subdivision -----------------------------------------------------------
cube = cube_trimesh()
tube = tube_trimesh(radius=0.03, segments=16)
capped = tube_trimesh(radius=0.03, segments=12, caps=True)
out["meshes"] = {"cube": dump(cube), "tube": dump(tube), "capped": dump(capped)}

sub = {}
s = subdivide_max_edge(cube, 0.1)
sub["cube_0.1"] = stats(s)
s = subdivide_max_edge(cube, 0.1, smooth=0.5)
sub["cube_0.1_smooth"] = stats(s)
s = subdivide_max_edge(tube, 0.004)
sub["tube_flat"] = {**stats(s), "rmin": float(radial(s).min()), "rmax": float(radial(s).max())}
s = subdivide_max_edge(tube, 0.004, smooth=0.5)
sub["tube_round"] = {**stats(s), "rmin": float(radial(s).min()), "rmax": float(radial(s).max()),
                     "normals_sum": flat(s.corner_normals.astype(np.float64).sum((0, 1)))}
s = subdivide_max_edge(capped, 0.004, smooth=0.5)
sub["capped_round"] = {**stats(s), "rmin": float(radial(s).min()), "rmax": float(radial(s).max())}
for name, m in (("cube", cube), ("tube", tube)):
    for target in (2000, 5000):
        s = subdivide_to_vertex_count(m, target, smooth=0.5)
        sub[f"{name}_to_{target}"] = stats(s)
out["subdivide"] = sub

# --- seams: the cube's six islands, each with its own constant ----------------
seams = {}
for target in (0.1, 0.04):  # longest edges: no ties for numpy to break
    c = subdivide_max_edge(cube_trimesh(), target)
    p = c.vertices[c.faces]
    smooth = 0.01 * np.sin(4 * p[..., 0]) * np.cos(3 * p[..., 1])
    fn = c.face_normals()
    side = np.argmax(np.abs(fn), axis=1) * 2 + (fn.max(axis=1) > 0.5)
    uv = c.corner_uvs.copy()
    uv[..., 0] = (0.8 * uv[..., 0] + 0.1 + side[:, None]) / 6
    c.corner_uvs = uv
    offsets = np.random.default_rng(1).uniform(-0.05, 0.05, 6)
    corner = smooth + offsets[side][:, None]
    fixed = seam_consistent_heights(c, corner)
    edges, _ = c.edges_unique()
    naive = np.bincount(c.faces.ravel(), weights=corner.ravel()) / np.bincount(c.faces.ravel())
    step = lambda h: float(np.abs(h[edges[:, 0]] - h[edges[:, 1]]).max())
    seams[str(target)] = {"offsets": flat(offsets), "vertices": int(c.n_vertices),
                          "step_naive": step(naive), "step_fixed": step(fixed),
                          "mean": float(fixed.mean()), "std": float(fixed.std()),
                          "heights": flat(fixed) if target == 0.1 else None}
out["seams"] = seams

# --- integration on a mesh: a 16 x 16 grid plane, slopes of a known height ----
N, S = 16, 32
xs = np.linspace(0, 1, N + 1)
gx, gy = np.meshgrid(xs, xs, indexing="xy")
verts = np.stack([gx.ravel(), gy.ravel(), np.zeros(gx.size)], 1)
faces = []
for j in range(N):
    for i in range(N):
        a = j * (N + 1) + i
        faces += [[a, a + 1, a + N + 2], [a, a + N + 2, a + N + 1]]
faces = np.array(faces)
uv = np.stack([verts[:, 0], 1 - verts[:, 1]], 1)[faces].astype(np.float32)
plane = TriMesh(verts, faces, uv)
tx, ty = np.meshgrid((np.arange(S) + 0.5) / S, (np.arange(S) + 0.5) / S, indexing="xy")
# height in texels: h = 2 sin(2 pi x) cos(2 pi y); p = dh/dx per texel, q = dh/dy per texel (y down)
pslope = (2 * 2 * np.pi / S * np.cos(2 * np.pi * tx) * np.cos(2 * np.pi * ty)).astype(np.float32)
qslope = (-2 * 2 * np.pi / S * np.sin(2 * np.pi * tx) * np.sin(2 * np.pi * ty)).astype(np.float32)
layer = SlopeLayer(pslope, qslope, 1.0 / S)
integ = {"plane": dump(plane), "p": flat(pslope), "q": flat(qslope), "size": S, "texel": 1.0 / S}
for name, screen, ek in (("screen_0.5", 0.5, 0.0), ("screen_0.1", 0.1, 0.0), ("edge_keeping", 0.5, 0.7)):
    h = integrate_on_mesh(plane, {0: layer}, screen, edge_keeping=ek)
    integ[name] = flat(h)
out["integrate"] = integ

# --- picture maps -----------------------------------------------------------
W = 24
ix, iy = np.meshgrid(np.arange(W), np.arange(W), indexing="xy")
hh = 3 * np.sin(2 * np.pi * ix / W) + 2 * np.cos(4 * np.pi * iy / W)
pp, qq = np.gradient(hh, axis=1), np.gradient(hh, axis=0)
rgba = H.slopes_to_normal_map(pp, qq, "opengl")
maps = {"size": W, "rgba": [int(x) for x in rgba.ravel()]}
p, q = H.normal_map_slopes(rgba, "opengl")
maps["p"], maps["q"] = flat(p), flat(q)
maps["bias"] = list(H.slope_bias(p, q))
maps["integrated"] = flat(H.integrate_slopes(p, q))
maps["gauss_reflect"] = flat(ndimage.gaussian_filter(hh.astype(np.float32), 1.7, mode="reflect"))
maps["gauss_wrap"] = flat(ndimage.gaussian_filter(hh.astype(np.float32), 2.3, mode="wrap"))
maps["height_detail"] = flat(H.height_from_normal_map(rgba, "opengl", detail_fraction=1 / 16).height)
rng = np.random.default_rng(3)
uvq = rng.uniform(-0.5, 1.5, (40, 2))
maps["uv"] = flat(uvq)
maps["bicubic"] = flat(H.sample_bicubic(hh.astype(np.float32), uvq))
maps["bilinear"] = flat(H.sample_bilinear(hh.astype(np.float32), uvq))
out["maps"] = maps

# --- room: a thin slab, evenly spaced -------------------------------------------
def slab(sx, sy, sz):
    v = np.array([[x, y, z] for z in (0, sz) for y in (0, sy) for x in (0, sx)], float)
    f = np.array([[0, 2, 3], [0, 3, 1], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4],
                  [2, 6, 7], [2, 7, 3], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]])
    return TriMesh(v, f)


plate = subdivide_to_vertex_count(slab(1.0, 0.6, 0.05), 4000)
room = measure_room(plate, 0.3)
heights = np.full(plate.n_vertices, 0.04)
heights[plate.vertices[:, 2] < 0.025] = -0.04  # the bottom pushed in: through the plate unless capped
kh, kn, info = keep_thin_parts(plate, heights)
th = thickness(plate)
top = plate.vertices[:, 2] > 0.025
out["room"] = {
    "plate": dump(plate), "vertices": int(plate.n_vertices),
    "inward_median": float(np.median(room.inward)), "outward_median": float(np.median(np.minimum(room.outward, 1e9))),
    "inward_top_mean": float(room.inward[top].mean()),
    "kept_max": float(np.abs(kh).max()), "kept_mean": float(np.abs(kh).mean()),
    "capped": int(info.get("capped", 0)), "info": {k: (float(v) if isinstance(v, (int, float, np.floating, np.integer)) else str(v)) for k, v in info.items()},
    "thickness_median": float(np.median(th)), "thickness_top_mean": float(th[top].mean()),
}

print(json.dumps(out))
