// What only Swift can reach on a Mac: Apple's on-device language model and
// speech recognition, fast pictures of the screen and reading the text in them.
// It runs as a child of Dive, talks JSON lines over its standard input and
// output, opens no network connection, writes no file, and ends when Dive does.
// It never clicks or types. All input stays in app/native.js.
import AVFoundation
import AppKit
import Foundation
import FoundationModels
import ScreenCaptureKit
import Speech
import Vision

typealias Message = [String: Any]
let started = ProcessInfo.processInfo.systemUptime

// Epoch milliseconds, the same clock as Date.now() and performance.timeOrigin.
func now() -> Double { Date().timeIntervalSince1970 * 1000 }

final class Output: @unchecked Sendable {
  private let lock = NSLock()
  func send(_ message: Message) {
    guard let data = try? JSONSerialization.data(withJSONObject: message) else { return }
    lock.lock()
    defer { lock.unlock() }
    FileHandle.standardOutput.write(data + Data([10]))
  }
}
let output = Output()

struct Failure: Error {
  let code: String
  let text: String
}

func image(_ message: Message) throws -> CGImage {
  guard let text = message["image"] as? String,
    let data = Data(base64Encoded: text.components(separatedBy: ",").last ?? ""),
    let source = CGImageSourceCreateWithData(data as CFData, nil),
    let picture = CGImageSourceCreateImageAtIndex(source, 0, nil)
  else { throw Failure(code: "image", text: "The picture could not be read.") }
  return picture
}

// MARK: - Apple Intelligence, only the model on this Mac

@available(macOS 26.0, *)
func schema(_ value: Message, name: String = "Answer") throws -> DynamicGenerationSchema {
  let about = value["description"] as? String
  if let choices = value["enum"] as? [String] {
    return DynamicGenerationSchema(name: name, description: about, anyOf: choices)
  }
  switch value["type"] as? String {
  case "object":
    let properties = value["properties"] as? [String: Message] ?? [:]
    let order = value["order"] as? [String] ?? properties.keys.sorted()
    let required = Set(value["required"] as? [String] ?? order)
    return DynamicGenerationSchema(
      name: name, description: about,
      properties: try order.compactMap { key in
        guard let property = properties[key] else { return nil }
        return DynamicGenerationSchema.Property(
          name: key, description: property["description"] as? String,
          schema: try schema(property, name: name + key.capitalized),
          isOptional: !required.contains(key))
      })
  case "array":
    return DynamicGenerationSchema(
      arrayOf: try schema(value["items"] as? Message ?? [:], name: name + "Item"),
      minimumElements: value["minItems"] as? Int,
      maximumElements: value["maxItems"] as? Int)
  case "integer": return DynamicGenerationSchema(type: Int.self)
  case "number": return DynamicGenerationSchema(type: Double.self)
  case "boolean": return DynamicGenerationSchema(type: Bool.self)
  case "string": return DynamicGenerationSchema(type: String.self)
  default: throw Failure(code: "schema", text: "Unknown answer format.")
  }
}

@available(macOS 26.0, *)
actor Sessions {
  private var kept: [String: LanguageModelSession] = [:]
  func get(_ key: String, _ instructions: String) -> LanguageModelSession {
    if let session = kept[key], !session.isResponding { return session }
    let session = LanguageModelSession(
      model: SystemLanguageModel(guardrails: .permissiveContentTransformations),
      instructions: instructions)
    kept[key] = session
    return session
  }
  func drop(_ key: String) { kept[key] = nil }
}

func modelStatus() -> Message {
  guard #available(macOS 26.0, *) else { return ["available": false, "reason": "system"] }
  switch SystemLanguageModel.default.availability {
  case .available:
    var images = false
    if #available(macOS 27.0, *) { images = true }
    return [
      "available": true, "images": images,
      "context": SystemLanguageModel.default.contextSize,
      "languages": SystemLanguageModel.default.supportedLanguages.map { $0.minimalIdentifier }.sorted(),
    ]
  case .unavailable(let reason):
    let why =
      switch reason {
      case .deviceNotEligible: "device"
      case .appleIntelligenceNotEnabled: "off"
      case .modelNotReady: "downloading"
      @unknown default: "unknown"
      }
    return ["available": false, "reason": why]
  }
}

@available(macOS 26.0, *)
let sessions = Sessions()

