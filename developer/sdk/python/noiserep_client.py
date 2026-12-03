"""
Noise REP Band — Minimal Standalone Python (`bleak`) Client & Protocol Reference.

Requires: Python 3.10+, `pip install bleak`
Usage:
  python noiserep_client.py sync --out noiserep_sync.json
  python noiserep_client.py live --duration 30
  python noiserep_client.py probe
"""
from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import json
import struct
import sys
import time
from typing import Any

BAND_PREFIX = "Noise_REP_"
SERVICE_UUID = "16186f00-0000-1000-8000-00807f9b34fb"
READ_UUID = "16186f01-0000-1000-8000-00807f9b34fb"
WRITE_UUID = "16186f02-0000-1000-8000-00807f9b34fb"
ACT_UUID = "16186f03-0000-1000-8000-00807f9b34fb"

ACK_START = bytes([0x00, 0x00, 0x01, 0x01])
ACK_END = bytes([0x00, 0x00, 0x01, 0x00])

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


def cmd_ctl123() -> bytes:
    return encode_proto([(1, 123), (9, encode_proto([(28, 1)]))])


def cmd_ctl117() -> bytes:
    return encode_proto([(1, 117)])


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

    return {"kind": "unknown", "type": cmd_type}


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
    def __init__(self, client):
        self.client = client
        self.ack_start = asyncio.Event()
        self.nack = False
        self.streams: dict[str, dict] = {}
        self.msgs: asyncio.Queue[bytes] = asyncio.Queue()
        self._tasks: set[asyncio.Task] = set()

    def on_notify(self, uuid: str, data: bytes) -> None:
        task = asyncio.create_task(self._handle(uuid, data))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _handle(self, uuid: str, data: bytes) -> None:
        if len(data) < 3:
            return
        idx = struct.unpack_from("<H", data, 0)[0]
        if idx == 0:
            kind = data[2]
            if kind == 0:
                n = struct.unpack_from("<H", data, 4)[0] if len(data) >= 6 else 0
                self.streams[uuid] = {"n": n, "parts": {}}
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
        if stream["n"] and len(stream["parts"]) >= stream["n"]:
            full = b"".join(stream["parts"][k] for k in sorted(stream["parts"]))
            self.streams.pop(uuid, None)
            await self.client.write_gatt_char(uuid, ACK_END, response=False)
            await self.msgs.put(full)

    async def send(self, payload: bytes, size: int = 242, timeout: float = 6.0) -> None:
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


async def run_sync(transport: NoiseRepBandTransport) -> dict[str, Any]:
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

    await ask(cmd_ctl123())
    await ask(cmd_ctl117())
    deadline = time.monotonic() + 90.0
    while time.monotonic() < deadline:
        try:
            raw = await transport.recv(min(12.0, deadline - time.monotonic()))
            d = decode_payload(raw)
            if d["kind"] == "file":
                chunks.append(d)
        except asyncio.TimeoutError:
            break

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
        lambda d, adv: any((lbl or "").startswith(BAND_PREFIX) for lbl in (d.name, adv.local_name)),
        timeout=args.scan_timeout,
    )
    if device is None:
        raise SystemExit("No Noise_REP_* band found (ensure NoiseFit is force-stopped).")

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


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="Noise REP Band BLE client (read-only)")
    p.add_argument("mode", choices=["sync", "live"])
    p.add_argument("--out", help="Output JSON file for sync")
    p.add_argument("--duration", type=int, default=30, help="Seconds to stream in live mode")
    p.add_argument("--scan-timeout", type=float, default=15.0)
    ns = p.parse_args()
    asyncio.run(main_async(ns))
