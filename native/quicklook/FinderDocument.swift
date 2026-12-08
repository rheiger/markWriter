import Foundation

enum FinderDocument {
    static func html(for url: URL) async throws -> String {
        guard !PreviewRenderer.declinesExtension(url.pathExtension) else {
            throw CocoaError(.featureUnsupported)
        }
        let data = try SafeFileReader.read(url)
        let isMarkdown = PreviewRenderer.isMarkdown(url.pathExtension)
        let fallback = PreviewRenderer.render(data: data, extension: url.pathExtension, filename: url.lastPathComponent,
                                              lineNumbers: isMarkdown && FinderPreferences.lineNumbers())
        let markdown = isMarkdown && data.count <= PreviewRenderer.limit ? String(data: data, encoding: .utf8) : nil
        return await QuickLookWebRenderer.enrich(fallback, markdown: markdown) ?? fallback
    }
}
