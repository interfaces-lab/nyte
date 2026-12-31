import ExpoModulesCore
import Foundation

final class TailnetSocket: SharedObject {
  private let lock = NSLock()
  private var listening = false
  private var draining = false
  private var buffered: [TailnetWebSocket.Event] = []
  private var socket: TailnetWebSocket?
  private var early: TailnetEarlySocket?

  init(url: URL, subprotocol: String?, inflates: Bool) {
    super.init()

    let handler: TailnetEarlySocket.Handler = { [weak self] event in
      if inflates, case .opened = event {
        TailnetLaunch.remember(url)
      }
      self?.enqueueOrEmit(event)
    }
    if inflates, let early = TailnetLaunch.shared.claim(url) {
      self.early = early
      socket = early.hand(to: handler)
    } else {
      socket = TailnetWebSocket(url: url, subprotocol: subprotocol, inflates: inflates, handler: handler)
    }
  }

  func ready() {
    lock.lock()
    if listening {
      lock.unlock()
      return
    }
    listening = true
    draining = true
    drainLocked()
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

  private func enqueueOrEmit(_ event: TailnetWebSocket.Event) {
    lock.lock()
    if !listening || draining {
      buffered.append(event)
      lock.unlock()
      return
    }
    lock.unlock()

    report(event)
  }

  private func drainLocked() {
    while !buffered.isEmpty {
      let pending = buffered
      buffered.removeAll(keepingCapacity: true)
      lock.unlock()

      for event in pending {
        report(event)
      }

      lock.lock()
    }
    draining = false
    buffered.removeAll(keepingCapacity: false)
    lock.unlock()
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