@available(macOS 26.0, *)
func ask(_ message: Message, id: Int) async throws {
  guard case .available = SystemLanguageModel.default.availability else {
    throw Failure(code: "model", text: "Apple Intelligence isn’t available right now.")
  }
  let text = message["prompt"] as? String ?? ""
  let instructions = message["instructions"] as? String ?? ""
  let key = message["session"] as? String
  let session =
    if let key { await sessions.get(key, instructions) } else {
      LanguageModelSession(
        model: SystemLanguageModel(guardrails: .permissiveContentTransformations),
        instructions: instructions)
    }
  let options = GenerationOptions(
    sampling: (message["greedy"] as? Bool ?? true) ? .greedy : nil,
    maximumResponseTokens: message["tokens"] as? Int)
  var prompt = Prompt(text)
  if message["image"] != nil {
    guard #available(macOS 27.0, *) else {
      throw Failure(code: "image", text: "This macOS can’t show pictures to its own model.")
    }
    let picture = Attachment(try image(message))
    prompt = Prompt {
      text
      picture
    }
  }
  let began = now()
  var first: Double?
  do {
    if let wanted = message["schema"] as? Message {
      let format = try GenerationSchema(root: schema(wanted), dependencies: [])
      let answer = try await session.respond(to: prompt, schema: format, options: options)
      output.send(["id": id, "done": true, "json": answer.content.jsonString, "ms": now() - began])
    } else {
      var full = ""
      for try await part in session.streamResponse(to: prompt, options: options) {
        try Task.checkCancellation()
        if first == nil { first = now() - began }
        full = part.content
        output.send(["id": id, "partial": full])
      }
      output.send(["id": id, "done": true, "text": full, "ms": now() - began, "first": first ?? 0])
    }
  } catch let error as LanguageModelSession.GenerationError {
    if let key { await sessions.drop(key) }
    switch error {
    case .exceededContextWindowSize:
      throw Failure(code: "long", text: "That’s too much text for the model on this Mac.")
    case .guardrailViolation, .refusal:
      throw Failure(code: "refused", text: "Apple’s model declined this request.")
    case .unsupportedLanguageOrLocale:
      throw Failure(code: "language", text: "Apple’s model doesn’t speak this language yet.")
    case .rateLimited, .concurrentRequests:
      throw Failure(code: "busy", text: "Apple’s model is busy. Try again in a moment.")
    default: throw Failure(code: "model", text: error.localizedDescription)
    }
  }
}

// MARK: - Speech, recognized on this Mac

@available(macOS 26.0, *)
actor Listener {
  let id: Int
  private let transcriber: SpeechTranscriber
  private let analyzer: SpeechAnalyzer
  private let feed: AsyncStream<AnalyzerInput>.Continuation
  private let stream: AsyncStream<AnalyzerInput>
  private var converter: AVAudioConverter?
  private var format: AVAudioFormat?
  private var reading: Task<Void, Never>?

  init(id: Int, locale: Locale) {
    self.id = id
    transcriber = SpeechTranscriber(
      locale: locale, transcriptionOptions: [],
      reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
    analyzer = SpeechAnalyzer(modules: [transcriber])
    (stream, feed) = AsyncStream<AnalyzerInput>.makeStream()
  }
  func start() async throws {
    format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
    let id = id
    let results = transcriber.results
    reading = Task {
      do {
        for try await result in results {
          output.send([
            "id": id, "heard": String(result.text.characters), "final": result.isFinal, "at": now(),
          ])
        }
        output.send(["id": id, "done": true])
      } catch {
        output.send(["id": id, "error": "speech", "text": error.localizedDescription])
      }
    }
    try await analyzer.start(inputSequence: stream)
  }
  // 16-bit mono samples at `rate`, as the microphone code in Dive sends them.
  func hear(_ data: Data, rate: Double) throws {
    guard let format,
      let source = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: rate, channels: 1, interleaved: true),
      let buffer = AVAudioPCMBuffer(
        pcmFormat: source, frameCapacity: AVAudioFrameCount(data.count / 2))
    else { return }
    buffer.frameLength = buffer.frameCapacity
    data.withUnsafeBytes { bytes in
      buffer.int16ChannelData![0].update(
        from: bytes.bindMemory(to: Int16.self).baseAddress!, count: data.count / 2)
    }
    if source == format {
      feed.yield(AnalyzerInput(buffer: buffer))
      return
    }
    if converter?.inputFormat != source { converter = AVAudioConverter(from: source, to: format) }
    let size = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / rate) + 64
    guard let converter, let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: size) else {
      return
    }
    nonisolated(unsafe) var given = false
    var problem: NSError?
    converter.convert(to: out, error: &problem) { _, status in
      if given {
        status.pointee = .noDataNow
        return nil
      }
      given = true
      status.pointee = .haveData
      return buffer
    }
    if let problem { throw problem }
    if out.frameLength > 0 { feed.yield(AnalyzerInput(buffer: out)) }
  }
  // Words heard so far become final, and the stream goes on.
  func settle() async throws { try await analyzer.finalize(through: nil) }
  func finish() async {
    feed.finish()
    try? await analyzer.finalizeAndFinishThroughEndOfInput()
  }
  func cancel() async {
    feed.finish()
    reading?.cancel()
    await analyzer.cancelAndFinishNow()
  }
}

