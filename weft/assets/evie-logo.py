#!/usr/bin/env python3
"""
Generate all Evie brand icons and in-app mascot assets from the two canonical Disney/Pixar
Buttercream Plush RGBA masters in weft/assets/sources/:
  - evie-duck-head.png     -> Logo / mark touchpoints (macOS Dock, Favicon/PWA, sidebar 20px, tool rows 16px)
  - evie-duck-fullbody.png -> Interactive touchpoints (empty greeting, startup boot hop)

Usage:
  python3 weft/assets/evie-logo.py
"""
from __future__ import annotations

import base64
import io
import json
import struct
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ASSETS_DIR = Path(__file__).resolve().parent
REPO_ROOT = ASSETS_DIR.parent.parent
SOURCES_DIR = ASSETS_DIR / "sources"
ICON_BUNDLE = ASSETS_DIR / "Evie.icon"
WEB_PUBLIC_EVIE = REPO_ROOT / "apps" / "web" / "public" / "evie"
WEB_WEFT_DIR = REPO_ROOT / "apps" / "web" / "src" / "weft"


def tight_crop(im: Image.Image, alpha_threshold: int = 12) -> Image.Image:
    rgba = im.convert("RGBA")
    bbox = rgba.split()[3].point(lambda p: 255 if p > alpha_threshold else 0).getbbox()
    return rgba.crop(bbox) if bbox else rgba


def fit_square(im: Image.Image, size: int, fill_ratio: float = 0.94, y_bias: float = 0.0) -> Image.Image:
    cropped = tight_crop(im)
    cw, ch = cropped.size
    target = round(size * fill_ratio)
    scale = min(target / cw, target / ch)
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = cropped.resize((nw, nh), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ox = (size - nw) // 2
    oy = (size - nh) // 2 + round(size * y_bias)
    canvas.alpha_composite(resized, (ox, oy))
    return canvas


def make_squircle_mask(size: int, inset: int, radius: int) -> Image.Image:
    ss = size * 2
    mask = Image.new("L", (ss, ss), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [inset * 2, inset * 2, ss - inset * 2 - 1, ss - inset * 2 - 1],
        radius=radius * 2,
        fill=255,
    )
    return mask.resize((size, size), Image.LANCZOS)


def make_porcelain_background(size: int, inset: int = 0) -> Image.Image:
    inner = max(1, size - 2 * inset)
    tile = Image.new("RGBA", (size, size), (255, 255, 255, 255))
    px = tile.load()
    for y in range(size):
        t = max(0.0, min(1.0, (y - inset) / inner))
        r = round(255 - t * 9)
        g = round(255 - t * 8)
        b = round(255 - t * 6)
        for x in range(size):
            px[x, y] = (r, g, b, 255)
    return tile


def composite_head_on_tile(
    head: Image.Image,
    size: int,
    *,
    macos_squircle: bool,
    fill_ratio: float = 0.91,
) -> Image.Image:
    inset = round(size * 100 / 1024) if macos_squircle else 0
    radius = round(size * 186 / 1024) if macos_squircle else 0
    inner = size - 2 * inset

    tile = make_porcelain_background(size, inset=inset)
    cropped = tight_crop(head)
    cw, ch = cropped.size
    target = round(inner * fill_ratio)
    scale = min(target / cw, target / ch)
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    fg = cropped.resize((nw, nh), Image.LANCZOS)
    ox = (size - nw) // 2
    oy = (size - nh) // 2 + round(inner * 0.006)

    # Soft warm contact shadow under the fluffy head
    fg_a = fg.split()[3]
    drop = Image.new("RGBA", (nw, nh), (42, 36, 30, 255))
    drop.putalpha(ImageChops.multiply(fg_a, Image.new("L", (nw, nh), 38)))
    dp = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    dp.paste(drop, (ox, oy + round(size * 0.020)))
    dp = dp.filter(ImageFilter.GaussianBlur(max(1.0, size * 0.024)))
    tile.alpha_composite(dp)
    tile.alpha_composite(fg, (ox, oy))

    if not macos_squircle:
        return tile

    mask = make_squircle_mask(size, inset, radius)
    rim = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(rim).rounded_rectangle(
        [inset + 1, inset + 1, size - inset - 2, size - inset - 2],
        radius=max(1, radius - 1),
        outline=(255, 255, 255, 215),
        width=max(1, round(size / 256)),
    )
    tile.alpha_composite(rim)
    tile.putalpha(mask)

    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sh1 = Image.new("RGBA", (size, size), (15, 23, 42, 255))
    sh1.putalpha(
        ImageChops.multiply(
            mask.filter(ImageFilter.GaussianBlur(size * 0.022)),
            Image.new("L", (size, size), 48),
        )
    )
    canvas.alpha_composite(sh1, (0, round(size * 0.015)))

    sh2 = Image.new("RGBA", (size, size), (15, 23, 42, 255))
    sh2.putalpha(
        ImageChops.multiply(
            mask.filter(ImageFilter.GaussianBlur(size * 0.008)),
            Image.new("L", (size, size), 24),
        )
    )
    canvas.alpha_composite(sh2, (0, round(size * 0.004)))
    canvas.alpha_composite(tile)
    return canvas


def encode_png_ico(images: list[tuple[int, bytes]]) -> bytes:
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = []
    payloads = []
    for size, png_bytes in images:
        dim = 0 if size >= 256 else size
        entries.append(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png_bytes), offset))
        payloads.append(png_bytes)
        offset += len(png_bytes)
    return header + b"".join(entries) + b"".join(payloads)


