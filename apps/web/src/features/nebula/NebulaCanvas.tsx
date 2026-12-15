import { useEffect, useRef } from 'react'
import { GraphEdgeItem, NebulaCluster, NebulaNode, RelationType, ViewMode } from './types'

export const RELATION_COLORS: Record<RelationType, string> = {
  inherits: '#0284c7',
  improves: '#059669',
  contradicts: '#e11d48',
  isomorphic_to: '#d97706',
  collided_from: '#9333ea',
}

const CLUSTER_PALETTE = [
  '#d6336c',
  '#0284c7',
  '#c59b48',
  '#059669',
  '#7c3aed',
  '#ea580c',
  '#0d9488',
  '#db2777',
]

export interface DraggingPaperPayload {
  node: NebulaNode
  clientX: number
  clientY: number
}

interface NebulaCanvasProps {
  nodes: NebulaNode[]
  clusters: NebulaCluster[]
  edges: GraphEdgeItem[]
  viewMode: ViewMode
  weight: number
  selectedNodeId: string | null
  highlightedNodeIds: Set<string> | null
  visibleStages: Set<string>
  visibleRelations: Set<RelationType>
  showAllEdges: boolean
  connectMode: boolean
  connectSourceId: string | null
  focusTarget: { nodeId: string; seq: number } | null
  zoomTrigger: { delta: number; reset?: boolean; seq: number } | null
  onSelectNode: (node: NebulaNode | null) => void
  onDoubleClickNode: (node: NebulaNode) => void
  onHoverNode?: (node: NebulaNode | null) => void
  onDragPaperStart?: (payload: DraggingPaperPayload) => void
  onDragPaperMove?: (payload: DraggingPaperPayload) => void
  onDragPaperEnd?: (payload: DraggingPaperPayload) => void
}

function getTargetCoord(node: NebulaNode, viewMode: ViewMode, weight: number): [number, number] {
  if (viewMode === 'domain') return [node.domain_x, node.domain_y]
  if (viewMode === 'structure') return [node.struct_x, node.struct_y]
  if (Math.abs(weight - 0.5) <= 0.02) return [node.hybrid_x, node.hybrid_y]
  return [
    (1 - weight) * node.domain_x + weight * node.struct_x,
    (1 - weight) * node.domain_y + weight * node.struct_y,
  ]
}

