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

WF = FX / "workout"
assert nr.cmd_ring_sport_status().hex() == "08e402"
assert nr.cmd_workout_control(nr.SPORT_STATUS["START"], nr.SPORT_TYPES["OUTSIDE_MOVE"], 1796311788) == (WF / "355_cmd_start.bin").read_bytes()
assert nr.cmd_workout_control(nr.SPORT_STATUS["PAUSE"], nr.SPORT_TYPES["OUTSIDE_MOVE"], 1796312109) == (WF / "355_cmd_pause.bin").read_bytes()
assert nr.cmd_workout_control(nr.SPORT_STATUS["RESUME"], nr.SPORT_TYPES["OUTSIDE_MOVE"], 1796312331) == (WF / "355_cmd_resume.bin").read_bytes()
assert nr.cmd_workout_control(nr.SPORT_STATUS["END"], nr.SPORT_TYPES["OUTSIDE_MOVE"], 1796312430) == (WF / "355_cmd_stop.bin").read_bytes()

st_stop = nr.decode_payload((WF / "355_reply_stop.bin").read_bytes())
assert st_stop["kind"] == "sport_status" and st_stop["is_sport_no_sync"] and st_stop["duration_s"] == 416

ws_end = nr.decode_payload((WF / "363_sample_end.bin").read_bytes())
assert ws_end["kind"] == "workout_live" and ws_end["heart_rate"] == 128 and ws_end["hr_zones"] == [0, 0, 0, 94, 318]

ids_reply = nr.decode_payload((WF / "117_sport_ids_reply.bin").read_bytes())
assert ids_reply["kind"] == "sport_ids" and len(ids_reply["entries"]) == 2
assert nr.cmd_request_sport_ids(ids_reply["raw"]) == (WF / "119_request_sport_ids.bin").read_bytes()

pts = nr.decode_sport_detail_6f03((WF / "6f03_walk_points_0x88.bin").read_bytes())
assert pts["kind"] == "points" and pts["crc_valid"] and len(pts["segments"]) == 2
rep = nr.decode_sport_detail_6f03((WF / "6f03_walk_report_0x89.bin").read_bytes())
assert rep["kind"] == "report" and rep["crc_valid"] and rep["avg_hr"] == 112 and rep["steps"] == 719

print("Python SDK fixture verification: ALL CHECKS PASSED")
