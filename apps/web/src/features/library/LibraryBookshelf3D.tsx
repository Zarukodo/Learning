import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { ArrowUpRight, BookOpen, Move, Sparkles } from 'lucide-react'
import { PaperListItem } from './LibraryPage'
import { useI18nStore } from '../../stores/i18nStore'
import { useSpatialStore } from '../../stores/spatialStore'
import { createInstancedBookGroup, InstancedBookSpec } from '../../utils/bookInstancing'
import { createBrushedBrassPBR, createHoneyWalnutPBR } from '../../utils/proceduralMaterials'
import { classifyPaperToCategory } from '../../utils/shelfTaxonomy'

interface LibraryBookshelf3DProps {
  papers: PaperListItem[]
  onOpenPaper: (id: string) => void
}

export function LibraryBookshelf3D({ papers, onOpenPaper }: LibraryBookshelf3DProps) {
  const t = useI18nStore((s) => s.t)
  const shelfTaxonomy = useSpatialStore((s) => s.shelfTaxonomy)
  const mountRef = useRef<HTMLDivElement | null>(null)
  const [hoveredPaper, setHoveredPaper] = useState<PaperListItem | null>(null)
  const [selectedPaper, setSelectedPaper] = useState<PaperListItem | null>(papers[0] || null)

  useEffect(() => {
    setSelectedPaper((prev) => {
      if (!papers.length) return null
      if (prev && papers.some((p) => p.id === prev.id)) return prev
      return papers[0]
    })
  }, [papers])

  useEffect(() => {
    const container = mountRef.current
    if (!container || papers.length === 0) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    } catch {
      return
    }

    const width = container.clientWidth || 800
    const height = container.clientHeight || 420
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.02
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(renderer)
    const roomEnv = new RoomEnvironment()
    const envRT = pmrem.fromScene(roomEnv, 0.04)
    scene.environment = envRT.texture
    scene.environmentIntensity = 0.42
    roomEnv.dispose()
    pmrem.dispose()

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60)
    camera.position.set(0, 1.5, 7.2)

    // Warm Victorian Manor Lighting
    const ambient = new THREE.AmbientLight('#ffdcb0', 0.35)
    scene.add(ambient)
    const hemi = new THREE.HemisphereLight('#f2c78e', '#4c2914', 0.65)
    scene.add(hemi)
    const dir = new THREE.DirectionalLight('#ffe0b2', 1.8)
    dir.position.set(-5, 9, 7)
    scene.add(dir)
    const warmFill = new THREE.DirectionalLight('#ffb870', 0.45)
    warmFill.position.set(6, 5, 5)
    scene.add(warmFill)

    const walnutPBR = createHoneyWalnutPBR()
    const brassPBR = createBrushedBrassPBR()

    const woodMat = new THREE.MeshStandardMaterial({
      map: walnutPBR.map,
      bumpMap: walnutPBR.bumpMap,
      bumpScale: 0.015,
      roughnessMap: walnutPBR.roughnessMap,
      roughness: 1.0,
      metalness: 0.05,
    })
    const backPanelMat = new THREE.MeshStandardMaterial({
      map: walnutPBR.map,
      color: '#3a2010',
      bumpMap: walnutPBR.bumpMap,
      bumpScale: 0.01,
      roughness: 0.65,
      metalness: 0.04,
    })
    const goldMat = new THREE.MeshStandardMaterial({
      map: brassPBR.map,
      bumpMap: brassPBR.bumpMap,
      bumpScale: 0.008,
      roughnessMap: brassPBR.roughnessMap,
      roughness: 1.0,
      metalness: 0.84,
      envMapIntensity: 1.35,
    })

    const disposables: Array<{ dispose: () => void }> = []

    // Two-row honey-walnut Baroque showcase shelf
    const displayPapers = papers.slice(0, 48)
    const perRow = Math.ceil(displayPapers.length / 2)
    const shelfWidth = Math.max(7.6, perRow * 0.62 + 2.0)

    const backGeo = new THREE.BoxGeometry(shelfWidth, 4.3, 0.18)
    const backPanel = new THREE.Mesh(backGeo, backPanelMat)
    backPanel.position.set(0, 1.45, -0.55)
    scene.add(backPanel)
    disposables.push(backGeo)

    const plankGeo = new THREE.BoxGeometry(shelfWidth + 0.3, 0.14, 1.25)
    const trimGeo = new THREE.BoxGeometry(shelfWidth + 0.34, 0.06, 1.28)
    disposables.push(plankGeo, trimGeo)

    for (const sy of [-0.45, 1.35, 3.25]) {
      const plank = new THREE.Mesh(plankGeo, woodMat)
      plank.position.set(0, sy, 0)
      scene.add(plank)

      const trim = new THREE.Mesh(trimGeo, goldMat)
      trim.position.set(0, sy + 0.02, 0.02)
      scene.add(trim)
    }

    const pillarGeo = new THREE.BoxGeometry(0.24, 4.1, 1.25)
    const goldColGeo = new THREE.CylinderGeometry(0.08, 0.09, 3.85, 10)
    disposables.push(pillarGeo, goldColGeo)

    for (const sx of [-shelfWidth / 2, shelfWidth / 2]) {
      const pillar = new THREE.Mesh(pillarGeo, woodMat)
      pillar.position.set(sx, 1.45, 0)
      scene.add(pillar)

      const goldCol = new THREE.Mesh(goldColGeo, goldMat)
      goldCol.position.set(sx, 1.45, 0.62)
      scene.add(goldCol)
    }

    // InstancedMesh + Dynamic Spine Texture Atlas for all books (1 Draw Call), sorted by user taxonomy
    const bookSpecs: InstancedBookSpec<PaperListItem>[] = displayPapers.map((paper, idx) => {
      const row = idx < perRow ? 0 : 1
      const col = row === 0 ? idx : idx - perRow
      const rowCount = row === 0 ? perRow : displayPapers.length - perRow
      const x = (col - (rowCount - 1) / 2) * 0.54
      const y = row === 0 ? 2.08 : 0.28
      const cat = classifyPaperToCategory(paper, shelfTaxonomy)

      return {
        id: paper.id,
        title: paper.title,
        badge: paper.primary_discipline,
        role: paper.lifecycle_stage === 'transformed' ? 'completed' : 'active',
        coverHexOverride: cat.colorHex,
        position: [x, y, 0.04],
        hoverDir: 1,
        meta: paper,
      }
    })

    const bookInstanced = createInstancedBookGroup({
      books: bookSpecs,
      dimensions: [0.42, 1.32, 0.88],
      facePreset: 'plusZ',
      tiltAxis: 'z',
    })
    scene.add(bookInstanced.mesh)

    // Orbit / pan & instanced Raycaster interaction
    let isDragging = false
    let dragMoved = false
    let prevX = 0
    let prevY = 0
    let yaw = 0
    let targetYaw = 0
    let panX = 0
    let targetPanX = 0
    let hoveredInstanceId: number | null = null

    const raycaster = new THREE.Raycaster()
    const mouse = new THREE.Vector2()

    const updateMouse = (e: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
    }

    const pickBook = () => {
      raycaster.setFromCamera(mouse, camera)
      const hits = raycaster.intersectObject(bookInstanced.mesh, false)
      if (hits.length === 0 || hits[0].instanceId === undefined) return null
      const idx = hits[0].instanceId
      const spec = bookInstanced.specs[idx]
      return spec ? { idx, paper: spec.meta } : null
    }

    const onPointerDown = (e: MouseEvent) => {
      isDragging = true
      dragMoved = false
      prevX = e.clientX
      prevY = e.clientY
    }

    const onPointerMove = (e: MouseEvent) => {
      updateMouse(e)
      if (isDragging) {
        const dx = e.clientX - prevX
        const dy = e.clientY - prevY
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true
        targetYaw = Math.max(-0.55, Math.min(0.55, targetYaw - dx * 0.0035))
        targetPanX = Math.max(
          -(shelfWidth / 3),
          Math.min(shelfWidth / 3, targetPanX - dx * 0.012),
        )
        prevX = e.clientX
        prevY = e.clientY
        return
      }

      const hit = pickBook()
      const nextIdx = hit ? hit.idx : null
      if (nextIdx !== hoveredInstanceId) {
        hoveredInstanceId = nextIdx
        setHoveredPaper(hit ? hit.paper : null)
        renderer.domElement.style.cursor = hit ? 'pointer' : 'grab'
      }
    }

    const onPointerUp = (e: MouseEvent) => {
      const wasDrag = dragMoved
      isDragging = false
      if (!wasDrag) {
        updateMouse(e)
        const hit = pickBook()
        if (hit) {
          setSelectedPaper(hit.paper)
        }
      }
    }

    const onDoubleClick = (e: MouseEvent) => {
      updateMouse(e)
      const hit = pickBook()
      if (hit) {
        onOpenPaper(hit.paper.id)
      }
    }

    const dom = renderer.domElement
    dom.style.cursor = 'grab'
    dom.addEventListener('mousedown', onPointerDown)
    window.addEventListener('mousemove', onPointerMove)
    window.addEventListener('mouseup', onPointerUp)
    dom.addEventListener('dblclick', onDoubleClick)

    const onResize = () => {
      if (!container) return
      const w = container.clientWidth || 800
      const h = container.clientHeight || 420
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    window.addEventListener('resize', onResize)

    let rafId = 0
    const animate = () => {
      rafId = window.requestAnimationFrame(animate)
      yaw += (targetYaw - yaw) * 0.08
      panX += (targetPanX - panX) * 0.08

      camera.position.x = panX + Math.sin(yaw) * 6.8
      camera.position.z = Math.cos(yaw) * 6.8
      camera.lookAt(panX * 0.65, 1.35, 0)

      // Smoothly pull hovered book forward 0.08 units along +Z & brighten subtly
      bookInstanced.updateHover(hoveredInstanceId, 'z', 0.08)

      renderer.render(scene, camera)
    }
    animate()

    return () => {
      window.cancelAnimationFrame(rafId)
      dom.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('mousemove', onPointerMove)
      window.removeEventListener('mouseup', onPointerUp)
      dom.removeEventListener('dblclick', onDoubleClick)
      window.removeEventListener('resize', onResize)
      bookInstanced.dispose()
      walnutPBR.dispose()
      brassPBR.dispose()
      envRT.dispose()
      woodMat.dispose()
      backPanelMat.dispose()
      goldMat.dispose()
      for (const d of disposables) d.dispose()
      renderer.dispose()
      if (dom.parentNode === container) container.removeChild(dom)
    }
  }, [papers, onOpenPaper, shelfTaxonomy])

  const activeBook = hoveredPaper || selectedPaper
  const activeCategory = activeBook ? classifyPaperToCategory(activeBook, shelfTaxonomy) : null

  return (
    <div className="salon-surface rounded-3xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-[#c59b48]/25 bg-[#fffaf6]/80">
        <div className="flex items-center gap-2 text-xs font-medium text-[#5b1831]">
          <Sparkles className="h-3.5 w-3.5 text-[#c59b48]" />
          <span className="font-serif-display text-sm font-semibold">{t('library.shelf3dTitle')}</span>
          <span className="text-[#7d5a68]">· {t('library.shelf3dHint')}</span>
        </div>
        <div className="inline-flex items-center gap-1.5 text-[11px] text-[#7d5a68]">
          <Move className="h-3.5 w-3.5 text-rose-500" />
          <span>{t('library.shelf3dDrag')}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-8 relative h-[380px] bg-gradient-to-b from-[#2c190d] via-[#3c2312] to-[#221208]">
          <div ref={mountRef} className="h-full w-full" />
        </div>

        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-[#c59b48]/25 bg-[#fffcf9]/90 p-5 flex flex-col justify-between">
          {activeBook ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {activeCategory && (
                  <span
                    className="rounded-full px-2.5 py-0.5 font-medium text-white"
                    style={{ backgroundColor: activeCategory.colorHex }}
                  >
                    {activeCategory.name}
                  </span>
                )}
                <span className="rounded-full bg-rose-100 text-rose-800 border border-rose-200 px-2.5 py-0.5 font-medium">
                  {activeBook.primary_discipline}
                </span>
                <span className="rounded-full bg-sky-50 text-sky-700 border border-sky-200 px-2.5 py-0.5 font-medium">
                  {activeBook.venue || activeBook.published_year || t('library.localUpload')}
                </span>
              </div>

              <h3 className="font-serif-display text-lg font-bold text-[#3d1e2b] leading-snug">
                {activeBook.title}
              </h3>

              {activeBook.macro_hook ? (
                <p className="rounded-xl border border-rose-200/80 bg-[#fceef3]/65 px-3.5 py-2.5 text-xs text-[#5e3646] leading-relaxed">
                  💡 {activeBook.macro_hook}
                </p>
              ) : (
                <p className="text-xs text-[#7d5a68] line-clamp-5 leading-relaxed">
                  {activeBook.abstract || t('library.abstractFallback')}
                </p>
              )}
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-[#7d5a68] space-y-2">
              <BookOpen className="h-6 w-6 text-rose-400 mx-auto" />
              <p>{t('library.emptyTitle')}</p>
            </div>
          )}

          {activeBook && (
            <div className="pt-4 mt-4 border-t border-[#c59b48]/20 flex justify-end">
              <button
                type="button"
                onClick={() => onOpenPaper(activeBook.id)}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#d6336c] to-[#ec4899] px-4 py-2.5 text-xs font-semibold text-white shadow-md shadow-rose-500/20 hover:brightness-105 transition"
              >
                {t('library.openReader')}
                <ArrowUpRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
