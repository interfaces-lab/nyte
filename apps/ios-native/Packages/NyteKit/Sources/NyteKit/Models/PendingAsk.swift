import Foundation

public struct AskOption: Equatable, Sendable {
    public let label: String
    public let description: String

    public init(label: String, description: String) {
        self.label = label
        self.description = description
    }
}

public struct AskQuestion: Equatable, Sendable {
    public let question: String
    public let header: String
    public let options: [AskOption]
    public let multiple: Bool
}

public enum PendingAsk: Equatable, Sendable {
    case question(part: String, questions: [AskQuestion])
    case approval(part: String, title: String, detail: String)
    case secret(part: String, label: String, reason: String, url: URL?)
    case other(part: String)

    public var part: String {
        switch self {
        case let .question(part, _), let .approval(part, _, _), let .secret(part, _, _, _), let .other(part):
            part
        }
    }

    public static func decode(from part: JSONValue) -> PendingAsk? {
        guard let id = part["id"]?.stringValue, let kind = part["partKind"]?.stringValue else { return nil }
        let state = part["state"]
        switch kind {
        case "ask/question":
            guard ["asking", "open"].contains(state?["phase"]?["kind"]?.stringValue ?? "") else { return nil }
            let questions = (state?["questions"]?.arrayValue ?? []).compactMap { raw -> AskQuestion? in
                guard let question = raw["question"]?.stringValue else { return nil }
                return AskQuestion(
                    question: question,
                    header: raw["header"]?.stringValue ?? "",
                    options: (raw["options"]?.arrayValue ?? []).compactMap { option in
                        option["label"]?.stringValue.map {
                            AskOption(label: $0, description: option["description"]?.stringValue ?? "")
                        }
                    },
                    multiple: raw["multiple"]?.boolValue ?? false
                )
            }
            return questions.isEmpty ? nil : .question(part: id, questions: questions)
        case "ask/approval":
            guard state?["decision"] == .null else { return nil }
            let subject = state?["class"]
            let tool = state?["tool"]?.stringValue ?? "this tool"
            switch subject?["kind"]?.stringValue {
            case "shell":
                return .approval(part: id, title: "Run this command?", detail: subject?["command"]?.stringValue ?? "")
            case "edit":
                let outside = state?["reason"]?.stringValue == "outside"
                return .approval(
                    part: id,
                    title: outside ? "Edit outside the workspace?" : "Edit this file?",
                    detail: subject?["path"]?.stringValue ?? ""
                )
            case "read", "list":
                return .approval(part: id, title: "Use \(tool)?", detail: subject?["path"]?.stringValue ?? "")
            case "delegate":
                return .approval(part: id, title: "Use \(tool)?", detail: subject?["title"]?.stringValue ?? "")
            default:
                return .approval(part: id, title: "Use \(tool)?", detail: subject?["label"]?.stringValue ?? "")
            }
        case "ask/secret":
            guard ["asking", "open"].contains(state?["phase"]?["kind"]?.stringValue ?? "") else { return nil }
            return .secret(
                part: id,
                label: state?["label"]?.stringValue ?? "the secret",
                reason: state?["reason"]?.stringValue ?? "",
                url: state?["url"]?.stringValue.flatMap(URL.init(string:))
            )
        default:
            return .other(part: id)
        }
    }
}
