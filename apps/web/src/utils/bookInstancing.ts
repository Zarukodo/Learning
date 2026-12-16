import * as THREE from 'three'

export type ClassicalBookRole = 'active' | 'completed' | 'pool_new' | 'pool_saved'

export interface InstancedBookSpec<TMeta = unknown> {
  id: string
  title: string
  badge: string
  role: ClassicalBookRole
  coverHexOverride?: string
  position: [number, number, number]
  hoverDir: 1 | -1
  meta: TMeta
}

export interface BookStyle {
  coverHex: string
  goldBandHex: string
  textHex: string
  poolGlow: number
}

/**
 * Low-saturation classical academic leather & linen palette
 * (Forest Green, Burgundy, Deep Navy, Warm Ochre, Aged Parchment).
 */
export const CLASSICAL_BOOK_PALETTE = [
  '#1d3b2c', // Forest green
  '#591c27', // Burgundy
  '#1b2c47', // Deep navy
  '#784924', // Warm ochre
  '#a48e6a', // Aged parchment
] as const

function hashString(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function seededUnit(seed: number, salt: number): number {
  const x = Math.sin(seed * 0.00173 + salt * 91.7) * 43758.5453123
  return x - Math.floor(x)
}

export function pickClassicalBookStyle(
  seedId: string,
  role: ClassicalBookRole,
  coverHexOverride?: string,
): BookStyle {
  if (coverHexOverride) {
    const isLight = coverHexOverride.toLowerCase() === '#b8a484' || coverHexOverride.toLowerCase() === '#a48e6a'
    return {
      coverHex: coverHexOverride,
      goldBandHex: isLight ? '#7c5a24' : '#c8a252',
      textHex: isLight ? '#2a1a12' : '#f4ead6',
      poolGlow: role === 'pool_new' ? 1 : 0,
    }
  }
  if (role === 'pool_saved') {
    return {
      coverHex: '#333b48',
      goldBandHex: '#9c8a66',
      textHex: '#d5dde8',
      poolGlow: 0,
    }
  }

  const h = hashString(seedId || 'volume')
  const paletteIdx =
    role === 'completed'
      ? [2, 0, 1][h % 3] // favor navy / forest / burgundy for transformed classics
      : h % CLASSICAL_BOOK_PALETTE.length
  const coverHex = CLASSICAL_BOOK_PALETTE[paletteIdx]
  const isParchment = coverHex === '#a48e6a'

  return {
    coverHex,
    goldBandHex: isParchment ? '#7c5a24' : '#c8a252',
    textHex: isParchment ? '#2a1a12' : '#f4ead6',
    poolGlow: role === 'pool_new' ? 1 : 0,
  }
}

function createLeatherMaps(): {
  bumpMap: THREE.CanvasTexture
  roughnessMap: THREE.CanvasTexture
} {
  const size = 256
  const bCanvas = document.createElement('canvas')
  bCanvas.width = size
  bCanvas.height = size
  const bCtx = bCanvas.getContext('2d')!

  const rCanvas = document.createElement('canvas')
  rCanvas.width = size
  rCanvas.height = size
  const rCtx = rCanvas.getContext('2d')!

  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)
  // Leather roughness 0.65..0.85 -> ~166..217
  rCtx.fillStyle = 'rgb(186, 186, 186)'
  rCtx.fillRect(0, 0, size, size)

  for (let i = 0; i < 1600; i++) {
    const x = seededUnit(i, 1) * size
    const y = seededUnit(i, 2) * size
    const bVal = i % 2 === 0 ? 152 : 104
    const rVal = i % 3 === 0 ? 168 : 212
    bCtx.fillStyle = `rgba(${bVal},${bVal},${bVal},0.35)`
    bCtx.fillRect(x, y, 2, 2)
    rCtx.fillStyle = `rgba(${rVal},${rVal},${rVal},0.4)`
    rCtx.fillRect(x, y, 2, 2)
  }

  const bumpMap = new THREE.CanvasTexture(bCanvas)
  bumpMap.wrapS = THREE.RepeatWrapping
  bumpMap.wrapT = THREE.RepeatWrapping

  const roughnessMap = new THREE.CanvasTexture(rCanvas)
  roughnessMap.wrapS = THREE.RepeatWrapping
  roughnessMap.wrapT = THREE.RepeatWrapping

  return { bumpMap, roughnessMap }
}

