import Foundation
import PDFKit

let arguments = CommandLine.arguments
let phrase = "café, naïve, Zürich, Ελληνικά, δοκιμή. Units: 16 µm."
guard arguments.count == 2,
      let document = PDFDocument(url: URL(fileURLWithPath: arguments[1])),
      let page = document.page(at: 0),
      let text = page.string else {
    FileHandle.standardError.write(Data("PDFKit could not read the first page\n".utf8))
    exit(1)
}
let range = (text as NSString).range(of: phrase, options: .literal)
guard range.location != NSNotFound, page.selection(for: range)?.string == phrase else {
    FileHandle.standardError.write(Data("PDFKit could not select the exact Unicode phrase\n".utf8))
    exit(1)
}
print("PDFKit selected the exact Unicode phrase, including distinct Greek mu and micro sign")
