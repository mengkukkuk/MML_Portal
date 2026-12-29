"""How long a browser may keep each of the site's files."""
import pytest
from fastapi import HTTPException

import main


def test_uploaded_models_are_kept_and_the_rest_of_the_library_is_checked():
    assert main.static_headers("digital-twin/uploads/a.glb") == {"Cache-Control": "public, max-age=31536000, immutable"}
    assert main.static_headers("digital-twin/models.json") == {"Cache-Control": "no-cache"}
    assert main.static_headers("digital-twin/other/hello3d.glb") == {"Cache-Control": "no-cache"}
    assert main.static_headers("favicon.svg") == {}


def test_a_missing_model_is_never_answered_with_the_app_page(tmp_path):
    (tmp_path / "index.html").write_text("app")
    (tmp_path / "digital-twin" / "uploads").mkdir(parents=True)
    (tmp_path / "digital-twin" / "uploads" / "a.glb").write_bytes(b"glTF")
    root = str(tmp_path)
    assert main.site_file(root, "digital-twin/uploads/a.glb").headers["cache-control"].endswith("immutable")
    for gone in ("digital-twin/uploads/gone.glb", "api/nope"):
        with pytest.raises(HTTPException) as refused:
            main.site_file(root, gone)
        assert refused.value.status_code == 404
    assert main.site_file(root, "digital-twin").path == str(tmp_path / "index.html")
    assert main.site_file(root, "../secret.txt").path == str(tmp_path / "index.html")
