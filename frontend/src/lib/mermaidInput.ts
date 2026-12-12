export const MERMAID_INPUT_LIMIT = 50_000

// Mermaid returns a warning SVG when its own limit is exceeded. Reject raw
// input before preprocessing so the caller can display the original fence.
export function validateMermaidInput(source: string): void {
  if (source.length > MERMAID_INPUT_LIMIT) {
    throw new Error(`Mermaid source exceeds ${MERMAID_INPUT_LIMIT.toLocaleString('en-US')} UTF-16 code units`)
  }
}
