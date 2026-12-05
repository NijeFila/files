"""Archive fixtures written with Python's zipfile/tarfile/gzip, independent of the app's code.

    python scripts/fixtures/archives.py
"""

import gzip
import io
import os
import tarfile
import zipfile

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "fixtures", "archives")
os.makedirs(OUT, exist_ok=True)


def p(name):
    return os.path.join(OUT, name)


def info(name, mode=0o644):
    zi = zipfile.ZipInfo(name, date_time=(2024, 5, 17, 10, 30, 0))
    zi.external_attr = mode << 16
    zi.create_system = 3
    zi.compress_type = zipfile.ZIP_DEFLATED
    return zi


# Ordinary archive: folders, UTF-8 names (Serbian Latin and Cyrillic), a stored JPEG-like file.
with zipfile.ZipFile(p("normal.zip"), "w") as z:
    z.writestr(info("dokumenti/"), b"")
    z.writestr(info("dokumenti/ugovor-čćžšđ.txt"), "Ugovor o saradnji\n".encode("utf-8") * 50)
    z.writestr(info("документи/извештај.txt"), "Извештај\n".encode("utf-8") * 50)
    z.writestr(info("README.TXT"), b"plain ascii name\n")
    z.writestr(info("readme.txt"), b"same name, different case\n")
    z.writestr(info("install.exe"), b"MZ not a real program")

# Hostile names: traversal, absolute, drive letter, backslashes, reserved Windows names.
with zipfile.ZipFile(p("unsafe-paths.zip"), "w") as z:
    for name in ["../evil.txt", "a/../../evil2.txt", "/etc/passwd", "C:/Windows/win.ini", "ok/../fine.txt", "dir\\back\\slash.txt", "CON.txt", "trailing. "]:
        z.writestr(info(name), b"x")

# Symlink entry (unix mode 0120777) pointing outside the archive.
with zipfile.ZipFile(p("symlink.zip"), "w") as z:
    z.writestr(info("link-to-etc", 0o120777), b"/etc")
    z.writestr(info("real.txt"), b"real file")

# Expansion bomb: 300 MiB of zeros, compressed to a few hundred KiB.
with zipfile.ZipFile(p("bomb.zip"), "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    with z.open(info("zeros.bin"), "w") as f:
        chunk = b"\0" * (1024 * 1024)
        for _ in range(300):
            f.write(chunk)

# Lying sizes: the header says 10 bytes, the data expands to 5 MiB.
buf = io.BytesIO()
with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr(info("liar.bin"), b"A" * (5 * 1024 * 1024))
data = bytearray(buf.getvalue())
cd = data.rfind(b"PK\x01\x02")
data[cd + 24 : cd + 28] = (10).to_bytes(4, "little")
open(p("lying-size.zip"), "wb").write(data)

# Encrypted flag set (traditional ZipCrypto marker); the payload itself is not real ciphertext.
buf = io.BytesIO()
with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
    zi = info("secret.txt")
    zi.compress_type = zipfile.ZIP_STORED
    z.writestr(zi, b"not really encrypted")
data = bytearray(buf.getvalue())
for sig in (b"PK\x03\x04", b"PK\x01\x02"):
    i = data.find(sig)
    off = 6 if sig == b"PK\x03\x04" else 8
    data[i + off] |= 1
open(p("encrypted-flag.zip"), "wb").write(data)

open(p("truncated.zip"), "wb").write(open(p("normal.zip"), "rb").read()[:200])

# TAR with a long (pax) name, a directory and a symlink; then gzip it.
with tarfile.open(p("sample.tar"), "w", format=tarfile.PAX_FORMAT) as t:
    def add(name, payload, kind=tarfile.REGTYPE, link=""):
        ti = tarfile.TarInfo(name)
        ti.type = kind
        ti.mtime = 1715941800
        ti.linkname = link
        ti.size = len(payload) if kind == tarfile.REGTYPE else 0
        t.addfile(ti, io.BytesIO(payload) if kind == tarfile.REGTYPE else None)

    add("folder", b"", tarfile.DIRTYPE)
    add("folder/" + "dugo-ime-" * 15 + "kraj.txt", b"long name\n")
    add("folder/ćirilica-ђ.txt", "ђ\n".encode("utf-8"))
    add("folder/link", b"", tarfile.SYMTYPE, "../../etc/passwd")
    add("../escape.txt", b"x")

open(p("sample.tar.gz"), "wb").write(gzip.compress(open(p("sample.tar"), "rb").read(), mtime=1715941800))
with gzip.GzipFile(p("notes.txt.gz"), "wb", mtime=1715941800) as g:
    g.write("Beleške — čćžšđ\n".encode("utf-8") * 100)
open(p("gzip-bomb.gz"), "wb").write(gzip.compress(b"\0" * (300 * 1024 * 1024), compresslevel=9, mtime=0))
print("archives written to", os.path.abspath(OUT))