func speechStatus() async -> Message {
  guard #available(macOS 26.0, *), SpeechTranscriber.isAvailable else { return ["available": false] }
  let installed = await SpeechTranscriber.installedLocales.map { $0.identifier(.bcp47) }
  let supported = await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
  return [
    "available": true, "installed": installed.sorted(), "supported": supported.sorted(),
  ]
}

// MARK: - The screen

func display(_ message: Message) async throws -> SCDisplay {
  guard CGPreflightScreenCaptureAccess() else {
    throw Failure(code: "screen", text: "Screen Recording is off for Dive.")
  }
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  let wanted = (message["display"] as? NSNumber)?.uint32Value
  guard let found = content.displays.first(where: { $0.displayID == wanted }) ?? content.displays.first
  else { throw Failure(code: "screen", text: "No display was found.") }
  return found
}
// Dive's own windows are never in a picture. `mine` holds their numbers.
func filter(_ display: SCDisplay, _ message: Message) async throws -> SCContentFilter {
  let mine = Set((message["without"] as? [NSNumber] ?? []).map(\.uint32Value))
  if mine.isEmpty { return SCContentFilter(display: display, excludingWindows: []) }
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  return SCContentFilter(
    display: display, excludingWindows: content.windows.filter { mine.contains($0.windowID) })
}
func area(_ message: Message, _ display: SCDisplay) -> CGRect {
  guard let r = message["rect"] as? [NSNumber], r.count == 4 else {
    return CGRect(x: 0, y: 0, width: display.width, height: display.height)
  }
  return CGRect(x: r[0].doubleValue, y: r[1].doubleValue, width: r[2].doubleValue, height: r[3].doubleValue)
}
func shot(_ message: Message) async throws -> CGImage {
  let display = try await display(message)
  let rect = area(message, display)
  let scale = (message["scale"] as? NSNumber)?.doubleValue ?? 1
  let setup = SCStreamConfiguration()
  setup.sourceRect = rect
  setup.width = Int(rect.width * scale)
  setup.height = Int(rect.height * scale)
  setup.showsCursor = false
  return try await SCScreenshotManager.captureImage(
    contentFilter: filter(display, message), configuration: setup)
}
func jpeg(_ image: CGImage, _ quality: Double) -> String {
  NSBitmapImageRep(cgImage: image).representation(
    using: .jpeg, properties: [.compressionFactor: quality])?.base64EncodedString() ?? ""
}
// Lines of text with their place, in thousandths of the picture from its top
// left, like every position Dive uses.
func read(_ picture: CGImage, fast: Bool, languages: [String]) throws -> [Message] {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = fast ? .fast : .accurate
  request.usesLanguageCorrection = !fast
  if !languages.isEmpty { request.recognitionLanguages = languages } else {
    request.automaticallyDetectsLanguage = !fast
  }
  try VNImageRequestHandler(cgImage: picture).perform([request])
  return (request.results ?? []).compactMap { line in
    guard let best = line.topCandidates(1).first else { return nil }
    let b = line.boundingBox
    return [
      "text": best.string, "sure": Double(best.confidence),
      "x": b.minX * 1000, "y": (1 - b.maxY) * 1000, "w": b.width * 1000, "h": b.height * 1000,
    ]
  }
}

