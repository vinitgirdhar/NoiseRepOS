import Foundation

public enum ProtoWireError: Error, LocalizedError {
    case truncatedVarint
    case truncatedField
    case truncatedFixed
    case unsupportedWireType(Int)

    public var errorDescription: String? {
        switch self {
        case .truncatedVarint: return "Truncated protobuf varint"
        case .truncatedField: return "Truncated protobuf length-delimited field"
        case .truncatedFixed: return "Truncated protobuf fixed-width field"
        case .unsupportedWireType(let wt): return "Unsupported protobuf wire type \(wt)"
        }
    }
}

public enum WireValue: Sendable {
    case varint(UInt64)
    case bytes(Data)
    case fixed32(UInt32)
    case fixed64(UInt64)

    public var intValue: Int? {
        if case .varint(let v) = self, v <= UInt64(Int.max) { return Int(v) }
        return nil
    }

    public var u64Value: UInt64? {
        if case .varint(let v) = self { return v }
        return nil
    }

    public var dataValue: Data? {
        if case .bytes(let d) = self { return d }
        return nil
    }
}

public struct WireField: Sendable {
    public let number: Int
    public let wireType: Int
    public let value: WireValue
}

public enum WireInput {
    case varint(UInt64)
    case bytes(Data)

    public static func int(_ v: Int) -> WireInput {
        .varint(UInt64(max(0, v)))
    }
}

/// Zero-dependency Protobuf 2 wire codec matching Noise REP firmware SEWear messages.
public enum ProtoWire {
    public static func readVarint(_ data: Data, from startOffset: Int) throws -> (UInt64, Int) {
        let buf = Data(data)
        var pos = startOffset
        var result: UInt64 = 0
        var shift: UInt64 = 0
        while true {
            guard pos < buf.count else { throw ProtoWireError.truncatedVarint }
            let byte = buf[pos]
            pos += 1
            result |= UInt64(byte & 0x7F) << shift
            if (byte & 0x80) == 0 { return (result, pos) }
            shift += 7
            if shift >= 64 { throw ProtoWireError.truncatedVarint }
        }
    }

    public static func writeVarint(_ value: UInt64) -> [UInt8] {
        var v = value
        var out: [UInt8] = []
        repeat {
            let low = UInt8(v & 0x7F)
            v >>= 7
            out.append(v != 0 ? (low | 0x80) : low)
        } while v != 0
        return out
    }

    public static func zigzagEncode32(_ value: Int32) -> UInt64 {
        let encoded = UInt32(bitPattern: (value << 1) ^ (value >> 31))
        return UInt64(encoded)
    }

    public static func parse(_ data: Data) throws -> [WireField] {
        let buf = Data(data)
        var fields: [WireField] = []
        var pos = 0
        while pos < buf.count {
            let (tag, nextPos) = try readVarint(buf, from: pos)
            pos = nextPos
            let fno = Int(tag >> 3)
            let wt = Int(tag & 0x07)

            switch wt {
            case 0:
                let (v, p) = try readVarint(buf, from: pos)
                pos = p
                fields.append(WireField(number: fno, wireType: wt, value: .varint(v)))
            case 2:
                let (len64, p) = try readVarint(buf, from: pos)
                pos = p
                let len = Int(len64)
                guard pos + len <= buf.count else { throw ProtoWireError.truncatedField }
                let slice = Data(buf[pos..<(pos + len)])
                pos += len
                fields.append(WireField(number: fno, wireType: wt, value: .bytes(slice)))
            case 5:
                guard pos + 4 <= buf.count else { throw ProtoWireError.truncatedFixed }
                let raw = buf[pos..<(pos + 4)].enumerated().reduce(UInt32(0)) { acc, item in
                    acc | (UInt32(item.element) << (8 * item.offset))
                }
                pos += 4
                fields.append(WireField(number: fno, wireType: wt, value: .fixed32(raw)))
            case 1:
                guard pos + 8 <= buf.count else { throw ProtoWireError.truncatedFixed }
                let raw = buf[pos..<(pos + 8)].enumerated().reduce(UInt64(0)) { acc, item in
                    acc | (UInt64(item.element) << (8 * item.offset))
                }
                pos += 8
                fields.append(WireField(number: fno, wireType: wt, value: .fixed64(raw)))
            default:
                throw ProtoWireError.unsupportedWireType(wt)
            }
        }
        return fields
    }

    public static func field(_ data: Data, _ fno: Int) -> WireValue? {
        (try? parse(data))?.first(where: { $0.number == fno })?.value
    }

    public static func intField(_ data: Data, _ fno: Int, default defaultValue: Int = 0) -> Int {
        field(data, fno)?.intValue ?? defaultValue
    }

    public static func optionalIntField(_ data: Data, _ fno: Int) -> Int? {
        field(data, fno)?.intValue
    }

    public static func bytesField(_ data: Data, _ fno: Int) -> Data? {
        field(data, fno)?.dataValue
    }

    public static func fieldAll(_ data: Data, _ fno: Int) -> [WireValue] {
        ((try? parse(data)) ?? []).filter { $0.number == fno }.map(\.value)
    }

    public static func sub(_ data: Data, _ path: Int...) -> Data? {
        var cur: Data = data
        for fno in path {
            guard let next = bytesField(cur, fno) else { return nil }
            cur = next
        }
        return cur
    }

    public static func encode(_ fields: [(Int, WireInput)]) -> Data {
        var out: [UInt8] = []
        for (fno, val) in fields {
            switch val {
            case .varint(let v):
                out.append(contentsOf: writeVarint(UInt64(fno) << 3))
                out.append(contentsOf: writeVarint(v))
            case .bytes(let data):
                out.append(contentsOf: writeVarint((UInt64(fno) << 3) | 2))
                out.append(contentsOf: writeVarint(UInt64(data.count)))
                out.append(contentsOf: data)
            }
        }
        return Data(out)
    }

    public static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined(separator: " ")
    }
}
