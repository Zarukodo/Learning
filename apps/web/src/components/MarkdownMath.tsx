import katex from 'katex'

function renderTextWithMath(text: string): string {
  // Escape HTML first
  let escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

  // Display math $$...$$
  escaped = escaped.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr) => {
    try {
      return `<div class="my-2 overflow-x-auto">${katex.renderToString(expr.trim(), {
        displayMode: true,
        throwOnError: false,
      })}</div>`
    } catch {
      return `<code>${expr}</code>`
    }
  })

  // Inline math $...$
  escaped = escaped.replace(/\$([^$\n]+?)\$/g, (_m, expr) => {
    try {
      return katex.renderToString(expr.trim(), {
        displayMode: false,
        throwOnError: false,
      })
    } catch {
      return `<code>${expr}</code>`
    }
  })

  // Basic bold & inline code
  escaped = escaped.replace(/\*\*(.+?)\*\*/g, '<strong class="text-[#5b1831] font-semibold">$1</strong>')
  escaped = escaped.replace(/`([^`]+?)`/g, '<code class="rounded bg-rose-100/80 px-1.5 py-0.5 text-xs text-rose-800 border border-rose-200/70">$1</code>')
  return escaped
}

export function MarkdownMath({ content }: { content: string }) {
  const lines = content.split('\n')
  return (
    <div className="space-y-2 text-sm leading-[var(--ui-reading-line-height,1.7)] text-[#3d1e2b]">
      {lines.map((line, i) => {
        const trimmed = line.trim()
        if (!trimmed) return <div key={i} className="h-1" />
        if (trimmed.startsWith('### ')) {
          return (
            <h4
              key={i}
              className="pt-2 text-sm font-semibold text-rose-800"
              dangerouslySetInnerHTML={{ __html: renderTextWithMath(trimmed.slice(4)) }}
            />
          )
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h3
              key={i}
              className="pt-3 text-base font-serif-display font-semibold text-[#5b1831]"
              dangerouslySetInnerHTML={{ __html: renderTextWithMath(trimmed.slice(3)) }}
            />
          )
        }
        if (trimmed.startsWith('# ')) {
          return (
            <h2
              key={i}
              className="pt-3 text-lg font-serif-display font-bold text-[#4a1226]"
              dangerouslySetInnerHTML={{ __html: renderTextWithMath(trimmed.slice(2)) }}
            />
          )
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={i} className="flex gap-2 pl-2">
              <span className="text-[#c59b48]">✦</span>
              <span
                dangerouslySetInnerHTML={{ __html: renderTextWithMath(trimmed.slice(2)) }}
              />
            </div>
          )
        }
        return (
          <p
            key={i}
            dangerouslySetInnerHTML={{ __html: renderTextWithMath(trimmed) }}
          />
        )
      })}
    </div>
  )
}
