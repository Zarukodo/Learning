import { useEffect, useId, useState } from 'react'
import mermaid from 'mermaid'

mermaid.initialize({
  startOnLoad: false,
  theme: 'dark',
  securityLevel: 'strict',
  themeVariables: {
    primaryColor: '#312e81',
    primaryTextColor: '#e2e8f0',
    primaryBorderColor: '#6366f1',
    lineColor: '#818cf8',
    background: '#0f172a',
  },
})

export function MermaidDiagram({ chart }: { chart: string }) {
  const id = useId().replace(/:/g, '_')
  const [svg, setSvg] = useState<string>('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    const cleaned = chart
      .replace(/^```mermaid\s*/i, '')
      .replace(/```$/i, '')
      .trim()
    if (!cleaned) return

    mermaid
      .render(`mmd_${id}`, cleaned)
      .then((res) => {
        if (active) {
          setSvg(res.svg)
          setFailed(false)
        }
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [chart, id])

  if (!chart?.trim()) return null
  if (failed) {
    return (
      <pre className="rounded-xl border border-slate-800 bg-slate-900/80 p-3 text-xs text-slate-300 overflow-x-auto">
        {chart}
      </pre>
    )
  }
  return (
    <div
      className="rounded-xl border border-indigo-500/20 bg-slate-950/60 p-4 overflow-x-auto flex justify-center"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
