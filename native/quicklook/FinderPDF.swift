import AppKit
import PDFKit
import WebKit

// QLFilePreviewRequest exposes only a file URL. Finder's pane substitutes a
// system text thumbnail for some HTML replies, but displays our PDF reply.
@MainActor
final class FinderPDF: NSObject, WKNavigationDelegate {
    private let pageWidth: CGFloat = 540
    private let pageHeight: CGFloat = 700
    private let pageMargin: CGFloat = 16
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
            // WebKit prints form feeds as missing glyphs that PDFKit reads
            // as NUL. Give this whitespace a line break in the PDF only.
            view.loadHTMLString(html.replacingOccurrences(of: "\u{0C}", with: "\n"), baseURL: nil)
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
        let contentHeight = pageHeight - 2 * pageMargin
        let result = try await web.callAsyncJavaScript(Self.layout, arguments: [
            "height": contentHeight, "maxPages": pageLimit,
        ], in: nil, contentWorld: .defaultClient)
        guard let edges = result as? [NSNumber], !edges.isEmpty, edges.count <= pageLimit else { throw CocoaError(.coderInvalidValue) }
        func capture(from start: CGFloat, to end: CGFloat) async throws -> Data {
            try Task.checkCancellation()
            guard end.isFinite && end > start && end - start <= contentHeight else { throw CocoaError(.coderInvalidValue) }
            let config = WKPDFConfiguration()
            config.rect = CGRect(x: 0, y: start, width: pageWidth, height: end - start)
            let data = try await web.pdf(configuration: config)
            guard data.count <= byteLimit else { throw CocoaError(.fileReadTooLarge) }
            return data
        }
        if edges.count == 1 {
            // A single page has its own body padding and no seam to clip. Keep
            // its natural media box: Finder scales the PDF to fit its window,
            // and extra margins can make it read part of a code line as a column.
            let data = try await capture(from: 0, to: CGFloat(edges[0].doubleValue))
            guard let original = PDFDocument(data: data), original.pageCount == 1,
                  let page = original.page(at: 0) else { throw CocoaError(.coderInvalidValue) }
            let output = PDFDocument()
            output.insert(page, at: 0)
            guard let reply = output.dataRepresentation(), !reply.isEmpty, reply.count <= byteLimit else {
                throw CocoaError(.fileReadTooLarge)
            }
            return reply
        }
        let output = NSMutableData()
        var bounds = CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight)
        guard let target = CGDataConsumer(data: output),
              let context = CGContext(consumer: target, mediaBox: &bounds, nil) else { throw CocoaError(.coderInvalidValue) }
        var offset: CGFloat = 0
        var total = 0
        for edge in edges {
            let end = CGFloat(edge.doubleValue)
            let data = try await capture(from: offset, to: end)
            total += data.count
            guard total <= byteLimit, let source = CGDataProvider(data: data as CFData),
                  let page = CGPDFDocument(source)?.page(at: 1) else { throw CocoaError(.fileReadTooLarge) }
            // WebKit may draw beyond its media box. Keep that clip when adding
            // margins so no neighboring text or border paints into the seam.
            let slice = page.getBoxRect(.mediaBox)
            bounds.size.height = slice.height + 2 * pageMargin
            let box = NSData(bytes: &bounds, length: MemoryLayout<CGRect>.size)
            context.beginPDFPage([kCGPDFContextMediaBox as String: box] as CFDictionary)
            context.translateBy(x: -slice.minX, y: pageMargin - slice.minY)
            context.clip(to: slice)
            context.drawPDFPage(page)
            context.endPDFPage()
            guard output.length <= byteLimit else { throw CocoaError(.fileReadTooLarge) }
            offset = end
        }
        context.closePDF()
        guard output.length > 0, output.length <= byteLimit else { throw CocoaError(.fileReadTooLarge) }
        return output as Data
    }

    // Run only this fixed layout script in the isolated client world. All
    // document text and diagrams have already passed the offline render policy.
    private static let layout = """
        const css = document.createElement('style');
        css.textContent = `:root { color-scheme:light only } html { overflow:hidden }
          body { margin:0; padding-top:14px; padding-bottom:18px; overflow-wrap:anywhere; background:white; color:#171717 }
          /* The narrow Finder pane masks the page edge. Move both the number and its soft-wrap mask inside the existing gutter. */
          [data-ql-line], .ql-line-end { left:1.25em }
          /* Keep the original marker line box for page breaks, independent of its artwork. */
          [data-ql-line] { color:#555; height:1.8em }
          [data-ql-line]::before { content:var(--ql-printed-label); position:absolute; right:0; top:var(--ql-heading-center, 50%);
            font-size:0; line-height:0; transform:translateY(-50%) }
          body img { max-height:600px; object-fit:contain } img + figcaption { color:#555; font-size:12px }
          table { width:100%; max-width:100%; table-layout:auto } th,td { overflow-wrap:break-word }
          table.ql-break-words :is(th,td) { overflow-wrap:anywhere; min-width:var(--ql-column-minimum, 7ch) } .ql-line-end { background:white }`;
        document.head.append(css);
        for (const template of document.querySelectorAll('template[data-ql-equation-source]')) {
          let math=template.previousElementSibling;
          const original=template.content.firstElementChild;
          if (!math?.matches('math,.ql-equation-terms') || !original?.matches('pre')) continue;
          const measure=document.createElement('div');
          math.before(measure);
          const available=measure.getBoundingClientRect().width;
          measure.style.width='max-content';
          measure.append(math);
          const wrapped = template.content.querySelector('.ql-equation-terms');
          if (wrapped && measure.getBoundingClientRect().width > available) {
            measure.replaceChildren(wrapped);
            math = wrapped;
          }
          const pieces = math.matches('.ql-equation-terms') ? [...math.children] : [measure];
          if (pieces.some(piece => piece.getBoundingClientRect().width > available)) {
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
        // CSS user-select does not carry into a PDF. Print gutter numbers
        // as artwork so PDFKit cannot interleave them with the copied source.
        const labels = document.querySelectorAll('[data-ql-line]');
        if (labels.length) {
          const font = getComputedStyle(labels[0]);
          const canvas = document.createElement('canvas'), ink = canvas.getContext('2d');
          const face = font.fontSize + ' ' + font.fontFamily;
          ink.font = face;
          const metrics = ink.measureText('0'), scale = 4;
          const ascent = Math.ceil(metrics.fontBoundingBoxAscent), descent = Math.ceil(metrics.fontBoundingBoxDescent);
          canvas.width = Math.round(metrics.width * scale);
          canvas.height = (ascent + descent) * scale;
          ink.scale(scale, scale); ink.font = face; ink.fillStyle = font.color;
          const ready = [];
          for (let n = 0; n < 10; n++) {
            ink.clearRect(0, 0, canvas.width / scale, canvas.height / scale);
            ink.fillText(String(n), 0, ascent);
            const image = new Image();
            image.src = canvas.toDataURL();
            ready.push(image.decode());
            document.body.style.setProperty('--ql-digit-' + n, 'image-set(url(' + image.src + ') ' + scale + 'x)');
          }
          await Promise.all(ready);
          // Center only the artwork on the first line, even when the heading wraps.
          // Read line heights together before writing styles to avoid repeated layout.
          const headings = Array.from(document.querySelectorAll(':is(h1,h2,h3,h4,h5,h6) > [data-ql-line]:first-child'),
            label => [label, parseFloat(getComputedStyle(label.parentElement).lineHeight) / 2]);
          for (const [label, center] of headings) {
            if (Number.isFinite(center)) label.style.setProperty('--ql-heading-center', center + 'px');
          }
          for (const label of labels) {
            label.style.setProperty('--ql-printed-label', Array.from(label.dataset.qlLine, n => 'var(--ql-digit-' + n + ')').join(' '));
          }
        }
        await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
        // Preserve short words as column minima. Break within words only for
        // tables whose minimum intrinsic width really exceeds their container.
        for (const table of document.querySelectorAll('table')) {
          if (table.getBoundingClientRect().right <= innerWidth) continue;
          table.classList.add('ql-break-words');
          // A dense numeric table may have more columns than 7ch each can
          // accommodate. Relax the floor only if the measured table needs it.
          if (table.getBoundingClientRect().right > innerWidth)
            table.style.setProperty('--ql-column-minimum', '0px');
        }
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
          if (rect.height <= 0) return;
          if (intervals.length >= 100000) throw Error('PDF line limit');
          intervals.push([Math.floor(rect.top), Math.ceil(rect.bottom)]);
        };
        const walker = document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT), range = document.createRange();
        for (let text=walker.nextNode(); text; text=walker.nextNode()) {
          if (!text.textContent.trim() || text.parentElement?.closest('math')) continue;
          range.selectNodeContents(text); for (const rect of range.getClientRects()) collect(rect);
        }
        for (const node of document.querySelectorAll('img, math, [data-ql-line], hr')) collect(node.getBoundingClientRect());
        // Ordinary rows move intact. A row taller than a page can break only
        // between the glyphs already measured in all its cells.
        for (const row of document.querySelectorAll('tr')) {
          const rect = row.getBoundingClientRect();
          // Collapsed borders are shared by adjacent rows, often at a
          // fractional coordinate. Round the shared edge identically.
          const top = Math.round(rect.top), bottom = Math.round(rect.bottom);
          if (bottom - top <= height) collect({top, bottom, height: bottom - top});
        }
        intervals.sort((a,b)=>a[0]-b[0]);
        const rows=[];
        for (const [top,bottom] of intervals) {
          const last=rows[rows.length-1];
          if (last && top < last[1]) last[1]=Math.max(last[1],bottom);
          else rows.push([top,bottom]);
        }
        const bottom=Math.ceil(document.body.getBoundingClientRect().bottom);
        const edges=[];
        let start=0, index=0;
        while (start<bottom && edges.length<maxPages) {
          let end=Math.min(bottom,start+height);
          while (index<rows.length && rows[index][1]<=end) index++;
          if (index<rows.length && rows[index][0]<end) end=rows[index][0];
          if (end<=start) throw Error('No safe PDF page boundary');
          edges.push(end); start=end;
        }
        if (start<bottom) throw Error('PDF page limit');
        return edges;
        """

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(.failure(CocoaError(.coderInvalidValue))) }
}
