"""
Noise REP Band — Minimal Standalone Python (`bleak`) Client & Protocol Reference.

Requires: Python 3.10+, `pip install bleak`
Usage:
  python noiserep_client.py sync --out noiserep_sync.json
  python noiserep_client.py live --duration 30
  python noiserep_client.py workout --sport OUTSIDE_RUN --duration 60
  python noiserep_client.py buzz --level hard
"""
from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import inspect
import json
import struct
import sys
import time
import zlib
from typing import Any, Awaitable, Callable, Iterable

BAND_PREFIX = "Noise_REP_"
BAND_PREFIXES = ("Noise_REP_", "Luna", "LUNA")
SERVICE_UUID = "16186f00-0000-1000-8000-00807f9b34fb"
READ_UUID = "16186f01-0000-1000-8000-00807f9b34fb"
WRITE_UUID = "16186f02-0000-1000-8000-00807f9b34fb"
ACT_UUID = "16186f03-0000-1000-8000-00807f9b34fb"

ACK_START = bytes([0x00, 0x00, 0x01, 0x01])
ACK_END = bytes([0x00, 0x00, 0x01, 0x00])
RESEND_AFTER = 1.5  # seconds of silence inside a message before a lost packet is asked for again
RESEND_TRIES = 5
FILE_GAP = 5.0  # seconds to wait after a file's last chunk, only to see if another file follows

# Ids the transport sends without opt-in: reads, live stream (164), workout control (355) and
# buzz (161 / 233), each used only by its own function.
# Everything else is refused: 115 / 121 / 123 erase records, 48 changes the clock,
# 23 / 28 unbind, 144 starts an OTA.
SAFE_COMMANDS = frozenset({
    32, 33, 34, 70, 72, 96, 110, 112, 113, 117, 119, 122, 161, 164, 214, 232, 233, 250,
    320, 355, 356, 420, 422, 477, 498, 727, 730, 752, 755, 768, 774, 779, 780,
})


# Ids that delete data stored on the band. 115 / 121 drop one record each, the rest clear it.
# Even when unlocked they are sent only after `confirm_erase` returns True.
ERASE_COMMANDS = frozenset({23, 28, 115, 121, 123})
ERASE_WARNING = (
    "All data on this band will be permanently deleted: sleep, steps, heart rate and workouts. "
    "This cannot be undone."
)


class UnsafeCommandError(ValueError):
    """Raised before any byte is written when a command could erase or change the band."""


class EraseNotConfirmedError(UnsafeCommandError):
    """Raised before any byte is written when nobody accepted the erase warning."""


METRICS = {
    0: "daily_activity", 2: "heart_rate", 4: "blood_oxygen", 8: "skin_temp",
    11: "standing_hours", 12: "activity_duration", 14: "movement_level",
    15: "sleep", 16: "naps", 17: "health_score", 18: "activity_indicator",
    19: "respiratory_rate", 20: "auto_workouts", 21: "body_battery",
    22: "stress", 23: "band_battery", 25: "post_workout_hr", 26: "sleep_rri",
    27: "sleep_hrv",
}

ARRAY_LAYOUT = {
    2: (3, 1, 1.0), 4: (3, 1, 1.0), 8: (3, 2, 0.01), 11: (3, 1, 1.0),
    12: (3, 1, 1.0), 14: (2, 1, 1.0), 18: (2, 1, 1.0), 19: (2, 1, 1.0),
    21: (3, 1, 1.0), 22: (3, 1, 1.0), 23: (3, 1, 1.0), 27: (2, 1, 1.0),
}

# Buzz strength as stored on the band (NoiseFit's Level 1 / 2 / 3 / Off).
VIBRATION_LEVELS = {"light": 0, "medium": 1, "hard": 2, "off": 3}

