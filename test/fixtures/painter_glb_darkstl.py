"""Writes the Model Painter fixture: Dark STL's For Model Painter GLBs and where Dark STL puts the mesh."""
import json
import os
import shutil
from pathlib import Path

import numpy as np
from test_animation import FRAMES
from test_app import home, make_service, wait  # noqa: F401
from test_posing import _open, game  # noqa: F401

from darkstl.model import MeshOptions

OUT = Path(os.environ["MP_OUT"])


def _sorted(a):
    return np.unique(np.round(np.asarray(a, np.float64), 6), axis=0)


def test_make(home, game, tmp_path):  # noqa: F811
    s = make_service(home)
    wait(s, s.call("folder_add", {"path": str(game)})["job"])
    _, m = _open(s, "c2000")
    out = wait(s, s.call("export", {"sid": m["sid"], "which": "original", "folder": str(tmp_path), "name": "c2000",
                                    "preset": "painter", "pose": ["a000_003000", 5], "bones": {"hand": [0, 0, 45]}})["job"])
    shutil.copy(out["path"], OUT / "darkstl-painter.glb")
    model = s.sessions[m["sid"]].model
    ref = {"names": list(model.rig.names), "frames": FRAMES, "posed": {}, "animations": out["animations"]}

    def mm(mesh):  # Z up, millimetres, as Model Painter keeps it
        return (_sorted(mesh.vertices) * 1000).round(3).tolist()

    ref["exported"] = mm(model.build_mesh(MeshOptions(pose=("a000_003000", 5), bones={"hand": (0, 0, 45)})))
    for name in ("a000_000000", "a000_003000"):
        for f in (0, 3, FRAMES - 1):
            ref["posed"][f"{name}@{f}"] = mm(model.build_mesh(MeshOptions(pose=(name, f))))
    job = s.call("enhance", {"sid": m["sid"], "settings": {"target_vertices": 1000, "source": "none"}, "step": "mesh"})
    wait(s, job["job"])
    enh = wait(s, s.call("export", {"sid": m["sid"], "which": "enhanced", "folder": str(tmp_path), "name": "enh",
                                    "preset": "painter"})["job"])
    shutil.copy(enh["path"], OUT / "darkstl-painter-enhanced.glb")
    ref["enhanced_note"] = enh.get("animations_note")
    (OUT / "darkstl-painter.json").write_text(json.dumps(ref))
