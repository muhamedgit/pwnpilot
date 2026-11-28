// Minimal, dependency-free markdown renderer for chat replies (PP-D21).
// Intentionally small — the project keeps a tiny dependency footprint. Handles
// what pentest chat needs: fenced code blocks (with copy), inline code, bold,
// italic, headings, and paragraphs. All text is escaped via React (no innerHTML).
import { useState } from 'react'
import type { ReactNode } from 'react'
import { CopyIcon, CheckIcon } from './icons'

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard?.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    } catch {
      // clipboard blocked (insecure context / denied) — leave the UI unchanged
    }
  }
  return (
    <div className="code-block">
      <div className="code-block-bar">
        <span className="code-lang">{lang || 'code'}</span>
        <button type="button" className="code-copy" onClick={copy} aria-label="Copy code">
          {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="code-block-body">
        <code>{code}</code>
      </pre>
    </div>
  )
}

// Inline formatting: `code`, **bold**, *italic*. Returns an array of nodes.
function renderInline(text: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index))
    const tok = m[0]
    const key = `${keyBase}-${i++}`
    if (tok.startsWith('`')) nodes.push(<code key={key} className="md-code">{tok.slice(1, -1)}</code>)
    else if (tok.startsWith('**')) nodes.push(<strong key={key}>{tok.slice(2, -2)}</strong>)
    else nodes.push(<em key={key}>{tok.slice(1, -1)}</em>)
    last = m.index + tok.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

export function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = []
  // Split on fenced code blocks first.
  const parts = text.split(/```/)
  parts.forEach((part, idx) => {
    if (idx % 2 === 1) {
      // inside a fence: first line may be the language
      const nl = part.indexOf('\n')
      const lang = nl > -1 ? part.slice(0, nl).trim() : ''
      const code = nl > -1 ? part.slice(nl + 1) : part
      out.push(<CodeBlock key={`c${idx}`} code={code.replace(/\n$/, '')} lang={lang || undefined} />)
      return
    }
    // outside code: render block by block (blank-line separated)
    const blocks = part.split(/\n{2,}/)
    blocks.forEach((block, b) => {
      const trimmed = block.trim()
      if (!trimmed) return
      const key = `t${idx}-${b}`
      const h = /^(#{1,3})\s+(.*)$/.exec(trimmed)
      if (h) {
        const level = h[1].length
        const content = renderInline(h[2], key)
        out.push(
          level === 1 ? <h3 key={key} className="md-h">{content}</h3>
          : level === 2 ? <h4 key={key} className="md-h">{content}</h4>
          : <h5 key={key} className="md-h">{content}</h5>,
        )
        return
      }
      const lines = trimmed.split('\n')
      // list block: every line is a bullet (-, *) or an ordered (1.) item
      const isUl = lines.every((l) => /^\s*[-*]\s+/.test(l))
      const isOl = lines.every((l) => /^\s*\d+\.\s+/.test(l))
      if (isUl || isOl) {
        const marker = isUl ? /^\s*[-*]\s+/ : /^\s*\d+\.\s+/
        const items = lines.map((l, li) => (
          <li key={`${key}-${li}`}>{renderInline(l.replace(marker, ''), `${key}-${li}`)}</li>
        ))
        out.push(
          isUl ? (
            <ul className="md-list" key={key}>{items}</ul>
          ) : (
            <ol className="md-list" key={key}>{items}</ol>
          ),
        )
        return
      }
      // paragraph with single-newline line breaks preserved
      out.push(
        <p className="md-p" key={key}>
          {lines.map((ln, li) => (
            <span key={li}>
              {renderInline(ln, `${key}-${li}`)}
              {li < lines.length - 1 ? <br /> : null}
            </span>
          ))}
        </p>,
      )
    })
  })
  return <div className="md-body">{out}</div>
}
