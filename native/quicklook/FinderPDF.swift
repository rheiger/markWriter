import AppKit
import PDFKit
import WebKit

// QLFilePreviewRequest exposes only a file URL. Finder's pane substitutes a
// system text thumbnail for some HTML replies, but displays our PDF reply.
@MainActor
final class FinderPDF: NSObject, WKNavigationDelegate {
    private let pageWidth: CGFloat = 540
    private let pageHeight: CGFloat = 700
    private let pageLimit = 128
    private let byteLimit = 16 * 1024 * 1024
    private var view: WKWebView?
    private var continuation: CheckedContinuation<Data, Error>?
    private var deadline: DispatchWorkItem?
    private var job: Task<Void, Never>?
    private var firstNavigation = true

    func render(_ html: String) async throws -> Data {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight), configuration: config)
        view.appearance = NSAppearance(named: .aqua)
        self.view = view
        view.navigationDelegate = self
        return try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            let stop = DispatchWorkItem { [weak self] in self?.finish(.failure(CocoaError(.userCancelled))) }
            self.deadline = stop
            DispatchQueue.main.asyncAfter(deadline: .now() + 6, execute: stop)
            view.loadHTMLString(html, baseURL: nil)
        }
    }

    private func finish(_ result: Result<Data, Error>) {
        guard let continuation else { return }
        self.continuation = nil
        deadline?.cancel()
        deadline = nil
        job?.cancel()
        job = nil
        view?.navigationDelegate = nil
        view?.stopLoading()
        view = nil
        continuation.resume(with: result)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = firstNavigation && action.targetFrame?.isMainFrame == true && action.request.url?.absoluteString == "about:blank"
        firstNavigation = false
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        job = Task {
            do { finish(.success(try await pages(webView))) }
            catch { finish(.failure(error)) }
        }
    }

    private func pages(_ web: WKWebView) async throws -> Data {
        let result = try await web.callAsyncJavaScript(Self.layout, arguments: [
            "height": pageHeight, "maxPages": pageLimit,
        ], in: nil, contentWorld: .defaultClient)
        guard let edges = result as? [NSNumber], !edges.isEmpty, edges.count <= pageLimit else { throw CocoaError(.coderInvalidValue) }
        let output = PDFDocument()
        var offset: CGFloat = 0
        var total = 0
        for edge in edges {
            try Task.checkCancellation()
            let end = CGFloat(edge.doubleValue)
            guard end.isFinite && end > offset && end - offset <= pageHeight + 1 else { throw CocoaError(.coderInvalidValue) }
            let config = WKPDFConfiguration()
            config.rect = CGRect(x: 0, y: offset, width: pageWidth, height: end - offset)
            let data = try await web.pdf(configuration: config)
            total += data.count
            guard total <= byteLimit, let page = PDFDocument(data: data)?.page(at: 0) else { throw CocoaError(.fileReadTooLarge) }
            output.insert(page, at: output.pageCount)
            offset = end
        }
        guard let data = output.dataRepresentation(), data.count <= byteLimit else { throw CocoaError(.fileReadTooLarge) }
        return data
    }

    // Run only this fixed layout script in the isolated client world. All
    // document text and diagrams have already passed the offline render policy.
    private static let layout = """
        const css = document.createElement('style');
        css.textContent = `:root { color-scheme:light only } html { overflow:hidden }
          body { margin:0; padding-top:14px; padding-bottom:18px; overflow-wrap:anywhere; background:white; color:#171717 }
          [data-ql-line] { color:#555 }
          body img { max-height:600px; object-fit:contain } img + figcaption { color:#555; font-size:12px }
          table { width:100%; max-width:100%; table-layout:fixed } .ql-line-end { background:white }`;
        document.head.append(css);
        for (const template of document.querySelectorAll('template[data-ql-equation-source]')) {
          const math=template.previousElementSibling, original=template.content.firstElementChild;
          if (!math?.matches('math') || !original?.matches('pre')) continue;
          const measure=document.createElement('div');
          math.before(measure);
          const available=measure.getBoundingClientRect().width;
          measure.style.width='max-content';
          measure.append(math);
          if (measure.getBoundingClientRect().width > available) {
            const notice=document.createElement('p');
            notice.className='notice';
            notice.textContent='Equation is wider than the Finder preview. Showing the original equation.';
            measure.replaceWith(notice, original);
          } else {
            measure.replaceWith(math);
          }
          template.remove();
        }
        const appendix = document.createElement('section');
        let count = 0;
        for (const details of [...document.querySelectorAll('details')]) {
          const image = details.previousElementSibling, source = details.querySelector('pre');
          if (!image?.matches('img') || !source) continue;
          const caption = document.createElement('figcaption');
          caption.textContent = image.alt; image.after(caption);
          const title = document.createElement('h3'); title.textContent = (++count) + '. ' + image.alt;
          appendix.append(title,source); details.remove();
        }
        if (count) {
          const title = document.createElement('h2'); title.textContent = 'Diagram source';
          appendix.prepend(title); document.body.append(appendix);
        }
        await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
        // A printable PDF has no horizontal scrolling. Fall back to the full
        // HTML view if arbitrary input still exceeds the physical page.
        for (const element of document.querySelectorAll('table, img, math, pre')) {
          const bounds=element.getBoundingClientRect();
          if (bounds.width && (bounds.left < -1 || bounds.right > innerWidth + 1))
            throw Error('PDF content exceeds the page width');
        }
        // Avoid cutting text rows, formulae and diagrams at page boundaries.
        const intervals = [];
        const collect = rect => {
          if (rect.height > 0 && rect.height < height && intervals.length < 100000)
            intervals.push([rect.top,rect.bottom]);
        };
        const walker = document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT), range = document.createRange();
        for (let text=walker.nextNode(); text && intervals.length<100000; text=walker.nextNode()) {
          if (!text.textContent.trim() || text.parentElement?.closest('math')) continue;
          range.selectNodeContents(text); for (const rect of range.getClientRects()) collect(rect);
        }
        for (const node of document.querySelectorAll('img, math, [data-ql-line]')) collect(node.getBoundingClientRect());
        intervals.sort((a,b)=>a[0]-b[0]);
        const rows=[];
        for(const [top,bottom] of intervals) {
          const last=rows[rows.length-1];
          if(last && top < last[1]-0.5) last[1]=Math.max(last[1],bottom);
          else rows.push([top,bottom]);
        }
        const bottom=Math.ceil(document.body.getBoundingClientRect().bottom);
        const edges=[];
        let start=0, index=0;
        while(start<bottom && edges.length<maxPages) {
          let end=Math.min(bottom,start+height);
          while(index<rows.length && rows[index][1]<=end) index++;
          if(index<rows.length && rows[index][0]<end && rows[index][0]>start+height/4)
            end=Math.floor(rows[index][0]);
          edges.push(end); start=end;
        }
        if(start<bottom) throw Error('PDF page limit');
        return edges;
        """

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(.failure(CocoaError(.coderInvalidValue))) }
}
