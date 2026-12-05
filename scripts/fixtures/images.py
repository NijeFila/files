"""Synthetic image, OCR and spreadsheet fixtures, written with independent libraries
(Pillow, pillow-heif, openpyxl) so tests read files the app's own code did not produce.

    python -m venv .venv && .venv/bin/pip install -r scripts/fixtures/requirements.txt
    .venv/bin/python scripts/fixtures/images.py

Output goes to fixtures/. Everything is generated from code; no photos of people or places.
"""

import datetime
import io
import os
import struct
import sys

import openpyxl
import pillow_heif
from PIL import Image, ImageCms, ImageDraw, ImageFont
from PIL.PngImagePlugin import PngInfo

ROOT = os.path.join(os.path.dirname(__file__), "..", "..")
OUT = os.path.join(ROOT, "fixtures")
FONT = os.path.join(ROOT, "src", "assets", "fonts", "NotoSans-Files.ttf")
os.makedirs(os.path.join(OUT, "images"), exist_ok=True)
os.makedirs(os.path.join(OUT, "ocr"), exist_ok=True)
os.makedirs(os.path.join(OUT, "data"), exist_ok=True)


def path(*p):
    return os.path.join(OUT, *p)


def scene(w, h, seed=0):
    """A gradient with blocks: compresses like a photo, deterministic."""
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        for x in range(w):
            px[x, y] = ((x * 255 // w + seed) % 256, (y * 255 // h) % 256, ((x + y) * 3 + seed * 7) % 256)
    d = ImageDraw.Draw(img)
    for i in range(6):
        d.rectangle([i * w // 7, h // 3, i * w // 7 + w // 12, h // 3 + h // 5], fill=(30 * i, 200 - 20 * i, 90))
    return img


def marker(w=120, h=80):
    """Red block in the top-left corner when displayed correctly; used to check orientation."""
    img = Image.new("RGB", (w, h), (240, 240, 240))
    ImageDraw.Draw(img).rectangle([0, 0, w // 3, h // 3], fill=(220, 0, 0))
    return img


def gps_exif(img):
    exif = img.getexif()
    exif[0x010F] = "Fixture Camera Co."  # Make
    exif[0x0110] = "FC-100"  # Model
    exif[0x013B] = "Test Author"  # Artist
    exif[0x8298] = "CC0 test fixture"  # Copyright
    exif[0x0131] = "fixture-generator"  # Software
    exif_ifd = exif.get_ifd(0x8769)
    exif_ifd[0x9003] = "2024:05:17 10:30:00"  # DateTimeOriginal
    gps = exif.get_ifd(0x8825)
    gps[1] = "N"
    gps[2] = (44.0, 49.0, 1.5)  # a point near Belgrade, invented for the fixture
    gps[3] = "E"
    gps[4] = (20.0, 27.0, 33.0)
    gps[6] = 117.0
    return exif


XMP = (
    b'<?xpacket begin="\xef\xbb\xbf" id="W5M0MpCehiHzreSzNTczkc9d"?>'
    b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    b'<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:exif="http://ns.adobe.com/exif/1.0/">'
    b"<dc:creator><rdf:Seq><rdf:li>Test Author</rdf:li></rdf:Seq></dc:creator>"
    b"<exif:GPSLatitude>44,49.025N</exif:GPSLatitude></rdf:Description></rdf:RDF></x:xmpmeta>"
    b'<?xpacket end="w"?>'
)


def jpeg_with_everything():
    img = scene(640, 480)
    exif = gps_exif(img)
    exif[0x0112] = 1
    icc = stable_icc()
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=88, exif=exif.tobytes(), icc_profile=icc, xmp=XMP, comment=b"fixture comment")
    data = bytearray(buf.getvalue())
    # Pillow cannot write IPTC; insert a small Photoshop APP13 segment by hand after SOI.
    iptc = b"\x1c\x02\x05" + struct.pack(">H", 10) + b"Test title"
    irb = b"8BIM" + struct.pack(">H", 0x0404) + b"\x00\x00" + struct.pack(">I", len(iptc)) + iptc
    payload = b"Photoshop 3.0\x00" + irb
    app13 = b"\xff\xed" + struct.pack(">H", len(payload) + 2) + payload
    data[2:2] = app13
    # A trailing secondary image, as some phones append (depth or gain maps).
    data += bytes(scene(32, 32, 9).tobytes()[:0]) + b"\xff\xd8\xff\xe0" + b"\x00" * 30 + b"\xff\xd9"
    open(path("images", "photo-metadata.jpg"), "wb").write(data)


def big_photo():
    """A photo-like image large enough for PDF compression and performance tests."""
    import random

    random.seed(7)
    img = scene(2400, 1600, 11).resize((2400, 1600))
    px = img.load()
    for _ in range(60000):
        x, y = random.randrange(2400), random.randrange(1600)
        px[x, y] = (random.randrange(256), random.randrange(256), random.randrange(256))
    img.save(path("images", "big-photo.jpg"), "JPEG", quality=92)


def orientations():
    base = marker()
    # Stored pixels are the inverse transform of what EXIF orientation o asks viewers to apply.
    inverse = {
        1: lambda im: im,
        2: lambda im: im.transpose(Image.FLIP_LEFT_RIGHT),
        3: lambda im: im.transpose(Image.ROTATE_180),
        4: lambda im: im.transpose(Image.FLIP_TOP_BOTTOM),
        5: lambda im: im.transpose(Image.TRANSPOSE),
        6: lambda im: im.transpose(Image.ROTATE_90),
        7: lambda im: im.transpose(Image.TRANSVERSE),
        8: lambda im: im.transpose(Image.ROTATE_270),
    }
    for o, fn in inverse.items():
        stored = fn(base)
        exif = Image.Exif()
        exif[0x0112] = o
        stored.save(path("images", f"orientation-{o}.jpg"), "JPEG", quality=95, exif=exif.tobytes())


def png_alpha():
    img = Image.new("RGBA", (300, 200), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([20, 20, 280, 180], fill=(20, 120, 200, 200))
    d.rectangle([120, 80, 180, 120], fill=(250, 250, 250, 255))
    info = PngInfo()
    info.add_text("Author", "Test Author")
    info.add_text("Comment", "fixture")
    exif = gps_exif(img)
    img.save(path("images", "transparent.png"), "PNG", pnginfo=info, exif=exif.tobytes())


def animations():
    frames = [Image.new("RGB", (64, 64), c) for c in [(200, 0, 0), (0, 160, 0), (0, 0, 200)]]
    frames[0].save(path("images", "animated.gif"), save_all=True, append_images=frames[1:], duration=200, loop=0)
    frames[0].save(path("images", "animated.png"), save_all=True, append_images=frames[1:], duration=200, loop=0)
    frames[0].save(path("images", "animated.webp"), save_all=True, append_images=frames[1:], duration=200, loop=0)
    frames[0].save(path("images", "still.gif"))


def webp_and_modern():
    img = scene(400, 300, 3)
    exif = gps_exif(img)
    icc = stable_icc()
    img.save(path("images", "photo-metadata.webp"), "WEBP", quality=80, exif=exif.tobytes(), icc_profile=icc, xmp=XMP)
    alpha = Image.open(path("images", "transparent.png")).convert("RGBA")
    alpha.save(path("images", "transparent.webp"), "WEBP", quality=90)
    img.save(path("images", "photo.avif"), "AVIF", quality=60)
    pillow_heif.register_heif_opener()
    heif = scene(400, 300, 5)
    heif.save(path("images", "photo.heic"), "HEIF", quality=80, exif=gps_exif(heif).tobytes())
    rot = marker()
    rot.transpose(Image.ROTATE_90).save(path("images", "rotated-90.heic"), "HEIF", quality=90)
    Image.new("RGB", (64, 48), (10, 200, 120)).save(path("images", "small.bmp"), "BMP")


def damaged():
    good = open(path("images", "orientation-1.jpg"), "rb").read()
    open(path("images", "truncated.jpg"), "wb").write(good[: len(good) // 3])
    open(path("images", "not-really.png"), "wb").write(b"This is plain text with a .png name.\n")
    # A valid PNG header claiming 60000 x 60000 pixels: must be refused before decoding.
    ihdr = struct.pack(">IIBBBBB", 60000, 60000, 8, 6, 0, 0, 0)
    import zlib

    chunk = b"IHDR" + ihdr
    data = b"\x89PNG\r\n\x1a\n" + struct.pack(">I", len(ihdr)) + chunk + struct.pack(">I", zlib.crc32(chunk))
    idat = zlib.compress(b"\x00" * 64)
    data += struct.pack(">I", len(idat)) + b"IDAT" + idat + struct.pack(">I", zlib.crc32(b"IDAT" + idat))
    data += struct.pack(">I", 0) + b"IEND" + struct.pack(">I", zlib.crc32(b"IEND"))
    open(path("images", "huge-dimensions.png"), "wb").write(data)


OCR_TEXT = {
    "ocr-latin.png": ["Ovo je probni tekst za prepoznavanje.", "Čačak, Šabac, Đakovica i Žabalj.", "Račun broj 2024-117 iznosi 4.350,00 dinara."],
    "ocr-cyrillic.png": ["Ово је пробни текст за препознавање.", "Чачак, Шабац, Ђаковица и Жабаљ.", "Рачун број 2024-117 износи 4.350,00 динара."],
    "ocr-english.png": ["This is a sample page for text recognition.", "The quick brown fox jumps over the lazy dog.", "Invoice 2024-117 totals 4,350.00 dinars."],
}


def ocr():
    font = ImageFont.truetype(FONT, 44)
    for name, lines in OCR_TEXT.items():
        img = Image.new("L", (1700, 420), 255)
        d = ImageDraw.Draw(img)
        for i, line in enumerate(lines):
            d.text((60, 50 + i * 110), line, font=font, fill=0)
        img.save(path("ocr", name), "PNG")


def stable_icc():
    """LittleCMS stamps new profiles with the current time; pin it so fixtures rebuild identically."""
    icc = bytearray(ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())
    icc[24:36] = struct.pack(">6H", 2024, 1, 1, 0, 0, 0)
    icc[84:100] = bytes(16)  # profile ID (an MD5 over the header) would no longer match
    return bytes(icc)


def stable_zip(file):
    """Rewrites an OOXML package with fixed timestamps (openpyxl stamps the save time)."""
    import re
    import zipfile

    with zipfile.ZipFile(file) as z:
        items = [(i, z.read(i.filename)) for i in z.infolist()]
    with zipfile.ZipFile(file, "w", zipfile.ZIP_DEFLATED) as z:
        for info, data in items:
            if info.filename == "docProps/core.xml":
                data = re.sub(rb"(<dcterms:(?:created|modified)[^>]*>)[^<]*", rb"\g<1>2024-05-17T10:30:00Z", data)
            fixed = zipfile.ZipInfo(info.filename, date_time=(2024, 5, 17, 10, 30, 0))
            fixed.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(fixed, data)


def spreadsheets():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Kupci"
    ws.append(["ID", "Ime", "Grad", "PIB", "Iznos", "Datum", "Aktivan", "Napomena"])
    ws.append(["000123", "Đorđe Petrović", "Čačak", "100200300", 1250.5, datetime.date(2024, 3, 1), True, "=1+1 nije formula"])
    ws.append(["000124", "Ана Јовић", "Ниш", "987654321", 99.99, datetime.date(2024, 12, 31), False, "@SUM(A1)"])
    ws.append(["000125", "Mira", "Beograd", "123456789012345678", 1e21, datetime.datetime(2024, 1, 2, 13, 45), True, ""])
    # openpyxl stores any string starting with "=" as a formula; force a text cell.
    ws["H2"].data_type = "s"
    ws["A5"] = 42
    ws["A5"].number_format = "000000"
    ws["B5"] = "Formatirani broj"
    ws["E5"] = "=E2+E3"
    s2 = wb.create_sheet("Drugi list")
    s2.append(["a", "b"])
    s2.append([1, 2])
    wb.save(path("data", "customers.xlsx"))
    stable_zip(path("data", "customers.xlsx"))

    rows = [
        ["ID", "Ime", "Iznos", "Napomena"],
        ["000123", "Đorđe Petrović", "1250,50", "=HYPERLINK(\"http://example.com\")"],
        ["000124", "Ана Јовић", "99,99", "-2+3"],
        ["000125", "Mira \"Mika\"", "12345678901234567890", "red 1\nred 2"],
    ]

    def csv_line(r, sep):
        out = []
        for v in r:
            if any(c in v for c in [sep, '"', "\n"]):
                v = '"' + v.replace('"', '""') + '"'
            out.append(v)
        return sep.join(out)

    text = "\r\n".join(csv_line(r, ";") for r in rows) + "\r\n"
    open(path("data", "semicolon-cp1250.csv"), "wb").write(text.replace("Ана Јовић", "Ana Jović").encode("cp1250"))
    open(path("data", "semicolon-utf8-bom.csv"), "wb").write(b"\xef\xbb\xbf" + text.encode("utf-8"))
    tsv = "\n".join("\t".join(v.replace("\n", " ") for v in r) for r in rows) + "\n"
    open(path("data", "utf16.tsv"), "wb").write(b"\xff\xfe" + tsv.encode("utf-16-le"))
    open(path("data", "broken.json"), "w", encoding="utf-8").write('[{"id": "001", "n": 1},\n {"id": "002", "n": 2,}]\n')
    open(path("data", "records.json"), "w", encoding="utf-8").write(
        '[{"id":"007","name":"Šime","amount":12.5,"big":12345678901234567890,"tags":["a","b"],"meta":{"city":"Novi Sad"}},'
        '{"id":"008","name":"Јован","amount":null,"active":true}]\n'
    )


if __name__ == "__main__":
    jpeg_with_everything()
    big_photo()
    orientations()
    png_alpha()
    animations()
    webp_and_modern()
    damaged()
    ocr()
    spreadsheets()
    print("fixtures written to", os.path.abspath(OUT), file=sys.stderr)
