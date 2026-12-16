import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Compass,
  Edit3,
  Eye,
  EyeOff,
  GitBranch,
  HelpCircle,
  Layers,
  Loader2,
  Maximize2,
  Network,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { apiFetch } from '../../api/client'
import { MarkdownMath } from '../../components/MarkdownMath'
import { useI18nStore } from '../../stores/i18nStore'
import { CollisionDirection, useNebulaStore } from '../../stores/nebulaStore'
import { useSpatialStore } from '../../stores/spatialStore'
import { DraggingPaperPayload, NebulaCanvas, RELATION_COLORS } from './NebulaCanvas'
import { GraphEdgeItem, NebulaGraphPayload, NebulaNode, RelationType, ViewMode } from './types'

const ALL_RELATIONS: RelationType[] = [
  'inherits',
  'improves',
  'contradicts',
  'isomorphic_to',
  'collided_from',
]

const ALL_STAGES = ['stardust', 'star', 'transformed', 'insight_card'] as const

export function NebulaPage() {
  const { t, locale } = useI18nStore()
  const isEn = locale === 'en'
  const navigate = useNavigate()
  const {
    compareSlotA,
    compareSlotB,
    compareDirection,
    nebulaGuideDismissed,
    setSlotA,
    setSlotB,
    addPaperToNextSlot,
    swapSlots,
    setCompareDirection,
    clearSlots,
    markNebulaGuideDismissed,
  } = useNebulaStore()
  const spatialTutorialOpen = useSpatialStore((s) => s.tutorialOpen)

  const [graph, setGraph] = useState<NebulaGraphPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [recomputing, setRecomputing] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')

  // View & filter state
  const [viewMode, setViewMode] = useState<ViewMode>('domain')
  const [hybridWeight, setHybridWeight] = useState(0.5)
  const [searchQuery, setSearchQuery] = useState('')
  const [visibleStages, setVisibleStages] = useState<Set<string>>(() => new Set(ALL_STAGES))
  const [visibleRelations, setVisibleRelations] = useState<Set<RelationType>>(
    () => new Set(ALL_RELATIONS),
  )
  const [showAllEdges, setShowAllEdges] = useState(false)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [hoveredNode, setHoveredNode] = useState<NebulaNode | null>(null)
  const [focusTarget, setFocusTarget] = useState<{ nodeId: string; seq: number } | null>(null)
  const [zoomTrigger, setZoomTrigger] = useState<{
    delta: number
    reset?: boolean
    seq: number
  } | null>(null)

  // Manual edge connect workflow
  const [connectMode, setConnectMode] = useState(false)
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null)
  const [connectModal, setConnectModal] = useState<{
    source: NebulaNode
    target: NebulaNode
  } | null>(null)
  const [connectRelType, setConnectRelType] = useState<RelationType>('isomorphic_to')
  const [connectExplain, setConnectExplain] = useState('')
  const [savingEdge, setSavingEdge] = useState(false)

  // Drag-and-drop paper node onto Comparison Tray
  const compareTrayRef = useRef<HTMLDivElement | null>(null)
  const [draggingPaper, setDraggingPaper] = useState<DraggingPaperPayload | null>(null)
  const [isOverCompareTray, setIsOverCompareTray] = useState(false)

  // Deep scan & Insight editing in Inspector
  const [scanningPaperId, setScanningPaperId] = useState<string | null>(null)
  const [editingInsight, setEditingInsight] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editContentMd, setEditContentMd] = useState('')
  const [savingInsight, setSavingInsight] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [guideStep, setGuideStep] = useState(0)

  const closeGuide = () => {
    setGuideOpen(false)
    markNebulaGuideDismissed()
  }

  useEffect(() => {
    if (!nebulaGuideDismissed && !spatialTutorialOpen) {
      setGuideStep(0)
      setGuideOpen(true)
    }
  }, [nebulaGuideDismissed, spatialTutorialOpen])

  useEffect(() => {
    if (!guideOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeGuide()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [guideOpen])

  const showToast = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(''), 3200)
  }

  const loadGraph = async (mode: ViewMode = viewMode, wVal?: number) => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ view_mode: mode, auto_layout: 'true' })
      if (mode === 'hybrid') {
        params.set('w', String(wVal ?? hybridWeight))
      }
      const res = await apiFetch<NebulaGraphPayload>(`/api/v1/nebula?${params.toString()}`)
      setGraph(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('nebula.loadError'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadGraph('domain')
  }, [])

  const handleRecompute = async () => {
    setRecomputing(true)
    setError('')
    try {
      const res = await apiFetch<NebulaGraphPayload>('/api/v1/nebula/recompute', {
        method: 'POST',
        body: JSON.stringify({ view_mode: 'all', w: hybridWeight }),
      })
      // Keep active view mode clusters
      setGraph({
        ...res,
        view_mode: viewMode,
        clusters: res.clusters_by_mode?.[viewMode] || res.clusters,
      })
      showToast(t('nebula.recomputeSuccess'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('nebula.recomputeError'))
    } finally {
      setRecomputing(false)
    }
  }

  const activeClusters = useMemo(() => {
    if (!graph) return []
    return graph.clusters_by_mode?.[viewMode] || graph.clusters || []
  }, [graph, viewMode])

  const nodesById = useMemo(() => {
    const m = new Map<string, NebulaNode>()
    for (const nd of graph?.nodes || []) m.set(nd.id, nd)
    return m
  }, [graph])

  const selectedNode = selectedNodeId ? nodesById.get(selectedNodeId) || null : null

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q || !graph) return []
    return graph.nodes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.primary_discipline.toLowerCase().includes(q) ||
        (n.macro_hook || '').toLowerCase().includes(q),
    )
  }, [searchQuery, graph])

  const highlightedNodeIds = useMemo(() => {
    if (!searchQuery.trim()) return null
    return new Set(searchMatches.map((m) => m.id))
  }, [searchQuery, searchMatches])

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode || !graph) return []
    return graph.edges.filter(
      (e) => e.source_node_id === selectedNode.id || e.target_node_id === selectedNode.id,
    )
  }, [selectedNode, graph])

  const handleSelectCanvasNode = (node: NebulaNode | null) => {
    if (connectMode) {
      if (!node) {
        setConnectSourceId(null)
        return
      }
      if (!connectSourceId) {
        setConnectSourceId(node.id)
        return
      }
      if (connectSourceId === node.id) {
        setConnectSourceId(null)
        return
      }
      const src = nodesById.get(connectSourceId)
      if (src) {
        setConnectModal({ source: src, target: node })
        setConnectRelType('isomorphic_to')
        setConnectExplain('')
      }
      setConnectSourceId(null)
      return
    }
    setSelectedNodeId(node ? node.id : null)
    setEditingInsight(false)
    if (node?.node_type === 'insight_card') {
      setEditTitle(node.title)
      setEditContentMd(node.content_md)
    }
  }

  const handleDoubleClickCanvasNode = (node: NebulaNode) => {
    if (node.node_type !== 'paper') return
    addPaperToNextSlot({
      id: node.id,
      title: node.title,
      primary_discipline: node.primary_discipline,
      lifecycle_stage: node.lifecycle_stage,
    })
    showToast(t('nebula.addedToCompareToast', { title: node.title }))
  }

  const checkDropOverTray = (clientX: number, clientY: number) => {
    const el = compareTrayRef.current
    if (!el) return false
    const r = el.getBoundingClientRect()
    return clientX >= r.left - 12 && clientX <= r.right + 12 && clientY >= r.top - 12 && clientY <= r.bottom + 12
  }

  const handleCreateEdgeSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!connectModal) return
    setSavingEdge(true)
    setError('')
    try {
      const res = await apiFetch<{ deleted: boolean; edge: GraphEdgeItem }>('/api/v1/graph/edges', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          source_node_type: connectModal.source.node_type,
          source_node_id: connectModal.source.id,
          target_node_type: connectModal.target.node_type,
          target_node_id: connectModal.target.id,
          relation_type: connectRelType,
          explanation_md: connectExplain,
        }),
      })
      if (res.edge) {
        setGraph((prev) => (prev ? { ...prev, edges: [res.edge, ...prev.edges] } : prev))
      }
      setConnectModal(null)
      setConnectMode(false)
      showToast(t('nebula.edgeCreatedToast'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('nebula.edgeError'))
    } finally {
      setSavingEdge(false)
    }
  }

  const handleDeleteEdge = async (edgeId: string) => {
    try {
      await apiFetch(`/api/v1/graph/edges/${edgeId}`, { method: 'DELETE' })
      setGraph((prev) =>
        prev ? { ...prev, edges: prev.edges.filter((e) => e.id !== edgeId) } : prev,
      )
      showToast(t('nebula.edgeDeletedToast'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('nebula.edgeError'))
    }
  }

  const handleDeepScanNode = async (paperId: string) => {
    setScanningPaperId(paperId)
    setError('')
    try {
      const res = await apiFetch<{ anchors: any[]; note: string }>(
        `/api/v1/papers/${paperId}/anchors/deep-scan?force=true`,
        { method: 'POST' },
      )
      await loadGraph(viewMode, hybridWeight)
      showToast(
        res.anchors.length > 0
          ? t('nebula.deepScanFoundToast', { count: res.anchors.length })
          : res.note || t('nebula.deepScanEmptyToast'),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : t('nebula.deepScanError'))
    } finally {
      setScanningPaperId(null)
    }
  }

  const handleLifecycleSwitch = async (paperId: string, stage: 'stardust' | 'star' | 'transformed') => {
    try {
      await apiFetch(`/api/v1/papers/${paperId}/lifecycle`, {
        method: 'PATCH',
        body: JSON.stringify({ lifecycle_stage: stage }),
      })
      setGraph((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((n) =>
                n.id === paperId ? { ...n, lifecycle_stage: stage } : n,
              ),
            }
          : prev,
      )
      void useSpatialStore.getState().refreshShelves()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.unknownError'))
    }
  }

  const handleSaveInsightEdit = async () => {
    if (!selectedNode || selectedNode.node_type !== 'insight_card') return
    setSavingInsight(true)
    try {
      const updated = await apiFetch<{ title: string; content_md: string }>(
        `/api/v1/insights/${selectedNode.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ title: editTitle, content_md: editContentMd }),
        },
      )
      setGraph((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((n) =>
                n.id === selectedNode.id
                  ? { ...n, title: updated.title, content_md: updated.content_md }
                  : n,
              ),
            }
          : prev,
      )
      setEditingInsight(false)
      showToast(t('common.saved'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.unknownError'))
    } finally {
      setSavingInsight(false)
    }
  }

  const handleDeleteInsight = async (insightId: string) => {
    try {
      await apiFetch(`/api/v1/insights/${insightId}`, { method: 'DELETE' })
      setGraph((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.filter((n) => n.id !== insightId),
              edges: prev.edges.filter(
                (e) => e.source_node_id !== insightId && e.target_node_id !== insightId,
              ),
              insight_count: Math.max(0, prev.insight_count - 1),
            }
          : prev,
      )
      setSelectedNodeId(null)
      showToast(t('nebula.insightDeletedToast'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.unknownError'))
    }
  }

  const toggleStage = (st: string) => {
    setVisibleStages((prev) => {
      const next = new Set(prev)
      if (next.has(st)) {
        if (next.size > 1) next.delete(st)
      } else {
        next.add(st)
      }
      return next
    })
  }

  const toggleRelation = (rel: RelationType) => {
    setVisibleRelations((prev) => {
      const next = new Set(prev)
      if (next.has(rel)) next.delete(rel)
      else next.add(rel)
      return next
    })
  }

  const relationLabel = (rel: RelationType) => t(`nebula.relations.${rel}`)
  const stageLabel = (st: string) => {
    if (st === 'stardust') return t('library.stageStardust')
    if (st === 'star') return t('library.stageStar')
    if (st === 'transformed') return t('library.stageTransformed')
    return t('nebula.insightCardLabel')
  }

  const openCollisionWithSlots = () => {
    if (!compareSlotA || !compareSlotB) return
    navigate(
      `/collision?a=${encodeURIComponent(compareSlotA.id)}&b=${encodeURIComponent(compareSlotB.id)}&dir=${encodeURIComponent(compareDirection)}`,
    )
  }

  return (
    <div className="relative h-[calc(100vh-1rem)] w-full overflow-hidden">
      {/* Main Full-Bleed 2D Knowledge Nebula Canvas */}
      {loading && !graph ? (
        <div className="flex h-full items-center justify-center">
          <div className="salon-surface rounded-2xl px-6 py-4 flex items-center gap-2 text-sm text-[#5e3646]">
            <Loader2 className="h-5 w-5 animate-spin text-[#d6336c]" />
            <span>{t('nebula.loading')}</span>
          </div>
        </div>
      ) : graph && graph.nodes.length === 0 ? (
        <div className="flex h-full items-center justify-center px-4">
          <div className="salon-surface max-w-md rounded-3xl p-8 text-center space-y-4">
            <Network className="mx-auto h-10 w-10 text-[#d6336c]/70" />
            <h2 className="font-serif-display text-xl font-bold text-[#3d1e2b]">
              {t('nebula.emptyTitle')}
            </h2>
            <p className="text-xs leading-relaxed text-[#6e4556]">{t('nebula.emptyDesc')}</p>
            <Link
              to="/library"
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2.5 text-xs font-semibold text-white shadow-md"
            >
              {t('nebula.gotoLibraryBtn')}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      ) : (
        <NebulaCanvas
          nodes={graph?.nodes || []}
          clusters={activeClusters}
          edges={graph?.edges || []}
          viewMode={viewMode}
          weight={viewMode === 'domain' ? 0 : viewMode === 'structure' ? 1 : hybridWeight}
          selectedNodeId={selectedNodeId}
          highlightedNodeIds={highlightedNodeIds}
          visibleStages={visibleStages}
          visibleRelations={visibleRelations}
          showAllEdges={showAllEdges}
          connectMode={connectMode}
          connectSourceId={connectSourceId}
          focusTarget={focusTarget}
          zoomTrigger={zoomTrigger}
          onSelectNode={handleSelectCanvasNode}
          onDoubleClickNode={handleDoubleClickCanvasNode}
          onHoverNode={setHoveredNode}
          onDragPaperStart={(payload) => {
            setDraggingPaper(payload)
            setIsOverCompareTray(checkDropOverTray(payload.clientX, payload.clientY))
          }}
          onDragPaperMove={(payload) => {
            setDraggingPaper(payload)
            setIsOverCompareTray(checkDropOverTray(payload.clientX, payload.clientY))
          }}
          onDragPaperEnd={(payload) => {
            if (checkDropOverTray(payload.clientX, payload.clientY)) {
              addPaperToNextSlot({
                id: payload.node.id,
                title: payload.node.title,
                primary_discipline: payload.node.primary_discipline,
                lifecycle_stage: payload.node.lifecycle_stage,
              })
              showToast(t('nebula.addedToCompareToast', { title: payload.node.title }))
            }
            setDraggingPaper(null)
            setIsOverCompareTray(false)
          }}
        />
      )}

      {/* Top-Left Floating Search, Lifecycle & Edge Filter Panel */}
      <div className="pointer-events-auto fixed top-6 left-5 z-30 w-[340px] max-w-[calc(100vw-2.5rem)] space-y-2.5">
        <div className="salon-surface rounded-2xl p-3.5 space-y-2.5 shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Network className="h-4 w-4 text-[#d6336c]" />
              <h1 className="font-serif-display text-sm font-bold text-[#3d1e2b]">
                {t('nebula.title')}
              </h1>
            </div>
            {graph && (
              <span className="rounded-full border border-[#c59b48]/40 bg-[#fffaf0] px-2 py-0.5 text-[10px] font-medium text-[#8f6318]">
                {t('nebula.statsBadge', {
                  papers: graph.paper_count,
                  insights: graph.insight_count,
                  edges: graph.edges.length,
                })}
              </span>
            )}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#9e7c89]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('nebula.searchPlaceholder')}
              className="w-full rounded-xl border border-[#c59b48]/35 bg-white pl-8 pr-7 py-1.5 text-xs text-[#3d1e2b] placeholder-[#a58693] focus:border-[#d6336c] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#9e7c89] hover:text-[#d6336c]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {searchQuery.trim() && searchMatches.length > 0 && (
            <div className="max-h-36 overflow-y-auto rounded-xl border border-[#c59b48]/30 bg-white divide-y divide-[#c59b48]/15">
              {searchMatches.slice(0, 8).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSelectedNodeId(m.id)
                    setFocusTarget({ nodeId: m.id, seq: Date.now() })
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-rose-50/80 transition"
                >
                  <div className="text-xs font-semibold text-[#3d1e2b] truncate">{m.title}</div>
                  <div className="text-[10px] text-[#7d5a68]">
                    {m.node_type === 'insight_card' ? t('nebula.insightCardLabel') : m.primary_discipline}
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Stage / Node Type Filter Pills */}
          <div className="flex flex-wrap gap-1">
            {ALL_STAGES.map((st) => {
              const active = visibleStages.has(st)
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => toggleStage(st)}
                  className={`rounded-lg border px-2 py-0.5 text-[10px] font-medium transition ${
                    active
                      ? 'border-[#d6336c]/45 bg-[#fceef3] text-[#9d174d]'
                      : 'border-[#c59b48]/25 bg-white/70 text-[#9e7c89]'
                  }`}
                >
                  {stageLabel(st)}
                </button>
              )
            })}
          </div>

          {/* Edge Relation Filters + Noise Toggle */}
          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-[#c59b48]/20">
            {ALL_RELATIONS.map((rel) => {
              const active = visibleRelations.has(rel)
              return (
                <button
                  key={rel}
                  type="button"
                  onClick={() => toggleRelation(rel)}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] transition ${
                    active
                      ? 'border-[#c59b48]/45 bg-white text-[#3d1e2b] shadow-2xs'
                      : 'border-transparent bg-white/40 text-[#9e7c89]'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: RELATION_COLORS[rel], opacity: active ? 1 : 0.35 }}
                  />
                  {relationLabel(rel)}
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => setShowAllEdges((v) => !v)}
              className="ml-auto inline-flex items-center gap-1 rounded-md border border-[#c59b48]/35 bg-[#fffaf0] px-1.5 py-0.5 text-[10px] font-medium text-[#8f6318] hover:bg-amber-100/70"
              title={t('nebula.toggleAllEdgesTooltip')}
            >
              {showAllEdges ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              {showAllEdges ? t('nebula.allEdgesOn') : t('nebula.allEdgesFocus')}
            </button>
          </div>
        </div>

        {/* Hover Mini Card */}
        {hoveredNode && hoveredNode.id !== selectedNodeId && !draggingPaper && (
          <div className="salon-surface rounded-2xl px-3.5 py-2.5 text-xs shadow-lg pointer-events-none">
            <div className="flex items-center justify-between gap-2 text-[10px] text-[#9d174d] font-semibold">
              <span>
                {hoveredNode.node_type === 'insight_card'
                  ? `◆ ${t('nebula.insightCardLabel')}`
                  : `${stageLabel(hoveredNode.lifecycle_stage)} · ${hoveredNode.primary_discipline}`}
              </span>
              {hoveredNode.cluster_label && (
                <span className="text-[#8f6318]">{hoveredNode.cluster_label}</span>
              )}
            </div>
            <div className="font-serif-display font-bold text-[#3d1e2b] line-clamp-2 mt-0.5">
              {hoveredNode.title}
            </div>
            <div className="text-[10px] text-[#7d5a68] mt-0.5">
              {hoveredNode.node_type === 'paper'
                ? t('nebula.hoverPaperHint')
                : t('nebula.hoverInsightHint')}
            </div>
          </div>
        )}
      </div>

      {/* Top-Right Floating View Switcher & Actions */}
      <div className="pointer-events-auto fixed top-6 right-20 z-30 flex flex-col items-end gap-2">
        <div className="salon-surface rounded-2xl p-2 flex flex-wrap items-center gap-1.5 shadow-xl">
          {(
            [
              ['domain', t('nebula.viewDomain'), t('nebula.viewDomainHint')],
              ['hybrid', t('nebula.viewHybrid'), t('nebula.viewHybridHint')],
              ['structure', t('nebula.viewStructure'), t('nebula.viewStructureHint')],
            ] as const
          ).map(([modeKey, label, hint]) => (
            <button
              key={modeKey}
              type="button"
              title={hint}
              onClick={() => setViewMode(modeKey)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                viewMode === modeKey
                  ? 'bg-gradient-to-r from-[#d6336c] to-[#ec4899] text-white shadow-sm'
                  : 'text-[#5e3646] hover:bg-rose-50 hover:text-[#3d1e2b]'
              }`}
            >
              {label}
            </button>
          ))}

          <div className="h-5 w-px bg-[#c59b48]/30 mx-0.5" />

          <button
            type="button"
            onClick={() => {
              setConnectMode((v) => !v)
              setConnectSourceId(null)
            }}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
              connectMode
                ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d]'
                : 'border-[#c59b48]/35 bg-white text-[#4e2d3b] hover:bg-rose-50'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            {connectMode ? t('nebula.connectingCancel') : t('nebula.connectManualBtn')}
          </button>

          <button
            type="button"
            disabled={recomputing}
            onClick={handleRecompute}
            className="inline-flex items-center gap-1 rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-2.5 py-1.5 text-xs font-medium text-[#8f6318] hover:bg-amber-100/70 disabled:opacity-50 transition"
          >
            {recomputing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {t('nebula.recomputeBtn')}
          </button>

          <button
            type="button"
            onClick={() => {
              setGuideStep(0)
              setGuideOpen(true)
            }}
            className="inline-flex items-center gap-1 rounded-xl border border-sky-300/70 bg-sky-50/90 px-2.5 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-100 transition"
          >
            <HelpCircle className="h-3.5 w-3.5 text-sky-700" />
            {t('nebula.guideBtn')}
          </button>
        </div>

        {/* Hybrid Weight Slider when Hybrid View Active */}
        {viewMode === 'hybrid' && (
          <div className="salon-surface rounded-2xl px-4 py-2 flex items-center gap-3 text-[11px] shadow-lg">
            <span className="font-medium text-sky-700">
              {t('nebula.weightDomain', { pct: Math.round((1 - hybridWeight) * 100) })}
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(hybridWeight * 100)}
              onChange={(e) => setHybridWeight(Number(e.target.value) / 100)}
              className="w-36 accent-[#d6336c] cursor-pointer"
            />
            <span className="font-medium text-[#be185d]">
              {t('nebula.weightStructure', { pct: Math.round(hybridWeight * 100) })}
            </span>
          </div>
        )}

        {connectMode && (
          <div className="rounded-xl border border-[#d6336c]/45 bg-[#fceef3]/95 px-3.5 py-1.5 text-xs font-medium text-[#9d174d] shadow-md">
            {connectSourceId
              ? t('nebula.connectPickTarget')
              : t('nebula.connectPickSource')}
          </div>
        )}

        {/* Zoom Controls */}
        <div className="salon-surface rounded-xl p-1 flex items-center gap-1 shadow-md">
          <button
            type="button"
            onClick={() => setZoomTrigger({ delta: 0.22, seq: Date.now() })}
            className="rounded-lg p-1.5 text-[#5e3646] hover:bg-rose-50"
            title={t('reader.pdfZoomIn')}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoomTrigger({ delta: -0.22, seq: Date.now() })}
            className="rounded-lg p-1.5 text-[#5e3646] hover:bg-rose-50"
            title={t('reader.pdfZoomOut')}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoomTrigger({ delta: 0, reset: true, seq: Date.now() })}
            className="rounded-lg p-1.5 text-[#5e3646] hover:bg-rose-50"
            title={t('nebula.fitViewTooltip')}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom-Left Floating Dual-Paper Comparison Panel */}
      <div
        ref={compareTrayRef}
        data-compare-drop="true"
        className={`pointer-events-auto fixed bottom-5 left-5 z-30 w-[380px] max-w-[calc(100vw-2.5rem)] rounded-3xl p-4 space-y-3 shadow-2xl transition-all ${
          isOverCompareTray
            ? 'border-2 border-[#d6336c] bg-[#fceef3]/95 scale-[1.02]'
            : 'salon-surface'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#3d1e2b]">
            <Sparkles className="h-3.5 w-3.5 text-[#d6336c]" />
            <span>{t('nebula.compareTrayTitle')}</span>
          </div>
          <div className="flex items-center gap-2">
            {(compareSlotA || compareSlotB) && (
              <button
                type="button"
                onClick={clearSlots}
                className="text-[10px] text-[#7d5a68] hover:text-[#d6336c]"
              >
                {t('nebula.clearSlots')}
              </button>
            )}
          </div>
        </div>

        <p className="text-[10px] text-[#7d5a68]">{t('nebula.compareTrayHint')}</p>

        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          {/* Slot A */}
          <div className="rounded-xl border border-dashed border-[#c59b48]/50 bg-white/90 p-2 min-h-[54px] flex flex-col justify-center">
            {compareSlotA ? (
              <div className="flex items-start justify-between gap-1">
                <div className="min-w-0">
                  <div className="text-[9px] font-bold text-[#d6336c]">{t('nebula.compareSlotATag')}</div>
                  <div className="text-[11px] font-semibold text-[#3d1e2b] line-clamp-2 leading-tight">
                    {compareSlotA.title}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSlotA(null)}
                  className="text-[#9e7c89] hover:text-[#d6336c] shrink-0"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <div className="text-center text-[10px] text-[#9e7c89]">
                {t('nebula.slotAEmpty')}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={swapSlots}
            disabled={!compareSlotA && !compareSlotB}
            className="rounded-lg border border-[#c59b48]/35 bg-white p-1.5 text-[#5e3646] hover:bg-rose-50 disabled:opacity-40"
            title={t('nebula.swapSlotsTooltip')}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>

          {/* Slot B */}
          <div className="rounded-xl border border-dashed border-[#c59b48]/50 bg-white/90 p-2 min-h-[54px] flex flex-col justify-center">
            {compareSlotB ? (
              <div className="flex items-start justify-between gap-1">
                <div className="min-w-0">
                  <div className="text-[9px] font-bold text-sky-700">{t('nebula.compareSlotBTag')}</div>
                  <div className="text-[11px] font-semibold text-[#3d1e2b] line-clamp-2 leading-tight">
                    {compareSlotB.title}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSlotB(null)}
                  className="text-[#9e7c89] hover:text-[#d6336c] shrink-0"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <div className="text-center text-[10px] text-[#9e7c89]">
                {t('nebula.slotBEmpty')}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <select
            value={compareDirection}
            onChange={(e) => setCompareDirection(e.target.value as CollisionDirection)}
            className="rounded-xl border border-[#c59b48]/35 bg-white px-2.5 py-1.5 text-[11px] text-[#3d1e2b] max-w-[180px]"
          >
            <option value="a_to_b">{t('collision.dirAtoB')}</option>
            <option value="b_to_a">{t('collision.dirBtoA')}</option>
            <option value="bidirectional">{t('collision.dirBidirectional')}</option>
          </select>

          <button
            type="button"
            disabled={!compareSlotA || !compareSlotB}
            onClick={openCollisionWithSlots}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3.5 py-1.5 text-xs font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 disabled:opacity-40 transition"
          >
            {t('nebula.openCollisionBtn')}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Right Selected Node Preview & Relationship Drawer */}
      {selectedNode && (
        <aside className="pointer-events-auto fixed top-24 right-5 bottom-16 z-30 w-[370px] max-w-[calc(100vw-2.5rem)] salon-surface rounded-3xl p-5 flex flex-col gap-4 shadow-2xl overflow-hidden">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span
                  className={`rounded-full border px-2 py-0.5 font-semibold ${
                    selectedNode.node_type === 'insight_card'
                      ? 'border-purple-300 bg-purple-50 text-purple-800'
                      : 'border-rose-200 bg-[#fceef3] text-[#9d174d]'
                  }`}
                >
                  {selectedNode.node_type === 'insight_card'
                    ? `◆ ${t('nebula.insightCardLabel')}`
                    : selectedNode.primary_discipline}
                </span>
                {selectedNode.cluster_label && (
                  <span className="rounded-full border border-[#c59b48]/40 bg-[#fffaf0] px-2 py-0.5 text-[#8f6318]">
                    {selectedNode.cluster_label}
                  </span>
                )}
              </div>
              <h2 className="font-serif-display text-base font-bold text-[#3d1e2b] leading-snug">
                {selectedNode.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setSelectedNodeId(null)}
              className="rounded-lg p-1 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-4 pr-1">
            {selectedNode.node_type === 'paper' ? (
              <>
                {/* Lifecycle Quick Switcher */}
                <div className="flex rounded-xl bg-[#fceef3] p-1 border border-rose-200/80 text-[11px]">
                  {(
                    [
                      ['stardust', t('library.stageStardust')],
                      ['star', t('library.stageStar')],
                      ['transformed', t('library.stageTransformed')],
                    ] as const
                  ).map(([st, lbl]) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => handleLifecycleSwitch(selectedNode.id, st)}
                      className={`flex-1 rounded-lg py-1 font-medium transition ${
                        selectedNode.lifecycle_stage === st
                          ? 'bg-[#d6336c] text-white shadow-sm'
                          : 'text-[#6e4556] hover:text-[#3d1e2b]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {selectedNode.macro_hook ? (
                  <div className="rounded-2xl border border-rose-200 bg-[#fceef3]/75 p-3 text-xs text-[#5b1831] leading-relaxed">
                    💡 {selectedNode.macro_hook}
                  </div>
                ) : selectedNode.abstract ? (
                  <p className="text-xs text-[#5e3646] leading-relaxed">{selectedNode.abstract}</p>
                ) : null}

                {/* Paper Actions */}
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    to={`/papers/${selectedNode.id}`}
                    className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-3 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105"
                  >
                    {t('nebula.enterReaderBtn')}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  <button
                    type="button"
                    onClick={() =>
                      setSlotA({
                        id: selectedNode.id,
                        title: selectedNode.title,
                        primary_discipline: selectedNode.primary_discipline,
                        lifecycle_stage: selectedNode.lifecycle_stage,
                      })
                    }
                    className="rounded-xl border border-[#c59b48]/40 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#4e2d3b] hover:bg-rose-50"
                  >
                    {t('nebula.setCompareABtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSlotB({
                        id: selectedNode.id,
                        title: selectedNode.title,
                        primary_discipline: selectedNode.primary_discipline,
                        lifecycle_stage: selectedNode.lifecycle_stage,
                      })
                    }
                    className="rounded-xl border border-[#c59b48]/40 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#4e2d3b] hover:bg-sky-50"
                  >
                    {t('nebula.setCompareBBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={scanningPaperId === selectedNode.id}
                    onClick={() => handleDeepScanNode(selectedNode.id)}
                    className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-100 disabled:opacity-50"
                  >
                    {scanningPaperId === selectedNode.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ScanSearch className="h-3.5 w-3.5" />
                    )}
                    {t('nebula.deepScanNodeBtn')}
                  </button>
                  <p className="col-span-2 text-[10px] text-[#7d5a68] leading-snug">
                    {t('nebula.deepScanNodeHint')}
                  </p>
                </div>
              </>
            ) : (
              /* Insight Card Inspector + Edit */
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-purple-700">
                    {selectedNode.card_type}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingInsight((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#c59b48]/35 bg-white px-2 py-1 text-[11px] text-[#4e2d3b] hover:bg-rose-50"
                    >
                      <Edit3 className="h-3 w-3" />
                      {editingInsight ? t('common.cancel') : t('nebula.editInsightBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteInsight(selectedNode.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {editingInsight ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-1.5 text-xs text-[#3d1e2b]"
                    />
                    <textarea
                      rows={8}
                      value={editContentMd}
                      onChange={(e) => setEditContentMd(e.target.value)}
                      className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
                    />
                    <button
                      type="button"
                      disabled={savingInsight}
                      onClick={handleSaveInsightEdit}
                      className="w-full rounded-xl bg-[#d6336c] py-2 text-xs font-semibold text-white hover:bg-[#be185d] disabled:opacity-50"
                    >
                      {savingInsight ? t('common.saving') : t('common.save')}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[#c59b48]/25 bg-white/95 p-3.5 text-xs">
                    <MarkdownMath content={selectedNode.content_md || ''} />
                  </div>
                )}
              </div>
            )}

            {/* Connected Edges */}
            <div className="space-y-2 pt-2 border-t border-[#c59b48]/25">
              <div className="text-xs font-semibold text-[#4e2d3b] flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5 text-[#c59b48]" />
                {t('nebula.connectedEdgesTitle', { count: selectedNodeEdges.length })}
              </div>
              {selectedNodeEdges.length === 0 ? (
                <p className="text-[11px] text-[#7d5a68]">{t('nebula.noEdgesHint')}</p>
              ) : (
                selectedNodeEdges.map((edge) => {
                  const otherId =
                    edge.source_node_id === selectedNode.id
                      ? edge.target_node_id
                      : edge.source_node_id
                  const otherNode = nodesById.get(otherId)
                  const col = RELATION_COLORS[edge.relation_type]
                  return (
                    <div
                      key={edge.id}
                      className="rounded-xl border border-[#c59b48]/25 bg-white/90 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-white"
                          style={{ backgroundColor: col }}
                        >
                          {relationLabel(edge.relation_type)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteEdge(edge.id)}
                          className="text-[#9e7c89] hover:text-[#d6336c]"
                          title={t('common.delete')}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                      {otherNode && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedNodeId(otherNode.id)
                            setFocusTarget({ nodeId: otherNode.id, seq: Date.now() })
                          }}
                          className="text-left font-semibold text-[#3d1e2b] hover:text-[#d6336c] block"
                        >
                          {otherNode.title}
                        </button>
                      )}
                      {edge.anchor_excerpt && (
                        <div className="rounded bg-[#fceef3]/70 px-2 py-1 text-[10px] text-[#6e4556] italic line-clamp-2">
                          “{edge.anchor_excerpt}”
                        </div>
                      )}
                      {edge.explanation_md && (
                        <p className="text-[11px] text-[#5e3646] leading-relaxed">
                          {edge.explanation_md}
                        </p>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Floating Drag Ghost when dragging a node towards Comparison Tray */}
      {draggingPaper && (
        <div
          style={{ left: draggingPaper.clientX + 12, top: draggingPaper.clientY - 12 }}
          className="pointer-events-none fixed z-50 max-w-[240px] rounded-xl border border-[#d6336c] bg-[#fffcf9]/95 px-3 py-1.5 text-xs font-semibold text-[#3d1e2b] shadow-2xl"
        >
          📄 {draggingPaper.node.title}
        </div>
      )}

      {/* Manual Edge Creation Modal */}
      {connectModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/35 px-4 backdrop-blur-sm"
          onClick={() => setConnectModal(null)}
        >
          <form
            onSubmit={handleCreateEdgeSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl border border-[#c59b48]/50 bg-[#fffcf9] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif-display text-base font-bold text-[#3d1e2b] flex items-center gap-2">
                <Plus className="h-4 w-4 text-[#d6336c]" />
                {t('nebula.createEdgeModalTitle')}
              </h3>
              <button
                type="button"
                onClick={() => setConnectModal(null)}
                className="rounded-lg p-1 text-[#7d5a68] hover:bg-rose-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-[#c59b48]/25 bg-white p-3 text-xs space-y-1.5">
              <div>
                <span className="text-[#7d5a68]">{t('nebula.edgeFrom')}：</span>
                <strong className="text-[#3d1e2b]">{connectModal.source.title}</strong>
              </div>
              <div>
                <span className="text-[#7d5a68]">{t('nebula.edgeTo')}：</span>
                <strong className="text-[#3d1e2b]">{connectModal.target.title}</strong>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#5e3646]">
                {t('nebula.edgeTypeLabel')}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(['inherits', 'improves', 'contradicts', 'isomorphic_to'] as RelationType[]).map(
                  (rel) => (
                    <button
                      key={rel}
                      type="button"
                      onClick={() => setConnectRelType(rel)}
                      className={`rounded-xl border px-3 py-1 text-xs font-medium transition ${
                        connectRelType === rel
                          ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d]'
                          : 'border-[#c59b48]/30 bg-white text-[#4e2d3b]'
                      }`}
                    >
                      {relationLabel(rel)}
                    </button>
                  ),
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#5e3646]">
                {t('nebula.edgeExplainLabel')}
              </label>
              <textarea
                rows={3}
                value={connectExplain}
                onChange={(e) => setConnectExplain(e.target.value)}
                placeholder={t('nebula.edgeExplainPlaceholder')}
                className="w-full rounded-xl border border-[#c59b48]/35 bg-white px-3 py-2 text-xs text-[#3d1e2b]"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConnectModal(null)}
                className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs text-[#4e2d3b]"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={savingEdge}
                className="rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
              >
                {savingEdge ? t('common.saving') : t('nebula.confirmEdgeBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Alerts / Toasts */}
      {error && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-900 shadow-lg flex items-center gap-2">
          <span className="flex-1">⚠️ {error}</span>
          <button type="button" onClick={() => setError('')}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-50 inline-flex items-center gap-2 rounded-full border border-sky-300 bg-[#fffcf9]/95 px-4 py-2 text-xs font-medium text-sky-900 shadow-xl">
          <Check className="h-3.5 w-3.5 text-sky-600" />
          <span>{toast}</span>
        </div>
      )}

      {/* Built-in Step-by-Step Interactive Guide & Purpose Wizard */}
      {guideOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3d1e2b]/45 px-4 backdrop-blur-sm"
          onClick={closeGuide}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-3xl border border-[#c59b48]/60 bg-[#fffcf9] p-6 shadow-2xl space-y-5 overflow-hidden"
          >
            {/* Header + Progress Pills */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#d6336c] to-[#ec4899] text-white shadow-sm">
                    <HelpCircle className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="font-serif-display text-base sm:text-lg font-bold text-[#3d1e2b]">
                      {t('nebula.guideTitle')}
                    </h2>
                    <div className="text-[11px] text-[#7d5a68]">
                      {t('nebula.guideStepLabel', { step: guideStep + 1, total: 4 })}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeGuide}
                  className="rounded-lg p-1.5 text-[#7d5a68] hover:bg-rose-50 hover:text-[#3d1e2b]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* 4-Step Interactive Navigation Bar */}
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    t('nebula.guideWizStep1Title'),
                    t('nebula.guideWizStep2Title'),
                    t('nebula.guideWizStep3Title'),
                    t('nebula.guideWizStep4Title'),
                  ] as const
                ).map((label, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setGuideStep(idx)}
                    className={`rounded-xl border px-2 py-1.5 text-[11px] font-semibold transition text-center ${
                      guideStep === idx
                        ? 'border-[#d6336c] bg-[#fceef3] text-[#9d174d] shadow-2xs'
                        : idx < guideStep
                        ? 'border-sky-200 bg-sky-50/80 text-sky-900'
                        : 'border-[#c59b48]/25 bg-white text-[#7d5a68] hover:bg-rose-50/50'
                    }`}
                  >
                    {idx + 1}. {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Step Body */}
            <div className="flex-1 overflow-y-auto pr-1 space-y-4 text-xs text-[#4e2d3b]">
              {guideStep === 0 && (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-rose-200 bg-gradient-to-br from-[#fceef3] to-[#fffaf0] p-4 space-y-2">
                    <h3 className="font-serif-display text-base font-bold text-[#5b1831]">
                      {t('nebula.guideWizStep1Headline')}
                    </h3>
                    <p className="text-xs leading-relaxed text-[#4e2d3b]">
                      {t('nebula.guideWizStep1Intro')}
                    </p>
                  </div>

                  <div className="grid sm:grid-cols-3 gap-3">
                    <div className="rounded-2xl border border-[#c59b48]/35 bg-white p-3.5 space-y-1.5">
                      <div className="font-bold text-[#9d174d]">{t('nebula.guidePurpose1Title')}</div>
                      <p className="text-[11px] leading-relaxed text-[#5e3646]">
                        {t('nebula.guidePurpose1Desc')}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#c59b48]/35 bg-white p-3.5 space-y-1.5">
                      <div className="font-bold text-sky-900">{t('nebula.guidePurpose2Title')}</div>
                      <p className="text-[11px] leading-relaxed text-[#5e3646]">
                        {t('nebula.guidePurpose2Desc')}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#c59b48]/35 bg-white p-3.5 space-y-1.5">
                      <div className="font-bold text-purple-900">{t('nebula.guidePurpose3Title')}</div>
                      <p className="text-[11px] leading-relaxed text-[#5e3646]">
                        {t('nebula.guidePurpose3Desc')}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {guideStep === 1 && (
                <div className="space-y-4">
                  <h3 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                    {t('nebula.guideWizStep2Headline')}
                  </h3>
                  <div className="grid sm:grid-cols-2 gap-3.5">
                    <div className="rounded-2xl border border-[#c59b48]/30 bg-white p-4 space-y-2.5">
                      <div className="font-bold text-[#9d174d]">{t('nebula.guideSectionNodesTitle')}</div>
                      <ul className="space-y-2.5 text-[11px] leading-relaxed">
                        <li className="flex items-start gap-2.5">
                          <span className="mt-1 inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[#e88aa8]" />
                          <span>{t('nebula.guideNodeStardust')}</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="mt-0.5 inline-block h-3.5 w-3.5 shrink-0 rounded-full bg-[#d6336c] ring-2 ring-rose-200" />
                          <span>{t('nebula.guideNodeStar')}</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="mt-0.5 inline-block h-4 w-4 shrink-0 rounded-full bg-[#d6336c] ring-2 ring-[#d4af57] border-2 border-[#fffcf9]" />
                          <span>{t('nebula.guideNodeTransformed')}</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="mt-0.5 inline-block h-3 w-3 shrink-0 rotate-45 bg-[#7c3aed]" />
                          <span>{t('nebula.guideNodeInsight')}</span>
                        </li>
                      </ul>
                    </div>

                    <div className="rounded-2xl border border-[#c59b48]/30 bg-white p-4 space-y-2.5">
                      <div className="font-bold text-[#9d174d]">{t('nebula.guideSectionEdgesTitle')}</div>
                      <div className="space-y-2 text-[11px]">
                        {(
                          [
                            ['inherits', t('nebula.guideEdgeDescInherits')],
                            ['improves', t('nebula.guideEdgeDescImproves')],
                            ['contradicts', t('nebula.guideEdgeDescContradicts')],
                            ['isomorphic_to', t('nebula.guideEdgeDescIsomorphic')],
                            ['collided_from', t('nebula.guideEdgeDescCollided')],
                          ] as const
                        ).map(([rel, desc]) => (
                          <div key={rel} className="flex items-start gap-2">
                            <span
                              className="mt-1 inline-block h-2.5 w-5 shrink-0 rounded-full"
                              style={{ backgroundColor: RELATION_COLORS[rel] }}
                            />
                            <div>
                              <span className="font-bold text-[#3d1e2b]">{relationLabel(rel)}：</span>
                              <span className="text-[#5e3646]">{desc}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {guideStep === 2 && (
                <div className="space-y-3.5">
                  <h3 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                    {t('nebula.guideWizStep3Headline')}
                  </h3>
                  <p className="text-xs text-[#5e3646]">{t('nebula.guideWizStep3Intro')}</p>
                  <div className="space-y-2.5">
                    <div className="rounded-2xl border border-[#c59b48]/35 bg-white p-3.5 text-[11px] leading-relaxed">
                      {t('nebula.guideModeDomain')}
                    </div>
                    <div className="rounded-2xl border border-rose-300 bg-[#fceef3]/65 p-3.5 text-[11px] leading-relaxed text-[#5b1831] font-medium">
                      {t('nebula.guideModeStructure')}
                    </div>
                    <div className="rounded-2xl border border-[#c59b48]/35 bg-white p-3.5 text-[11px] leading-relaxed">
                      {t('nebula.guideModeHybrid')}
                    </div>
                  </div>
                  <div className="rounded-xl border border-sky-200 bg-sky-50/80 px-3.5 py-2.5 text-[11px] text-sky-950">
                    {t('nebula.guideViewTip')}
                  </div>
                </div>
              )}

              {guideStep === 3 && (
                <div className="space-y-3">
                  <h3 className="font-serif-display text-base font-bold text-[#3d1e2b]">
                    {t('nebula.guideWizStep4Headline')}
                  </h3>
                  <div className="space-y-2 text-[11px] leading-relaxed">
                    <div className="rounded-2xl border border-[#c59b48]/30 bg-white p-3.5">
                      {t('nebula.guideOpPanZoom')}
                    </div>
                    <div className="rounded-2xl border border-[#c59b48]/30 bg-white p-3.5">
                      {t('nebula.guideOpClick')}
                    </div>
                    <div className="rounded-2xl border border-[#c59b48]/30 bg-white p-3.5">
                      {t('nebula.guideOpConnect')}
                    </div>
                    <div className="rounded-2xl border border-rose-200 bg-[#fceef3]/60 p-3.5 text-[#5b1831] font-medium">
                      {t('nebula.guideOpCompare')}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Footer Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#c59b48]/25">
              <button
                type="button"
                onClick={closeGuide}
                className="text-xs font-medium text-[#7d5a68] hover:text-[#d6336c]"
              >
                {t('nebula.guideClose')}
              </button>

              <div className="flex items-center gap-2">
                {graph && graph.nodes.length === 0 && (
                  <Link
                    to="/library"
                    onClick={closeGuide}
                    className="rounded-xl border border-[#c59b48]/45 bg-[#fffaf0] px-3.5 py-2 text-xs font-medium text-[#8f6318] hover:bg-amber-100/70"
                  >
                    {t('nebula.gotoLibraryBtn')}
                  </Link>
                )}
                {guideStep > 0 && (
                  <button
                    type="button"
                    onClick={() => setGuideStep((s) => Math.max(0, s - 1))}
                    className="rounded-xl border border-[#c59b48]/35 bg-white px-4 py-2 text-xs font-medium text-[#4e2d3b] hover:bg-rose-50"
                  >
                    {t('nebula.guidePrevBtn')}
                  </button>
                )}
                {guideStep < 3 ? (
                  <button
                    type="button"
                    onClick={() => setGuideStep((s) => Math.min(3, s + 1))}
                    className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105"
                  >
                    {t('nebula.guideNextBtn')}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={closeGuide}
                    className="rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-105"
                  >
                    {t('nebula.guideFinishBtn')}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Subtle quick link to Collision Studio if user wants to browse saved cards */}
      <div className="pointer-events-auto fixed bottom-5 right-44 z-30 hidden md:flex items-center gap-2">
        <Link
          to="/collision"
          className="inline-flex items-center gap-1.5 rounded-full border border-[#c59b48]/50 bg-[#fffcf9]/90 px-3.5 py-2 text-xs font-medium text-[#4e2d3b] shadow-lg backdrop-blur-md hover:bg-rose-50 transition"
        >
          <Compass className="h-3.5 w-3.5 text-[#c59b48]" />
          <span>{isEn ? 'Synthesis Lab' : '雙論文討論區'}</span>
        </Link>
      </div>
    </div>
  )
}
