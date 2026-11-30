import Foundation
import Testing
@testable import NyteKit

@Suite("LiveGoServer")
struct LiveServerIntegrationTests {
    @Test("Connects NyteTransport over WebSocket to a live Go nyte server when NYTE_TEST_SERVER_URL is set")
    func liveControlHandshakeAndRPC() async throws {
        guard let rawURL = ProcessInfo.processInfo.environment["NYTE_TEST_SERVER_URL"],
              let url = URL(string: rawURL)
        else {
            return
        }

        let transport = NyteTransport(baseURL: url)
        defer { Task { await transport.disconnect() } }

        let welcome = try await transport.connect()
        #expect(welcome.revision == 1)
        #expect(!welcome.clientID.isEmpty)

        let version: ServerVersion = try await transport.requestDecoded("server.version")
        #expect(!version.version.isEmpty)

        let whoami: Principal = try await transport.requestDecoded("server.whoami")
        #expect(whoami.transport == "local")
        #expect(whoami.owner == true)

        let ts: TailscaleStatus = try await transport.requestDecoded("server.tailscale.status")
        #expect(ts.enabled == false)
        #expect(ts.state == "disabled")

        let created = try await transport.request("session.create", payload: .object(["name": .string("swift-test")]))
        #expect(created["session"]?.stringValue?.hasPrefix("s_") == true)
    }
}
