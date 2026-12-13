export function showFenceSourceFallback(
  element: HTMLElement, message: string, chart: string, statusTag: 'div' | 'p' = 'div',
): HTMLPreElement {
  const status = element.ownerDocument.createElement(statusTag)
  status.setAttribute('role', 'status')
  status.textContent = message
  const source = element.ownerDocument.createElement('pre')
  const code = element.ownerDocument.createElement('code')
  code.textContent = chart
  // A code child preserves a leading newline when exported HTML is reopened.
  source.append(code)
  element.replaceChildren(status, source)
  return source
}