def to_webp_bytes(im: Image.Image, quality: int = 92) -> bytes:
    buf = io.BytesIO()
    im.save(buf, format="WEBP", quality=quality, method=6)
    return buf.getvalue()


def to_png_bytes(im: Image.Image) -> bytes:
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def build_data_uri_svg(
    im: Image.Image,
    *,
    viewbox: int,
    part_id: str | None = None,
    fmt: str = "webp",
    quality: int = 92,
) -> str:
    raw = to_webp_bytes(im, quality=quality) if fmt == "webp" else to_png_bytes(im)
    mime = "image/webp" if fmt == "webp" else "image/png"
    b64 = base64.b64encode(raw).decode("ascii")
    img_tag = f'<image href="data:{mime};base64,{b64}" x="0" y="0" width="{viewbox}" height="{viewbox}" preserveAspectRatio="xMidYMid meet"/>'
    inner = f'<g data-evie-part="{part_id}">{img_tag}</g>' if part_id else img_tag
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {viewbox} {viewbox}" width="{viewbox}" height="{viewbox}">{inner}</svg>\n'


def main() -> None:
    head = Image.open(SOURCES_DIR / "evie-duck-head.png").convert("RGBA")
    fullbody = Image.open(SOURCES_DIR / "evie-duck-fullbody.png").convert("RGBA")

    # 1. macOS Icon Composer bundle (weft/assets/Evie.icon)
    icon_assets_dir = ICON_BUNDLE / "Assets"
    icon_assets_dir.mkdir(parents=True, exist_ok=True)
    # Icon Composer renders the 1024x1024 layer directly inside the macOS 26 squircle mask.
    # Fill ~89% of the 1024x1024 canvas with subtle vertical grounding so the big head owns the icon cleanly.
    icon_layer = fit_square(head, 1024, fill_ratio=0.89, y_bias=0.008)
    icon_layer.save(icon_assets_dir / "duck-head.png", optimize=True)

    icon_json = {
        "fill": {
            "solid": "srgb:0.99216,0.99020,0.98627,1.00000",
        },
        "groups": [
            {
                "layers": [
                    {
                        "glass": False,
                        "image-name": "duck-head.png",
                        "name": "evie-duck-head",
                    }
                ],
                "shadow": {
                    "kind": "neutral",
                    "opacity": 0.28,
                },
                "translucency": {
                    "enabled": False,
                    "value": 0.5,
                },
            }
        ],
        "supported-platforms": {
            "squares": "shared",
        },
    }
    (ICON_BUNDLE / "icon.json").write_text(json.dumps(icon_json, indent=2) + "\n", encoding="utf-8")

    # 2. Flat macOS 1024px fallback icon (used for .icns & Finder/Dock fallback)
    macos_1024 = composite_head_on_tile(head, 1024, macos_squircle=True, fill_ratio=0.91)
    macos_1024.save(ASSETS_DIR / "evie-macos-1024.png", optimize=True)

    # 3. Canonical mark SVG in weft/assets/
    head_512 = fit_square(head, 512, fill_ratio=0.95)
    (ASSETS_DIR / "evie-mark.svg").write_text(
        build_data_uri_svg(head_512, viewbox=512, fmt="png"),
        encoding="utf-8",
    )

    # 4. Web public / PWA / Favicon assets (apps/web/public/evie/)
    WEB_PUBLIC_EVIE.mkdir(parents=True, exist_ok=True)
    for sz in (512, 192, 180):
        tile = composite_head_on_tile(head, sz, macos_squircle=False, fill_ratio=0.88)
        tile.save(WEB_PUBLIC_EVIE / f"icon-{sz}.png", optimize=True)
    # 32px icon & multi-res favicon.ico: transparent big-head cutout at 96% fill reads sharpest in both light & dark tabs!
    fav_32 = fit_square(head, 32, fill_ratio=0.96)
    fav_32.save(WEB_PUBLIC_EVIE / "icon-32.png", optimize=True)
    ico_frames = [(sz, to_png_bytes(fit_square(head, sz, fill_ratio=0.96))) for sz in (16, 32, 48)]
    (WEB_PUBLIC_EVIE / "favicon.ico").write_bytes(encode_png_ico(ico_frames))

    # 5. Runtime Web assets (apps/web/src/weft/)
    WEB_WEFT_DIR.mkdir(parents=True, exist_ok=True)
    head_256 = fit_square(head, 256, fill_ratio=0.96)
    fullbody_512 = fit_square(fullbody, 512, fill_ratio=0.94)
    fullbody_384 = fit_square(fullbody, 384, fill_ratio=0.94)

    (WEB_WEFT_DIR / "evie-head.webp").write_bytes(to_webp_bytes(head_256, quality=92))
    (WEB_WEFT_DIR / "evie-fullbody.webp").write_bytes(to_webp_bytes(fullbody_512, quality=92))

    # Sidebar 20px logo mark (Big-Head Buttercream Plush)
    (WEB_WEFT_DIR / "evie-sidebar-mark.svg").write_text(
        build_data_uri_svg(head_256, viewbox=256, part_id="duck", fmt="webp", quality=92),
        encoding="utf-8",
    )
    # Startup boot splash logo (Full-Body Buttercream Plush ready for crouch -> hop -> land!)
    (WEB_WEFT_DIR / "evie-mark.svg").write_text(
        build_data_uri_svg(fullbody_384, viewbox=384, part_id="duck", fmt="webp", quality=92),
        encoding="utf-8",
    )

    print("✓ Generated all Evie icons & Web assets cleanly:")
    for p in [
        ICON_BUNDLE / "Assets" / "duck-head.png",
        ASSETS_DIR / "evie-macos-1024.png",
        WEB_PUBLIC_EVIE / "favicon.ico",
        WEB_PUBLIC_EVIE / "icon-512.png",
        WEB_WEFT_DIR / "evie-head.webp",
        WEB_WEFT_DIR / "evie-fullbody.webp",
        WEB_WEFT_DIR / "evie-sidebar-mark.svg",
        WEB_WEFT_DIR / "evie-mark.svg",
    ]:
        print(f"  {p.relative_to(REPO_ROOT)} ({p.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
