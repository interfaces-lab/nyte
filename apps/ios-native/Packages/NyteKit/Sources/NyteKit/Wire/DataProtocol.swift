import Foundation

public enum DataFrameKind {
    public static let hello: UInt8 = 0x01
    public static let resume: UInt8 = 0x02
    public static let ack: UInt8 = 0x03
    public static let welcome: UInt8 = 0x81
    public static let reject: UInt8 = 0x82
}

public enum DataRejectReason: UInt8, Equatable, Sendable {
    case ticket = 0x01
    case token = 0x02
    case undercount = 0x03
    case malformed = 0x05
    case subprotocol = 0x07
}

public struct DataWelcome: Equatable, Sendable {
    public let token: Data
    public let graceMS: UInt32
    public let nonce: UInt64
}

public enum DataProtocolError: LocalizedError, Equatable, Sendable {
    case invalidTicketEncoding
    case malformedHandshake
    case rejected(UInt8)
    case malformedRecord
    case streamClosedEarly(String)
    case remoteError(String)

    public var errorDescription: String? {
        switch self {
        case .invalidTicketEncoding:
            "The server returned an invalid data ticket."
        case .malformedHandshake:
            "The server answered the data handshake with an unrecognized frame."
        case let .rejected(code):
            "The server refused the data ticket (reason \(code))."
        case .malformedRecord:
            "The server sent a malformed data frame."
        case let .streamClosedEarly(reason):
            reason.isEmpty ? "The data stream closed early." : reason
        case let .remoteError(message):
            message
        }
    }
}

public enum DataProtocol {
    public static let keyLength = 16
    public static let welcomeLength = 32
    public static let rejectLength = 2
    public static let uploadChunkBytes = 64 * 1024
    public static let ackBytes: UInt64 = 256 * 1024

    public static func decodeBase64URLKey(_ encoded: String) throws -> Data {
        var standard = encoded
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let remainder = standard.count % 4
        if remainder > 0 {
            standard += String(repeating: "=", count: 4 - remainder)
        }
        guard let bytes = Data(base64Encoded: standard), bytes.count == keyLength else {
            throw DataProtocolError.invalidTicketEncoding
        }
        return bytes
    }

    public static func encodeHello(ticket: String) throws -> Data {
        let key = try decodeBase64URLKey(ticket)
        var frame = Data(capacity: 1 + keyLength)
        frame.append(DataFrameKind.hello)
        frame.append(key)
        return frame
    }

    public static func encodeResume(token: Data, position: UInt64) throws -> Data {
        guard token.count == keyLength else {
            throw DataProtocolError.invalidTicketEncoding
        }
        var frame = Data(capacity: 1 + keyLength + 8)
        frame.append(DataFrameKind.resume)
        frame.append(token)
        var lePosition = position.littleEndian
        withUnsafeBytes(of: &lePosition) { frame.append(contentsOf: $0) }
        return frame
    }

    public static func encodeAck(position: UInt64) -> Data {
        var frame = Data(capacity: 9)
        frame.append(DataFrameKind.ack)
        var lePosition = position.littleEndian
        withUnsafeBytes(of: &lePosition) { frame.append(contentsOf: $0) }
        return frame
    }

    public static func decodeHandshakeResponse(_ frame: Data) throws -> DataWelcome {
        if frame.count == rejectLength, frame[0] == DataFrameKind.reject {
            throw DataProtocolError.rejected(frame[1])
        }
        guard frame.count == welcomeLength, frame[0] == DataFrameKind.welcome else {
            throw DataProtocolError.malformedHandshake
        }
        let token = Data(frame[1..<17])
        let graceMS = readUInt32LE(frame, at: 20)
        let nonce = readUInt64LE(frame, at: 24)
        return DataWelcome(token: token, graceMS: graceMS, nonce: nonce)
    }

    public struct FrameDecoder: Sendable {
        private var buffer = Data()
        private var offset = 0

        public init() {}

        public mutating func push(_ chunk: Data) throws -> [JSONValue] {
            if !chunk.isEmpty {
                if offset == buffer.count {
                    buffer = chunk
                    offset = 0
                } else {
                    buffer.append(chunk)
                }
            }

            var records: [JSONValue] = []
            while buffer.count - offset >= 4 {
                let length = Int(DataProtocol.readUInt32LE(buffer, at: offset))
                guard buffer.count - offset >= 4 + length else {
                    break
                }
                let start = buffer.startIndex + offset + 4
                let end = start + length
                let slice = buffer[start..<end]
                offset += 4 + length

                let record = try JSONDecoder().decode(JSONValue.self, from: slice)
                guard case let .object(dict) = record else {
                    throw DataProtocolError.malformedRecord
                }
                if let errorValue = dict["error"] {
                    let message = errorValue["message"]?.stringValue ?? "Stream failed."
                    throw DataProtocolError.remoteError(message)
                }
                records.append(dict["frame"] ?? .null)
            }

            if offset > 0 {
                if offset == buffer.count {
                    buffer.removeAll(keepingCapacity: true)
                    offset = 0
                } else if offset >= 64 * 1024 {
                    buffer.removeSubrange(0..<offset)
                    offset = 0
                }
            }

            return records
        }
    }

    private static func readUInt32LE(_ data: Data, at offset: Int) -> UInt32 {
        let base = data.startIndex + offset
        return UInt32(data[base])
            | (UInt32(data[base + 1]) << 8)
            | (UInt32(data[base + 2]) << 16)
            | (UInt32(data[base + 3]) << 24)
    }

    private static func readUInt64LE(_ data: Data, at offset: Int) -> UInt64 {
        let base = data.startIndex + offset
        var value: UInt64 = 0
        for shift in 0..<8 {
            value |= UInt64(data[base + shift]) << (shift * 8)
        }
        return value
    }
}
