// One photo, picked in iOS's own picker: it runs outside the app and hands over only what is picked, so nothing is asked for. Made small on
// the way in, without ever holding the whole photo drawn; JPEG, with none of the photo's own notes (where and when it was taken).
import ExpoModulesCore
import ImageIO
import PhotosUI
import UniformTypeIdentifiers

public class PhotoPickModule: Module {
  private var picking: Picking?

  public func definition() -> ModuleDefinition {
    Name("PhotoPick")

    AsyncFunction("pick") { (to: URL, most: Int, promise: Promise) in
      guard self.picking == nil, let on = self.appContext?.utilities?.currentViewController() else {
        return promise.reject("PhotoPick", "The photos could not be shown.")
      }
      let picking = Picking { [weak self] picked in
        self?.picking = nil
        guard let picked else { return promise.resolve(false) }
        picked.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
          if let data, small(data, most, to) { promise.resolve(true) } else { promise.reject("PhotoPick", "The photo could not be read.") }
        }
      }
      self.picking = picking
      var asked = PHPickerConfiguration()
      asked.filter = .images
      let picker = PHPickerViewController(configuration: asked)
      picker.delegate = picking
      picker.presentationController?.delegate = picking
      on.present(picker, animated: true)
    }.runOnQueue(.main)
  }
}

/// Tells once what was picked; nil if the picker was closed.
private class Picking: NSObject, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  private var tell: ((NSItemProvider?) -> Void)?

  init(_ tell: @escaping (NSItemProvider?) -> Void) { self.tell = tell }

  private func done(_ picked: NSItemProvider?) {
    let tell = self.tell
    self.tell = nil
    tell?(picked)
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true) { self.done(results.first?.itemProvider) }
  }

  func presentationControllerDidDismiss(_ controller: UIPresentationController) { done(nil) }
}

private func small(_ data: Data, _ most: Int, _ to: URL) -> Bool {
  guard let source = CGImageSourceCreateWithData(data as CFData, nil),
    let about = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
    let wide = about[kCGImagePropertyPixelWidth] as? Double, let high = about[kCGImagePropertyPixelHeight] as? Double,
    wide > 0, high > 0
  else { return false }
  let longest = min(max(wide, high), Double(most) * min(4, max(wide, high) / min(wide, high)))
  let how = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true, // the way up it was taken
    kCGImageSourceThumbnailMaxPixelSize: longest,
  ] as [CFString: Any]
  guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, how as CFDictionary),
    let jpeg = UIImage(cgImage: image).jpegData(compressionQuality: 0.8)
  else { return false }
  return (try? jpeg.write(to: to, options: .atomic)) != nil
}