function nodeRadius(node: NebulaNode): number {
  if (node.node_type === 'insight_card') return 11
  if (node.lifecycle_stage === 'transformed') return 9.5
  if (node.lifecycle_stage === 'star') return 8
  return 5.8
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

export function NebulaCanvas({
  nodes,
  clusters,
  edges,
  viewMode,
  weight,
  selectedNodeId,
  highlightedNodeIds,
  visibleStages,
  visibleRelations,
  showAllEdges,
  connectMode,
  connectSourceId,
  focusTarget,
  zoomTrigger,
  onSelectNode,
  onDoubleClickNode,
  onHoverNode,
  onDragPaperStart,
  onDragPaperMove,
  onDragPaperEnd,
}: NebulaCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const hoveredIdRef = useRef<string | null>(null)
  const camRef = useRef({ tx: 0, ty: 0, zoom: 1.0, targetTx: 0, targetTy: 0, targetZoom: 1.0 })
  const posRef = useRef<Map<string, { x: number; y: number }>>(new Map())
  const gridRef = useRef<{ cellSize: number; cells: Map<string, NebulaNode[]> }>({
    cellSize: 48,
    cells: new Map(),
  })

  // Mutable prop mirror so the 60fps RAF loop never restarts on minor React state changes
  const stateRef = useRef({
    nodes,
    clusters,
    edges,
    viewMode,
    weight,
    selectedNodeId,
    highlightedNodeIds,
    visibleStages,
    visibleRelations,
    showAllEdges,
    connectMode,
    connectSourceId,
  })
  stateRef.current = {
    nodes,
    clusters,
    edges,
    viewMode,
    weight,
    selectedNodeId,
    highlightedNodeIds,
    visibleStages,
    visibleRelations,
    showAllEdges,
    connectMode,
    connectSourceId,
  }

  const callbacksRef = useRef({
    onSelectNode,
    onDoubleClickNode,
    onHoverNode,
    onDragPaperStart,
    onDragPaperMove,
    onDragPaperEnd,
  })
  callbacksRef.current = {
    onSelectNode,
    onDoubleClickNode,
    onHoverNode,
    onDragPaperStart,
    onDragPaperMove,
    onDragPaperEnd,
  }

  // Fit view helper when initial nodes load or reset triggered
  const fitCamera = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const curNodes = stateRef.current.nodes
    if (curNodes.length === 0) {
      camRef.current = { tx: 0, ty: 0, zoom: 1, targetTx: 0, targetTy: 0, targetZoom: 1 }
      return
    }
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const nd of curNodes) {
      const [nx, ny] = getTargetCoord(nd, stateRef.current.viewMode, stateRef.current.weight)
      if (nx < minX) minX = nx
      if (nx > maxX) maxX = nx
      if (ny < minY) minY = ny
      if (ny > maxY) maxY = ny
    }
    const spanX = Math.max(180, maxX - minX + 160)
    const spanY = Math.max(180, maxY - minY + 160)
    const rect = canvas.getBoundingClientRect()
    const fitZ = Math.max(0.35, Math.min(1.65, Math.min(rect.width / spanX, rect.height / spanY) * 0.88))
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    camRef.current.targetTx = -cx * fitZ
    camRef.current.targetTy = -cy * fitZ
    camRef.current.targetZoom = fitZ
  }

  useEffect(() => {
    if (nodes.length > 0 && posRef.current.size === 0) {
      for (const nd of nodes) {
        const [tx, ty] = getTargetCoord(nd, viewMode, weight)
        posRef.current.set(nd.id, { x: tx, y: ty })
      }
      fitCamera()
    }
  }, [nodes.length])

  useEffect(() => {
    if (!focusTarget) return
    const node = nodes.find((n) => n.id === focusTarget.nodeId)
    if (!node) return
    const pos = posRef.current.get(node.id)
    const [tx, ty] = pos ? [pos.x, pos.y] : getTargetCoord(node, viewMode, weight)
    const targetZ = Math.max(1.2, camRef.current.targetZoom)
    camRef.current.targetZoom = targetZ
    camRef.current.targetTx = -tx * targetZ
    camRef.current.targetTy = -ty * targetZ
  }, [focusTarget])

  useEffect(() => {
    if (!zoomTrigger) return
    if (zoomTrigger.reset) {
      fitCamera()
      return
    }
    const cam = camRef.current
    const oldZ = cam.targetZoom
    const nextZ = Math.max(0.22, Math.min(4.0, oldZ * (1 + zoomTrigger.delta)))
    const ratio = nextZ / oldZ
    cam.targetTx *= ratio
    cam.targetTy *= ratio
    cam.targetZoom = nextZ
  }, [zoomTrigger])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let rafId = 0
    let disposed = false

    const screenToWorld = (clientX: number, clientY: number): [number, number] => {
      const rect = canvas.getBoundingClientRect()
      const sx = clientX - rect.left - rect.width / 2
      const sy = clientY - rect.top - rect.height / 2
      const cam = camRef.current
      return [(sx - cam.tx) / cam.zoom, (sy - cam.ty) / cam.zoom]
    }

    const findNodeAtWorld = (wx: number, wy: number): NebulaNode | null => {
      const grid = gridRef.current
      const gx = Math.floor(wx / grid.cellSize)
      const gy = Math.floor(wy / grid.cellSize)
      const hitPad = 10 / Math.max(0.45, camRef.current.zoom)
      let best: NebulaNode | null = null
      let bestDist = Infinity

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = grid.cells.get(`${gx + dx}:${gy + dy}`)
          if (!bucket) continue
          for (const nd of bucket) {
            const p = posRef.current.get(nd.id)
            if (!p) continue
            const dist = Math.hypot(wx - p.x, wy - p.y)
            const threshold = nodeRadius(nd) + hitPad
            if (dist <= threshold && dist < bestDist) {
              bestDist = dist
              best = nd
            }
          }
        }
      }
      return best
    }

    // Pointer interaction state
    let draggingMode: 'none' | 'pan' | 'drag_paper' = 'none'
    let dragStartX = 0
    let dragStartY = 0
    let panOriginTx = 0
    let panOriginTy = 0
    let pressedNode: NebulaNode | null = null
    let pointerMoved = false

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      canvas.setPointerCapture(e.pointerId)
      const [wx, wy] = screenToWorld(e.clientX, e.clientY)
      const hit = findNodeAtWorld(wx, wy)
      dragStartX = e.clientX
      dragStartY = e.clientY
      panOriginTx = camRef.current.targetTx
      panOriginTy = camRef.current.targetTy
      pressedNode = hit
      pointerMoved = false

      if (hit && hit.node_type === 'paper' && !stateRef.current.connectMode) {
        draggingMode = 'drag_paper'
      } else {
        draggingMode = 'pan'
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - dragStartX
      const dy = e.clientY - dragStartY
      if (draggingMode !== 'none' && (Math.abs(dx) > 5 || Math.abs(dy) > 5)) {
        if (!pointerMoved && draggingMode === 'drag_paper' && pressedNode) {
          callbacksRef.current.onDragPaperStart?.({
            node: pressedNode,
            clientX: e.clientX,
            clientY: e.clientY,
          })
        }
        pointerMoved = true
      }

      if (draggingMode === 'pan' && pointerMoved) {
        camRef.current.targetTx = panOriginTx + dx
        camRef.current.targetTy = panOriginTy + dy
        camRef.current.tx = camRef.current.targetTx
        camRef.current.ty = camRef.current.targetTy
        return
      }

      if (draggingMode === 'drag_paper' && pointerMoved && pressedNode) {
        callbacksRef.current.onDragPaperMove?.({
          node: pressedNode,
          clientX: e.clientX,
          clientY: e.clientY,
        })
        return
      }

      const [wx, wy] = screenToWorld(e.clientX, e.clientY)
      const hit = findNodeAtWorld(wx, wy)
      const nextHover = hit ? hit.id : null
      if (nextHover !== hoveredIdRef.current) {
        hoveredIdRef.current = nextHover
        callbacksRef.current.onHoverNode?.(hit)
      }
      canvas.style.cursor = hit
        ? stateRef.current.connectMode
          ? 'crosshair'
          : 'pointer'
        : draggingMode === 'pan'
        ? 'grabbing'
        : 'grab'
    }

    const onPointerUp = (e: PointerEvent) => {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId)
      }
      if (draggingMode === 'drag_paper' && pointerMoved && pressedNode) {
        callbacksRef.current.onDragPaperEnd?.({
          node: pressedNode,
          clientX: e.clientX,
          clientY: e.clientY,
        })
      } else if (!pointerMoved) {
        const [wx, wy] = screenToWorld(e.clientX, e.clientY)
        const hit = findNodeAtWorld(wx, wy)
        callbacksRef.current.onSelectNode(hit)
      }
      draggingMode = 'none'
      pressedNode = null
      pointerMoved = false
    }

    const onDoubleClick = (e: MouseEvent) => {
      const [wx, wy] = screenToWorld(e.clientX, e.clientY)
      const hit = findNodeAtWorld(wx, wy)
      if (hit) {
        callbacksRef.current.onDoubleClickNode(hit)
      }
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const sx = e.clientX - rect.left - rect.width / 2
      const sy = e.clientY - rect.top - rect.height / 2
      const cam = camRef.current
      const oldZ = cam.targetZoom
      const factor = e.deltaY < 0 ? 1.12 : 0.89
      const nextZ = Math.max(0.22, Math.min(4.0, oldZ * factor))
      const ratio = nextZ / oldZ
      cam.targetTx = sx - (sx - cam.targetTx) * ratio
      cam.targetTy = sy - (sy - cam.targetTy) * ratio
      cam.targetZoom = nextZ
    }

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('dblclick', onDoubleClick)
    canvas.addEventListener('wheel', onWheel, { passive: false })

    const drawFrame = () => {
      if (disposed) return
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const targetW = Math.max(1, Math.floor(rect.width * dpr))
      const targetH = Math.max(1, Math.floor(rect.height * dpr))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }

      const st = stateRef.current
      const cam = camRef.current
      cam.tx += (cam.targetTx - cam.tx) * 0.22
      cam.ty += (cam.targetTy - cam.ty) * 0.22
      cam.zoom += (cam.targetZoom - cam.zoom) * 0.22

      // Lerp node positions smoothly between views and rebuild spatial grid
      const cells = new Map<string, NebulaNode[]>()
      const visibleMap = new Map<string, NebulaNode>()
      const cellSize = gridRef.current.cellSize

      for (const nd of st.nodes) {
        const [tx, ty] = getTargetCoord(nd, st.viewMode, st.weight)
        const cur = posRef.current.get(nd.id)
        if (!cur) {
          posRef.current.set(nd.id, { x: tx, y: ty })
        } else {
          cur.x += (tx - cur.x) * 0.16
          cur.y += (ty - cur.y) * 0.16
        }
        const stageKey = nd.node_type === 'insight_card' ? 'insight_card' : nd.lifecycle_stage
        if (!st.visibleStages.has(stageKey)) continue

        visibleMap.set(nd.id, nd)
        const p = posRef.current.get(nd.id)!
        const key = `${Math.floor(p.x / cellSize)}:${Math.floor(p.y / cellSize)}`
        const list = cells.get(key)
        if (list) list.push(nd)
        else cells.set(key, [nd])
      }
      gridRef.current.cells = cells

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, rect.width, rect.height)

      // Subtle ivory starfield grid background
      const grad = ctx.createRadialGradient(
        rect.width * 0.5,
        rect.height * 0.45,
        30,
        rect.width * 0.5,
        rect.height * 0.5,
        Math.max(rect.width, rect.height) * 0.75,
      )
      grad.addColorStop(0, 'rgba(255, 253, 251, 0.96)')
      grad.addColorStop(0.55, 'rgba(255, 246, 250, 0.92)')
      grad.addColorStop(1, 'rgba(250, 234, 241, 0.92)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, rect.width, rect.height)

      ctx.save()
      ctx.translate(rect.width / 2 + cam.tx, rect.height / 2 + cam.ty)
      ctx.scale(cam.zoom, cam.zoom)

      // Viewport bounds in world space for O(visible) culling
      const halfW = rect.width / (2 * cam.zoom) + 90
      const halfH = rect.height / (2 * cam.zoom) + 90
      const viewCenterX = -cam.tx / cam.zoom
      const viewCenterY = -cam.ty / cam.zoom
      const minVX = viewCenterX - halfW
      const maxVX = viewCenterX + halfW
      const minVY = viewCenterY - halfH
      const maxVY = viewCenterY + halfH

      // 1. Cluster soft nebula auras
      for (const cl of st.clusters) {
        const col = CLUSTER_PALETTE[Math.abs(cl.cluster_index) % CLUSTER_PALETTE.length]
        const rad = 85 + Math.min(130, cl.paper_count * 12)
        const aura = ctx.createRadialGradient(cl.center_x, cl.center_y, 8, cl.center_x, cl.center_y, rad)
        aura.addColorStop(0, `${col}22`)
        aura.addColorStop(0.6, `${col}0d`)
        aura.addColorStop(1, `${col}00`)
        ctx.fillStyle = aura
        ctx.beginPath()
        ctx.arc(cl.center_x, cl.center_y, rad, 0, Math.PI * 2)
        ctx.fill()
      }

      const focusedId = hoveredIdRef.current || st.selectedNodeId || st.connectSourceId
      const neighborIds = new Set<string>()
      const activeEdges: GraphEdgeItem[] = []
      const backgroundEdges: GraphEdgeItem[] = []

      for (const edge of st.edges) {
        if (!st.visibleRelations.has(edge.relation_type)) continue
        if (!visibleMap.has(edge.source_node_id) || !visibleMap.has(edge.target_node_id)) continue
        if (
          focusedId &&
          (edge.source_node_id === focusedId || edge.target_node_id === focusedId)
        ) {
          activeEdges.push(edge)
          neighborIds.add(edge.source_node_id)
          neighborIds.add(edge.target_node_id)
        } else {
          backgroundEdges.push(edge)
        }
      }

      // 2. Background edges (noise-reduced unless showAllEdges or focused)
      if (st.showAllEdges || !focusedId) {
        ctx.lineWidth = Math.max(0.7, 1.0 / Math.sqrt(cam.zoom))
        const maxBgEdges = st.showAllEdges ? 3200 : 1200
        let drawn = 0
        for (const edge of backgroundEdges) {
          if (drawn >= maxBgEdges) break
          const p1 = posRef.current.get(edge.source_node_id)
          const p2 = posRef.current.get(edge.target_node_id)
          if (!p1 || !p2) continue
          if (
            (p1.x < minVX && p2.x < minVX) ||
            (p1.x > maxVX && p2.x > maxVX) ||
            (p1.y < minVY && p2.y < minVY) ||
            (p1.y > maxVY && p2.y > maxVY)
          ) {
            continue
          }
          drawn++
          const baseCol = RELATION_COLORS[edge.relation_type] || '#c59b48'
          const alphaHex = focusedId ? '1c' : edge.relation_type === 'collided_from' ? '66' : '38'
          ctx.strokeStyle = `${baseCol}${alphaHex}`
          if (edge.relation_type === 'collided_from') {
            ctx.setLineDash([5 / cam.zoom, 4 / cam.zoom])
          } else {
            ctx.setLineDash([])
          }
          ctx.beginPath()
          ctx.moveTo(p1.x, p1.y)
          ctx.lineTo(p2.x, p2.y)
          ctx.stroke()
        }
        ctx.setLineDash([])
      }

      // 3. Focused neighbor edges (curved & vividly colored)
      for (const edge of activeEdges) {
        const p1 = posRef.current.get(edge.source_node_id)
        const p2 = posRef.current.get(edge.target_node_id)
        if (!p1 || !p2) continue
        const col = RELATION_COLORS[edge.relation_type] || '#d6336c'
        ctx.strokeStyle = col
        ctx.lineWidth = Math.max(1.5, 2.2 / Math.sqrt(cam.zoom))
        if (edge.relation_type === 'collided_from') {
          ctx.setLineDash([6 / cam.zoom, 4 / cam.zoom])
        } else {
          ctx.setLineDash([])
        }
        const mx = (p1.x + p2.x) / 2
        const my = (p1.y + p2.y) / 2
        const dx = p2.x - p1.x
        const dy = p2.y - p1.y
        const cx = mx - dy * 0.12
        const cy = my + dx * 0.12
        ctx.beginPath()
        ctx.moveTo(p1.x, p1.y)
        ctx.quadraticCurveTo(cx, cy, p2.x, p2.y)
        ctx.stroke()
      }
      ctx.setLineDash([])

      // 4. Nodes (culled to viewport)
      const totalVisible = visibleMap.size
      const drawLabelsForAll = totalVisible <= 65 || cam.zoom >= 0.88

      for (const nd of visibleMap.values()) {
        const p = posRef.current.get(nd.id)
        if (!p) continue
        if (p.x < minVX || p.x > maxVX || p.y < minVY || p.y > maxVY) continue

        const isSelected = nd.id === st.selectedNodeId || nd.id === st.connectSourceId
        const isHovered = nd.id === hoveredIdRef.current
        const isNeighbor = neighborIds.has(nd.id)
        const isSearchMatch = st.highlightedNodeIds ? st.highlightedNodeIds.has(nd.id) : false
        const dimmed =
          (focusedId && !isSelected && !isHovered && !isNeighbor) ||
          (st.highlightedNodeIds && st.highlightedNodeIds.size > 0 && !isSearchMatch)

        ctx.save()
        ctx.globalAlpha = dimmed ? 0.25 : nd.lifecycle_stage === 'stardust' && nd.node_type === 'paper' ? 0.72 : 1.0

        const r = nodeRadius(nd)
        const cIdx =
          st.viewMode === 'domain'
            ? nd.domain_cluster_id
            : st.viewMode === 'structure'
            ? nd.struct_cluster_id
            : nd.hybrid_cluster_id
        const clusterCol =
          cIdx !== null && cIdx !== undefined
            ? CLUSTER_PALETTE[Math.abs(cIdx) % CLUSTER_PALETTE.length]
            : '#d6336c'

        if (nd.node_type === 'insight_card') {
          // Diamond / polygon node for Insight Card
          ctx.beginPath()
          ctx.moveTo(p.x, p.y - r * 1.15)
          ctx.lineTo(p.x + r * 1.15, p.y)
          ctx.lineTo(p.x, p.y + r * 1.15)
          ctx.lineTo(p.x - r * 1.15, p.y)
          ctx.closePath()
          ctx.fillStyle = '#9333ea'
          ctx.fill()
          ctx.lineWidth = isSelected || isHovered ? 3 / cam.zoom : 2 / cam.zoom
          ctx.strokeStyle = '#fde68a'
          ctx.stroke()
        } else {
          // Transformed outer double golden halo
          if (nd.lifecycle_stage === 'transformed') {
            ctx.beginPath()
            ctx.arc(p.x, p.y, r + 4.5, 0, Math.PI * 2)
            ctx.strokeStyle = '#c59b48'
            ctx.lineWidth = 2 / Math.max(0.6, Math.sqrt(cam.zoom))
            ctx.stroke()

            ctx.beginPath()
            ctx.arc(p.x, p.y, r + 7.5, 0, Math.PI * 2)
            ctx.strokeStyle = 'rgba(253, 230, 138, 0.85)'
            ctx.lineWidth = 1.4 / Math.max(0.6, Math.sqrt(cam.zoom))
            ctx.stroke()
          }

          ctx.beginPath()
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
          ctx.fillStyle = clusterCol
          ctx.fill()

          ctx.lineWidth = isSelected || isHovered ? 2.8 / cam.zoom : 1.5 / cam.zoom
          ctx.strokeStyle = isSelected ? '#be185d' : isSearchMatch ? '#0284c7' : '#fffcf9'
          ctx.stroke()
        }

        if (isSelected || isHovered || isSearchMatch) {
          ctx.beginPath()
          ctx.arc(p.x, p.y, r + 10, 0, Math.PI * 2)
          ctx.strokeStyle = isSelected ? 'rgba(214, 51, 108, 0.45)' : 'rgba(2, 132, 199, 0.4)'
          ctx.lineWidth = 2 / cam.zoom
          ctx.stroke()
        }

        // Labels (LOD)
        const shouldShowLabel =
          isSelected ||
          isHovered ||
          isNeighbor ||
          isSearchMatch ||
          nd.node_type === 'insight_card' ||
          (drawLabelsForAll && nd.lifecycle_stage !== 'stardust') ||
          (cam.zoom >= 1.35)

        if (shouldShowLabel) {
          const fontSize = Math.max(9.5, Math.min(13, 11.5 / Math.sqrt(cam.zoom)))
          ctx.font = `${nd.node_type === 'insight_card' || isSelected ? '600' : '500'} ${fontSize}px Inter, "Noto Sans TC", sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'top'
          const shortTitle =
            nd.title.length > 26 ? `${nd.title.slice(0, 25)}…` : nd.title
          const labelY = p.y + r + 5
          const metrics = ctx.measureText(shortTitle)
          const padX = 5 / cam.zoom
          const pillW = metrics.width + padX * 2
          const pillH = fontSize + 4 / cam.zoom
          ctx.fillStyle = isSelected ? 'rgba(252, 238, 243, 0.96)' : 'rgba(255, 252, 249, 0.88)'
          drawRoundedRect(ctx, p.x - pillW / 2, labelY - 1, pillW, pillH, 4 / cam.zoom)
          ctx.fill()
          ctx.fillStyle = nd.node_type === 'insight_card' ? '#6b21a8' : '#3d1e2b'
          ctx.fillText(shortTitle, p.x, labelY + 1)
        }
        ctx.restore()
      }

      // 5. Cluster Badges (always visible when not zoomed way past)
      if (!focusedId || cam.zoom < 1.8) {
        const badgeFont = Math.max(10.5, Math.min(15, 12.5 / Math.pow(cam.zoom, 0.65)))
        ctx.font = `700 ${badgeFont}px "Playfair Display", "Noto Serif TC", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        for (const cl of st.clusters) {
          if (!cl.label) continue
          const col = CLUSTER_PALETTE[Math.abs(cl.cluster_index) % CLUSTER_PALETTE.length]
          const txtW = ctx.measureText(cl.label).width
          const bw = txtW + 18 / Math.sqrt(cam.zoom)
          const bh = badgeFont + 10 / Math.sqrt(cam.zoom)
          ctx.save()
          ctx.globalAlpha = focusedId ? 0.45 : 0.92
          ctx.fillStyle = 'rgba(255, 252, 249, 0.92)'
          ctx.strokeStyle = `${col}88`
          ctx.lineWidth = 1.4 / Math.sqrt(cam.zoom)
          drawRoundedRect(ctx, cl.center_x - bw / 2, cl.center_y - bh / 2, bw, bh, bh / 2)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = col
          ctx.fillText(cl.label, cl.center_x, cl.center_y + 0.5)
          ctx.restore()
        }
      }

      ctx.restore()
      rafId = requestAnimationFrame(drawFrame)
    }

    rafId = requestAnimationFrame(drawFrame)
    return () => {
      disposed = true
      cancelAnimationFrame(rafId)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('dblclick', onDoubleClick)
      canvas.removeEventListener('wheel', onWheel)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      className="h-full w-full block touch-none select-none"
      aria-label="Knowledge Nebula 2D Map"
    />
  )
}
