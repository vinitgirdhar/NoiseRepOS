"""Verify Python SDK wire codec & fixture decoders against real Noise REP captures."""
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sdk" / "python"))

import noiserep_client as nr  # noqa: E402

FX = ROOT / "tests" / "fixtures"

assert nr.cmd_device_info().hex(" ") == "08 20"
assert nr.cmd_data_index().hex(" ") == "08 70 4a 03 e8 01 03"
assert nr.cmd_live(True).hex(" ") == "08 a4 01 62 02 18 00"
assert nr.cmd_wear_query().hex(" ") == "08 a4 03"

idx = nr.decode_payload((FX / "001_index.bin").read_bytes())
assert idx["kind"] == "index" and len(idx["records"]) == 16

daily = nr.decode_payload((FX / "016_series-113-0.bin").read_bytes())
assert daily["totals"]["steps"] == 5036

hr = nr.decode_payload((FX / "002_series-113-2.bin").read_bytes())
assert len(hr["samples"]) == 2880 and sum(hr["samples"]) == 184209

bb = nr.decode_payload((FX / "018_series-113-21.bin").read_bytes())
assert len(bb["samples"]) == 96 and sum(bb["samples"]) == 7509

f = nr.decode_payload((FX / "036_file.bin").read_bytes())
assert f["kind"] == "file" and f["name"] == "2026-10-28-2116_RRI_Data.bin.txt" and len(f["bytes"]) == 7200

print("Python SDK fixture verification: ALL CHECKS PASSED")
