# Reference results from Dark STL's clean.py on the models its tests build and
# on a figure (a body in a coat, a lining, a cape, a two-sided scarf, a head
# with a hole), written as JSON for clean-darkstl.test.ts to compare.
# Run with Dark STL's source and tests on the path:
#   PYTHONPATH=<dark-stl>/src:<dark-stl>/tests python clean_darkstl.py > clean-darkstl.json
import json

import numpy as np

from darkstl import clean as C
from darkstl.geometry.mesh import concatenate
from test_clean import body_and_cuirass, box, sheet, sphere


def flipped(m):
    from darkstl.geometry.mesh import TriMesh
    return TriMesh(m.vertices, m.faces[:, ::-1], m.corner_uvs, m.face_material, m.face_group)


def rows(m, ops):
    got = C.apply(m, C.CleanList.of(ops))
    return {"faces": int(got.mesh.n_faces), "vertices": int(got.mesh.n_vertices), "rows": [r["text"] for r in got.rows]}


out = {}

# the body under a cuirass
_, _, m = body_and_cuirass()
out["cuirass"] = {"hidden0": int(len(C.find_hidden_faces(m, 0.0))), "hidden30": int(len(C.find_hidden_faces(m, 0.03))),
                  "faces": int(m.n_faces)}

# sheets
body = sphere(r=0.15, group=0)
cape = sheet((-0.2, 0.2, -0.3), (0.4, 0, 0), (0, 0, 0.5), n=10, group=0)
cloth = sheet((-0.2, -0.6, -0.1), (0.3, 0, 0), (0, 0, 0.3), n=6, group=1)
flap = box((0.5, -0.1, 0), (0.7, -0.0997, 0.2), n=4, group=2)
m = concatenate([body, cape, cloth, flipped(cloth), flap])
regions, more = C.find_sheets(m, 0.0005)
out["sheets"] = {"regions": [[r.kind, int(len(r.faces)), round(r.area * 1e4, 4)] for r in regions], "more": int(more)}

# the figure: a body in a coat, a lining inside the body, a cape, a two-sided scarf, a head with a small hole
def figure():
    body = box((-0.15, -0.1, 0), (0.15, 0.1, 1.8), n=36, group=0, material=0)
    head = sphere((0, 0, 1.95), r=0.12, group=1, material=0)
    head = head.subset(~np.isin(np.arange(head.n_faces), [100, 101]))
    coat = box((-0.22, -0.17, 0.5), (0.22, 0.17, 1.55), n=8, group=2, material=1, open_ends=True)
    lining = box((-0.13, -0.08, 0.7), (0.13, 0.08, 1.4), n=4, group=3, material=2)
    cape = sheet((-0.25, 0.3, 0.3), (0.5, 0, 0), (0, 0, 1.3), n=10, group=4, material=3)
    scarf = sheet((-0.1, -0.4, 1.6), (0.2, 0, 0), (0, 0, 0.15), n=4, group=5, material=3)
    return concatenate([body, head, coat, lining, cape, scarf, flipped(scarf)])


fig = figure()
parts = C.find_hidden_parts(fig)
regions, more = C.find_sheets(fig, 0.0005)
out["figure"] = {
    "faces": int(fig.n_faces), "vertices": int(fig.n_vertices),
    "hidden_parts": sorted(int(len(p)) for p in parts),
    "hidden_part_groups": sorted({int(g) for p in parts for g in fig.face_group[p]}),
    "hidden0": int(len(C.find_hidden_faces(fig, 0.0))), "hidden30": int(len(C.find_hidden_faces(fig, 0.03))),
    "sheets": [[r.kind, int(len(r.faces))] for r in regions], "sheets_more": int(more),
    "holes": [[len(loop), round(across, 6)] for loop, across in C.find_holes(fig, 0.06)],
    "flood": int(len(C.FaceGraph(fig).flood(0, 30))),
    "list": rows(fig, [{"op": "remove", "kind": "hidden_parts"}, {"op": "remove", "kind": "hidden_faces", "depth_mm": 30},
                       {"op": "remove", "kind": "sheets", "thickness_mm": 0.5, "sheet_kinds": ["open"]},
                       {"op": "fill_holes", "size_mm": 60}, {"op": "dedupe"}, {"op": "weld", "distance_mm": 0.01},
                       {"op": "fix_normals"}]),
    "list_sheets_first": rows(fig, [{"op": "remove", "kind": "sheets", "thickness_mm": 0.5}, {"op": "remove", "kind": "hidden_parts"}]),
}
print(json.dumps(out))
