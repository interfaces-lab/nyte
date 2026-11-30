import Foundation

public enum TransportError: LocalizedError, Sendable {
    case notConnected
    case closed(String)
    case unexpectedResponse(String)
    case server(ControlError)

    public var errorDescription: String? {
        switch self {
        case .notConnected:
            "Not connected to a Nyte server."
        case let .closed(reason):
            reason.isEmpty ? "The connection closed." : reason
        case let .unexpectedResponse(detail):
            detail
        case let .server(error):
            error.errorDescription
        }
    }
}

public actor NyteTransport {
    public let baseURL: URL
    private let session: URLSession
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    private var controlTask: URLSessionWebSocketTask?
    private var receiveTask: Task<Void, Never>?
    private var welcome: ControlWelcome?
    private var connecting: Task<ControlWelcome, any Error>?
    private var lastReconnectToken: String?
    private var nextRequestID = 0
    private var pending: [String: CheckedContinuation<JSONValue, any Error>] = [:]
    private var eventContinuations: [UUID: AsyncStream<ControlEvent>.Continuation] = [:]

    public init(baseURL: URL, session: URLSession = .shared) {
        self.baseURL = baseURL
        self.session = session
    }

    public func currentWelcome() -> ControlWelcome? {
        welcome
    }

    @discardableResult
    public func connect() async throws -> ControlWelcome {
        if let existing = welcome, controlTask != nil {
            return existing
        }
        if let connecting {
            return try await connecting.value
        }

        let attempt = Task { try await self.openControl() }
        connecting = attempt
        defer { connecting = nil }
        return try await attempt.value
    }

    private func openControl() async throws -> ControlWelcome {
        let reconnectToken = lastReconnectToken
        let wsURL = try AddressParser.webSocketURL(base: baseURL, path: WireConstants.controlPath)
        let task = session.webSocketTask(with: wsURL, protocols: [WireConstants.controlSubprotocol])
        task.maximumMessageSize = 16 * 1024 * 1024
        task.resume()

        let hello = ControlHello(reconnectToken: reconnectToken)
        let helloBytes = try encoder.encode(hello)
        guard let helloText = String(data: helloBytes, encoding: .utf8) else {
            task.cancel(with: .normalClosure, reason: nil)
            throw TransportError.unexpectedResponse("Failed to encode hello.")
        }

        try await task.send(.string(helloText))
        let first = try await task.receive()
        let firstData: Data
        switch first {
        case let .string(text):
            firstData = Data(text.utf8)
        case let .data(data):
            firstData = data
        @unknown default:
            task.cancel(with: .normalClosure, reason: nil)
            throw TransportError.unexpectedResponse("Unsupported WebSocket frame.")
        }

        let greeted = try decoder.decode(ControlWelcome.self, from: firstData)
        guard greeted.type == "welcome" else {
            task.cancel(with: .policyViolation, reason: nil)
            throw TransportError.unexpectedResponse("Expected welcome frame, got \(greeted.type).")
        }

        controlTask = task
        welcome = greeted
        lastReconnectToken = greeted.reconnectToken
        receiveTask = Task { [weak self] in
            await self?.readLoop(task: task)
        }

        _ = try? await send("runtime.hello", payload: RuntimeHello.payload, on: task)
        return greeted
    }

    public func disconnect() {
        lastReconnectToken = nil
        receiveTask?.cancel()
        receiveTask = nil
        controlTask?.cancel(with: .normalClosure, reason: nil)
        controlTask = nil
        welcome = nil

        let error = TransportError.closed("Disconnected.")
        for (_, continuation) in pending {
            continuation.resume(throwing: error)
        }
        pending.removeAll()
        for (_, continuation) in eventContinuations {
            continuation.finish()
        }
        eventContinuations.removeAll()
    }

    public func events() -> AsyncStream<ControlEvent> {
        let id = UUID()
        return AsyncStream { continuation in
            eventContinuations[id] = continuation
            continuation.onTermination = { [weak self] _ in
                Task { await self?.removeEventListener(id) }
            }
        }
    }

    public func request(_ method: String, payload: JSONValue? = nil) async throws -> JSONValue {
        if controlTask == nil {
            _ = try await connect()
        }
        guard let task = controlTask else {
            throw TransportError.notConnected
        }
        return try await send(method, payload: payload, on: task)
    }

    private func send(_ method: String, payload: JSONValue?, on task: URLSessionWebSocketTask) async throws -> JSONValue {
        nextRequestID += 1
        let id = "r\(nextRequestID)"
        let req = ControlRequest(id: id, method: method, payload: payload)
        let encoded = try encoder.encode(req)
        guard let text = String(data: encoded, encoding: .utf8) else {
            throw TransportError.unexpectedResponse("Failed to encode request.")
        }

        return try await withCheckedThrowingContinuation { continuation in
            pending[id] = continuation
            Task { [weak self] in
                do {
                    try await task.send(.string(text))
                } catch {
                    await self?.failPending(id: id, error: error)
                }
            }
        }
    }

    public func requestDecoded<R: Decodable>(_ method: String, payload: JSONValue? = nil, as type: R.Type = R.self) async throws -> R {
        let raw = try await request(method, payload: payload)
        return try raw.decode(type, decoder: decoder)
    }

    public func openFrames(_ method: String, payload: JSONValue? = nil) async throws -> AsyncThrowingStream<JSONValue, any Error> {
        let ticket: DataTicket = try await requestDecoded(method, payload: payload)
        let wsURL = try AddressParser.webSocketURL(base: baseURL, path: WireConstants.dataPath)
        let task = session.webSocketTask(with: wsURL, protocols: [ticket.subprotocol])
        task.maximumMessageSize = 16 * 1024 * 1024
        task.resume()

        let helloFrame = try DataProtocol.encodeHello(ticket: ticket.ticket)
        try await task.send(.data(helloFrame))
        let welcomeMessage = try await task.receive()
        guard case let .data(welcomeData) = welcomeMessage else {
            task.cancel(with: .policyViolation, reason: nil)
            throw DataProtocolError.malformedHandshake
        }
        _ = try DataProtocol.decodeHandshakeResponse(welcomeData)

        return AsyncThrowingStream { continuation in
            let reader = Task {
                var frameDecoder = DataProtocol.FrameDecoder()
                var consumed: UInt64 = 0
                var acked: UInt64 = 0
                do {
                    while !Task.isCancelled {
                        let message = try await task.receive()
                        guard case let .data(chunk) = message else { continue }
                        let records = try frameDecoder.push(chunk)
                        for record in records {
                            continuation.yield(record)
                        }
                        consumed += UInt64(chunk.count)
                        if consumed - acked >= DataProtocol.ackBytes {
                            acked = consumed
                            try await task.send(.data(DataProtocol.encodeAck(position: consumed)))
                        }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
                task.cancel(with: .normalClosure, reason: nil)
            }
            continuation.onTermination = { _ in
                reader.cancel()
                task.cancel(with: .normalClosure, reason: nil)
            }
        }
    }

    public func upload(_ method: String, payload: JSONValue? = nil, body: Data) async throws -> JSONValue {
        let ticket: DataTicket = try await requestDecoded(method, payload: payload)
        let wsURL = try AddressParser.webSocketURL(base: baseURL, path: WireConstants.dataPath)
        let task = session.webSocketTask(with: wsURL, protocols: [ticket.subprotocol])
        task.maximumMessageSize = 16 * 1024 * 1024
        task.resume()
        defer { task.cancel(with: .normalClosure, reason: nil) }

        let helloFrame = try DataProtocol.encodeHello(ticket: ticket.ticket)
        try await task.send(.data(helloFrame))

        let welcomeMsg = try await task.receive()
        guard case let .data(welcomeData) = welcomeMsg else {
            throw DataProtocolError.malformedHandshake
        }
        _ = try DataProtocol.decodeHandshakeResponse(welcomeData)

        var offset = 0
        while offset < body.count {
            try Task.checkCancellation()
            let end = min(offset + DataProtocol.uploadChunkBytes, body.count)
            let chunk = Data(body[body.startIndex + offset ..< body.startIndex + end])
            try await task.send(.data(chunk))
            offset = end
        }
        try await task.send(.data(Data()))

        let reply = try await task.receive()
        let replyData: Data
        switch reply {
        case let .string(text):
            replyData = Data(text.utf8)
        case let .data(data):
            replyData = data
        @unknown default:
            throw TransportError.unexpectedResponse("Unexpected upload response frame.")
        }

        let parsed = try decoder.decode(JSONValue.self, from: replyData)
        if let errVal = parsed["error"] {
            let controlErr = try errVal.decode(ControlError.self, decoder: decoder)
            throw TransportError.server(controlErr)
        }
        return parsed["ok"] ?? .null
    }

    private func removeEventListener(_ id: UUID) {
        eventContinuations.removeValue(forKey: id)
    }

    private func failPending(id: String, error: any Error) {
        if let continuation = pending.removeValue(forKey: id) {
            continuation.resume(throwing: error)
        }
    }

    private func readLoop(task: URLSessionWebSocketTask) async {
        var pieces: [String] = []
        while !Task.isCancelled {
            do {
                let message = try await task.receive()
                let data: Data
                switch message {
                case let .string(text):
                    data = Data(text.utf8)
                case let .data(bytes):
                    data = bytes
                @unknown default:
                    continue
                }
                guard let envelope = try? decoder.decode(ControlEnvelope.self, from: data) else {
                    continue
                }
                guard envelope.type == "fragment" else {
                    deliver(envelope)
                    continue
                }
                pieces.append(envelope.text ?? "")
                guard envelope.last == true else { continue }
                let joined = Data(pieces.joined().utf8)
                pieces.removeAll()
                if let whole = try? decoder.decode(ControlEnvelope.self, from: joined) {
                    deliver(whole)
                }
            } catch {
                break
            }
        }

        if controlTask === task {
            controlTask = nil
            welcome = nil
            let err = TransportError.closed("The server closed the control connection.")
            for (_, continuation) in pending {
                continuation.resume(throwing: err)
            }
            pending.removeAll()
            for (_, continuation) in eventContinuations {
                continuation.finish()
            }
            eventContinuations.removeAll()
        }
    }

    private func deliver(_ envelope: ControlEnvelope) {
        switch envelope.type {
        case "response":
            guard let id = envelope.id, let continuation = pending.removeValue(forKey: id) else {
                return
            }
            if let error = envelope.error {
                continuation.resume(throwing: TransportError.server(error))
            } else {
                continuation.resume(returning: envelope.payload ?? .null)
            }
        case "event":
            let event = ControlEvent(
                seq: envelope.seq ?? 0,
                payload: envelope.payload,
                runtime: envelope.runtime,
                tailscale: envelope.tailscale
            )
            for (_, continuation) in eventContinuations {
                continuation.yield(event)
            }
        default:
            return
        }
    }
}
