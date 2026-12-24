"""The login surface is public. Changing or exporting it needs app_config."""

from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from PIL import Image

from octop.api.app import _LOGO_FILES, _branded_asset, _branded_dashboard
from octop.infra.branding import MAX_BYTES

ADMIN = "/api/admin/app-config/branding"
PUBLIC = "/api/branding"
DEFAULT = {
    "mark": False,
    "use_mark": False,
    "revision": "",
    "show_version": True,
    "light": False,
    "dark": False,
}


def png(width=100, height=100, *, animated=False):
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
        asset = _branded_asset(slot, server)
        if slot == "light":
            assert asset is None
        else:
            assert asset is not None and asset.media_type == "image/png"
    html = _branded_dashboard(index, server).body
    assert b"/prefix/api/branding/image?slot=dark" in html
    assert b"/prefix/logo_horizontal_dark.png" in html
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
    for binary in (
        b"<svg/>",
        b"x" * (MAX_BYTES + 1),
        png(4097, 1),
        png(200, 100, animated=True),
        png(200, 100)[:30],
    ):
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
        data={"show_version": "true", "use_mark": "true"},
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


async def test_independent_slots_and_optional_reuse(env, tmp_path):
    client, server, admin = env
    index = tmp_path / "index.html"
    index.write_text(
        '<img src="/logo_horizontal_dark.png"><img src="/logo_horizontal_white.png"><link href="/favico.svg"><link href="/manifest.json">'
    )

    async def save(**fields):
        files = {
            slot: (slot + ".png", fields.pop(slot))
            for slot in ("mark", "light", "dark")
            if slot in fields
        }
        response = await client.put(
            ADMIN, headers=admin, data={"show_version": "true", **fields}, files=files
        )
        assert response.status_code == 200, response.text
        return response.json()

    async def exported():
        response = await client.get(ADMIN + "/archive", headers=admin)
        with ZipFile(BytesIO(response.content)) as archive:
            return set(archive.namelist())

    mark = await save(mark=png())
    assert mark["mark"] and not mark["use_mark"]
    assert _branded_asset("light", server) is _branded_asset("dark", server) is None
    assert _branded_dashboard(index, server).body.count(b"logo_horizontal") == 2
    files = await exported()
    assert len(files) == 22
    assert all("horizontal" not in name and not name.startswith("docs/") for name in files)

    reused = await save(use_mark="true")
    assert reused["revision"] != mark["revision"]
    assert _branded_asset("light", server).body == _branded_asset("mark", server).body
    assert len(await exported()) == 27
    assert await save(use_mark="false") == mark

    # Clear only the main icon, retain a custom wordmark and leave the favicon built in.
    light = await save(light=png(200, 100), clear="mark")
    assert light["light"] and not light["mark"] and not light["dark"]
    assert _branded_asset("mark", server) is None
    assert _branded_asset("dark", server) is None
    html = _branded_dashboard(index, server).body
    assert b"slot=light" in html and b"/favico.svg" in html and b"/manifest.json" in html
    assert all(
        "image?" not in icon["src"]
        for icon in (await client.get(PUBLIC + "/manifest.webmanifest")).json()["icons"]
    )
    assert len(await exported()) == 3
    original = _branded_asset("light", server).body
    await save(mark=png(), dark=png(500, 100))
    assert _branded_asset("light", server).body == original
    assert len(await exported()) == 27
    assert await save(reset="true") == DEFAULT
    assert (await save(dark=png(300, 100)))["dark"]
    assert len(await exported()) == 2
    assert await save(clear="dark") == DEFAULT


async def test_bad_ratios_are_rejected_before_publishing(env):
    client, _, admin = env
    stored = await client.put(
        ADMIN, headers=admin, data={"show_version": "true"}, files={"mark": ("icon.png", png())}
    )
    assert stored.status_code == 200
    for slot, width, height in (
        ("mark", 640, 960),
        ("mark", 100, 99),
        ("mark", 500, 100),
        ("light", 199, 100),
        ("dark", 501, 100),
        ("light", 300, 300),
    ):
        result = await client.put(
            ADMIN,
            headers=admin,
            data={"show_version": "false"},
            files={slot: ("poster.png", png(width, height))},
        )
        assert result.status_code == 400
        details = result.json()["error"]["details"]
        assert details["slot"] == slot
        assert f"{width} × {height}" in details["detail"]
        assert (await client.get(PUBLIC)).json() == stored.json()

    # EXIF rotation changes which edge is the width.
    buf = BytesIO()
    image = Image.new("RGB", (300, 100), "red")
    exif = Image.Exif()
    exif[274] = 6
    image.save(buf, "JPEG", exif=exif)
    result = await client.put(
        ADMIN,
        headers=admin,
        data={"show_version": "false"},
        files={"light": ("rotated.jpg", buf.getvalue())},
    )
    assert result.status_code == 400 and "100 × 300" in result.json()["error"]["details"]["detail"]
    assert (await client.get(PUBLIC)).json() == stored.json()
