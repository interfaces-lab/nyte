import Testing
@testable import NyteKit

@Suite("AddressParser")
struct AddressParserTests {
    @Test("Normalizes bare Tailscale hostnames to HTTPS and derives display name")
    func normalizesBareTailscaleHost() throws {
        let parsed = try AddressParser.parse(address: "  studio.tail1234.ts.net  ")
        #expect(parsed.name == "studio")
        #expect(parsed.url.absoluteString == "https://studio.tail1234.ts.net")
        #expect(parsed.displayAddress == "studio.tail1234.ts.net")
    }

    @Test("Accepts loopback HTTP for local development and simulator")
    func acceptsLoopbackHTTP() throws {
        let parsed = try AddressParser.parse(name: "Local", address: "http://127.0.0.1:7420/")
        #expect(parsed.name == "Local")
        #expect(parsed.url.absoluteString == "http://127.0.0.1:7420")
        #expect(parsed.displayAddress == "127.0.0.1:7420")
    }

    @Test("Rejects non-loopback plain HTTP")
    func rejectsPlainHTTP() {
        for bad in ["http://studio.tail1234.ts.net", "http://192.168.1.20:7420", "http://100.64.0.2:7420"] {
            #expect(throws: AddressParserError.httpsRequired) {
                try AddressParser.parse(address: bad)
            }
        }
    }

    @Test("Parses direct HTTPS Tailscale QR codes like Rex")
    func parsesDirectHTTPSQR() throws {
        let parsed = try AddressParser.parseQRCode(" https://macbook.tail99.ts.net/ ")
        #expect(parsed.name == "macbook")
        #expect(parsed.url.absoluteString == "https://macbook.tail99.ts.net")
    }

    @Test("Reads only the address from a nyte://connect link")
    func parsesNyteConnectLinkAddressOnly() throws {
        let parsed = try AddressParser.parseQRCode("nyte://connect?name=Work%20Mac&url=https://work.tail99.ts.net&code=123456")
        #expect(parsed.name == "work")
        #expect(parsed.url.absoluteString == "https://work.tail99.ts.net")
    }
}
