// Insert empty gutter anchors into highlighted or plain code without altering its
// text. A token span may cross newlines; retain that span and its color.
export function addFinderCodeLines(pre: Element, kind: 'source' | 'snippet' | 'block') {
  const code = pre.firstElementChild
  if (!code || !pre.hasAttribute('data-ql-start')) return
  const doc = pre.ownerDocument
  const walk = doc.createTreeWalker(code, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let node = walk.nextNode(); node; node = walk.nextNode()) nodes.push(node as Text)
  let line = kind === 'snippet' ? 1 : Number(pre.getAttribute('data-ql-start'))
  let atStart = true
  for (const node of nodes) {
    const value = node.data
    const fragment = doc.createDocumentFragment()
    for (let start = 0; start < value.length;) {
      if (atStart) {
        const marker = doc.createElement('span')
        marker.setAttribute('aria-hidden', 'true')
        marker.dataset.qlKind = kind
        marker.dataset.qlLine = String(line++)
        fragment.append(marker)
      }
      const end = value.indexOf('\n', start)
      atStart = end >= 0
      const next = end < 0 ? value.length : end + 1
      fragment.append(value.slice(start, next))
      start = next
    }
    node.replaceWith(fragment)
  }
}