SPORT_STATUS = {"NONE": 0, "START": 1, "PAUSE": 2, "RESUME": 3, "END": 4}
SPORT_TYPES = {
    "OUTSIDE_RUN": 1,
    "OUTSIDE_MOVE": 2,
    "INDOOR_RUN": 3,
    "CLIMB": 4,
    "OUTSIDE_CYCLE": 6,
    "INDOOR_CYCLE": 7,
    "FREE_SPORT": 8,
    "BASKETBALL": 9,
    "FOOTBALL": 10,
    "BADMINTON": 12,
    "OUTSIDE_HIKING": 13,
    "CORE_TRAINING": 23,
    "MIXED_AEROBIC": 24,
    "STRENGTH_TRAINING": 25,
    "STRETCHING": 26,
    "PILATES": 28,
    "ELLIPTICAL": 34,
    "YOGA": 35,
    "CRICKET": 39,
    "HIIT": 64,
    "INDOOR_RUNNING": 66,
    "CROSSFIT": 84,
    "ROWING_MACHINE": 121,
    "ROPE_SKIPPING": 122,
    "INDOOR_WALKING": 135,
    "TREADMILL": 151,
}
WORKOUT_STREAM_LEVELS = {0: "inactive", 1: "low", 2: "medium", 3: "high"}
SPORT_START_ERRORS = {0: "none", 1: "low_power", 2: "unwear", 3: "charging", 4: "sporting"}
SPORT_END_REASONS = {0: "none", 1: "low_power", 2: "timeout", 3: "memover", 4: "charge"}


# ---------------- Protobuf Wire Codec ----------------

def read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    shift = result = 0
    while True:
        if pos >= len(buf):
            raise ValueError("truncated varint")
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if not (b & 0x80):
            return result, pos
        shift += 7


def write_varint(val: int) -> bytes:
    if val < 0:
        raise ValueError("varint requires non-negative int")
    out = bytearray()
    while True:
        low = val & 0x7F
        val >>= 7
        if val:
            out.append(low | 0x80)
        else:
            out.append(low)
            return bytes(out)


def parse_proto(buf: bytes) -> list[tuple[int, int, Any]]:
    out = []
    pos = 0
    while pos < len(buf):
        tag, pos = read_varint(buf, pos)
        fno, wt = tag >> 3, tag & 7
        if wt == 0:
            v, pos = read_varint(buf, pos)
        elif wt == 2:
            ln, pos = read_varint(buf, pos)
            if pos + ln > len(buf):
                raise ValueError("truncated length-delimited field")
            v = buf[pos : pos + ln]
            pos += ln
        elif wt == 5:
            v = int.from_bytes(buf[pos : pos + 4], "little")
            pos += 4
        elif wt == 1:
            v = int.from_bytes(buf[pos : pos + 8], "little")
            pos += 8
        else:
            raise ValueError(f"unsupported wire type {wt}")
        out.append((fno, wt, v))
    return out


def field(buf: bytes, fno: int, default=None):
    for f, _, v in parse_proto(buf):
        if f == fno:
            return v
    return default


def field_all(buf: bytes, fno: int) -> list:
    return [v for f, _, v in parse_proto(buf) if f == fno]


def sub(buf: bytes, *path: int) -> bytes | None:
    cur: Any = buf
    for fno in path:
        if not isinstance(cur, (bytes, bytearray)):
            return None
        cur = field(cur, fno)
        if cur is None:
            return None
    return bytes(cur) if isinstance(cur, (bytes, bytearray)) else None


def encode_proto(fields: list[tuple[int, int | bytes]]) -> bytes:
    out = bytearray()
    for fno, val in fields:
        if isinstance(val, int):
            out += write_varint((fno << 3) | 0) + write_varint(val)
        else:
            out += write_varint((fno << 3) | 2) + write_varint(len(val)) + val
    return bytes(out)


# ---------------- Commands & Decoders ----------------

def cmd_device_info() -> bytes:
    return encode_proto([(1, 32)])


def cmd_data_index() -> bytes:
    return encode_proto([(1, 112), (9, encode_proto([(29, 3)]))])


def cmd_series(cmd_type: int, date: dict[str, int], metric_id: int) -> bytes:
    d = encode_proto([
        (1, date["y"]), (2, date["mo"]), (3, date["d"]),
        (4, date.get("h", 0)), (5, date.get("mi", 0)), (6, date.get("s", 0)),
    ])
    return encode_proto([(1, cmd_type), (9, encode_proto([(1, encode_proto([(1, d), (2, metric_id)]))]))])


def cmd_live(start: bool) -> bytes:
    return encode_proto([(1, 164), (12, encode_proto([(3, 0 if start else 1)]))])


def cmd_wear_query() -> bytes:
    return encode_proto([(1, 420)])


def cmd_ctl117() -> bytes:
    return encode_proto([(1, 117)])


def cmd_request_sport_ids(sport_ids: bytes) -> bytes:
    return encode_proto([(1, 119), (9, encode_proto([(3, sport_ids)]))])


