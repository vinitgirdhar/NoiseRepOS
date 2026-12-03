// Minimal, zero-dependency Protobuf wire codec.
// Uses floating-point multiplication (not << 32-bit bitwise shifts) so Unix epoch timestamps and
// large varints decode cleanly in JavaScript.

export interface WireField {
  f: number;
  wt: number;
  v: number | Uint8Array;
}

export type FieldValue = number | Uint8Array;
export type FieldEntry = readonly [fieldNumber: number, value: FieldValue];
export type ProtoTreeNode = [number, number | string | ProtoTreeNode[]];

export const isBytes = (v: unknown): v is Uint8Array => v instanceof Uint8Array;

export const hex = (bytes: Uint8Array): string =>
  [...bytes].map((x) => x.toString(16).padStart(2, '0')).join(' ');

function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0;
  let mul = 1;
  for (;;) {
    if (pos >= buf.length) throw new Error('truncated varint');
    const b = buf[pos++];
    result += (b & 0x7f) * mul;
    if (!(b & 0x80)) return [result, pos];
    mul *= 128;
  }
}

function writeVarint(n: number): number[] {
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`varint expects non-negative integer, got ${n}`);
  }
  const out: number[] = [];
  let cur = n;
  do {
    const b = cur % 128;
    cur = Math.floor(cur / 128);
    out.push(cur ? b | 0x80 : b);
  } while (cur);
  return out;
}

/** Encode a signed 32-bit integer using Protobuf ZigZag (for sint32 fields). */
export function zigzagEncode32(n: number): number {
  return n >= 0 ? n * 2 : -n * 2 - 1;
}

export function parse(buf: Uint8Array): WireField[] {
  const out: WireField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    let tag: number;
    [tag, pos] = readVarint(buf, pos);
    const f = Math.floor(tag / 8);
    const wt = tag & 7;
    let v: number | Uint8Array;
    if (wt === 0) {
      [v, pos] = readVarint(buf, pos);
    } else if (wt === 2) {
      let len: number;
      [len, pos] = readVarint(buf, pos);
      if (pos + len > buf.length) throw new Error('truncated length-delimited field');
      v = buf.subarray(pos, pos + len);
      pos += len;
    } else if (wt === 5) {
      if (pos + 4 > buf.length) throw new Error('truncated 32-bit field');
      v = new DataView(buf.buffer, buf.byteOffset + pos, 4).getUint32(0, true);
      pos += 4;
    } else if (wt === 1) {
      if (pos + 8 > buf.length) throw new Error('truncated 64-bit field');
      v = Number(new DataView(buf.buffer, buf.byteOffset + pos, 8).getBigUint64(0, true));
      pos += 8;
    } else {
      throw new Error(`unsupported protobuf wire type ${wt}`);
    }
    out.push({ f, wt, v });
  }
  return out;
}

export function field(buf: Uint8Array, fno: number): number | Uint8Array | undefined;
export function field<T extends number | Uint8Array>(buf: Uint8Array, fno: number, dflt: T): number | Uint8Array;
export function field(buf: Uint8Array, fno: number, dflt?: number | Uint8Array): number | Uint8Array | undefined {
  return parse(buf).find((x) => x.f === fno)?.v ?? dflt;
}

export function fieldAll(buf: Uint8Array, fno: number): Array<number | Uint8Array> {
  return parse(buf)
    .filter((x) => x.f === fno)
    .map((x) => x.v);
}

export function sub(buf: Uint8Array, ...path: number[]): Uint8Array | null {
  let cur: number | Uint8Array | undefined = buf;
  for (const fno of path) {
    if (!isBytes(cur)) return null;
    cur = field(cur, fno);
    if (cur === undefined) return null;
  }
  return isBytes(cur) ? cur : null;
}

export function encode(fields: ReadonlyArray<FieldEntry>): Uint8Array {
  const out: number[] = [];
  for (const [f, v] of fields) {
    if (typeof v === 'number') {
      out.push(...writeVarint(f * 8), ...writeVarint(v));
    } else {
      out.push(...writeVarint(f * 8 + 2), ...writeVarint(v.length), ...v);
    }
  }
  return Uint8Array.from(out);
}

/** Encode a 32-bit IEEE 754 float (protobuf wire type 5, little-endian) for float fields like weight. */
export function encodeFloat32(fno: number, value: number): Uint8Array {
  const out: number[] = [...writeVarint(fno * 8 + 5)];
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, value, true);
  out.push(...new Uint8Array(buf));
  return Uint8Array.from(out);
}

/** Best-effort nested protobuf inspector for unknown or unparsed replies. */
export function tree(buf: Uint8Array, depth = 0): ProtoTreeNode[] | null {
  let fields: WireField[];
  try {
    fields = parse(buf);
  } catch {
    return null;
  }
  if (!fields.length || fields.some((x) => x.f < 1 || x.f > 5000)) return null;
  const decoder = new TextDecoder();
  return fields.map(({ f, wt, v }) => {
    if (wt !== 2 || !isBytes(v)) return [f, v as number];
    const inner = depth < 6 && v.length ? tree(v, depth + 1) : null;
    if (inner) return [f, inner];
    const text = decoder.decode(v);
    const printable = /^[\x20-\x7e]+$/.test(text) ? text : null;
    return [f, printable ?? hex(v)];
  });
}