// Follows one color in a part of the screen, for the response test. It sees the
// same pixels a person does and knows nothing about the window behind them.
final class Watch: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
  let id: Int
  private let color: (Int, Int, Int)
  private let rect: CGRect
  private let scale: Double
  private var stream: SCStream?
  private var last = CGPoint(x: -1, y: -1)
  init(id: Int, color: [Int], rect: CGRect, scale: Double) {
    self.id = id
    self.color = (color[0], color[1], color[2])
    self.rect = rect
    self.scale = scale
  }
  func start(_ filter: SCContentFilter) async throws {
    let setup = SCStreamConfiguration()
    setup.sourceRect = rect
    setup.width = Int(rect.width * scale)
    setup.height = Int(rect.height * scale)
    setup.showsCursor = false
    setup.pixelFormat = kCVPixelFormatType_32BGRA
    setup.minimumFrameInterval = .zero  // As often as the display changes.
    setup.queueDepth = 4
    let stream = SCStream(filter: filter, configuration: setup, delegate: self)
    try stream.addStreamOutput(
      self, type: .screen, sampleHandlerQueue: DispatchQueue(label: "watch", qos: .userInteractive))
    try await stream.startCapture()
    self.stream = stream
  }
  func stop() async { try? await stream?.stopCapture() }
  func stream(_ stream: SCStream, didStopWithError error: Error) {
    output.send(["id": id, "error": "screen", "text": error.localizedDescription])
  }
  func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
    let arrived = now()
    guard
      let info = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
        as? [[SCStreamFrameInfo: Any]],
      let status = info.first?[.status] as? Int, status == SCFrameStatus.complete.rawValue,
      let pixels = sample.imageBuffer
    else { return }
    // When the display showed it, on the same clock as everything else.
    var shown = arrived
    if let time = info.first?[.displayTime] as? UInt64 {
      var base = mach_timebase_info_data_t()
      mach_timebase_info(&base)
      let age = Double(mach_absolute_time() &- time) * Double(base.numer) / Double(base.denom) / 1e6
      if age >= 0 && age < 1000 { shown = now() - age }
    }
    CVPixelBufferLockBaseAddress(pixels, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
    let width = CVPixelBufferGetWidth(pixels), height = CVPixelBufferGetHeight(pixels)
    let row = CVPixelBufferGetBytesPerRow(pixels)
    let bytes = CVPixelBufferGetBaseAddress(pixels)!.assumingMemoryBound(to: UInt8.self)
    var left = width, right = -1, top = height, bottom = -1, count = 0
    for y in stride(from: 0, to: height, by: 2) {
      for x in stride(from: 0, to: width, by: 2) {
        let p = y * row + x * 4
        if abs(Int(bytes[p + 2]) - color.0) < 28 && abs(Int(bytes[p + 1]) - color.1) < 28
          && abs(Int(bytes[p]) - color.2) < 28
        {
          left = min(left, x)
          right = max(right, x)
          top = min(top, y)
          bottom = max(bottom, y)
          count += 1
        }
      }
    }
    guard count > 12 else { return }
    let place = CGPoint(
      x: rect.minX + Double(left + right) / 2 / scale, y: rect.minY + Double(top + bottom) / 2 / scale)
    guard abs(place.x - last.x) > 4 || abs(place.y - last.y) > 4 else { return }
    last = place
    output.send([
      "id": id, "x": place.x, "y": place.y, "shown": shown, "arrived": arrived, "found": now(),
    ])
  }
}

// MARK: - Requests

