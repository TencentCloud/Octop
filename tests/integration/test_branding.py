"""The login surface is public. Changing or exporting it needs app_config."""

from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from PIL import Image

from octop.api.app import _LOGO_FILES, _branded_asset, _branded_dashboard
from octop.infra.branding import MAX_BYTES

ADMIN = "/api/admin/app-config/branding"
PUBLIC = "/api/branding"
DEFAULT = {"revision": "", "show_version": True, "light": False, "dark": False}


def png(width=100, height=60, *, animated=False):
    output = BytesIO()
    frames = [Image.new("RGB", (width, height), "red")] if animated else []
    Image.new("RGB", (width, height), "blue").save(
        output, "PNG", save_all=animated, append_images=frames
    )
    return output.getvalue()


async def test_before_setup(app_client):
    client, _, _home = app_client
    assert (await client.get(PUBLIC)).json() == DEFAULT
    assert (await client.get(PUBLIC + "/manifest.webmanifest")).status_code == 200
    assert (await client.get(PUBLIC + "/image?slot=mark")).status_code == 404
    assert (await client.put(ADMIN, data={"show_version": "false"})).status_code == 503


async def test_permissions_and_publication(env_admin_alice, tmp_path):
    client, server, admin, alice = env_admin_alice
    for headers, status in (({}, 401), (alice, 403)):
        assert (
            await client.put(ADMIN, headers=headers, data={"show_version": "false"})
        ).status_code == status
        assert (await client.get(ADMIN + "/archive", headers=headers)).status_code == status
    assert (await client.get(ADMIN + "/archive", headers=admin)).status_code == 404
    assert (await client.get(PUBLIC + "/image?slot=jwt")).status_code == 422

    async def save(**kwargs):
        response = await client.put(ADMIN, headers=admin, **kwargs)
        assert response.status_code == 200, response.text
        assert response.json() == (await client.get(PUBLIC)).json()
        return response.json()

    hidden = {"show_version": "false"}
    assert await save(data=hidden) == {**DEFAULT, "show_version": False}
    view = await save(
        data=hidden, files={"mark": ("icon.png", png()), "dark": ("dark.png", png(120, 40))}
    )
    assert view["dark"] and not view["light"] and view["revision"]
    index = tmp_path / "index.html"
    index.write_text(
        '<img src="/prefix/logo_horizontal_white.png"><img src="/prefix/logo_horizontal_dark.png"><link href="/prefix/manifest.json">'
    )
    assert len(_LOGO_FILES) == 9
    for slot in _LOGO_FILES.values():
        assert _branded_asset(slot, server).media_type == "image/png"
    html = _branded_dashboard(index, server).body
    assert b"/prefix/api/branding/image?slot=dark" in html
    assert b"/prefix/api/branding/image?slot=mark" in html
    assert b"/prefix/api/branding/manifest.webmanifest" in html

    manifest = (await client.get(PUBLIC + "/manifest.webmanifest")).json()
    for icon in manifest["icons"]:
        assert view["revision"] in icon["src"]
        url = PUBLIC + "/" + icon["src"]
        res = await client.get(url)
        assert res.headers["content-type"] == "image/png"
        size = int(icon["sizes"].split("x")[0])
        assert Image.open(BytesIO(res.content)).size == (size, size)
        assert (
            await client.get(url, headers={"If-None-Match": res.headers["etag"]})
        ).status_code == 304

    assert await save(data={"show_version": "true"}) == {**view, "show_version": True}
    assert (await client.get(PUBLIC + "/image?slot=dark")).status_code == 200
    cleared = await save(data={**hidden, "clear": "dark"})
    assert cleared["revision"] != view["revision"] and not cleared["dark"]
    assert (await client.get(PUBLIC + "/image?slot=dark")).status_code == 404
    assert await save(data={**hidden, "reset": "true"}) == {**DEFAULT, "show_version": False}
    assert (await client.get(PUBLIC + "/image?slot=mark")).status_code == 404
    assert _branded_asset("mark", server) is None


async def test_rejected_uploads_do_not_publish(env):
    client, _, admin = env
    for binary in (b"<svg/>", b"x" * (MAX_BYTES + 1), png(4097, 1), png(animated=True), png()[:30]):
        result = await client.put(
            ADMIN,
            headers=admin,
            data={"show_version": "false"},
            files={"mark": ("m.png", png()), "light": ("x.png", binary)},
        )
        assert result.status_code == 400, result.text
        assert (await client.get(PUBLIC)).json() == DEFAULT


async def test_archive_matches_project_assets(env):
    client, _, admin = env
    res = await client.put(
        ADMIN,
        headers=admin,
        data={"show_version": "true"},
        files={"mark": ("../mark.png", png()), "light": ("light.png", png(200, 50))},
    )
    assert res.status_code == 200
    response = await client.get(ADMIN + "/archive", headers=admin)
    assert response.status_code == 200
    root = Path(__file__).resolve().parents[2]
    with ZipFile(BytesIO(response.content)) as archive:
        assert len(set(archive.namelist())) == 27
        for name in archive.namelist():
            assert "\\" not in name and ".." not in name and not name.startswith("/")
            assert (root / name).is_file(), name
            data = archive.read(name)
            if name.endswith(".svg"):
                assert b"data:image/png;base64," in data
                assert b"<script" not in data
            else:
                with Image.open(BytesIO(data)) as image:
                    if name.endswith("horizontal_dark.png"):
                        assert image.size == (200, 50)
                    elif name.endswith("horizontal_white.png"):
                        assert image.size == (100, 100)
                    else:
                        with Image.open(root / name) as original:
                            assert (image.size, image.format) == (original.size, original.format)
                    image.load()
