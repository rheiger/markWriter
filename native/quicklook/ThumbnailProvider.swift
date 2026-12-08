import AppKit
import QuickLookThumbnailing
import WebKit
import os

@objc(ThumbnailProvider)
final class ThumbnailProvider: QLThumbnailProvider {
    private static let log = Logger(subsystem: "com.markwriter.app.quicklook", category: "thumbnail")

    override func provideThumbnail(for request: QLFileThumbnailRequest,
                                   _ handler: @escaping (QLThumbnailReply?, Error?) -> Void) {
        Task {
            do {
                let size = request.maximumSize
                guard size.width.isFinite, size.height.isFinite, size.width > 0, size.height > 0 else {
                    throw CocoaError(.coderInvalidValue)
                }
                Self.log.info("Thumbnail requested width=\(Int(size.width), privacy: .public) height=\(Int(size.height), privacy: .public)")
                let html = try await FinderDocument.html(for: request.fileURL)
                let bitmap = try await ThumbnailSnapshot().render(html: html, size: size, scale: request.scale)
                Self.log.info("Thumbnail complete bitmapWidth=\(bitmap.width, privacy: .public) bitmapHeight=\(bitmap.height, privacy: .public)")
                handler(QLThumbnailReply(contextSize: size, drawing: { context in
                    context.draw(bitmap, in: CGRect(origin: .zero, size: size))
                    return true
                }), nil)
            } catch {
                Self.log.error("Thumbnail result unavailable")
                handler(nil, error)
            }
        }
    }
}

// Finder's Preview pane requests a thumbnail independently of the Space preview.
// Lay out the same inert HTML at the requested reading width, then return pixels.
@MainActor
final class ThumbnailSnapshot: NSObject, WKNavigationDelegate {
    private var view: WKWebView?
    private var continuation: CheckedContinuation<CGImage, Error>?
    private var timer: DispatchWorkItem?
    private var initialNavigation = true
    private var snapshotWidth: CGFloat = 0

    func render(html: String, size: CGSize, scale: CGFloat) async throws -> CGImage {
        let width = min(800, max(320, size.width))
        let height = min(1200, max(1, width * size.height / size.width))
        // Cap the bitmap independently from Finder's requested canvas.
        snapshotWidth = min(1600, max(1, size.width * min(2, max(1, scale))))
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: width, height: height), configuration: config)
        self.view = view
        view.navigationDelegate = self
        return try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            let timeout = DispatchWorkItem { [weak self] in self?.finish(.failure(CocoaError(.userCancelled))) }
            timer = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: timeout)
            view.loadHTMLString(html, baseURL: nil)
        }
    }

    private func finish(_ result: Result<CGImage, Error>) {
        guard let continuation else { return }
        self.continuation = nil
        timer?.cancel()
        timer = nil
        view?.navigationDelegate = nil
        view?.stopLoading()
        view = nil
        continuation.resume(with: result)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allow = initialNavigation && action.targetFrame?.isMainFrame == true && action.request.url?.absoluteString == "about:blank"
        initialNavigation = false
        decisionHandler(allow ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let options = WKSnapshotConfiguration()
        options.rect = webView.bounds
        options.snapshotWidth = NSNumber(value: Double(snapshotWidth))
        webView.takeSnapshot(with: options) { image, error in
            if let bitmap = image?.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                self.finish(.success(bitmap))
            } else { self.finish(.failure(error ?? CocoaError(.coderInvalidValue))) }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(.failure(CocoaError(.coderInvalidValue))) }
}
