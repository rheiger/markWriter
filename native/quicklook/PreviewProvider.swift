import Foundation
import QuickLookUI
import UniformTypeIdentifiers
import os

@objc(PreviewProvider)
final class PreviewProvider: QLPreviewProvider, QLPreviewingController {
    private static let log = Logger(subsystem: "com.markwriter.app.quicklook", category: "pdf")

    func providePreview(for request: QLFilePreviewRequest) async throws -> QLPreviewReply {
        let url = request.fileURL
        guard let data = try FinderFileRoute.previewData(url) else { return QLPreviewReply(fileURL: url) }
        if data.count <= 128 * 1024, let text = PreviewRenderer.sourceText(data, extension: url.pathExtension),
           let language = PreviewRenderer.richSourceLanguage(url.pathExtension, text: text),
           let richText = await QuickLookWebRenderer.richSource(data, language: language) {
            Self.log.info("Completed rich source reply bytes=\(richText.count, privacy: .public)")
            return QLPreviewReply(dataOfContentType: .rtf, contentSize: CGSize(width: 540, height: 700)) { _ in richText }
        }
        let isMarkdown = PreviewRenderer.isMarkdown(url.pathExtension)
        let fallback = PreviewRenderer.render(data: data, extension: url.pathExtension, filename: url.lastPathComponent,
                                             lineNumbers: isMarkdown && FinderPreferences.lineNumbers())
        let markdown = isMarkdown && data.count <= PreviewRenderer.limit ? String(data: data, encoding: .utf8) : nil
        let html = await QuickLookWebRenderer.enrich(fallback, markdown: markdown) ?? fallback
        do {
            let pdf = try await FinderPDF().render(html)
            Self.log.info("Completed PDF reply bytes=\(pdf.count, privacy: .public)")
            return QLPreviewReply(dataOfContentType: .pdf, contentSize: CGSize(width: 540, height: 700)) { _ in pdf }
        } catch { Self.log.notice("Using readable HTML fallback after PDF conversion did not complete within bounds") }
        let reply = Data(html.utf8)
        return QLPreviewReply(dataOfContentType: .html, contentSize: CGSize(width: 800, height: 800)) { _ in reply }
    }
}