interface AtlasResult {
  texture: THREE.CanvasTexture
  rects: Float32Array // 4 floats per item: [uOffset, vOffset, uScale, vScale]
}

function buildSpineAtlas<TMeta>(
  books: InstancedBookSpec<TMeta>[],
  styles: BookStyle[],
): AtlasResult {
  const count = Math.max(1, books.length)
  // Keep canvas within 4096x4096 WebGL texture limits even at 18,000 right-wing books
  const maxUniqueCells = 4096
  const uniqueCount = Math.min(count, maxUniqueCells)
  let cols = 8
  let cellW = 128
  let cellH = 256
  if (uniqueCount <= 64) {
    cols = 8
    cellW = 128
    cellH = 256
  } else if (uniqueCount <= 192) {
    cols = 16
    cellW = 84
    cellH = 256
  } else if (uniqueCount <= 512) {
    cols = 24
    cellW = 64
    cellH = 160
  } else {
    cols = Math.min(64, Math.ceil(Math.sqrt(uniqueCount * 2)))
    cellW = Math.max(32, Math.floor(4096 / cols))
    const rawRows = Math.max(1, Math.ceil(uniqueCount / cols))
    cellH = Math.max(64, Math.min(160, Math.floor(4096 / rawRows)))
  }
  const rows = Math.max(1, Math.ceil(uniqueCount / cols))

  const canvas = document.createElement('canvas')
  canvas.width = cols * cellW
  canvas.height = rows * cellH
  const ctx = canvas.getContext('2d')!

  const wScale = cellW / 128
  const hScale = cellH / 256

  ctx.fillStyle = '#1b1614'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  const rects = new Float32Array(count * 4)

  const drawLimit = Math.min(books.length, uniqueCount)
  for (let i = 0; i < drawLimit; i++) {
    const col = i % cols
    const row = Math.floor(i / cols)
    const x0 = col * cellW
    const y0 = row * cellH
    const style = styles[i]
    const book = books[i]

    ctx.save()
    ctx.beginPath()
    ctx.rect(x0, y0, cellW, cellH)
    ctx.clip()

    // Base cloth / calfskin leather color
    ctx.fillStyle = style.coverHex
    ctx.fillRect(x0, y0, cellW, cellH)

    // Subtle cylindrical spine shading with warm leather sheen
    const sheen = ctx.createLinearGradient(x0, 0, x0 + cellW, 0)
    sheen.addColorStop(0, 'rgba(255,244,222,0.16)')
    sheen.addColorStop(0.28, 'rgba(255,244,222,0.04)')
    sheen.addColorStop(0.8, 'rgba(12,6,3,0.22)')
    sheen.addColorStop(1, 'rgba(10,5,2,0.42)')
    ctx.fillStyle = sheen
    ctx.fillRect(x0, y0, cellW, cellH)

    // Raised spine ribs & gilded tooling bands
    const bandY1 = y0 + Math.round(18 * hScale)
    const bandY2 = y0 + Math.round(30 * hScale)
    const bandY3 = y0 + cellH - Math.round(34 * hScale)
    const bandY4 = y0 + cellH - Math.round(22 * hScale)
    const padX = Math.max(3, Math.round(6 * wScale))
    ctx.fillStyle = style.goldBandHex
    ctx.fillRect(x0 + padX, bandY1, cellW - padX * 2, Math.max(2, 5 * hScale))
    ctx.fillRect(x0 + padX, bandY2, cellW - padX * 2, Math.max(1.5, 2.5 * hScale))
    ctx.fillRect(x0 + padX, bandY3, cellW - padX * 2, Math.max(1.5, 2.5 * hScale))
    ctx.fillRect(x0 + padX, bandY4, cellW - padX * 2, Math.max(2, 5 * hScale))

    // Recessed title cartouche
    const cartPadX = Math.max(5, Math.round(12 * wScale))
    const cartTop = Math.round(46 * hScale)
    const cartBot = Math.round(62 * hScale)
    ctx.fillStyle = 'rgba(14, 10, 8, 0.22)'
    ctx.fillRect(x0 + cartPadX, y0 + cartTop, cellW - cartPadX * 2, cellH - cartTop - cartBot)
    ctx.strokeStyle = style.goldBandHex
    ctx.lineWidth = Math.max(1, 1.5 * wScale)
    ctx.strokeRect(x0 + cartPadX, y0 + cartTop, cellW - cartPadX * 2, cellH - cartTop - cartBot)

    // Vertical classical serif title
    const titleFontPx = Math.max(8, Math.round(14 * Math.min(wScale, hScale)))
    ctx.save()
    ctx.translate(x0 + cellW * 0.5, y0 + cellH * 0.48)
    ctx.rotate(-Math.PI / 2)
    ctx.fillStyle = style.textHex
    ctx.font = `600 ${titleFontPx}px "Playfair Display", "Noto Serif TC", Georgia, serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const shortTitle = book.title.length > 18 ? `${book.title.slice(0, 16)}…` : book.title
    ctx.fillText(shortTitle, 0, 0)
    ctx.restore()

    // Discipline footer badge
    const badgeFontPx = Math.max(6, Math.round(10 * Math.min(wScale, hScale)))
    ctx.fillStyle = style.textHex
    ctx.globalAlpha = 0.82
    ctx.font = `600 ${badgeFontPx}px "Inter", "Noto Sans TC", sans-serif`
    ctx.textAlign = 'center'
    ctx.fillText(book.badge.slice(0, 8), x0 + cellW * 0.5, y0 + cellH - Math.round(44 * hScale))
    ctx.globalAlpha = 1

    // Slight cool cyan spine edge indicator for unsaved Exploration Pool volumes
    if (style.poolGlow > 0) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)'
      ctx.lineWidth = 2.5
      ctx.strokeRect(x0 + 2, y0 + 2, cellW - 4, cellH - 4)
    }

    ctx.restore()

    // CanvasTexture flipY = true -> row 0 (top of canvas) sits at V = 1 - 1/rows
    const uScale = 1 / cols
    const vScale = 1 / rows
    const uOffset = col * uScale
    const vOffset = 1 - (row + 1) * vScale
    rects[i * 4 + 0] = uOffset
    rects[i * 4 + 1] = vOffset
    rects[i * 4 + 2] = uScale
    rects[i * 4 + 3] = vScale
  }

  for (let i = drawLimit; i < books.length; i++) {
    const srcIdx = i % Math.max(1, drawLimit)
    rects[i * 4 + 0] = rects[srcIdx * 4 + 0]
    rects[i * 4 + 1] = rects[srcIdx * 4 + 1]
    rects[i * 4 + 2] = rects[srcIdx * 4 + 2]
    rects[i * 4 + 3] = rects[srcIdx * 4 + 3]
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.anisotropy = 4
  texture.needsUpdate = true

  return { texture, rects }
}

export interface InstancedBookGroupHandle<TMeta = unknown> {
  mesh: THREE.InstancedMesh
  specs: InstancedBookSpec<TMeta>[]
  basePositions: THREE.Vector3[]
  updateHover: (hoveredIdx: number | null, pullAxis: 'x' | 'z', pullDistance: number) => boolean
  dispose: () => void
}

export function createInstancedBookGroup<TMeta>(params: {
  books: InstancedBookSpec<TMeta>[]
  dimensions: [number, number, number]
  facePreset: 'plusZ' | 'plusX' | 'minusX' | 'dualZ'
  tiltAxis: 'x' | 'z'
}): InstancedBookGroupHandle<TMeta> {
  const { books, dimensions, facePreset, tiltAxis } = params
  const [baseW, baseH, baseD] = dimensions
  const count = books.length

  const styles = books.map((b) => pickClassicalBookStyle(b.id, b.role, b.coverHexOverride))
  const { texture: atlasTex, rects } = buildSpineAtlas(books, styles)
  const { bumpMap, roughnessMap } = createLeatherMaps()

  const geometry = new THREE.BoxGeometry(baseW, baseH, baseD)
  const atlasAttr = new THREE.InstancedBufferAttribute(rects, 4)

  const coverColors = new Float32Array(Math.max(1, count) * 3)
  const bookStates = new Float32Array(Math.max(1, count) * 3) // [hover, poolGlow, 0]
  const tmpColor = new THREE.Color()

  for (let i = 0; i < count; i++) {
    tmpColor.set(styles[i].coverHex)
    coverColors[i * 3 + 0] = tmpColor.r
    coverColors[i * 3 + 1] = tmpColor.g
    coverColors[i * 3 + 2] = tmpColor.b

    bookStates[i * 3 + 0] = 0
    bookStates[i * 3 + 1] = styles[i].poolGlow
    bookStates[i * 3 + 2] = 0
  }

  const coverAttr = new THREE.InstancedBufferAttribute(coverColors, 3)
  const stateAttr = new THREE.InstancedBufferAttribute(bookStates, 3)
  stateAttr.setUsage(THREE.DynamicDrawUsage)

  geometry.setAttribute('aAtlasRect', atlasAttr)
  geometry.setAttribute('aCoverColor', coverAttr)
  geometry.setAttribute('aBookState', stateAttr)

  const spineMat = new THREE.MeshStandardMaterial({
    map: atlasTex,
    bumpMap,
    bumpScale: 0.008,
    roughnessMap,
    roughness: 0.72,
    metalness: 0.08,
  })
  spineMat.customProgramCacheKey = () => 'instanced-book-spine-v1'
  spineMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <uv_pars_vertex>',
        `#include <uv_pars_vertex>
attribute vec4 aAtlasRect;
attribute vec3 aBookState;
varying vec2 vLocalUv;
varying vec3 vBookState;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
vLocalUv = uv;
vBookState = aBookState;
#ifdef USE_MAP
  vMapUv = aAtlasRect.xy + uv * aAtlasRect.zw;
#endif`,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <uv_pars_fragment>',
        `#include <uv_pars_fragment>
varying vec2 vLocalUv;
varying vec3 vBookState;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float edgeDist = min(min(vLocalUv.x, 1.0 - vLocalUv.x), min(vLocalUv.y, 1.0 - vLocalUv.y) * 2.4);
float poolEdge = (1.0 - smoothstep(0.0, 0.09, edgeDist)) * vBookState.y;
totalEmissiveRadiance += vec3(0.16, 0.74, 0.98) * poolEdge * 0.95;
totalEmissiveRadiance += vec3(0.36, 0.27, 0.14) * vBookState.x;`,
      )
  }

  const coverMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    bumpMap,
    bumpScale: 0.008,
    roughnessMap,
    roughness: 0.78,
    metalness: 0.05,
  })
  coverMat.customProgramCacheKey = () => 'instanced-book-cover-v1'
  coverMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <uv_pars_vertex>',
        `#include <uv_pars_vertex>
attribute vec3 aCoverColor;
attribute vec3 aBookState;
varying vec3 vCoverColor;
varying vec3 vBookState;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
vCoverColor = aCoverColor;
vBookState = aBookState;`,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <uv_pars_fragment>',
        `#include <uv_pars_fragment>
varying vec3 vCoverColor;
varying vec3 vBookState;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
diffuseColor.rgb *= vCoverColor;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += vec3(0.05, 0.22, 0.34) * vBookState.y * 0.55;
totalEmissiveRadiance += vec3(0.24, 0.18, 0.10) * vBookState.x;`,
      )
  }

  const pageEdgeMat = new THREE.MeshStandardMaterial({
    color: '#ddd0b8',
    roughness: 0.9,
    metalness: 0.02,
  })

  // BoxGeometry face order: +X (0), -X (1), +Y (2), -Y (3), +Z (4), -Z (5)
  const materials =
    facePreset === 'plusZ' || facePreset === 'dualZ'
      ? [coverMat, coverMat, pageEdgeMat, pageEdgeMat, spineMat, pageEdgeMat]
      : facePreset === 'plusX'
      ? [spineMat, coverMat, pageEdgeMat, pageEdgeMat, coverMat, coverMat]
      : [coverMat, spineMat, pageEdgeMat, pageEdgeMat, coverMat, coverMat]

  const mesh = new THREE.InstancedMesh(geometry, materials, Math.max(1, count))
  mesh.count = count
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.frustumCulled = false

  // Per-instance organic transform storage
  const basePositions: THREE.Vector3[] = []
  const scales: THREE.Vector3[] = []
  const rotations: THREE.Quaternion[] = []
  const pullCurrent = new Float32Array(count)
  const hoverCurrent = new Float32Array(count)

  const dummyPos = new THREE.Vector3()
  const dummyEuler = new THREE.Euler()
  const dummyQuat = new THREE.Quaternion()
  const dummyScale = new THREE.Vector3()
  const dummyMatrix = new THREE.Matrix4()

  for (let i = 0; i < count; i++) {
    const b = books[i]
    const h = hashString(b.id || `b-${i}`)
    const rH = seededUnit(h, 11)
    const rT = seededUnit(h, 23)
    const rTilt = seededUnit(h, 37)

    // Height variation 0.85 .. 1.05, thickness variation 0.84 .. 1.14
    const scaleY = 0.85 + rH * 0.2
    const scaleThick = 0.84 + rT * 0.3
    const scaleDepth = 0.94 + seededUnit(h, 43) * 0.08

    const isZSpine = facePreset === 'plusZ' || facePreset === 'dualZ'
    const sx = isZSpine ? scaleThick : scaleDepth
    const sy = scaleY
    const sz = isZSpine ? scaleDepth : scaleThick

    // Occasional gentle tilt (~18% of volumes) while sitting flush on shelf plank
    let tiltRad = 0
    if (rTilt > 0.82) {
      tiltRad = (rTilt > 0.91 ? 1 : -1) * (0.032 + seededUnit(h, 59) * 0.024)
    }

    // Keep book bottom resting flush on the shelf ledge regardless of height
    const restY = b.position[1] - (1 - scaleY) * baseH * 0.5
    const pos = new THREE.Vector3(b.position[0], restY, b.position[2])
    const yaw = facePreset === 'dualZ' && b.hoverDir === -1 ? Math.PI : 0
    const quat = new THREE.Quaternion().setFromEuler(
      tiltAxis === 'z'
        ? dummyEuler.set(0, yaw, tiltRad, 'YXZ')
        : dummyEuler.set(tiltRad, yaw, 0, 'YXZ'),
    )
    const scl = new THREE.Vector3(sx, sy, sz)

    basePositions.push(pos)
    scales.push(scl)
    rotations.push(quat)

    dummyMatrix.compose(pos, quat, scl)
    mesh.setMatrixAt(i, dummyMatrix)
  }

  mesh.instanceMatrix.needsUpdate = true
  if (count > 0) {
    mesh.computeBoundingBox()
    mesh.computeBoundingSphere()
  }

  const updateHover = (
    hoveredIdx: number | null,
    pullAxis: 'x' | 'z',
    pullDistance: number,
  ): boolean => {
    let anyMatrixDirty = false
    let anyStateDirty = false

    for (let i = 0; i < count; i++) {
      const target = hoveredIdx === i ? 1 : 0
      const prevH = hoverCurrent[i]
      const prevP = pullCurrent[i]
      const nextH = prevH + (target - prevH) * 0.18
      const targetPull = target * pullDistance * books[i].hoverDir
      const nextP = prevP + (targetPull - prevP) * 0.18

      if (Math.abs(nextH - prevH) > 0.002 || (target === 0 && prevH !== 0)) {
        hoverCurrent[i] = Math.abs(target - nextH) < 0.002 ? target : nextH
        bookStates[i * 3 + 0] = hoverCurrent[i]
        anyStateDirty = true
      }

      if (Math.abs(nextP - prevP) > 0.0005 || (targetPull === 0 && prevP !== 0)) {
        pullCurrent[i] = Math.abs(targetPull - nextP) < 0.0005 ? targetPull : nextP
        dummyPos.copy(basePositions[i])
        if (pullAxis === 'x') {
          dummyPos.x += pullCurrent[i]
        } else {
          dummyPos.z += pullCurrent[i]
        }
        dummyQuat.copy(rotations[i])
        dummyScale.copy(scales[i])
        dummyMatrix.compose(dummyPos, dummyQuat, dummyScale)
        mesh.setMatrixAt(i, dummyMatrix)
        anyMatrixDirty = true
      }
    }

    if (anyMatrixDirty) mesh.instanceMatrix.needsUpdate = true
    if (anyStateDirty) stateAttr.needsUpdate = true
    return anyMatrixDirty || anyStateDirty
  }

  const dispose = () => {
    geometry.dispose()
    atlasTex.dispose()
    bumpMap.dispose()
    roughnessMap.dispose()
    spineMat.dispose()
    coverMat.dispose()
    pageEdgeMat.dispose()
  }

  return {
    mesh,
    specs: books,
    basePositions,
    updateHover,
    dispose,
  }
}
