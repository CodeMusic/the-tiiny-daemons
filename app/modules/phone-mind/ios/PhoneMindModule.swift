// This iPhone's own AI: Apple's on-device model (FoundationModels), which needs iOS 26 and Apple Intelligence. Anywhere else it
// says it isn't available. After daemons-companion's daemons-mind, with streaming, Stop, and real turns. Nothing leaves the phone.
import ExpoModulesCore
#if canImport(FoundationModels)
import FoundationModels
#endif

public class PhoneMindModule: Module {
  private let lock = NSLock()
  private var going: [Int: Task<String, Error>] = [:]

  public func definition() -> ModuleDefinition {
    Name("PhoneMind")
    Events("words")

    AsyncFunction("available") { () -> Bool in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) { return SystemLanguageModel.default.isAvailable }
      #endif
      return false
    }

    AsyncFunction("think") { (id: Int, system: String, turns: [[String: String]], said: String) async throws -> String in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        let task = Task {
          var text = ""
          let session = LanguageModelSession(transcript: transcript(system, turns))
          for try await part in session.streamResponse(to: said) {
            try Task.checkCancellation()
            text = part.content
            self.sendEvent("words", ["id": id, "text": text])
          }
          return text
        }
        self.keep(id, task)
        defer { self.keep(id, nil) }
        do {
          return try await task.value
        } catch {
          throw Exception(name: "PhoneMind", description: "this iPhone's own AI did not answer", code: code(of: error))
        }
      }
      #endif
      throw Exception(name: "PhoneMind", description: "this iPhone has no AI of its own", code: "failed")
    }

    Function("stop") { (id: Int) in
      self.lock.withLock { self.going[id] }?.cancel()
    }

    OnDestroy {
      self.lock.withLock { Array(self.going.values) }.forEach { $0.cancel() }
    }
  }

  private func keep(_ id: Int, _ task: Task<String, Error>?) {
    lock.withLock { going[id] = task }
  }
}

#if canImport(FoundationModels)
@available(iOS 26.0, *)
private func transcript(_ system: String, _ turns: [[String: String]]) -> Transcript {
  func words(_ text: String) -> [Transcript.Segment] { [.text(.init(content: text))] }
  var entries: [Transcript.Entry] = []
  if !system.isEmpty { entries.append(.instructions(.init(segments: words(system), toolDefinitions: []))) }
  for turn in turns {
    let text = turn["content"] ?? ""
    entries.append(turn["role"] == "assistant" ? .response(.init(assetIDs: [], segments: words(text))) : .prompt(.init(segments: words(text))))
  }
  return Transcript(entries: entries)
}

/// What index.ts promises: "refused" (its guardrails, or a language it doesn't speak), "full" (too long) or "failed".
@available(iOS 26.0, *)
private func code(of error: Error) -> String {
  #if compiler(>=6.4) // the iOS 27 SDK's
  if #available(iOS 27.0, *), let error = error as? LanguageModelError {
    switch error {
    case .contextSizeExceeded: return "full"
    case .guardrailViolation, .refusal, .unsupportedLanguageOrLocale: return "refused"
    default: return "failed"
    }
  }
  #endif
  switch error as? LanguageModelSession.GenerationError {
  case .exceededContextWindowSize: return "full"
  case .guardrailViolation, .refusal, .unsupportedLanguageOrLocale: return "refused"
  default: return "failed"
  }
}
#endif
