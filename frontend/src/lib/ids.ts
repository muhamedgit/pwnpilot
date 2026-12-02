// Human-friendly short id for display. Run ids look like `trial-<12 hex>` and
// chat ids like `chat-<hash>`, so slicing the first few characters only ever
// showed the kind prefix. Drop that prefix and show the distinctive head.
export function shortId(id: string): string {
  const tail = id.replace(/^(trial|run|chat)-/, '')
  return tail.slice(0, 8) || id
}
