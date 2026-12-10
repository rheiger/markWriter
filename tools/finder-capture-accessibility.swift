// Record Finder's accessibility tree without assuming WebKit exposes images.
import AppKit
import ApplicationServices
import Foundation

guard let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first else {
    fputs("Finder is not running\n", stderr)
    exit(1)
}
func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}
func bounds(_ element: AXUIElement) -> CGRect? {
    guard let position = attribute(element, kAXPositionAttribute),
          let size = attribute(element, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero, extent = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &point),
          AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return nil }
    return CGRect(origin: point, size: extent)
}

// Copy through the focused PDF view. PDFKit can expose separate AXStaticText
// groups for the two halves of a line, in a different order from its selection.
enum SelectionError: Error {
    case cannotFocusPDF, cannotPostEvent, finderLostFocus, noFreshClipboardText
}

func copyPDFText(window: AXUIElement, page: AXUIElement) throws -> String {
    guard finder.isActive, let frame = bounds(window), let paper = bounds(page) else {
        throw SelectionError.cannotFocusPDF
    }
    // Stay below the title bar, away from scroll bars and inside the visible page.
    let content = paper.intersection(frame.insetBy(dx: 20, dy: 50))
    guard content.width > 20, content.height > 20 else { throw SelectionError.cannotFocusPDF }
    let point = CGPoint(x: content.midX, y: content.midY)
    for type in [CGEventType.leftMouseDown, .leftMouseUp] {
        guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point,
                                  mouseButton: .left) else { throw SelectionError.cannotPostEvent }
        event.post(tap: .cghidEventTap)
    }
    Thread.sleep(forTimeInterval: 0.15)
    func command(_ key: CGKeyCode) throws {
        guard finder.isActive else { throw SelectionError.finderLostFocus }
        for down in [true, false] {
            guard let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: down)
                else { throw SelectionError.cannotPostEvent }
            event.flags = .maskCommand
            event.postToPid(finder.processIdentifier)
        }
    }
    let board = NSPasteboard.general
    let saved = (board.pasteboardItems ?? []).map { item in
        let snapshot = NSPasteboardItem()
        for type in item.types {
            if let bytes = item.data(forType: type) { snapshot.setData(bytes, forType: type) }
        }
        return snapshot
    }
    let previous = board.changeCount
    defer {
        if board.changeCount != previous {
            board.clearContents()
            if !saved.isEmpty { board.writeObjects(saved) }
        }
    }
    try command(0) // Command-A
    Thread.sleep(forTimeInterval: 0.2)
    try command(8) // Command-C
    for _ in 0..<30 {
        if board.changeCount != previous, let value = board.string(forType: .string), !value.isEmpty {
            return value
        }
        Thread.sleep(forTimeInterval: 0.1)
    }
    throw SelectionError.noFreshClipboardText
}

var firstPDFPage: AXUIElement?
var count = 0
func visit(_ element: AXUIElement, _ depth: Int) -> [String: Any] {
    count += 1
    var result: [String: Any] = [:]
    for name in [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute] {
        if let value = attribute(element, name), let text = value as? String { result[name] = text }
    }
    if firstPDFPage == nil, result[kAXRoleAttribute] as? String == "AXPage" { firstPDFPage = element }
    if depth < 24, count < 3000, let values = attribute(element, kAXChildrenAttribute) as? [AXUIElement] {
        var children: [[String: Any]] = []
        for value in values where count < 3000 { children.append(visit(value, depth + 1)) }
        if !children.isEmpty { result["children"] = children }
    }
    return result
}
let application = AXUIElementCreateApplication(finder.processIdentifier)
let windows = attribute(application, kAXWindowsAttribute) as? [AXUIElement] ?? []
let previews = windows.filter { attribute($0, kAXTitleAttribute) as? String == "Quick Look" }
guard previews.count == 1 else { fputs("Could not uniquely identify Quick Look accessibility window\n", stderr); exit(1) }
let root = visit(previews[0], 0)
var receipt: [String: Any] = ["nodes": count, "tree": root]
if let expectedName = CommandLine.arguments.dropFirst().first, let page = firstPDFPage {
    let children = attribute(previews[0], kAXChildrenAttribute) as? [AXUIElement] ?? []
    guard children.contains(where: {
        attribute($0, kAXRoleAttribute) as? String == "AXStaticText" &&
        attribute($0, kAXValueAttribute) as? String == expectedName
    }) else { fputs("Unexpected Finder PDF title before copying selection\n", stderr); exit(1) }
    do {
        receipt["selectedPDFText"] = try copyPDFText(window: previews[0], page: page)
    } catch {
        // Retain the AX tree and continue collecting OCR and provider logs. The
        // verifier requires a fresh selection and fails the case with this reason.
        receipt["pdfSelectionError"] = String(describing: error)
    }
}
let output = try JSONSerialization.data(withJSONObject: receipt, options: [.prettyPrinted, .sortedKeys])
FileHandle.standardOutput.write(output)
