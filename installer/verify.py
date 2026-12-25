"""Verify the unsigned solid-LZMA NSIS payload using the Python standard library."""
import hashlib
import lzma
from pathlib import Path
import struct
import sys
import zlib

HERE = Path(__file__).resolve().parent
setup = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent.parent / "out/Vela-Setup-0.5.10-x64.exe"

def check(ok, what):
    if not ok:
        raise ValueError("Verification failed for " + what)

def uint(data, pos):
    return struct.unpack_from("<I", data, pos)[0]

def pe(data):
    check(data[:2] == b"MZ", "DOS header")
    off = uint(data, 60)
    check(data[off:off+4] == b"PE\0\0", "PE header")
    return struct.unpack_from("<H", data, off+4)[0]

def unpack(z):
    return lzma.decompress(z[:5] + bytes([255])*8 + z[5:], format=lzma.FORMAT_ALONE)

def blocks(raw):
    n = 0
    while n < len(raw):
        size = uint(raw, n)
        n += 4
        check(n+size <= len(raw), "block length")
        yield raw[n:n+size]
        n += size
    check(n == len(raw), "archive length")

exe = setup.read_bytes()
machine = pe(exe)
check(machine in (0x8664, 0x14c), "installer architecture")
check(b'asInvoker' in exe and b'requireAdministrator' not in exe, "per-user manifest")
check(zlib.crc32(exe[512:-4]) == uint(exe, len(exe)-4), "NSIS CRC")
signature = b"\xef\xbe\xad\xdeNullsoftInst"
p = exe.index(signature)-4
check(uint(exe, p+24) == len(exe)-p, "NSIS length")
contents = list(blocks(unpack(exe[p+28:-4])))
check(len(contents[0]) == uint(exe, p+20), "instructions")
for text in ["Uninstall.exe", "Vela.exe", "NOTICE.txt", "Vela.lnk", "欢迎使用 Vela"]:
    check(text.encode("utf-16-le") in contents[0], text)
def check_handler(inst):
    for text in [r"Software\Classes\vela\shell\open\command", "VelaOwner",
                 "URL Protocol", "SupportsUpdateShutdown", "--shutdown-for-update"]:
        check(text.encode("utf-16-le") in inst, "protocol and upgrade data " + text)
    strings = inst.decode("utf-16-le", errors="replace").split("\x00")
    opens = [s for s in strings if s.endswith('Vela.exe" --open')]
    check(len(opens) == 1 and opens[0].startswith('"\x03') and
          opens[0][3:] == '\\Vela.exe" --open', "constant protocol handler")
    check(all("%1" not in s and "%*" not in s for s in strings if "Vela.exe" in s),
          "no URI placeholders")
    check(not any("taskkill" in s.lower() for s in strings), "no forced termination")

check_handler(contents[0])
check("0.5.10".encode("utf-16-le") in contents[0], "release version")
for filename in ["Vela.exe", "NOTICE.txt"]:
    payload = (HERE.parent / "dist" / filename).read_bytes()
    check(payload in contents[1:], filename + " exact contents")
    if filename.endswith(".exe"):
        check(pe(payload) == 0x8664, "application architecture")
        check(b"--shutdown-for-update" in payload and b"0.5.10" in payload,
              "v0.5.10 upgrade-aware native payload (rebuild Vela.exe)")
    print(f"{filename}  {len(payload)} B  {hashlib.sha256(payload).hexdigest()}")
un = contents[-1]
check(un[4:20] == signature, "uninstaller")
check(uint(un,24) == len(un), "uninstaller length")
unblocks = list(blocks(unpack(un[28:-4])))
check(len(unblocks[0]) == uint(un,20), "uninstaller instructions")
check("Vela.exe".encode("utf-16-le") in unblocks[0], "uninstall target")
check_handler(unblocks[0])
print(f"{setup.name}  {len(exe)} B  {hashlib.sha256(exe).hexdigest()}")
print("Verified NSIS CRC, per-user manifest, x64 payload, notices, fixed protocol command and uninstaller.")
