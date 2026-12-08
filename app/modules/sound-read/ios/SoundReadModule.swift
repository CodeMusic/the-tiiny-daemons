// A sound file, such as a sung voice (AAC), as a plain WAV, which JavaScript can mix with another. Not on the main thread.
import AVFAudio
import ExpoModulesCore

public class SoundReadModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SoundRead")

    Function("inBackup") { (folder: URL, kept: Bool) in
      var folder = folder
      var how = URLResourceValues()
      how.isExcludedFromBackup = !kept
      try folder.setResourceValues(how)
    }

    AsyncFunction("wav") { (uri: URL, rate: Double) -> Data in
      let file = try AVAudioFile(forReading: uri)
      guard file.length > 0, Double(file.length) / file.processingFormat.sampleRate <= 600,
        let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: rate, channels: 1, interleaved: true),
        let converter = AVAudioConverter(from: file.processingFormat, to: format),
        let into = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192),
        let from = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 8192)
      else { throw Unreadable() }
      converter.downmix = true

      var samples = Data()
      var wrong: Error?
      while true {
        var problem: NSError?
        let how = converter.convert(to: into, error: &problem) { _, status in
          do {
            if file.framePosition < file.length { try file.read(into: from) } else { from.frameLength = 0 }
          } catch {
            wrong = error
            from.frameLength = 0
          }
          status.pointee = from.frameLength > 0 ? .haveData : .endOfStream
          return from.frameLength > 0 ? from : nil
        }
        if let wrong { throw wrong }
        if how == .error { throw problem ?? Unreadable() }
        if let pcm = into.int16ChannelData, into.frameLength > 0 { samples.append(UnsafeBufferPointer(start: pcm[0], count: Int(into.frameLength))) }
        if how != .haveData { break }
      }
      return header(samples.count, UInt32(rate)) + samples
    }
  }
}

private func header(_ size: Int, _ rate: UInt32) -> Data {
  var out = Data()
  func add<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { out.append(contentsOf: $0) } }
  out.append(contentsOf: "RIFF".utf8)
  add(UInt32(36 + size))
  out.append(contentsOf: "WAVEfmt ".utf8)
  add(UInt32(16))
  add(UInt16(1))
  add(UInt16(1))
  add(rate)
  add(rate * 2)
  add(UInt16(2))
  add(UInt16(16))
  out.append(contentsOf: "data".utf8)
  add(UInt32(size))
  return out
}

private final class Unreadable: Exception {
  override var reason: String { "it is not a sound that can be read" }
}
