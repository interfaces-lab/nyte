import Foundation

extension TailnetStatus: Decodable {
  private enum CodingKeys: String, CodingKey {
    case state, authURL, name, tailnet, login, error
  }

  init(from decoder: Decoder) throws {
    let fields = try decoder.container(keyedBy: CodingKeys.self)
    let state = try fields.decode(String.self, forKey: .state)

    switch state {
    case "stopped":
      self = .stopped
    case "starting":
      self = .starting
    case "needsLogin":
      let page = try fields.decodeIfPresent(String.self, forKey: .authURL)
      self = .needsLogin(authURL: page.flatMap(URL.init(string:)))
    case "needsApproval":
      self = .needsApproval
    case "running":
      self = .running(
        name: try fields.decodeIfPresent(String.self, forKey: .name) ?? "",
        tailnet: try fields.decodeIfPresent(String.self, forKey: .tailnet) ?? "",
        login: try fields.decodeIfPresent(String.self, forKey: .login) ?? ""
      )
    case "error":
      self = .failed(message: try fields.decodeIfPresent(String.self, forKey: .error) ?? "")
    default:
      throw DecodingError.dataCorruptedError(
        forKey: .state, in: fields, debugDescription: "Unknown tailnet state \(state)"
      )
    }
  }
}