final class Server: @unchecked Sendable {
  private let lock = NSLock()
  private var tasks: [Int: Task<Void, Never>] = [:]
  private var watches: [Int: Watch] = [:]
  private var listeners: [Int: Any] = [:]
  private func locked<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }
  func receive(_ line: String) {
    guard let data = line.data(using: .utf8),
      let message = try? JSONSerialization.jsonObject(with: data) as? Message,
      let id = message["id"] as? Int, let kind = message["do"] as? String
    else { return }
    // Sound has to stay in order, so it doesn't get a task of its own.
    if kind == "hear" {
      if #available(macOS 26.0, *), let listener = locked({ listeners[id] }) as? Listener,
        let text = message["data"] as? String, let sound = Data(base64Encoded: text)
      {
        let rate = (message["rate"] as? NSNumber)?.doubleValue ?? 24000
        let before = locked { sounds }
        let next = Task {
          await before?.value
          try? await listener.hear(sound, rate: rate)
        }
        locked { sounds = next }
      }
      return
    }
    nonisolated(unsafe) let request = message
    let task = Task {
      do { try await handle(kind, request, id) } catch let failure as Failure {
        output.send(["id": id, "error": failure.code, "text": failure.text])
      } catch is CancellationError {
        output.send(["id": id, "error": "cancelled", "text": "Cancelled"])
      } catch {
        output.send(["id": id, "error": "failed", "text": error.localizedDescription])
      }
      locked { tasks[id] = nil }
    }
    locked { tasks[id] = task }
  }
  private var sounds: Task<Void, Never>?

  private func handle(_ kind: String, _ message: Message, _ id: Int) async throws {
    switch kind {
    case "status":
      output.send([
        "id": id, "done": true, "model": modelStatus(), "speech": await speechStatus(),
        "screen": CGPreflightScreenCaptureAccess(),
        "up": (ProcessInfo.processInfo.systemUptime - started) * 1000,
      ])
    case "warm":
      if #available(macOS 26.0, *), case .available = SystemLanguageModel.default.availability {
        await sessions.get(
          message["session"] as? String ?? "warm", message["instructions"] as? String ?? ""
        ).prewarm()
      }
      output.send(["id": id, "done": true])
    case "ask":
      guard #available(macOS 26.0, *) else {
        throw Failure(code: "model", text: "Apple Intelligence needs macOS 26.")
      }
      try await ask(message, id: id)
    case "forget":
      if #available(macOS 26.0, *) { await sessions.drop(message["session"] as? String ?? "") }
      output.send(["id": id, "done": true])
    case "cancel":
      let target = message["target"] as? Int ?? -1
      locked { tasks[target] }?.cancel()
      if #available(macOS 26.0, *), let listener = locked({ listeners.removeValue(forKey: target) }) as? Listener {
        await listener.cancel()
      }
      if let watch = locked({ watches.removeValue(forKey: target) }) { await watch.stop() }
      output.send(["id": id, "done": true])
    case "shot":
      let began = now()
      let picture = try await shot(message)
      let taken = now()
      output.send([
        "id": id, "done": true, "image": jpeg(picture, message["quality"] as? Double ?? 0.78),
        "width": picture.width, "height": picture.height, "ms": taken - began,
      ])
    case "read":
      let began = now()
      let picture = message["image"] == nil ? try await shot(message) : try image(message)
      let lines = try read(
        picture, fast: message["fast"] as? Bool ?? false, languages: message["languages"] as? [String] ?? [])
      output.send(["id": id, "done": true, "lines": lines, "ms": now() - began])
    case "watch":
      let display = try await display(message)
      let watch = Watch(
        id: id, color: (message["color"] as? [NSNumber] ?? [255, 0, 0]).map(\.intValue),
        rect: area(message, display), scale: (message["scale"] as? NSNumber)?.doubleValue ?? 1)
      locked { watches[id] = watch }
      try await watch.start(filter(display, message))
      output.send(["id": id, "ready": true])
    case "listen":
      guard #available(macOS 26.0, *), SpeechTranscriber.isAvailable else {
        throw Failure(code: "speech", text: "Speech recognition needs macOS 26.")
      }
      let wanted = Locale(identifier: message["locale"] as? String ?? "en-US")
      guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: wanted),
        await SpeechTranscriber.installedLocales.contains(where: {
          $0.identifier(.bcp47) == locale.identifier(.bcp47)
        })
      else { throw Failure(code: "language", text: "This language isn’t installed on this Mac.") }
      let listener = Listener(id: id, locale: locale)
      try await listener.start()
      locked { listeners[id] = listener }
      output.send(["id": id, "ready": true])
    case "settle", "finish":
      let target = message["target"] as? Int ?? -1
      if #available(macOS 26.0, *), let listener = locked({ listeners[target] }) as? Listener {
        await locked { sounds }?.value
        if kind == "settle" { try await listener.settle() } else {
          locked { listeners[target] = nil }
          await listener.finish()
        }
      }
      output.send(["id": id, "done": true])
    default: throw Failure(code: "unknown", text: "Unknown request.")
    }
  }
}

@main
struct Helper {
  static func main() {
    let server = Server()
    DispatchQueue.global(qos: .userInitiated).async {
      // Dive closes this pipe when it quits, however it quits.
      while let line = readLine(strippingNewline: true) { server.receive(line) }
      exit(0)
    }
    dispatchMain()
  }
}
