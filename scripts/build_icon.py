from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parents[1]
ASSET_DIR = ROOT / "desktop-assets"
DOCS_ASSET_DIR = ROOT / "docs" / "assets"
SOURCE_ICON = DOCS_ASSET_DIR / "aswaveby-icon-color-1024.png"
FIGTREE = ROOT / "fonts" / "figtree-latin-wght-normal.woff2"
SCALE = 4
SIZE = 512
ALT_WATER = "#EEF8FF"
CARD = "#FFFFFF"
LINE = "#E0E7EE"
INK = "#05206C"
MUTED = "#5D6B79"
BRAND = "#0067CE"
CYAN = "#05C9F9"


def point(value):
    return round(value * SCALE)


def font(size, weight=400):
    try:
        face = ImageFont.truetype(str(FIGTREE), point(size))
        face.set_variation_by_axes([weight])
        return face
    except (OSError, ValueError):
        name = "segoeuib.ttf" if weight >= 600 else "segoeui.ttf"
        return ImageFont.truetype(str(Path("C:/Windows/Fonts") / name), point(size))


def source_icon(size):
    icon = Image.open(SOURCE_ICON).convert("RGBA")
    return icon.resize((size, size), Image.Resampling.LANCZOS)


def build_app_icon():
    image = source_icon(SIZE)
    image.save(ASSET_DIR / "app-icon.png")
    image.save(
        ASSET_DIR / "app-icon.ico",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )


def draw_wave(draw, left, top, periods):
    radius = point(12)
    width = point(4)
    half = width // 2
    x = point(left)
    y = point(top)
    for index in range(periods * 2):
        box = (x - half, y - radius - half, x + radius * 2 + half, y + radius + half)
        start, end = (180, 360) if index % 2 == 0 else (0, 180)
        draw.arc(box, start, end, fill=CYAN, width=width)
        x += radius * 2


def build_social_preview():
    width, height = 1280, 640
    image = Image.new("RGBA", (width * SCALE, height * SCALE), ALT_WATER)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle(
        (point(64), point(64), point(1216), point(576)),
        radius=point(20),
        fill=CARD,
        outline=LINE,
        width=point(1),
    )
    mark = source_icon(point(320))
    image.alpha_composite(mark, (point(128), point(160)))
    draw.text((point(536), point(196)), "Swash", fill=INK, font=font(88, 700))
    draw_wave(draw, 544, 332, 5)
    draw.text((point(540), point(372)), "Context-aware English writing for learners", fill=MUTED, font=font(30))
    draw.text((point(540), point(428)), "A project by Aswaveby", fill=BRAND, font=font(26, 600))
    image.resize((width, height), Image.Resampling.LANCZOS).convert("RGB").save(
        DOCS_ASSET_DIR / "social-preview.png",
        optimize=True,
    )


def main():
    ASSET_DIR.mkdir(exist_ok=True)
    DOCS_ASSET_DIR.mkdir(parents=True, exist_ok=True)
    build_app_icon()
    build_social_preview()


if __name__ == "__main__":
    main()
