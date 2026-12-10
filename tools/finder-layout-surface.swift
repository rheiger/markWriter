// Guest-only helper for ordinary Finder windows. Skip PDF text subtrees;
// reading thousands of AXStaticText nodes can stall Finder on long files.
import AppKit
import ApplicationServices

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(1)
}
func attr(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func bounds(_ element: AXUIElement) -> CGRect? {
    guard let p = attr(element, kAXPositionAttribute), let s = attr(element, kAXSizeAttribute),
          CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var origin = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p as! AXValue, .cgPoint, &origin),
          AXValueGetValue(s as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: origin, size: size)
}
func walk(_ node: AXUIElement, depth: Int = 0) -> [AXUIElement] {
    let role = attr(node, kAXRoleAttribute) as? String ?? ""
    if depth >= 15 || ["AXPage", "AXOutline", "AXTable"].contains(role) { return [node] }
    return [node] + (attr(node, kAXChildrenAttribute) as? [AXUIElement] ?? []).flatMap { walk($0, depth: depth + 1) }
}
func mouse(_ type: CGEventType, x: CGFloat, y: CGFloat) {
    guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x:x,y:y), mouseButton: .left)
    else { fail("Cannot create mouse event") }
    event.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.025)
}
func numbers(_ rect: CGRect) -> [Int] {
    [rect.minX, rect.minY, rect.width, rect.height].map { Int($0.rounded()) }
}

let args = Array(CommandLine.arguments.dropFirst())
guard args.count == 5, ["pane", "space"].contains(args[0]), let value = Int(args[4]),
      let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first,
      finder.isActive else { fail("Expected foreground Finder and arguments: surface folder filename action number") }
let pane = args[0] == "pane", title = pane ? args[1] : "Quick Look"
let application = AXUIElementCreateApplication(finder.processIdentifier)
let windows = attr(application, kAXWindowsAttribute) as? [AXUIElement] ?? []
guard let window = windows.first(where: { attr($0, kAXTitleAttribute) as? String == title }),
      let frame = bounds(window) else {
    let titles = windows.compactMap { attr($0, kAXTitleAttribute) as? String }
    fail("Expected Finder window \(title), found \(titles.joined(separator: ", "))")
}
let nodes = walk(window)
func matching(_ key: String, _ value: String) -> [AXUIElement] { nodes.filter { attr($0,key) as? String == value } }
let marker = "Page Preview of " + args[2] + " Pg "
let previewPages = nodes.filter { (attr($0,kAXIdentifierAttribute) as? String)?.hasPrefix(marker) == true }
let pages = matching(kAXRoleAttribute, "AXPage")
if pane ? previewPages.count != 1 : !matching(kAXValueAttribute, args[2]).contains(where: { attr($0,kAXRoleAttribute) as? String == "AXStaticText" }) {
    fail("Could not verify filename on " + args[0])
}
switch args[3] {
case "width":
    guard (240...1200).contains(value) else { fail("Invalid width") }
    if pane {
        guard let area = matching(kAXIdentifierAttribute, "previewPaneScrollView").first.flatMap(bounds),
              let divider = matching(kAXRoleAttribute, "AXSplitter").compactMap(bounds).min(by: {
                  abs($0.minX-area.minX) < abs($1.minX-area.minX)
              }), abs(divider.minX - area.minX) < 5 else { fail("No pane divider") }
        let start = divider.minX, end = area.maxX - CGFloat(value), y = divider.midY
        mouse(.leftMouseDown, x:start, y:y)
        for i in 1...15 { mouse(.leftMouseDragged, x:start + (end-start)*CGFloat(i)/15, y:y) }
        mouse(.leftMouseUp, x:end, y:y)
    } else {
        var size = CGSize(width: CGFloat(value), height: min(960, (NSScreen.main?.visibleFrame.height ?? 800) - 50))
        guard let sizeValue = AXValueCreate(.cgSize, &size),
              AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, sizeValue) == .success else { fail("Cannot resize Quick Look") }
    }
case "page", "previous":
    guard value > 0 else { fail("Invalid page") }
    if pane {
        guard let page = previewPages.first, let id = attr(page,kAXIdentifierAttribute) as? String,
              let current = Int(id.dropFirst(marker.count)) else { fail("Missing pane page number") }
        if current == value { exit(0) }
        guard current + (args[3] == "previous" ? -1 : 1) == value else { fail("Unexpected pane page before navigation") }
    }
    let paneButton = args[3] == "previous" ? "Previous Page Button" : "Next Page Button"
    let control = pane ? matching(kAXIdentifierAttribute, paneButton).first : matching(kAXTitleAttribute, "Page \(value)").first
    guard let control, AXUIElementPerformAction(control,kAXPressAction as CFString) == .success else { fail("Cannot navigate to page \(value)") }
case "info":
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements], kCGNullWindowID) as? [[String:Any]] ?? []
    guard let cg = all.first(where: {
        guard $0[kCGWindowOwnerPID as String] as? Int32 == finder.processIdentifier,
              let box = $0[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: box as CFDictionary)
        else { return false }
        return abs(r.minX-frame.minX)<3 && abs(r.minY-frame.minY)<3 && abs(r.width-frame.width)<5 && abs(r.height-frame.height)<5
    }), let id = cg[kCGWindowNumber as String] as? Int else { fail("Cannot identify exact Finder window") }
    var result: [String:Any] = ["filename":args[2], "surface":args[0], "window":id, "windowBounds":numbers(frame)]
    if pane {
        guard let preview = previewPages.first, let rect = bounds(preview),
              let identifier = attr(preview,kAXIdentifierAttribute) as? String,
              let current = Int(identifier.dropFirst(marker.count)),
              let area = matching(kAXIdentifierAttribute,"previewPaneScrollView").first.flatMap(bounds) else { fail("No current PDF page in pane") }
        result["page"] = current
        result["width"] = Int(area.width)
        result["pageBounds"] = numbers(rect)
    } else {
        guard value > 0, value <= pages.count, let rect = bounds(pages[value-1]),
              let scroll = matching(kAXRoleAttribute,"AXScrollArea").first.flatMap(bounds) else { fail("No requested Quick Look page") }
        result["pageCount"] = pages.count
        result["page"] = value
        result["width"] = Int(frame.width)
        result["pageBounds"] = numbers(rect)
        result["visibleFraction"] = rect.intersection(scroll).height / max(rect.height,1)
    }
    print(String(decoding: try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]), as: UTF8.self))
default: fail("Unknown action")
}
