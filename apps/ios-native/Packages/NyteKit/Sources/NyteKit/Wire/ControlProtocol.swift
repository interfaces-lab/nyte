import Foundation

public enum WireConstants {
    public static let controlPath = "/api/control"
    public static let dataPath = "/api/data"

    public static let controlSubprotocol = "nyte.control.v1"
    public static let dataTerminalV1 = "nyte.data.terminal.v1"
    public static let dataBytesV1 = "nyte.data.bytes.v1"
    public static let dataFramesV1 = "nyte.data.frames.v1"

    public static let minRevision = 1
    public static let maxRevision = 1
}

public enum JSONValue: Codable, Equatable, Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else if let value = try? container.decode([String: JSONValue].self) {
            self = .object(value)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported JSON value")
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null:
            try container.encodeNil()
        case let .bool(value):
            try container.encode(value)
        case let .number(value):
            try container.encode(value)
        case let .string(value):
            try container.encode(value)
        case let .array(value):
            try container.encode(value)
        case let .object(value):
            try container.encode(value)
        }
    }

    public var stringValue: String? {
        if case let .string(value) = self { return value }
        return nil
    }

    public var intValue: Int? {
        if case let .number(value) = self { return Int(value) }
        return nil
    }

    public var boolValue: Bool? {
        if case let .bool(value) = self { return value }
        return nil
    }

    public var objectValue: [String: JSONValue]? {
        if case let .object(value) = self { return value }
        return nil
    }

    public var arrayValue: [JSONValue]? {
        if case let .array(value) = self { return value }
        return nil
    }

    public subscript(_ key: String) -> JSONValue? {
        objectValue?[key]
    }

    public func decode<T: Decodable>(_ type: T.Type, decoder: JSONDecoder = JSONDecoder()) throws -> T {
        let data = try JSONEncoder().encode(self)
        return try decoder.decode(type, from: data)
    }

    public static func from<T: Encodable>(_ value: T, encoder: JSONEncoder = JSONEncoder()) throws -> JSONValue {
        let data = try encoder.encode(value)
        return try JSONDecoder().decode(JSONValue.self, from: data)
    }
}

public struct ControlHello: Encodable, Sendable {
    public let type = "hello"
    public let minRevision: Int
    public let maxRevision: Int
    public let reconnectToken: String?

    enum CodingKeys: String, CodingKey {
        case type
        case minRevision = "min_revision"
        case maxRevision = "max_revision"
        case reconnectToken = "reconnect_token"
    }

    public init(minRevision: Int = WireConstants.minRevision, maxRevision: Int = WireConstants.maxRevision, reconnectToken: String? = nil) {
        self.minRevision = minRevision
        self.maxRevision = maxRevision
        self.reconnectToken = reconnectToken
    }
}

public struct ControlWelcome: Decodable, Equatable, Sendable {
    public let type: String
    public let revision: Int
    public let clientID: String
    public let reconnectToken: String
    public let resumed: Bool
    public let maxMessageBytes: Int
    public let graceMS: Int64

    enum CodingKeys: String, CodingKey {
        case type
        case revision
        case clientID = "client_id"
        case reconnectToken = "reconnect_token"
        case resumed
        case maxMessageBytes = "max_message_bytes"
        case graceMS = "grace_ms"
    }
}

public struct ControlRequest: Encodable, Sendable {
    public let type = "request"
    public let id: String
    public let method: String
    public let payload: JSONValue?

    public init(id: String, method: String, payload: JSONValue? = nil) {
        self.id = id
        self.method = method
        self.payload = payload
    }
}

public struct ControlError: Decodable, LocalizedError, Equatable, Sendable {
    public let code: String
    public let message: String
    public let detail: JSONValue?

    public var errorDescription: String? {
        if let detailMessage = detail?["message"]?.stringValue, !detailMessage.isEmpty {
            return detailMessage
        }
        return message
    }
}

public struct ControlEnvelope: Decodable, Sendable {
    public let type: String
    public let id: String?
    public let seq: UInt64?
    public let payload: JSONValue?
    public let runtime: JSONValue?
    public let tailscale: TailscaleStatus?
    public let error: ControlError?
    public let text: String?
    public let last: Bool?
}

public struct ControlEvent: Sendable {
    public let seq: UInt64
    public let payload: JSONValue?
    public let runtime: JSONValue?
    public let tailscale: TailscaleStatus?
}

public struct DataTicket: Decodable, Equatable, Sendable {
    public let subprotocol: String
    public let ticket: String
    public let expiresAt: String?
    public let meta: JSONValue?

    enum CodingKeys: String, CodingKey {
        case subprotocol
        case ticket
        case expiresAt = "expires_at"
        case meta
    }
}

public struct Principal: Decodable, Equatable, Sendable {
    public let transport: String
    public let owner: Bool
    public let userID: String?
    public let loginName: String?
    public let node: String?
    public let tags: [String]?

    enum CodingKeys: String, CodingKey {
        case transport
        case owner
        case userID = "user_id"
        case loginName = "login_name"
        case node
        case tags
    }
}

public struct TailscaleStatus: Decodable, Equatable, Sendable {
    public let enabled: Bool
    public let state: String
    public let hostname: String?
    public let dnsName: String?
    public let address: String?
    public let loginName: String?
    public let authURL: String?
    public let https: String
    public let allowTailnetMembers: Bool
    public let tags: [String]
    public let error: String?

    enum CodingKeys: String, CodingKey {
        case enabled
        case state
        case hostname
        case dnsName = "dns_name"
        case address
        case loginName = "login_name"
        case authURL = "auth_url"
        case https
        case allowTailnetMembers = "allow_tailnet_members"
        case tags
        case error
    }
}

public struct ServerVersion: Decodable, Equatable, Sendable {
    public let version: String
    public let minRevision: Int
    public let revision: Int

    enum CodingKeys: String, CodingKey {
        case version
        case minRevision = "min_revision"
        case revision
    }
}

public struct ServerStatus: Decodable, Equatable, Sendable {
    public let startedAt: String
    public let clients: Int
    public let sessions: Int
    public let blocks: Int

    enum CodingKeys: String, CodingKey {
        case startedAt = "started_at"
        case clients
        case sessions
        case blocks
    }
}

enum RuntimeHello {
    static let minRevision = 45
    static let revision = 48

    static var payload: JSONValue {
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.0.0"
        return .object([
            "c": .string("e"),
            "type": .string("hello"),
            "api_min_revision": .number(Double(minRevision)),
            "api_revision": .number(Double(revision)),
            "operations": .string(""),
            "client": .object([
                "kind": .string("app"),
                "name": .string("Nyte for iPhone"),
                "version": .string(version),
                "actions": .array([]),
            ]),
        ])
    }
}
