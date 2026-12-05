import ExpoModulesCore

/// A `TailnetWebSocket` as JavaScript holds it. It emits `open`, `message` and `close`, and closes
/// when JavaScript lets go of it.
final class TailnetSocket: SharedObject {
  private var socket: TailnetWebSocket?

  init(url: URL, subprotocol: String?) {
    super.init()

    socket = TailnetWebSocket(url: url, subprotocol: subprotocol) { [weak self] event in
      self?.report(event)
    }
  }

  func send(_ message: URLSessionWebSocketTask.Message) {
    socket?.send(message)
  }

  func close(code: Int, reason: String) {
    socket?.close(code: code, reason: reason)
  }

  override func sharedObjectDidRelease() {
    socket?.close(code: URLSessionWebSocketTask.CloseCode.goingAway.rawValue, reason: "")
  }

  private func report(_ event: TailnetWebSocket.Event) {
    switch event {
    case .opened:
      emit(event: "open", payload: [String: Any]())
    case .text(let text):
      emit(event: "message", payload: ["data": text])
    case .bytes(let bytes):
      emit(event: "message", payload: ["data": bytes])
    case .closed(let code, let reason):
      emit(event: "close", payload: ["code": code, "reason": reason])
    }
  }
}
