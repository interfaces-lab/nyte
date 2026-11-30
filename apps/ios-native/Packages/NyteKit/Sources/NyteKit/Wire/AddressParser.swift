import Foundation

public struct HostConnection: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String { url.absoluteString }
    public let name: String
    public let url: URL

    public init(name: String, url: URL) {
        self.name = name
        self.url = url
    }

    public var displayAddress: String {
        if let port = url.port, let host = url.host() {
            return "\(host):\(port)"
        }
        return url.host() ?? url.absoluteString
    }
}

public enum AddressParserError: LocalizedError, Equatable, Sendable {
    case emptyAddress
    case invalidURL
    case httpsRequired
    case disallowedComponents
    case invalidQRCode
    case missingURLParameter

    public var errorDescription: String? {
        switch self {
        case .emptyAddress:
            "Enter your Tailscale or server address."
        case .invalidURL:
            "Enter a valid address, such as my-mac.tailnet.ts.net."
        case .httpsRequired:
            "Use the HTTPS Tailscale address Nyte shows on your computer."
        case .disallowedComponents:
            "Enter only the server address."
        case .invalidQRCode:
            "That code isn't a Nyte address."
        case .missingURLParameter:
            "That code is missing the server address."
        }
    }
}

public enum AddressParser {
    public static func parse(name rawName: String = "", address rawAddress: String) throws -> HostConnection {
        let trimmed = rawAddress.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw AddressParserError.emptyAddress
        }

        if trimmed.lowercased().hasPrefix("nyte:") {
            return try parse(name: rawName, address: linkedAddress(trimmed))
        }

        let hasScheme = trimmed.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*://"#, options: .regularExpression) != nil
        let normalized = hasScheme ? trimmed : "https://\(trimmed)"

        guard var components = URLComponents(string: normalized),
              let scheme = components.scheme?.lowercased(),
              let host = components.host,
              !host.isEmpty
        else {
            throw AddressParserError.invalidURL
        }

        if components.user != nil || components.password != nil {
            throw AddressParserError.disallowedComponents
        }
        if let query = components.query, !query.isEmpty {
            throw AddressParserError.disallowedComponents
        }
        if let fragment = components.fragment, !fragment.isEmpty {
            throw AddressParserError.disallowedComponents
        }

        let isLoopback = isLoopbackHost(host)
        guard scheme == "https" || (scheme == "http" && isLoopback) else {
            throw AddressParserError.httpsRequired
        }

        components.query = nil
        components.fragment = nil
        if components.path == "/" {
            components.path = ""
        } else if components.path.hasSuffix("/") {
            components.path = String(components.path.dropLast())
        }

        guard let finalURL = components.url else {
            throw AddressParserError.invalidURL
        }

        let trimmedName = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedName = trimmedName.isEmpty ? defaultHostName(host) : trimmedName
        return HostConnection(name: resolvedName, url: finalURL)
    }

    public static func parseQRCode(_ rawPayload: String) throws -> HostConnection {
        let trimmed = rawPayload.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased()
        else {
            throw AddressParserError.invalidQRCode
        }

        guard scheme == "https" || scheme == "http" || scheme == "nyte" else {
            throw AddressParserError.invalidQRCode
        }

        return try parse(name: "", address: trimmed)
    }

    private static func linkedAddress(_ link: String) throws -> String {
        guard let components = URLComponents(string: link),
              components.scheme?.lowercased() == "nyte",
              components.host?.lowercased() == "connect"
        else {
            throw AddressParserError.invalidQRCode
        }
        guard let url = components.queryItems?.first(where: { $0.name == "url" })?.value else {
            throw AddressParserError.missingURLParameter
        }
        return url
    }

    public static func webSocketURL(base: URL, path: String) throws -> URL {
        guard var components = URLComponents(url: base, resolvingAgainstBaseURL: false),
              let scheme = components.scheme?.lowercased()
        else {
            throw AddressParserError.invalidURL
        }
        components.scheme = (scheme == "https" || scheme == "wss") ? "wss" : "ws"
        let basePath = components.path.hasSuffix("/") ? String(components.path.dropLast()) : components.path
        components.path = basePath + path
        components.query = nil
        components.fragment = nil
        guard let result = components.url else {
            throw AddressParserError.invalidURL
        }
        return result
    }

    private static func isLoopbackHost(_ host: String) -> Bool {
        let lower = host.lowercased()
        if lower == "localhost" || lower == "::1" || lower == "[::1]" {
            return true
        }
        let parts = lower.split(separator: ".")
        guard parts.count == 4, parts[0] == "127" else {
            return false
        }
        return parts.allSatisfy { part in
            guard let byte = Int(part) else { return false }
            return (0...255).contains(byte)
        }
    }

    private static func defaultHostName(_ host: String) -> String {
        let lower = host.lowercased()
        if isLoopbackHost(lower) || lower.allSatisfy({ $0.isNumber || $0 == "." || $0 == ":" }) {
            return "My Mac"
        }
        if let first = host.split(separator: ".").first, !first.isEmpty {
            return String(first)
        }
        return "My Mac"
    }
}
