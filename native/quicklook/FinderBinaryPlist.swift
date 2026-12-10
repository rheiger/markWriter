import Foundation

// Preflight the object graph before asking Foundation to decode or expand it.
// Binary property lists can reuse a container many times through object refs,
// so bounds on the input file and unique objects alone do not bound XML output.
enum FinderBinaryPlist {
    private static let inputLimit = 128 * 1024
    private static let xmlLimit = 256 * 1024
    private static let maximumObjects = 4_096
    private static let maximumDepth = 32
    private static let signature = Array("bplist00".utf8)

    static func xml(_ data: Data) -> String? {
        guard data.count <= inputLimit, data.starts(with: signature), bounded(Array(data)) else { return nil }
        var format = PropertyListSerialization.PropertyListFormat.binary
        guard let value = try? PropertyListSerialization.propertyList(from: data, options: [], format: &format),
              format == .binary, PropertyListSerialization.propertyList(value, isValidFor: .xml),
              let xml = try? PropertyListSerialization.data(fromPropertyList: value, format: .xml, options: 0),
              xml.count <= xmlLimit else { return nil }
        return String(data: xml, encoding: .utf8)
    }

    private static func number(_ bytes: [UInt8], position: Int, width: Int, end: Int) -> Int? {
        guard (1...8).contains(width), position >= 0, position <= end - width else { return nil }
        var value: UInt64 = 0
        for byte in bytes[position..<(position + width)] {
            value = (value << 8) | UInt64(byte)
        }
        return Int(exactly: value)
    }

    private static func bounded(_ bytes: [UInt8]) -> Bool {
        // The 32-byte trailer describes the object-offset table.
        let trailer = bytes.count - 32
        guard trailer > signature.count else { return false }
        let offsetWidth = Int(bytes[trailer + 6])
        let refWidth = Int(bytes[trailer + 7])
        guard (1...8).contains(offsetWidth), (1...8).contains(refWidth),
              let count = number(bytes, position: trailer + 8, width: 8, end: bytes.count),
              (1...maximumObjects).contains(count),
              let root = number(bytes, position: trailer + 16, width: 8, end: bytes.count), root < count,
              let table = number(bytes, position: trailer + 24, width: 8, end: bytes.count), table > signature.count,
              trailer - table == count * offsetWidth else { return false }

        var offsets: [Int] = []
        for index in 0..<count {
            guard let offset = number(bytes, position: table + index * offsetWidth, width: offsetWidth, end: trailer),
                  (signature.count..<table).contains(offset) else { return false }
            offsets.append(offset)
        }
        guard Set(offsets).count == offsets.count else { return false }
        let sorted = offsets.sorted()
        let ends = Dictionary(uniqueKeysWithValues: zip(sorted, sorted.dropFirst() + [table]))
        var remaining = xmlLimit - 512

        func charge(_ cost: Int) -> Bool {
            remaining -= cost
            return remaining >= 0
        }

        func visit(_ reference: Int, depth: Int) -> Bool {
            guard reference < count, depth <= maximumDepth, charge(80 + depth * 8),
                  let end = ends[offsets[reference]] else { return false }
            let start = offsets[reference]
            let marker = bytes[start]
            let kind = marker >> 4
            let inlineSize = Int(marker & 0x0f)
            var cursor = start + 1

            switch marker {
            case 0x08, 0x09: return true // Boolean
            case 0x22, 0x23, 0x33: return 1 << inlineSize <= end - cursor // Real or date
            default: break
            }
            if kind == 1 { return inlineSize <= 4 && 1 << inlineSize <= end - cursor }
            // Foundation writes an archived UID as a small CF$UID dictionary
            // in XML. Account for the extra markup before decoding it.
            if kind == 8 { return inlineSize < 8 && inlineSize + 1 <= end - cursor && charge(120 + depth * 8) }
            guard [4, 5, 6, 7, 10, 13].contains(kind) else { return false }

            let size: Int
            if inlineSize < 15 {
                size = inlineSize
            } else {
                guard cursor < end, bytes[cursor] >> 4 == 1, bytes[cursor] & 0x0f <= 3 else { return false }
                let width = 1 << Int(bytes[cursor] & 0x0f)
                cursor += 1
                guard let expandedSize = number(bytes, position: cursor, width: width, end: end) else { return false }
                size = expandedSize
                cursor += width
            }
            if kind < 10 {
                let width = kind == 6 ? 2 : 1
                // Allow worst-case XML escaping for every byte in the scalar.
                return size <= (end - cursor) / width && charge(size * width * 6)
            }
            let refsPerItem = kind == 13 ? 2 : 1
            guard size <= (end - cursor) / (refWidth * refsPerItem) else { return false }
            for _ in 0..<(size * refsPerItem) {
                guard let child = number(bytes, position: cursor, width: refWidth, end: end),
                      visit(child, depth: depth + 1) else { return false }
                cursor += refWidth
            }
            return true
        }

        return visit(root, depth: 0)
    }
}