def cmd_ring_sport_status() -> bytes:
    return encode_proto([(1, 356)])


def cmd_get_vibration() -> bytes:
    return encode_proto([(1, 232)])


def cmd_set_vibration(level: str) -> bytes:
    """Set buzz strength. The band answers with one short buzz at that strength."""
    return encode_proto([(1, 233), (15, encode_proto([(9, VIBRATION_LEVELS[level])]))])


def cmd_find_band() -> bytes:
    """From the vendor schema; not yet confirmed on a real band."""
    return encode_proto([(1, 161)])


def cmd_workout_control(status: int, sport_type: int, timestamp_sec: int | None = None) -> bytes:
    ts = int(time.time()) if timestamp_sec is None else int(timestamp_sec)
    param = encode_proto([
        (1, 0),
        (2, 0),
        (3, 0),
        (4, status),
        (5, 0),
        (6, sport_type),
        (7, ts),
        (8, 0),
    ])
    return encode_proto([(1, 355), (8, encode_proto([(10, param)]))])


def decode_date(buf: bytes) -> dict[str, Any]:
    y, mo, d = field(buf, 1, 0), field(buf, 2, 0), field(buf, 3, 0)
    h, mi, s = field(buf, 4, 0), field(buf, 5, 0), field(buf, 6, 0)
    return {"y": y, "mo": mo, "d": d, "h": h, "mi": mi, "s": s, "iso": f"{y:04d}-{mo:02d}-{d:02d}T{h:02d}:{mi:02d}:{s:02d}"}


