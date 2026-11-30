import Foundation
import Testing
@testable import NyteKit

@Suite("DataProtocol")
struct DataProtocolTests {
    @Test("Encodes HELLO and decodes WELCOME binary frames matching Go server layout")
    func helloAndWelcomeRoundTrip() throws {
        let rawKey = Data(0..<16)
        let ticket = rawKey.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")

        let hello = try DataProtocol.encodeHello(ticket: ticket)
        #expect(hello.count == 17)
        #expect(hello[0] == DataFrameKind.hello)
        #expect(Data(hello[1..<17]) == rawKey)

        var welcome = Data(count: 32)
        welcome[0] = DataFrameKind.welcome
        welcome.replaceSubrange(1..<17, with: rawKey)
        var graceLE = UInt32(60_000).littleEndian
        withUnsafeBytes(of: &graceLE) { welcome.replaceSubrange(20..<24, with: $0) }
        var nonceLE = UInt64(0x1122334455667788).littleEndian
        withUnsafeBytes(of: &nonceLE) { welcome.replaceSubrange(24..<32, with: $0) }

        let decoded = try DataProtocol.decodeHandshakeResponse(welcome)
        #expect(decoded.token == rawKey)
        #expect(decoded.graceMS == 60_000)
        #expect(decoded.nonce == 0x1122334455667788)
    }

    @Test("Decodes REJECT frame reason")
    func decodesReject() {
        let reject = Data([DataFrameKind.reject, DataRejectReason.ticket.rawValue])
        #expect(throws: DataProtocolError.rejected(0x01)) {
            _ = try DataProtocol.decodeHandshakeResponse(reject)
        }
    }

    @Test("Decodes split LE32 nyte.data.frames.v1 records across chunk boundaries")
    func decodesSplitFrames() throws {
        let payload = Data(#"{"frame":{"hello":"world"}}"#.utf8)
        var record = Data()
        var lenLE = UInt32(payload.count).littleEndian
        withUnsafeBytes(of: &lenLE) { record.append(contentsOf: $0) }
        record.append(payload)

        var decoder = DataProtocol.FrameDecoder()
        let first = try decoder.push(Data(record.prefix(6)))
        #expect(first.isEmpty)

        let second = try decoder.push(Data(record.dropFirst(6)))
        #expect(second.count == 1)
        #expect(second[0]["hello"]?.stringValue == "world")
    }
}
