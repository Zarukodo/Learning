import { useEffect, useId, useState } from 'react'
import mermaid from 'mermaid'

mermaid.initialize({
  startOnLoad: false,
  theme: 'base',
  securityLevel: 'strict',
  themeVariables: {
    primaryColor: '#fceef3',
    primaryTextColor: '#3d1e2b',
    primaryBorderColor: '#d6336c',
    secondaryColor: '#e0f2fe',
    secondaryBorderColor: '#0284c7',
    tertiaryColor: '#fef9eb',
    tertiaryBorderColor: '#c59b48',
    lineColor: '#c59b48',
    background: '#fffcf9',
    fontFamily: '"Inter", "Noto Sans TC", sans-serif',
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
      <pre className="rounded-xl border border-amber-300/60 bg-[#fffaf5] p-3 text-xs text-[#5e3646] overflow-x-auto">
        {chart}
      </pre>
    )
  }
  return (
    <div
      className="rounded-xl border border-[#c59b48]/35 bg-[#fffcf9] p-4 overflow-x-auto flex justify-center shadow-sm"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
