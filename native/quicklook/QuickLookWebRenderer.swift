import Foundation
import WebKit
import os

// One disposable WebKit view renders trusted bundled code. Finder receives only
// the resulting static document. The fallback is built before WebKit is started.
@MainActor
final class QuickLookWebRenderer: NSObject, WKNavigationDelegate {
    private enum Content: Hashable {
        case html(Data, markdown: Data?)
        case richSource(Data, language: String)
    }

    private struct Input: Hashable {
        let content: Content
        let scriptURL: URL
    }

    private static var active: [Input: Task<String?, Never>] = [:]
    private static let log = Logger(subsystem: "com.markwriter.app.quicklook", category: "renderer")
    private var continuation: CheckedContinuation<String?, Never>?
    private var view: WKWebView?
    private static let enrichmentTimeout: TimeInterval = 8
    private var deadline: DispatchWorkItem?
    private var initialNavigation = true
    private var ruleDirectory: URL?
    private let requestID = UUID().uuidString
    private let startedAt = ProcessInfo.processInfo.systemUptime
    private let content: Content

    private init(content: Content) {
        self.content = content
    }

    private static var bundledScript: URL? {
        Bundle(for: QuickLookWebRenderer.self).url(forResource: "quicklook-render", withExtension: "js")
    }

    static func enrich(_ html: String, markdown: String? = nil, scriptURL: URL? = nil) async -> String? {
        guard html.utf8.count <= 1_500_000 else { log.notice("Fallback: document exceeds enrichment limit"); return nil }
        guard markdown != nil || html.contains("data-language=") else { return nil }
        return await render(.html(Data(html.utf8), markdown: markdown.map { Data($0.utf8) }), scriptURL: scriptURL)
    }

    static func richSource(_ source: Data, language: String, scriptURL: URL? = nil) async -> Data? {
        guard !source.isEmpty, source.count <= 128 * 1024,
              !source.contains(where: { $0 < 32 && $0 != 9 && $0 != 10 && $0 != 13 }) else { return nil }
        guard let result = await render(.richSource(source, language: language), scriptURL: scriptURL),
              result.hasPrefix("{\\rtf1") else { return nil }
        return Data(result.utf8)
    }

    private static func render(_ content: Content, scriptURL: URL?) async -> String? {
        guard let scriptURL = scriptURL ?? bundledScript else {
            log.error("Fallback: renderer resource unavailable")
            return nil
        }
        // Two Finder surfaces may ask for the same preview concurrently. Key on
        // bytes so canonically equivalent Unicode spellings remain distinct.
        let input = Input(content: content, scriptURL: scriptURL)
        if let task = active[input] { return await task.value }
        guard active.count < 2 else { log.notice("Fallback: renderer busy"); return nil }
        guard let script = try? String(contentsOf: scriptURL, encoding: .utf8), script.utf8.count <= 12_000_000 else {
            log.error("Fallback: renderer resource unavailable or oversized"); return nil
        }
        let task = Task {
            await QuickLookWebRenderer(content: content).run(script)
        }
        active[input] = task
        defer { active.removeValue(forKey: input) }
        return await task.value
    }

    private func run(_ script: String) async -> String? {
        await withCheckedContinuation { continuation in
            self.continuation = continuation
            Self.log.info("request=\(self.requestID, privacy: .public) start")
            let deadline = DispatchWorkItem { [weak self] in self?.finish(nil, timedOut: true) }
            self.deadline = deadline
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.enrichmentTimeout, execute: deadline)
            let directory = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
                .appendingPathComponent("markwriter-quicklook-rules-" + UUID().uuidString, isDirectory: true)
            do { try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true) }
            catch { Self.log.error("Fallback: cannot create isolated rule store"); self.finish(nil); return }
            self.ruleDirectory = directory
            guard let store = WKContentRuleListStore(url: directory) else { Self.log.error("Fallback: cannot open isolated rule store"); self.finish(nil); return }
            let rules = """
                [{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},
                 {"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}},
                 {"trigger":{"url-filter":"^ftp://"},"action":{"type":"block"}},
                 {"trigger":{"url-filter":"^file://"},"action":{"type":"block"}}]
                """
            store.compileContentRuleList(forIdentifier: "offline", encodedContentRuleList: rules) { [weak self] list, _ in
                guard let self, self.continuation != nil else {
                    try? FileManager.default.removeItem(at: directory)
                    return
                }
                guard let list else { Self.log.error("Fallback: offline rules could not compile"); self.finish(nil); return }
                let configuration = WKWebViewConfiguration()
                configuration.websiteDataStore = .nonPersistent()
                configuration.userContentController.add(list)
                configuration.userContentController.addUserScript(
                    WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient)
                )
                let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 900, height: 900), configuration: configuration)
                self.view = view
                view.navigationDelegate = self
                view.loadHTMLString("""
                    <!doctype html><meta charset="utf-8">
                    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; script-src 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'">
                    <body></body>
                    """, baseURL: nil)
            }
        }
    }

    private func finish(_ value: String?, timedOut: Bool = false) {
        guard let continuation else { return }
        let duration = ProcessInfo.processInfo.systemUptime - startedAt
        let elapsed = Int(duration * 1000)
        // A suspended extension can receive a queued completion before its timer.
        let expired = timedOut || duration >= Self.enrichmentTimeout
        if expired { Self.log.error("request=\(self.requestID, privacy: .public) timeout") }
        let result = expired ? nil : value
        if result == nil {
            Self.log.info("request=\(self.requestID, privacy: .public) fallback elapsed_ms=\(elapsed, privacy: .public)")
        } else {
            Self.log.info("request=\(self.requestID, privacy: .public) completed elapsed_ms=\(elapsed, privacy: .public)")
        }
        self.continuation = nil
        deadline?.cancel()
        deadline = nil
        view?.navigationDelegate = nil
        view?.stopLoading()
        view = nil
        if let directory = ruleDirectory { try? FileManager.default.removeItem(at: directory); ruleDirectory = nil }
        continuation.resume(returning: result)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = initialNavigation && action.targetFrame?.isMainFrame == true
            && action.request.url?.absoluteString == "about:blank"
        initialNavigation = false
        decisionHandler(allowed ? .allow : .cancel)
        if !allowed { Self.log.error("Fallback: renderer navigation rejected"); finish(nil) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let call: String
        let arguments: [String: Any]
        switch content {
        case let .html(html, markdown):
            call = "return await globalThis.markwriterQuickLookRender(html, markdown)"
            arguments = ["html": String(decoding: html, as: UTF8.self),
                         "markdown": markdown.map { String(decoding: $0, as: UTF8.self) } as Any? ?? NSNull()]
        case let .richSource(source, language):
            call = "return globalThis.markwriterQuickLookSourceRTF(source, language)"
            arguments = ["source": String(decoding: source, as: UTF8.self), "language": language]
        }
        webView.callAsyncJavaScript(call, arguments: arguments, in: nil, in: .defaultClient) { [weak self] result in
            if case let .success(value) = result, value is NSNull {
                self?.finish(nil)
                return
            }
            guard case let .success(value) = result, let page = value as? String,
                  page.utf8.count <= 4_500_000 else {
                Self.log.error("Fallback: renderer script failed or exceeded output limit"); self?.finish(nil); return
            }
            self?.finish(page)
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { Self.log.error("Fallback: renderer navigation failed"); finish(nil) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { Self.log.error("Fallback: renderer navigation failed"); finish(nil) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { Self.log.error("Fallback: WebKit content process terminated"); finish(nil) }
}