def decode_payload(buf: bytes) -> dict[str, Any]:
    cmd_type = field(buf, 1, 0)
    status = field(buf, 100)
    if isinstance(status, int):
        return {"kind": "status", "type": cmd_type, "status": status}

    if cmd_type == 32:
        di = sub(buf, 4, 1)
        if not di:
            raise ValueError("missing device info")
        return {
            "kind": "device",
            "firmware": (field(di, 1, b"") or b"").decode("ascii", "replace"),
            "serial": (field(di, 2, b"") or b"").decode("ascii", "replace"),
            "mac": (field(di, 3, b"") or b"").decode("ascii", "replace"),
            "model": (field(di, 4, b"") or b"").decode("ascii", "replace"),
        }

    if cmd_type == 112:
        c = sub(buf, 9, 2)
        if not c:
            raise ValueError("missing index")
        records = [
            {"date": decode_date(field(e, 1)), "metric": field(e, 2)}
            for e in field_all(c, 1)
        ]
        return {"kind": "index", "records": records}

    if cmd_type in (113, 115):
        container = field(buf, 9)
        if not isinstance(container, (bytes, bytearray)):
            raise ValueError("missing field 9 container")
        for _, wt, body in parse_proto(container):
            if wt != 2:
                continue
            entry = field(body, 1)
            if not isinstance(entry, (bytes, bytearray)):
                continue
            date_buf, metric = field(entry, 1), field(entry, 2)
            if isinstance(date_buf, (bytes, bytearray)) and isinstance(metric, int):
                rec: dict[str, Any] = {
                    "kind": "fitness",
                    "metric": metric,
                    "name": METRICS.get(metric, f"metric_{metric}"),
                    "date": decode_date(date_buf)["iso"],
                }
                if metric == 0:
                    channels, totals = {}, {}
                    for name, fno, tfno in (("steps", 3, 9), ("distance_m", 5, None), ("calories", 7, 10), ("active_calories", 15, 13)):
                        raw = field(body, fno)
                        if isinstance(raw, (bytes, bytearray)) and len(raw) >= 2:
                            vals = [int.from_bytes(raw[i * 2 : i * 2 + 2], "big") for i in range(min(24, len(raw) // 2))]
                            channels[name] = vals
                            sc = field(body, tfno) if tfno else None
                            totals[name] = sc if isinstance(sc, int) else sum(vals)
                    rec["channels"], rec["totals"] = channels, totals
                    return rec
                if metric == 15:
                    entry_ts, wake_ts = field(body, 3), field(body, 4)
                    if not field(body, 2) or not entry_ts or not wake_ts:
                        rec["sleep"] = None
                        return rec
                    stage_map = {0: "awake", 1: "light", 2: "deep", 3: "rem"}
                    holder = sub(body, 14)
                    items = field_all(holder, 1) if holder else []
                    rec["sleep"] = {
                        "bedtime": dt.datetime.fromtimestamp(entry_ts, dt.timezone.utc).isoformat(),
                        "wake": dt.datetime.fromtimestamp(wake_ts, dt.timezone.utc).isoformat(),
                        "total_min": field(body, 5) // 60 if isinstance(field(body, 5), int) else None,
                        "deep_min": field(body, 12) // 60 if isinstance(field(body, 12), int) else None,
                        "light_min": field(body, 11) // 60 if isinstance(field(body, 11), int) else None,
                        "rem_min": field(body, 13) // 60 if isinstance(field(body, 13), int) else None,
                        "awake_min": field(body, 10) // 60 if isinstance(field(body, 10), int) else None,
                        "score": field(body, 9),
                        "stages": [
                            {"start": dt.datetime.fromtimestamp(field(i, 1), dt.timezone.utc).isoformat(), "stage": stage_map.get(field(i, 3, 0), "unknown")}
                            for i in items if field(i, 1)
                        ],
                    }
                    return rec
                if metric == 16:
                    holder = sub(body, 2)
                    items = field_all(holder, 1) if holder else []
                    rec["naps"] = [
                        {"start": dt.datetime.fromtimestamp(field(i, 2), dt.timezone.utc).isoformat(), "end": dt.datetime.fromtimestamp(field(i, 3), dt.timezone.utc).isoformat(), "total_min": field(i, 4) // 60 if isinstance(field(i, 4), int) else None}
                        for i in items if field(i, 1) and field(i, 2) and field(i, 3)
                    ]
                    return rec
                if metric == 17:
                    rec["health_score"] = field(body, 2)
                    rec["sedentary_min"] = field(body, 3) // 60 if isinstance(field(body, 3), int) else None
                    return rec
                if metric == 20:
                    kind_map = {0: "activity", 1: "walk", 2: "run"}
                    lvl_map = {0: "low", 1: "medium", 2: "high"}
                    holder = sub(body, 2)
                    items = field_all(holder, 1) if holder else []
                    rec["workouts"] = [
                        {"start": dt.datetime.fromtimestamp(field(i, 3), dt.timezone.utc).isoformat(), "kind": kind_map.get(field(i, 1, 0), "activity"), "level": lvl_map.get(field(i, 2)) if field(i, 2) is not None else None, "duration_s": field(i, 4), "steps": field(i, 5), "kcal": field(i, 6)}
                        for i in items if field(i, 3)
                    ]
                    return rec
                if metric in ARRAY_LAYOUT:
                    fno, width, scale = ARRAY_LAYOUT[metric]
                    raw = field(body, fno) or b""
                    blank = (1 << (8 * width)) - 1
                    samples = []
                    for i in range(0, len(raw) - width + 1, width):
                        v = int.from_bytes(raw[i : i + width], "big")
                        samples.append(0 if v == blank else (round(v * scale, 2) if scale != 1.0 else v))
                    rec["samples"] = samples
                    rec["interval_s"] = 86400 // len(samples) if samples and 86400 % len(samples) == 0 else None
                    if metric == 2 and isinstance(field(body, 6), int):
                        rec["resting_hr"] = field(body, 6)
                return rec
        raise ValueError("no series body")

    if cmd_type == 4097:
        f = sub(buf, 16, 1)
        if not f:
            raise ValueError("missing file")
        return {
            "kind": "file",
            "name": (field(f, 1, b"") or b"").decode("ascii", "replace").rstrip("\x00").strip(),
            "bytes": bytes(field(f, 2, b"")),
            "flag": field(f, 3, 0),
        }

    if cmd_type in (355, 356):
        res = parse_ring_sport_status(buf)
        if res:
            return res

    if cmd_type in (363, 99):
        res = parse_workout_stream(buf)
        if res:
            return res

    if cmd_type in (117, 119, 121):
        f9 = sub(buf, 9)
        raw_ids = bytes(field(f9, 3, b"") or b"") if f9 else b""
        return {"kind": "sport_ids", "type": cmd_type, "raw": raw_ids, "entries": parse_sport_ids(raw_ids)}

    return {"kind": "unknown", "type": cmd_type}


def parse_ring_sport_status(buf: bytes) -> dict[str, Any] | None:
    cmd_type = field(buf, 1, 0)
    if cmd_type not in (355, 356):
        return None
    d = sub(buf, 8, 10)
    if not d:
        return None
    end_st = field(d, 3, 0)
    start_st = field(d, 5, 0)
    return {
        "kind": "sport_status",
        "type": cmd_type,
        "is_sport_no_sync": bool(field(d, 1, 0)),
        "is_sport_ing": bool(field(d, 2, 0)),
        "end_status": end_st,
        "end_reason": SPORT_END_REASONS.get(end_st, f"unknown_{end_st}"),
        "sport_status": field(d, 4, 0),
        "start_status": start_st,
        "start_error": SPORT_START_ERRORS.get(start_st, f"unknown_{start_st}"),
        "sport_type": field(d, 6, 0),
        "start_timestamp": field(d, 7, 0),
        "duration_s": field(d, 8, 0),
    }


def parse_workout_stream(buf: bytes) -> dict[str, Any] | None:
    cmd_type = field(buf, 1, 0)
    if cmd_type not in (363, 99):
        return None
    d = sub(buf, 8, 5)
    if not d:
        return None
    lvl = field(d, 6, 0)
    return {
        "kind": "workout_live",
        "type": cmd_type,
        "heart_rate": field(d, 1, 0),
        "calories": field(d, 2, 0),
        "steps": field(d, 3),
        "distance_m": field(d, 4),
        "sport_timestamp": field(d, 5),
        "sport_level": WORKOUT_STREAM_LEVELS.get(lvl, "inactive"),
        "hr_zones": [field(d, i, 0) for i in range(7, 12)],
    }


def parse_sport_ids(raw: bytes) -> list[dict[str, Any]]:
    entries = []
    for off in range(0, len(raw) - 6, 7):
        ts = int.from_bytes(raw[off : off + 4], "little")
        tz = struct.unpack_from("<b", raw, off + 4)[0]
        ver = raw[off + 5]
        flags = raw[off + 6]
        low = flags & 0x0F
        rkind = "points" if low == 0x08 else ("report" if low == 0x09 else "unknown")
        entries.append({"timestamp": ts, "tz_qtr": tz, "version": ver, "flags": flags, "record_kind": rkind, "hex": raw[off : off + 7].hex()})
    return entries


def decode_sport_detail_6f03(buf: bytes) -> dict[str, Any] | None:
    if len(buf) < 18:
        return None
    rec = buf
    if len(buf) >= 22:
        tot, idx = struct.unpack_from("<HH", buf, 0)
        if tot >= 1 and 1 <= idx <= tot and (buf[10] & 0x0F) in (0x08, 0x09):
            rec = buf[4:]
    if len(rec) < 18:
        return None
    ts = int.from_bytes(rec[0:4], "little")
    flags = rec[6]
    low = flags & 0x0F
    crc_valid = (zlib.crc32(rec[:-4]) & 0xFFFFFFFF) == int.from_bytes(rec[-4:], "little")
    if low == 0x09 and len(rec) >= 121:
        return {
            "kind": "report",
            "id_hex": rec[:7].hex(),
            "crc_valid": crc_valid,
            "start_timestamp": int.from_bytes(rec[13:17], "little"),
            "end_timestamp": int.from_bytes(rec[17:21], "little"),
            "duration_s": int.from_bytes(rec[21:25], "little"),
            "distance_m": int.from_bytes(rec[25:29], "little"),
            "calories": int.from_bytes(rec[29:33], "little"),
            "slowest_pace": int.from_bytes(rec[35:39], "little"),
            "steps": int.from_bytes(rec[43:47], "little"),
            "max_cadence": int.from_bytes(rec[47:49], "little"),
            "avg_hr": rec[49],
            "max_hr": rec[50],
            "min_hr": rec[51],
            "fat_burn_s": int.from_bytes(rec[92:96], "little"),
            "warm_up_s": int.from_bytes(rec[96:100], "little"),
            "avg_pace": int.from_bytes(rec[100:104], "little"),
            "avg_cadence": int.from_bytes(rec[108:112], "little"),
        }
    if low == 0x08 and len(rec) >= 22:
        body_end = len(rec) - 4
        pos = 10
        segments = []
        while pos + 8 <= body_end:
            cnt, seg_ts = struct.unpack_from("<II", rec, pos)
            pos += 8
            if cnt == 0 or pos + cnt * 3 > body_end:
                break
            hrs = [rec[pos + i * 3 + 2] for i in range(cnt)]
            pos += cnt * 3
            segments.append({"start_timestamp": seg_ts, "count": cnt, "hr_samples": hrs})
        return {"kind": "points", "id_hex": rec[:7].hex(), "timestamp": ts, "crc_valid": crc_valid, "segments": segments}
    return None


def parse_basic_live(buf: bytes) -> dict[str, Any] | None:
    if field(buf, 1) != 165:
        return None
    d = sub(buf, 12, 4)
    if not d:
        return None
    bat = sub(d, 7)
    return {
        "steps": field(d, 1),
        "calories": field(d, 14) or field(d, 2),
        "distance_m": field(d, 3),
        "heart_rate": field(d, 4) or None,
        "spo2": field(d, 5) or None,
        "stress": field(d, 13) or None,
        "battery": field(bat, 1) if bat else None,
    }


# ---------------- Chunked BLE Transport ----------------

class NoiseRepBandTransport:
    def __init__(
        self,
        client,
        allow_commands: Iterable[int] = (),
        confirm_erase: Callable[[str, int], bool | Awaitable[bool]] | None = None,
    ):
        """`allow_commands`: ids to permit on top of SAFE_COMMANDS.

        `confirm_erase(warning, command_id)` is required for ERASE_COMMANDS: show the warning to
        the person wearing the band and return True only if they agreed.
        """
        self.client = client
        self.confirm_erase = confirm_erase
        self.accepted_record_erase: set[int] = set()
        self.allowed = SAFE_COMMANDS | frozenset(allow_commands)
        self.ack_start = asyncio.Event()
        self.nack = False
        self.streams: dict[str, dict] = {}
        self.msgs: asyncio.Queue[bytes] = asyncio.Queue()
        self._tasks: set[asyncio.Task] = set()
        self.last_part = 0.0  # time.monotonic() of the last packet of a multi-packet message

    def _spawn(self, coro) -> None:
        task = asyncio.create_task(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def on_notify(self, uuid: str, data: bytes) -> None:
        self._spawn(self._handle(uuid, data))

    async def _watch_loss(self, uuid: str, stream: dict) -> None:
        """The band waits for ever when one packet is lost, so ask for it again (00 00 01 05 + packet number)."""
        tries, seen = 0, 0
        while tries < RESEND_TRIES:
            await asyncio.sleep(RESEND_AFTER)
            if self.streams.get(uuid) is not stream:
                return  # finished, or replaced by a new message
            if len(stream["parts"]) != seen:
                tries, seen = 0, len(stream["parts"])
                continue
            missing = next(i for i in range(1, stream["n"] + 1) if i not in stream["parts"])
            await self.client.write_gatt_char(uuid, struct.pack("<HBBH", 0, 1, 5, missing), response=False)
            tries += 1

    async def _handle(self, uuid: str, data: bytes) -> None:
        if len(data) < 3:
            return
        idx = struct.unpack_from("<H", data, 0)[0]
        if idx == 0:
            kind = data[2]
            if kind == 0:
                n = struct.unpack_from("<H", data, 4)[0] if len(data) >= 6 else 0
                self.streams[uuid] = {"n": n, "parts": {}}
                if n:
                    self._spawn(self._watch_loss(uuid, self.streams[uuid]))
                await self.client.write_gatt_char(uuid, ACK_START, response=False)
            elif kind == 1 and len(data) >= 4:
                if data[3] == 1:
                    self.ack_start.set()
                elif data[3] == 2:
                    self.nack = True
                    self.ack_start.set()
            return
        stream = self.streams.get(uuid)
        if not stream:
            return
        stream["parts"][idx] = data[2:]
        if stream["n"] > 1:
            self.last_part = time.monotonic()
        if stream["n"] and len(stream["parts"]) >= stream["n"]:
            full = b"".join(stream["parts"][k] for k in sorted(stream["parts"]))
            self.streams.pop(uuid, None)
            await self.client.write_gatt_char(uuid, ACK_END, response=False)
            await self.msgs.put(full)

    async def _confirm(self, cid: int) -> None:
        if cid not in ERASE_COMMANDS or cid in self.accepted_record_erase:
            return
        answer = self.confirm_erase(ERASE_WARNING, cid) if self.confirm_erase else False
        if inspect.isawaitable(answer):
            answer = await answer
        if answer is not True:
            raise EraseNotConfirmedError(
                f"command {cid} not sent: it deletes band data and the user did not accept the warning (confirm_erase)"
            )
        if cid in (115, 121):  # sent once per saved record, so one answer covers this connection
            self.accepted_record_erase.add(cid)

    async def send(self, payload: bytes, size: int = 242, timeout: float = 6.0) -> None:
        ids = field_all(payload, 1)
        if len(ids) != 1 or ids[0] not in self.allowed:
            raise UnsafeCommandError(
                f"command {ids} blocked: it can erase or change the band. Opt in with allow_commands"
            )
        await self._confirm(ids[0])
        n = max(1, -(-len(payload) // size))
        self.ack_start.clear()
        self.nack = False
        await self.client.write_gatt_char(WRITE_UUID, struct.pack("<HBBH", 0, 0, 0, n), response=False)
        await asyncio.wait_for(self.ack_start.wait(), timeout=timeout)
        if self.nack:
            raise RuntimeError("band NACKed transfer")
        for i in range(n):
            frame = struct.pack("<H", i + 1) + payload[i * size : (i + 1) * size]
            await self.client.write_gatt_char(WRITE_UUID, frame, response=False)

    async def recv(self, timeout: float = 10.0) -> bytes:
        return await asyncio.wait_for(self.msgs.get(), timeout=timeout)


async def request(transport: NoiseRepBandTransport, payload: bytes, timeout: float = 6.0) -> bytes:
    """Send a command, wait for its reply and raise if the band refuses it."""
    cid = field(payload, 1)
    await transport.send(payload)
    deadline = time.monotonic() + timeout
    while True:
        reply = await transport.recv(max(0.05, deadline - time.monotonic()))
        if field(reply, 1) == cid:
            break
    status = field(reply, 100, 0)
    if status:
        raise RuntimeError(f"band refused command {cid} (status {status})")
    return reply


async def get_vibration(transport: NoiseRepBandTransport) -> str | None:
    menu = sub(await request(transport, cmd_get_vibration()), 15)
    value = field(menu, 9) if menu else None
    return next((name for name, v in VIBRATION_LEVELS.items() if v == value), None)


async def buzz(transport: NoiseRepBandTransport, level: str | None = None) -> str:
    """Buzz once. The band buzzes when its strength is set, so this also saves `level`."""
    target = level or await get_vibration(transport)
    if target in (None, "off"):
        raise ValueError("vibration is off on the band; pass light, medium or hard")
    await request(transport, cmd_set_vibration(target))
    return target


async def find_band(transport: NoiseRepBandTransport) -> None:
    await request(transport, cmd_find_band())


async def run_sync(transport: NoiseRepBandTransport, file_wait: float = 12.0) -> dict[str, Any]:
    out: dict[str, Any] = {"device": None, "index": [], "records": [], "files": []}
    chunks: list[dict[str, Any]] = []

    async def ask(payload: bytes, timeout: float = 6.0):
        expected = field(payload, 1)
        await transport.send(payload)
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                reply = await transport.recv(max(0.05, deadline - time.monotonic()))
            except asyncio.TimeoutError:
                return None
            decoded = decode_payload(reply)
            if decoded["kind"] == "device":
                out["device"] = decoded
            elif decoded["kind"] == "index":
                out["index"] = decoded["records"]
            elif decoded["kind"] == "fitness":
                out["records"].append(decoded)
            elif decoded["kind"] == "file":
                chunks.append(decoded)
            if field(reply, 1) == expected:
                return decoded
        return None

    await ask(cmd_device_info())
    await ask(cmd_data_index())
    now = dt.datetime.now()
    today = {"y": now.year, "mo": now.month, "d": now.day, "h": 0, "mi": 0, "s": 0}
    listed = out["index"] or [{"metric": m, "date": today} for m in (2, 4, 8, 14, 18, 19, 17, 0, 21, 22, 23, 26, 27, 25, 11, 12)]
    for item in listed:
        await ask(cmd_series(113, item["date"], item["metric"]))

    # 117 alone triggers the file push. Never add 123: it makes the band delete synced data.
    await ask(cmd_ctl117())
    # Only file data keeps this waiting: live readings or another app's traffic must not.
    deadline = time.monotonic() + 90.0
    last_file, quiet = time.monotonic(), file_wait
    while (end := min(deadline, max(last_file, transport.last_part) + quiet)) > time.monotonic():
        try:
            d = decode_payload(await transport.recv(end - time.monotonic()))
        except asyncio.TimeoutError:
            continue  # time is up, unless packets of a slow chunk moved `end`
        if d["kind"] != "file":
            continue
        if d["flag"] == 0:
            chunks = [c for c in chunks if c["name"] != d["name"]]  # the band started this file over
        chunks.append(d)
        last_file = time.monotonic()
        quiet = min(FILE_GAP, file_wait) if d["flag"] == 2 else file_wait

    groups: dict[str, list[dict[str, Any]]] = {}
    for c in chunks:
        groups.setdefault(c["name"], []).append(c)
    rank = {0: 0, 1: 1, 2: 2}
    for name, parts in groups.items():
        parts.sort(key=lambda p: rank.get(p["flag"], 1))
        blob = b"".join(p["bytes"] for p in parts)
        out["files"].append({"name": name, "size": len(blob), "chunks": len(parts)})
    return out


async def main_async(args):
    from bleak import BleakClient, BleakScanner

    device = await BleakScanner.find_device_by_filter(
        lambda d, adv: any((lbl or "").startswith(BAND_PREFIXES) for lbl in (d.name, adv.local_name)),
        timeout=args.scan_timeout,
    )
    if device is None:
        raise SystemExit("No Noise_REP_* or Luna* band found (ensure NoiseFit / official companion app is force-stopped).")

    opts = {"services": [SERVICE_UUID], "winrt": {"use_cached_services": False}} if sys.platform == "win32" else {}
    async with BleakClient(device, timeout=20.0, **opts) as client:
        band = NoiseRepBandTransport(client)
        for uuid in (READ_UUID, WRITE_UUID, ACT_UUID):
            await client.start_notify(uuid, lambda c, d, u=uuid: band.on_notify(u, bytes(d)))

        if args.mode == "sync":
            res = await run_sync(band)
            text = json.dumps(res, indent=2, default=str)
            if args.out:
                with open(args.out, "w", encoding="utf-8") as fh:
                    fh.write(text)
                print(f"Saved sync to {args.out}")
            else:
                print(text)
        elif args.mode == "live":
            await band.send(cmd_live(True))
            end = time.monotonic() + args.duration
            while time.monotonic() < end:
                try:
                    raw = await band.recv(2.0)
                    print(parse_basic_live(raw) or decode_payload(raw))
                except asyncio.TimeoutError:
                    await band.send(cmd_wear_query())
            await band.send(cmd_live(False))
        elif args.mode == "buzz":
            print("Before:", await get_vibration(band))
            print("Buzzed:", await buzz(band, args.level))
        elif args.mode == "find":
            await find_band(band)
        elif args.mode == "workout":
            sport_id = SPORT_TYPES.get(args.sport.upper(), int(args.sport) if args.sport.isdigit() else 2)
            await band.send(cmd_workout_control(SPORT_STATUS["START"], sport_id))
            print("Workout started:", decode_payload(await band.recv(6.0)))
            end = time.monotonic() + args.duration
            while time.monotonic() < end:
                try:
                    raw = await band.recv(4.0)
                    print(parse_workout_stream(raw) or decode_payload(raw))
                except asyncio.TimeoutError:
                    await band.send(cmd_ring_sport_status())
            await band.send(cmd_workout_control(SPORT_STATUS["END"], sport_id))
            print("Workout stopped:", decode_payload(await band.recv(6.0)))


def main() -> None:
    p = argparse.ArgumentParser(description="Noise REP Band BLE client (read-only / optional workout)")
    p.add_argument("mode", choices=["sync", "live", "workout", "buzz", "find"])
    p.add_argument("--level", choices=["light", "medium", "hard"], help="Buzz strength; also saved on the band")
    p.add_argument("--out", help="Output JSON file for sync")
    p.add_argument("--duration", type=int, default=30, help="Seconds to stream in live/workout mode")
    p.add_argument("--sport", default="OUTSIDE_MOVE", help="Workout type name (SPORT_TYPES) or numeric SEInfoWearSportType id")
    p.add_argument("--scan-timeout", type=float, default=15.0)
    ns = p.parse_args()
    asyncio.run(main_async(ns))


if __name__ == "__main__":
    main()
