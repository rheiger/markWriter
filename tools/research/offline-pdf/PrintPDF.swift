import AppKit
import WebKit

@MainActor
final class PrintProbe: NSObject, WKNavigationDelegate {
    private let webView: WKWebView
    private let destination: URL
    private let window: NSWindow
    private let synchronousControl: Bool
    private var loaded = false

    init(destination: URL, synchronousControl: Bool) {
        self.destination = destination
        self.synchronousControl = synchronousControl
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 695, height: 900), configuration: configuration)
        window = NSWindow(contentRect: webView.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = webView
        super.init()
        webView.navigationDelegate = self
    }

    func load(_ html: String) {
        webView.loadHTMLString(html, baseURL: nil)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let mainLoad = !loaded && navigationAction.targetFrame?.isMainFrame == true
            && navigationAction.request.url?.absoluteString == "about:blank"
        decisionHandler(mainLoad ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        DispatchQueue.main.async { self.beginPrint() }
    }

    private func beginPrint() {
        let printInfo = NSPrintInfo(dictionary: [:])
        printInfo.paperName = NSPrinter.PaperName("A4")
        printInfo.paperSize = NSSize(width: 595.28, height: 841.89)
        printInfo.leftMargin = 36
        printInfo.rightMargin = 36
        printInfo.topMargin = 36
        printInfo.bottomMargin = 36
        printInfo.isHorizontallyCentered = false
        printInfo.isVerticallyCentered = false
        printInfo.horizontalPagination = .fit
        printInfo.verticalPagination = .automatic
        printInfo.jobDisposition = .save
        printInfo.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = destination

        let operation = webView.printOperation(with: printInfo)
        operation.showsPrintPanel = false
        operation.showsProgressPanel = false
        operation.canSpawnSeparateThread = true
        if synchronousControl {
            // Reproduce the earlier bounded failure on the same print backend.
            log("Synchronous print control entered")
            complete(operation.run())
        }
        // Keep the main run loop available for WebKit's page-range callbacks.
        operation.runModal(
            for: window, delegate: self, didRun: #selector(printDidRun(_:success:contextInfo:)), contextInfo: nil
        )
        log("Asynchronous print operation submitted")
    }

    @objc private func printDidRun(_ operation: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        complete(success)
    }

    private func complete(_ success: Bool) -> Never {
        guard success else { fail("native print operation returned false") }
        guard let document = CGPDFDocument(destination as CFURL), (2...12).contains(document.numberOfPages) else {
            fail("native output is unreadable or outside the 2–12 page limit")
        }
        for index in 1...document.numberOfPages {
            guard let page = document.page(at: index) else { fail("missing PDF page \(index)") }
            let bounds = page.getBoxRect(.mediaBox)
            guard abs(bounds.width - 595.28) < 1, abs(bounds.height - 841.89) < 1 else {
                fail("PDF page \(index) is outside the A4 tolerance")
            }
        }
        log("Native validation read \(document.numberOfPages) A4 pages")
        exit(0)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail("provisional load failed: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail("load failed: \(error.localizedDescription)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail("WebKit content process terminated")
    }

    private func log(_ message: String) {
        FileHandle.standardError.write(Data("\(message)\n".utf8))
    }

    private func fail(_ message: String) -> Never {
        log(message)
        exit(1)
    }
}

@main
struct Main {
    @MainActor
    static func main() throws {
        let arguments = CommandLine.arguments
        guard arguments.count == 3 || (arguments.count == 4 && arguments[3] == "--synchronous-control") else { exit(64) }
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let html = try String(contentsOfFile: arguments[1], encoding: .utf8)
        let probe = PrintProbe(
            destination: URL(fileURLWithPath: arguments[2]), synchronousControl: arguments.count == 4
        )
        probe.load(html)
        withExtendedLifetime(probe) { app.run() }
    }
}
