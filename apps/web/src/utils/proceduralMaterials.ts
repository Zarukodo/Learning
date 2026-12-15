import * as THREE from 'three'

export interface PBRTextureSet {
  map: THREE.CanvasTexture
  bumpMap: THREE.CanvasTexture
  roughnessMap: THREE.CanvasTexture
  dispose: () => void
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  return [canvas, ctx]
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  options: {
    srgb?: boolean
    repeatX?: number
    repeatY?: number
    wrap?: boolean
    anisotropy?: number
  } = {},
): THREE.CanvasTexture {
  const { srgb = false, repeatX = 1, repeatY = 1, wrap = true, anisotropy = 4 } = options
  const tex = new THREE.CanvasTexture(canvas)
  if (srgb) {
    tex.colorSpace = THREE.SRGBColorSpace
  }
  if (wrap) {
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
  }
  if (repeatX !== 1 || repeatY !== 1) {
    tex.repeat.set(repeatX, repeatY)
  }
  tex.anisotropy = anisotropy
  tex.needsUpdate = true
  return tex
}

function seeded(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123
  return x - Math.floor(x)
}

/**
 * 1. Rich Polished Manor Mahogany / Chestnut Wood PBR Set
 * Satin waxed roughness calibrated in 0.36..0.58 (92..148).
 */
export function createHoneyWalnutPBR(): PBRTextureSet {
  const size = 512
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  ctx.fillStyle = '#5b3015'
  ctx.fillRect(0, 0, size, size)

  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)

  rCtx.fillStyle = 'rgb(116, 116, 116)' // ~0.45 satin waxed mahogany
  rCtx.fillRect(0, 0, size, size)

  // Rich chestnut & mahogany cathedral grain waves
  for (let i = 0; i < 220; i++) {
    const x = (i / 220) * size + (seeded(i) - 0.5) * 4
    const w = 1.2 + seeded(i + 17) * 3.6
    const warm = i % 3 !== 0
    const wave = (seeded(i + 41) - 0.5) * 26

    ctx.strokeStyle = warm
      ? `rgba(138, 80, 38, ${(0.2 + seeded(i + 3) * 0.25).toFixed(2)})`
      : `rgba(54, 25, 9, ${(0.24 + seeded(i + 7) * 0.28).toFixed(2)})`
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.bezierCurveTo(x + wave, size * 0.33, x - wave, size * 0.66, x, size)
    ctx.stroke()

    const bv = warm ? 148 : 98
    bCtx.strokeStyle = `rgba(${bv},${bv},${bv},0.34)`
    bCtx.lineWidth = Math.max(1, w * 0.7)
    bCtx.beginPath()
    bCtx.moveTo(x, 0)
    bCtx.bezierCurveTo(x + wave, size * 0.33, x - wave, size * 0.66, x, size)
    bCtx.stroke()

    const rv = warm ? 92 + Math.floor(seeded(i + 9) * 22) : 132 + Math.floor(seeded(i + 13) * 18)
    rCtx.strokeStyle = `rgba(${rv},${rv},${rv},0.5)`
    rCtx.lineWidth = w
    rCtx.beginPath()
    rCtx.moveTo(x, 0)
    rCtx.bezierCurveTo(x + wave, size * 0.33, x - wave, size * 0.66, x, size)
    rCtx.stroke()
  }

  // Subtle wood pores
  for (let i = 0; i < 240; i++) {
    const px = seeded(i * 3 + 11) * size
    const py = seeded(i * 3 + 19) * size
    const len = 8 + seeded(i * 3 + 23) * 22
    ctx.fillStyle = 'rgba(38, 16, 6, 0.28)'
    ctx.fillRect(px, py, 1, len)
    bCtx.fillStyle = 'rgba(58, 58, 58, 0.35)'
    bCtx.fillRect(px, py, 1, len)
    rCtx.fillStyle = 'rgb(148, 148, 148)'
    rCtx.fillRect(px, py, 1.2, len)
  }

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 1, repeatY: 2 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 1, repeatY: 2 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 1, repeatY: 2 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/** Alias kept for compatibility and semantic clarity. */
export const createWalnutWoodPBR = createHoneyWalnutPBR
export const createManorMahoganyPBR = createHoneyWalnutPBR

/**
 * 2. Ornate Baroque Inlaid Marquetry Woodwork PBR Set (512x512)
 * Used on Baroque cabinet worktables & display stands in the central hall.
 */
export function createMarquetryWoodPBR(): PBRTextureSet {
  const size = 512
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  ctx.fillStyle = '#6f421e'
  ctx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(108, 108, 108)' // ~0.42 French-polished veneer
  rCtx.fillRect(0, 0, size, size)

  // Outer dark burl frame
  ctx.strokeStyle = '#3f220e'
  ctx.lineWidth = 36
  ctx.strokeRect(18, 18, size - 36, size - 36)

  // Golden satinwood inlay fillets
  ctx.strokeStyle = '#d3a35c'
  ctx.lineWidth = 6
  ctx.strokeRect(42, 42, size - 84, size - 84)
  ctx.strokeRect(54, 54, size - 108, size - 108)

  bCtx.strokeStyle = '#646464'
  bCtx.lineWidth = 5
  bCtx.strokeRect(42, 42, size - 84, size - 84)

  // Twin Baroque diamond & starburst marquetry cartouches
  const drawCartouche = (cx: number, cy: number, rx: number, ry: number) => {
    ctx.save()
    ctx.fillStyle = '#8c582b'
    ctx.beginPath()
    ctx.moveTo(cx, cy - ry)
    ctx.lineTo(cx + rx, cy)
    ctx.lineTo(cx, cy + ry)
    ctx.lineTo(cx - rx, cy)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = '#deb56e'
    ctx.lineWidth = 4
    ctx.stroke()

    ctx.fillStyle = '#4f2c12'
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx * 0.45, ry * 0.45, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#d9ae64'
    ctx.lineWidth = 2.5
    ctx.stroke()

    // Fine inlaid rays
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(cx + Math.cos(ang) * rx * 0.42, cy + Math.sin(ang) * ry * 0.42)
      ctx.stroke()
    }
    ctx.restore()

    bCtx.strokeStyle = '#9a9a9a'
    bCtx.lineWidth = 3
    bCtx.strokeRect(cx - rx * 0.5, cy - ry * 0.5, rx, ry)
  }

  drawCartouche(148, 256, 78, 130)
  drawCartouche(364, 256, 78, 130)

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 1, repeatY: 1 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 1, repeatY: 1 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 1, repeatY: 1 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 3. Classical Warm Plaster & Stucco Stone PBR Set (512x512)
 */
export function createPlasterMarblePBR(): PBRTextureSet {
  const size = 512
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  ctx.fillStyle = '#efe7d6'
  ctx.fillRect(0, 0, size, size)

  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)

  rCtx.fillStyle = 'rgb(198, 198, 198)' // matte lime plaster ~0.78
  rCtx.fillRect(0, 0, size, size)

  for (let i = 0; i < 65; i++) {
    const cx = seeded(i * 5 + 1) * size
    const cy = seeded(i * 5 + 2) * size
    const rad = 28 + seeded(i * 5 + 3) * 75
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad)
    const light = i % 2 === 0
    g.addColorStop(0, light ? 'rgba(255, 250, 240, 0.34)' : 'rgba(216, 204, 182, 0.25)')
    g.addColorStop(1, 'rgba(239, 231, 214, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(cx, cy, rad, 0, Math.PI * 2)
    ctx.fill()
  }

  for (let i = 0; i < 1200; i++) {
    const px = seeded(i * 2 + 7) * size
    const py = seeded(i * 2 + 13) * size
    const v = i % 2 === 0 ? 148 : 112
    bCtx.fillStyle = `rgba(${v},${v},${v},0.35)`
    bCtx.fillRect(px, py, 2, 2)
  }

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 2, repeatY: 2 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 2, repeatY: 2 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 2, repeatY: 2 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 4. Brushed Antique Brass PBR Set (512x256)
 */
export function createBrushedBrassPBR(): PBRTextureSet {
  const w = 512
  const h = 256
  const [cMap, ctx] = makeCanvas(w, h)
  const [cBump, bCtx] = makeCanvas(w, h)
  const [cRough, rCtx] = makeCanvas(w, h)

  ctx.fillStyle = '#cfab58'
  ctx.fillRect(0, 0, w, h)
  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, w, h)
  rCtx.fillStyle = 'rgb(74, 74, 74)'
  rCtx.fillRect(0, 0, w, h)

  for (let i = 0; i < 400; i++) {
    const y = seeded(i * 3 + 1) * h
    const bright = i % 2 === 0
    ctx.strokeStyle = bright ? 'rgba(246, 218, 146, 0.18)' : 'rgba(136, 98, 34, 0.18)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()

    const bv = bright ? 140 : 116
    bCtx.strokeStyle = `rgba(${bv},${bv},${bv},0.35)`
    bCtx.beginPath()
    bCtx.moveTo(0, y)
    bCtx.lineTo(w, y)
    bCtx.stroke()

    const rv = bright ? 60 : 88
    rCtx.strokeStyle = `rgba(${rv},${rv},${rv},0.45)`
    rCtx.beginPath()
    rCtx.moveTo(0, y)
    rCtx.lineTo(w, y)
    rCtx.stroke()
  }

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 2, repeatY: 1 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 2, repeatY: 1 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 2, repeatY: 1 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 5. Pale Sunlit Diagonal Limestone Checkerboard Floor PBR Set (1024x1024)
 * Matches St. Gallen diagonal pale stone pavers with subtle gloss & matte mortar seams.
 */
export function createLimestoneFloorPBR(): PBRTextureSet {
  const size = 1024
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  ctx.fillStyle = '#ddd3bf'
  ctx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#848484'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(88, 88, 88)' // satin honed stone (~0.34)
  rCtx.fillRect(0, 0, size, size)

  // Draw 45-degree diagonal limestone pavers
  const drawDiagonalGrid = (target: CanvasRenderingContext2D, mode: 'color' | 'bump' | 'rough') => {
    target.save()
    target.translate(size / 2, size / 2)
    target.rotate(Math.PI / 4)
    const step = 128 * Math.SQRT1_2 * 2 // seamless 45° repeat matching 1024x1024
    const tiles = 12
    const half = (tiles * step) / 2

    for (let iy = 0; iy < tiles; iy++) {
      for (let ix = 0; ix < tiles; ix++) {
        const x = -half + ix * step
        const y = -half + iy * step
        const even = (ix + iy) % 2 === 0
        const jitter = seeded(ix * 31 + iy * 17)

        if (mode === 'color') {
          target.fillStyle = even
            ? jitter > 0.5
              ? '#e7decb'
              : '#e1d7c4'
            : jitter > 0.5
            ? '#d7cbb5'
            : '#cfc3ac'
          target.fillRect(x, y, step, step)
          target.strokeStyle = 'rgba(138, 122, 98, 0.42)'
          target.lineWidth = 3
          target.strokeRect(x, y, step, step)
        } else if (mode === 'bump') {
          target.strokeStyle = '#363636'
          target.lineWidth = 4
          target.strokeRect(x, y, step, step)
        } else {
          const rv = even ? 76 + Math.floor(jitter * 22) : 92 + Math.floor(jitter * 24)
          target.fillStyle = `rgb(${rv},${rv},${rv})`
          target.fillRect(x + 3, y + 3, step - 6, step - 6)
          target.strokeStyle = 'rgb(218, 218, 218)' // matte mortar joints (~0.85)
          target.lineWidth = 5
          target.strokeRect(x, y, step, step)
        }
      }
    }
    target.restore()
  }

  drawDiagonalGrid(ctx, 'color')
  drawDiagonalGrid(bCtx, 'bump')
  drawDiagonalGrid(rCtx, 'rough')

  // Subtle limestone fossil / mineral speckling
  for (let i = 0; i < 900; i++) {
    const px = seeded(i * 5 + 3) * size
    const py = seeded(i * 5 + 9) * size
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,250,240,0.16)' : 'rgba(155,138,112,0.14)'
    ctx.fillRect(px, py, 2.5, 2.5)
  }

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 5, repeatY: 9 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 5, repeatY: 9 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 5, repeatY: 9 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 6. St. Gallen Baroque Fresco & Stucco Vaulted Ceiling Texture (2048x1024)
 */
export function createBaroqueFrescoCeilingTexture(): THREE.CanvasTexture {
  const w = 2048
  const h = 1024
  const [canvas, ctx] = makeCanvas(w, h)

  // Cream-ivory stucco border & pale celadon rococo cove framing
  ctx.fillStyle = '#ebe3d0'
  ctx.fillRect(0, 0, w, h)

  // Outer celadon cove bands
  ctx.fillStyle = '#bacbc3'
  ctx.fillRect(0, 0, w, 130)
  ctx.fillRect(0, h - 130, w, 130)
  ctx.fillRect(0, 0, 150, h)
  ctx.fillRect(w - 150, 0, 150, h)

  // Gilded rococo stucco framing lines & corner medallions
  ctx.strokeStyle = '#c89b42'
  ctx.lineWidth = 14
  ctx.strokeRect(138, 118, w - 276, h - 236)
  ctx.strokeStyle = '#8b6a3a'
  ctx.lineWidth = 4
  ctx.strokeRect(156, 136, w - 312, h - 272)

  // Corner stucco cartouche medallions
  for (const [mx, my] of [
    [190, 180],
    [w - 190, 180],
    [190, h - 180],
    [w - 190, h - 180],
  ]) {
    ctx.save()
    ctx.fillStyle = '#dfcfb6'
    ctx.beginPath()
    ctx.ellipse(mx, my, 95, 65, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#c89b42'
    ctx.lineWidth = 6
    ctx.stroke()
    ctx.restore()
  }

  // Central Baroque Sky Fresco clipped to sculpted oval/cartouche
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(175, 150, w - 350, h - 300, 180)
  ctx.clip()

  const skyGrad = ctx.createLinearGradient(0, 150, 0, h - 150)
  skyGrad.addColorStop(0, '#6a9ec5')
  skyGrad.addColorStop(0.3, '#8fb8d6')
  skyGrad.addColorStop(0.55, '#c8d6d8')
  skyGrad.addColorStop(0.85, '#8bb3d0')
  skyGrad.addColorStop(1, '#6a9ec5')
  ctx.fillStyle = skyGrad
  ctx.fillRect(175, 150, w - 350, h - 300)

  // Luminous golden heavenly core
  const sun = ctx.createRadialGradient(w * 0.5, h * 0.5, 40, w * 0.5, h * 0.5, 560)
  sun.addColorStop(0, 'rgba(255, 244, 198, 0.96)')
  sun.addColorStop(0.28, 'rgba(243, 210, 130, 0.85)')
  sun.addColorStop(0.6, 'rgba(232, 184, 108, 0.42)')
  sun.addColorStop(1, 'rgba(138, 180, 212, 0)')
  ctx.fillStyle = sun
  ctx.fillRect(175, 150, w - 350, h - 300)

  // Billowing peach / ochre / warm-terracotta Baroque cloud banks around fresco rim
  const cloudNodes: Array<[number, number, number, string]> = [
    [360, 290, 210, 'rgba(236, 206, 178, 0.85)'],
    [540, 740, 240, 'rgba(218, 176, 146, 0.78)'],
    [760, 250, 180, 'rgba(242, 224, 196, 0.82)'],
    [1320, 250, 195, 'rgba(235, 204, 174, 0.82)'],
    [1640, 320, 220, 'rgba(214, 166, 132, 0.78)'],
    [1560, 760, 230, 'rgba(226, 188, 154, 0.84)'],
    [1024, 210, 200, 'rgba(245, 232, 202, 0.75)'],
    [1024, 810, 210, 'rgba(224, 178, 142, 0.78)'],
    [620, 510, 165, 'rgba(198, 134, 98, 0.55)'],
    [1420, 500, 170, 'rgba(186, 128, 96, 0.55)'],
  ]
  for (const [cx, cy, r, col] of cloudNodes) {
    const cg = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r)
    cg.addColorStop(0, col)
    cg.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = cg
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
  }

  // Stylized Baroque allegorical robe drapery accents (cobalt, carmine, ochre)
  const draperySpots: Array<[number, number, number, number, string]> = [
    [430, 340, 58, 34, 'rgba(54, 94, 146, 0.65)'],
    [510, 710, 62, 38, 'rgba(168, 72, 62, 0.62)'],
    [1580, 350, 60, 34, 'rgba(196, 144, 58, 0.65)'],
    [1490, 710, 56, 36, 'rgba(54, 94, 146, 0.62)'],
    [820, 310, 48, 28, 'rgba(176, 86, 68, 0.58)'],
    [1240, 690, 52, 30, 'rgba(196, 146, 62, 0.6)'],
  ]
  for (const [dx, dy, rx, ry, col] of draperySpots) {
    ctx.fillStyle = col
    ctx.beginPath()
    ctx.ellipse(dx, dy, rx, ry, 0.35, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()

  // Ornate gilded double border around central fresco
  ctx.strokeStyle = '#c89b42'
  ctx.lineWidth = 12
  ctx.beginPath()
  ctx.roundRect(175, 150, w - 350, h - 300, 180)
  ctx.stroke()

  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 4 })
}

/**
 * 7. Gilded Scrolled Rococo 2F Balcony Balustrade Openwork Panel (Alpha-cutout 512x256)
 */
export function createRococoBalustradePanelTexture(): THREE.CanvasTexture {
  const w = 512
  const h = 256
  const [canvas, ctx] = makeCanvas(w, h)

  ctx.clearRect(0, 0, w, h)

  // Top & bottom walnut-bronze horizontal bars
  ctx.fillStyle = '#5c381c'
  ctx.fillRect(0, 0, w, 24)
  ctx.fillRect(0, h - 24, w, 24)

  ctx.fillStyle = '#d4af57'
  ctx.fillRect(0, 22, w, 8)
  ctx.fillRect(0, h - 30, w, 8)

  // Side vertical mullions
  ctx.fillStyle = '#6c4221'
  ctx.fillRect(0, 0, 20, h)
  ctx.fillRect(w - 20, 0, 20, h)

  // Ornate symmetrical gilded Rococo S-scrolls & central cartouche
  const drawScroll = (cx: number, cy: number, dir: 1 | -1) => {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(dir, 1)
    ctx.strokeStyle = '#d4af57'
    ctx.lineWidth = 11
    ctx.lineCap = 'round'

    ctx.beginPath()
    ctx.moveTo(-10, -78)
    ctx.bezierCurveTo(75, -88, 120, -10, 42, 48)
    ctx.bezierCurveTo(-18, 86, -85, 36, -56, -12)
    ctx.stroke()

    ctx.strokeStyle = '#9c7426'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(-10, -78)
    ctx.bezierCurveTo(75, -88, 120, -10, 42, 48)
    ctx.stroke()
    ctx.restore()
  }

  drawScroll(155, 128, 1)
  drawScroll(357, 128, -1)

  // Central gilded medallion
  ctx.fillStyle = '#d4af57'
  ctx.beginPath()
  ctx.ellipse(256, 128, 34, 52, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#785118'
  ctx.lineWidth = 5
  ctx.stroke()

  return finalizeTexture(canvas, { srgb: true, wrap: true, repeatX: 6, repeatY: 1, anisotropy: 4 })
}

/**
 * 8. Bright Natural Daylight Leaded-Glass Arched Window Texture (512x1024)
 */
export function createDaylightWindowTexture(): THREE.CanvasTexture {
  const w = 512
  const h = 1024
  const [canvas, ctx] = makeCanvas(w, h)

  const grad = ctx.createLinearGradient(0, 0, 0, h)
  grad.addColorStop(0, '#ddebf7')
  grad.addColorStop(0.45, '#f2f7fb')
  grad.addColorStop(1, '#fcf8ee')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)

  // Delicate leaded diamond pane lattice
  ctx.strokeStyle = 'rgba(116, 104, 88, 0.32)'
  ctx.lineWidth = 2.5
  const step = 64
  for (let y = -w; y < h + w; y += step) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y + w)
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(w, y)
    ctx.lineTo(0, y + w)
    ctx.stroke()
  }

  // Timber mullions & transoms
  ctx.fillStyle = '#5c3c22'
  ctx.fillRect(w * 0.5 - 6, 0, 12, h)
  ctx.fillRect(0, 0, 16, h)
  ctx.fillRect(w - 16, 0, 16, h)
  for (const ty of [240, 500, 760]) {
    ctx.fillRect(0, ty, w, 10)
  }

  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 4 })
}

/**
 * 9. Soft Natural Window Daylight Beam ShaderMaterial (No Stage Cones)
 */
export function createDaylightShaftMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        float fresnel = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 2.5);
        float vFade = smoothstep(0.0, 0.42, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
        float drift = 0.92 + 0.08 * sin(vUv.x * 12.56 + uTime * 0.25);

        vec3 sunWarmWhite = vec3(1.0, 0.96, 0.86);
        float alpha = fresnel * vFade * drift * 0.06;
        gl_FragColor = vec4(sunWarmWhite, alpha);
      }
    `,
  })
}

/**
 * 10. Fresnel Crystal Armillary Core ShaderMaterial (Harmonized with Warm Manor Firelight)
 */
export function createFresnelCoreMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.95 },
    },
    transparent: true,
    depthWrite: true,
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewDir);
        float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.0);

        float swirl = 0.5 + 0.5 * sin(vLocalPos.y * 10.0 + uTime * 1.2 + sin(vLocalPos.x * 8.0 - uTime));
        vec3 deepSapphire = vec3(0.16, 0.42, 0.72);
        vec3 skyRim = vec3(0.62, 0.85, 0.96);
        vec3 goldSpark = vec3(1.0, 0.82, 0.42);

        vec3 base = mix(deepSapphire, skyRim, fresnel * 0.74 + swirl * 0.22);
        base += goldSpark * pow(fresnel, 2.3) * 0.65;

        vec3 col = base * (0.76 + fresnel * 0.9) * uIntensity;
        float alpha = mix(0.84, 0.98, fresnel);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
}

/**
 * 11. Warm Golden-Amber Dust Mote & Ember Particle Sprite
 */
export function createDustParticleTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(64, 64)
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255, 240, 196, 1)')
  g.addColorStop(0.38, 'rgba(255, 198, 112, 0.62)')
  g.addColorStop(1, 'rgba(255, 168, 76, 0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 1 })
}

/**
 * 12. Dark Mahogany & Burnished Brass Manor Zone Plaque Texture
 */
export function createBaroquePlaqueTexture(text: string, accent: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 96)

  ctx.fillStyle = '#2b170b'
  ctx.fillRect(0, 0, 512, 96)

  ctx.strokeStyle = '#c89b45'
  ctx.lineWidth = 5
  ctx.strokeRect(4, 4, 504, 88)
  ctx.strokeStyle = 'rgba(216, 174, 92, 0.48)'
  ctx.lineWidth = 1.5
  ctx.strokeRect(11, 11, 490, 74)

  ctx.fillStyle = accent
  ctx.fillRect(16, 16, 9, 64)

  ctx.fillStyle = '#f6e9ce'
  ctx.font = '700 25px "Playfair Display", "Noto Serif TC", Georgia, serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 264, 48)

  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 4 })
}

/**
 * 13. Deep Carved Espresso Walnut PBR Set
 * Used for coffered ceiling beams, staircase, grand piano, grandfather clock, and overmantel pilasters.
 */
export function createDarkEspressoWoodPBR(): PBRTextureSet {
  const size = 512
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  ctx.fillStyle = '#2f1a0d'
  ctx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(106, 106, 106)' // ~0.41 satin espresso lacquer
  rCtx.fillRect(0, 0, size, size)

  for (let i = 0; i < 210; i++) {
    const x = (i / 210) * size + (seeded(i + 5) - 0.5) * 4
    const w = 1.2 + seeded(i + 29) * 3.4
    const highlight = i % 3 !== 0
    const wave = (seeded(i + 53) - 0.5) * 22

    ctx.strokeStyle = highlight
      ? `rgba(77, 43, 21, ${(0.24 + seeded(i + 11) * 0.28).toFixed(2)})`
      : `rgba(27, 14, 6, ${(0.28 + seeded(i + 19) * 0.3).toFixed(2)})`
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.bezierCurveTo(x + wave, size * 0.33, x - wave, size * 0.66, x, size)
    ctx.stroke()

    const bv = highlight ? 142 : 104
    bCtx.strokeStyle = `rgba(${bv},${bv},${bv},0.34)`
    bCtx.lineWidth = Math.max(1, w * 0.65)
    bCtx.beginPath()
    bCtx.moveTo(x, 0)
    bCtx.bezierCurveTo(x + wave, size * 0.33, x - wave, size * 0.66, x, size)
    bCtx.stroke()

    const rv = highlight ? 84 + Math.floor(seeded(i + 7) * 20) : 118 + Math.floor(seeded(i + 23) * 18)
    rCtx.strokeStyle = `rgba(${rv},${rv},${rv},0.48)`
    rCtx.lineWidth = w
    rCtx.beginPath()
    rCtx.moveTo(x, 0)
    rCtx.bezierCurveTo(x + wave, size * 0.33, x - wave, size * 0.66, x, size)
    rCtx.stroke()
  }

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 1, repeatY: 2 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 1, repeatY: 2 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 1, repeatY: 2 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 14. Polished Wide-Plank Amber-Chestnut Hardwood Floor PBR Set (1024x1024)
 */
export function createPolishedHardwoodFloorPBR(): PBRTextureSet {
  const size = 1024
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  ctx.fillStyle = '#79431d'
  ctx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#848484'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(70, 70, 70)'
  rCtx.fillRect(0, 0, size, size)

  const cols = 8
  const plankW = size / cols
  const palette = ['#6e3b18', '#7c451e', '#864c21', '#915224', '#743f1b']

  for (let c = 0; c < cols; c++) {
    const x0 = c * plankW
    const rowSplits = c % 2 === 0 ? [0, 380, 760, size] : [0, 220, 620, size]
    for (let s = 0; s < rowSplits.length - 1; s++) {
      const y0 = rowSplits[s]
      const h = rowSplits[s + 1] - y0
      const seedIdx = c * 17 + s * 31
      const baseColor = palette[Math.floor(seeded(seedIdx) * palette.length)]

      ctx.fillStyle = baseColor
      ctx.fillRect(x0, y0, plankW, h)

      // Longitudinal wood grain streaks per plank
      for (let g = 0; g < 18; g++) {
        const gx = x0 + 4 + seeded(seedIdx + g * 5) * (plankW - 8)
        const wave = (seeded(seedIdx + g * 11) - 0.5) * 10
        ctx.strokeStyle =
          g % 2 === 0 ? 'rgba(164, 102, 48, 0.24)' : 'rgba(54, 24, 8, 0.26)'
        ctx.lineWidth = 1 + seeded(seedIdx + g) * 2.2
        ctx.beginPath()
        ctx.moveTo(gx, y0)
        ctx.bezierCurveTo(gx + wave, y0 + h * 0.35, gx - wave, y0 + h * 0.65, gx, y0 + h)
        ctx.stroke()
      }

      // Low satin-gloss roughness variation per plank (0.20..0.34 -> 51..87)
      const rv = 52 + Math.floor(seeded(seedIdx + 99) * 34)
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`
      rCtx.fillRect(x0 + 2, y0 + 2, plankW - 4, h - 4)

      // Plank seams
      ctx.strokeStyle = '#331808'
      ctx.lineWidth = 3
      ctx.strokeRect(x0, y0, plankW, h)

      bCtx.strokeStyle = '#303030'
      bCtx.lineWidth = 4
      bCtx.strokeRect(x0, y0, plankW, h)

      rCtx.strokeStyle = 'rgb(204, 204, 204)' // ~0.80 matte seam grooves
      rCtx.lineWidth = 4
      rCtx.strokeRect(x0, y0, plankW, h)
    }
  }

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 4, repeatY: 7 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 4, repeatY: 7 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 4, repeatY: 7 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 15. Dark Mahogany Coffered Ceiling PBR Set (1024x1024)
 */
export function createCofferedCeilingPBR(): PBRTextureSet {
  const size = 1024
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  ctx.fillStyle = '#2d180c'
  ctx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#909090'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(120, 120, 120)'
  rCtx.fillRect(0, 0, size, size)

  const grid = 2
  const cell = size / grid
  for (let iy = 0; iy < grid; iy++) {
    for (let ix = 0; ix < grid; ix++) {
      const x = ix * cell
      const y = iy * cell

      // Outer beam border
      ctx.fillStyle = '#231208'
      ctx.fillRect(x, y, cell, cell)

      // Stepped coffer molding
      ctx.fillStyle = '#3d2211'
      ctx.fillRect(x + 34, y + 34, cell - 68, cell - 68)
      ctx.fillStyle = '#4e2c17'
      ctx.fillRect(x + 62, y + 62, cell - 124, cell - 124)

      // Recessed center panel
      ctx.fillStyle = '#351d0e'
      ctx.fillRect(x + 86, y + 86, cell - 172, cell - 172)

      // Subtle antique bronze fillet trim
      ctx.strokeStyle = 'rgba(176, 134, 66, 0.55)'
      ctx.lineWidth = 4
      ctx.strokeRect(x + 62, y + 62, cell - 124, cell - 124)
      ctx.strokeRect(x + 86, y + 86, cell - 172, cell - 172)

      // Bump depth steps
      bCtx.fillStyle = '#c8c8c8'
      bCtx.fillRect(x, y, cell, cell)
      bCtx.fillStyle = '#989898'
      bCtx.fillRect(x + 34, y + 34, cell - 68, cell - 68)
      bCtx.fillStyle = '#5a5a5a'
      bCtx.fillRect(x + 86, y + 86, cell - 172, cell - 172)

      rCtx.fillStyle = 'rgb(104, 104, 104)'
      rCtx.fillRect(x + 62, y + 62, cell - 124, cell - 124)
    }
  }

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 3, repeatY: 6 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 3, repeatY: 6 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 3, repeatY: 6 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 16. Carved Walnut Relief Floral Frieze Panel PBR Set (512x160)
 */
export function createCarvedFriezePanelPBR(): PBRTextureSet {
  const w = 512
  const h = 160
  const [cMap, ctx] = makeCanvas(w, h)
  const [cBump, bCtx] = makeCanvas(w, h)
  const [cRough, rCtx] = makeCanvas(w, h)

  ctx.fillStyle = '#4c2812'
  ctx.fillRect(0, 0, w, h)
  bCtx.fillStyle = '#707070'
  bCtx.fillRect(0, 0, w, h)
  rCtx.fillStyle = 'rgb(138, 138, 138)'
  rCtx.fillRect(0, 0, w, h)

  // Molded recessed panel frame
  ctx.strokeStyle = '#2d1609'
  ctx.lineWidth = 10
  ctx.strokeRect(10, 10, w - 20, h - 20)
  ctx.strokeStyle = '#7d4924'
  ctx.lineWidth = 4
  ctx.strokeRect(20, 20, w - 40, h - 40)

  bCtx.strokeStyle = '#b4b4b4'
  bCtx.lineWidth = 8
  bCtx.strokeRect(14, 14, w - 28, h - 28)

  // Symmetrical carved acanthus scrollwork
  const drawScroll = (dir: 1 | -1) => {
    for (const target of [
      { context: ctx, color: '#7d4924', width: 6 },
      { context: bCtx, color: '#d4d4d4', width: 6 },
      { context: rCtx, color: 'rgb(102, 102, 102)', width: 6 },
    ]) {
      const tCtx = target.context
      tCtx.save()
      tCtx.translate(w / 2, h / 2)
      tCtx.scale(dir, 1)
      tCtx.strokeStyle = target.color
      tCtx.lineWidth = target.width
      tCtx.lineCap = 'round'
      tCtx.beginPath()
      tCtx.moveTo(46, 0)
      tCtx.bezierCurveTo(96, -42, 155, -28, 185, 8)
      tCtx.bezierCurveTo(205, 32, 175, 48, 146, 22)
      tCtx.stroke()
      tCtx.beginPath()
      tCtx.moveTo(64, 12)
      tCtx.bezierCurveTo(105, 40, 142, 34, 160, 10)
      tCtx.stroke()
      tCtx.restore()
    }
  }
  drawScroll(1)
  drawScroll(-1)

  // Central carved floral rosette medallion
  for (let p = 0; p < 8; p++) {
    const ang = (p / 8) * Math.PI * 2
    const px = w / 2 + Math.cos(ang) * 24
    const py = h / 2 + Math.sin(ang) * 24
    ctx.fillStyle = '#8b532b'
    ctx.beginPath()
    ctx.ellipse(px, py, 12, 8, ang, 0, Math.PI * 2)
    ctx.fill()

    bCtx.fillStyle = '#dfdfdf'
    bCtx.beginPath()
    bCtx.ellipse(px, py, 12, 8, ang, 0, Math.PI * 2)
    bCtx.fill()
  }
  ctx.fillStyle = '#a36839'
  ctx.beginPath()
  ctx.arc(w / 2, h / 2, 13, 0, Math.PI * 2)
  ctx.fill()
  bCtx.fillStyle = '#f2f2f2'
  bCtx.beginPath()
  bCtx.arc(w / 2, h / 2, 13, 0, Math.PI * 2)
  bCtx.fill()

  const map = finalizeTexture(cMap, { srgb: true, wrap: false, anisotropy: 4 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, wrap: false, anisotropy: 4 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, wrap: false, anisotropy: 4 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 17. Circular Aubusson / Persian Floral Medallion Rug Texture (1024x1024)
 */
export function createAubussonRugTexture(): THREE.CanvasTexture {
  const size = 1024
  const [canvas, ctx] = makeCanvas(size, size)
  const cx = size / 2
  const cy = size / 2
  const r = size * 0.485

  ctx.clearRect(0, 0, size, size)
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.clip()

  // Warm cream/ivory wool field
  ctx.fillStyle = '#dfd2bc'
  ctx.fillRect(0, 0, size, size)

  // Outer espresso & gold borders
  ctx.strokeStyle = '#3c2518'
  ctx.lineWidth = 28
  ctx.beginPath()
  ctx.arc(cx, cy, r - 14, 0, Math.PI * 2)
  ctx.stroke()

  ctx.strokeStyle = '#c5984a'
  ctx.lineWidth = 10
  ctx.beginPath()
  ctx.arc(cx, cy, r - 36, 0, Math.PI * 2)
  ctx.stroke()

  ctx.strokeStyle = '#4e676a'
  ctx.lineWidth = 12
  ctx.beginPath()
  ctx.arc(cx, cy, r - 92, 0, Math.PI * 2)
  ctx.stroke()

  // Floral garland around outer wreath
  const floralCount = 16
  for (let i = 0; i < floralCount; i++) {
    const ang = (i / floralCount) * Math.PI * 2
    const fx = cx + Math.cos(ang) * (r - 64)
    const fy = cy + Math.sin(ang) * (r - 64)

    // Foliage leaves
    ctx.fillStyle = '#536f66'
    for (const side of [-0.28, 0.28]) {
      ctx.beginPath()
      ctx.ellipse(
        fx + Math.cos(ang + side) * 26,
        fy + Math.sin(ang + side) * 26,
        16,
        8,
        ang + side,
        0,
        Math.PI * 2,
      )
      ctx.fill()
    }

    // Dusty terracotta/coral rose & ochre bud
    ctx.fillStyle = i % 2 === 0 ? '#b8533f' : '#c88c44'
    ctx.beginPath()
    ctx.arc(fx, fy, 18, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#e7b59a'
    ctx.beginPath()
    ctx.arc(fx, fy, 8, 0, Math.PI * 2)
    ctx.fill()
  }

  // Inner floral wreath & dark scrollwork
  const innerCount = 12
  for (let i = 0; i < innerCount; i++) {
    const ang = (i / innerCount) * Math.PI * 2
    const rx = cx + Math.cos(ang) * 225
    const ry = cy + Math.sin(ang) * 225

    ctx.fillStyle = '#4f6d6c'
    ctx.beginPath()
    ctx.ellipse(rx, ry, 28, 12, ang, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = i % 2 === 0 ? '#a9483a' : '#d2934b'
    ctx.beginPath()
    ctx.arc(rx, ry, 16, 0, Math.PI * 2)
    ctx.fill()
  }

  // Central Persian medallion
  ctx.fillStyle = '#3c2518'
  ctx.beginPath()
  ctx.arc(cx, cy, 118, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#c5984a'
  ctx.beginPath()
  ctx.arc(cx, cy, 94, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#dfd2bc'
  ctx.beginPath()
  ctx.arc(cx, cy, 74, 0, Math.PI * 2)
  ctx.fill()

  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2
    ctx.fillStyle = i % 2 === 0 ? '#b8533f' : '#4e676a'
    ctx.beginPath()
    ctx.ellipse(cx + Math.cos(ang) * 34, cy + Math.sin(ang) * 34, 18, 9, ang, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#c5984a'
  ctx.beginPath()
  ctx.arc(cx, cy, 16, 0, Math.PI * 2)
  ctx.fill()

  // Subtle woven rug pile grain
  for (let i = 0; i < 2400; i++) {
    const px = seeded(i * 3 + 1) * size
    const py = seeded(i * 3 + 2) * size
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,250,240,0.08)' : 'rgba(60,36,20,0.07)'
    ctx.fillRect(px, py, 2, 2)
  }

  ctx.restore()
  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 4 })
}

/**
 * 18. Oatmeal-Beige Woven Linen / Velvet Upholstery PBR Set (512x512)
 */
export function createCreamUpholsteryPBR(): PBRTextureSet {
  const size = 512
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  ctx.fillStyle = '#ccb48c'
  ctx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(226, 226, 226)' // matte fabric ~0.89
  rCtx.fillRect(0, 0, size, size)

  for (let y = 0; y < size; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(232, 214, 184, 0.22)' : 'rgba(154, 128, 92, 0.14)'
    ctx.fillRect(0, y, size, 2)
    bCtx.fillStyle = y % 8 === 0 ? 'rgba(148,148,148,0.4)' : 'rgba(110,110,110,0.4)'
    bCtx.fillRect(0, y, size, 2)
  }
  for (let x = 0; x < size; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(232, 214, 184, 0.16)' : 'rgba(154, 128, 92, 0.12)'
    ctx.fillRect(x, 0, 2, size)
    bCtx.fillStyle = x % 8 === 0 ? 'rgba(146,146,146,0.35)' : 'rgba(114,114,114,0.35)'
    bCtx.fillRect(x, 0, 2, size)
  }

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 3, repeatY: 3 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 3, repeatY: 3 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 3, repeatY: 3 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 19. Vintage Botanical Floral Throw Pillow Texture (256x256)
 */
export function createFloralPillowTexture(): THREE.CanvasTexture {
  const size = 256
  const [canvas, ctx] = makeCanvas(size, size)

  ctx.fillStyle = '#e7dcc8'
  ctx.fillRect(0, 0, size, size)

  // Botanical leaves & coral-terracotta/ochre blooms
  const spots: Array<[number, number, number]> = [
    [68, 72, 1],
    [186, 78, 0.9],
    [128, 134, 1.15],
    [76, 192, 0.9],
    [184, 186, 1],
  ]
  for (const [bx, by, sc] of spots) {
    ctx.fillStyle = '#5c7e62'
    for (const ang of [0.4, 2.2, 4.1]) {
      ctx.beginPath()
      ctx.ellipse(
        bx + Math.cos(ang) * 22 * sc,
        by + Math.sin(ang) * 22 * sc,
        14 * sc,
        7 * sc,
        ang,
        0,
        Math.PI * 2,
      )
      ctx.fill()
    }
    ctx.fillStyle = '#c85b3c'
    ctx.beginPath()
    ctx.arc(bx, by, 16 * sc, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#e2a34f'
    ctx.beginPath()
    ctx.arc(bx + 3, by - 2, 7 * sc, 0, Math.PI * 2)
    ctx.fill()
  }

  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 2 })
}

/**
 * 20. Dusty-Rose Velvet Drapery PBR Set (512x512)
 */
export function createRoseDraperyPBR(): PBRTextureSet {
  const size = 512
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  const grad = ctx.createLinearGradient(0, 0, size, 0)
  for (let i = 0; i <= 12; i++) {
    const t = i / 12
    const bright = i % 2 === 0
    grad.addColorStop(t, bright ? '#b8766b' : '#7b433b')
  }
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, size, size)

  const bGrad = bCtx.createLinearGradient(0, 0, size, 0)
  for (let i = 0; i <= 12; i++) {
    const t = i / 12
    bGrad.addColorStop(t, i % 2 === 0 ? '#b6b6b6' : '#525252')
  }
  bCtx.fillStyle = bGrad
  bCtx.fillRect(0, 0, size, size)

  rCtx.fillStyle = 'rgb(206, 206, 206)' // soft velvet sheen ~0.81
  rCtx.fillRect(0, 0, size, size)

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 2, repeatY: 1 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 2, repeatY: 1 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 2, repeatY: 1 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 21. Dark Honed Charcoal-Slate Fireplace Surround PBR Set (512x512)
 */
export function createDarkSlateStonePBR(): PBRTextureSet {
  const size = 512
  const [cMap, ctx] = makeCanvas(size, size)
  const [cBump, bCtx] = makeCanvas(size, size)
  const [cRough, rCtx] = makeCanvas(size, size)

  ctx.fillStyle = '#2b2a2d'
  ctx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = 'rgb(192, 192, 192)' // ~0.75 honed dark slate
  rCtx.fillRect(0, 0, size, size)

  for (let i = 0; i < 90; i++) {
    const cx = seeded(i * 7 + 1) * size
    const cy = seeded(i * 7 + 2) * size
    const rad = 20 + seeded(i * 7 + 3) * 60
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rad)
    g.addColorStop(0, i % 2 === 0 ? 'rgba(64,62,68,0.22)' : 'rgba(24,23,26,0.28)')
    g.addColorStop(1, 'rgba(43,42,45,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(cx, cy, rad, 0, Math.PI * 2)
    ctx.fill()
  }

  for (let i = 0; i < 800; i++) {
    const px = seeded(i * 3 + 5) * size
    const py = seeded(i * 3 + 9) * size
    const bv = i % 2 === 0 ? 142 : 114
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.3)`
    bCtx.fillRect(px, py, 2, 2)
  }

  const map = finalizeTexture(cMap, { srgb: true, repeatX: 2, repeatY: 2 })
  const bumpMap = finalizeTexture(cBump, { srgb: false, repeatX: 2, repeatY: 2 })
  const roughnessMap = finalizeTexture(cRough, { srgb: false, repeatX: 2, repeatY: 2 })

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose()
      bumpMap.dispose()
      roughnessMap.dispose()
    },
  }
}

/**
 * 22. Turned Mahogany Baluster 2F Mezzanine Railing Panel (Alpha-cutout 512x256)
 */
export function createWoodBalusterPanelTexture(): THREE.CanvasTexture {
  const w = 512
  const h = 256
  const [canvas, ctx] = makeCanvas(w, h)

  ctx.clearRect(0, 0, w, h)

  // Top & bottom molded dark espresso rails
  ctx.fillStyle = '#361c0d'
  ctx.fillRect(0, 0, w, 24)
  ctx.fillRect(0, h - 28, w, 28)

  ctx.fillStyle = '#62361a'
  ctx.fillRect(0, 22, w, 7)
  ctx.fillRect(0, h - 35, w, 7)

  // Turned vase-profile balusters
  const count = 4
  const step = w / count
  for (let i = 0; i < count; i++) {
    const bx = step * (i + 0.5)
    ctx.fillStyle = '#472512'
    ctx.beginPath()
    ctx.moveTo(bx - 11, 24)
    ctx.lineTo(bx + 11, 24)
    ctx.bezierCurveTo(bx + 8, 72, bx + 20, 128, bx + 18, 176)
    ctx.lineTo(bx + 12, h - 28)
    ctx.lineTo(bx - 12, h - 28)
    ctx.lineTo(bx - 18, 176)
    ctx.bezierCurveTo(bx - 20, 128, bx - 8, 72, bx - 11, 24)
    ctx.closePath()
    ctx.fill()

    // Subtle warm wood specular highlight down baluster center
    ctx.fillStyle = 'rgba(164, 102, 54, 0.35)'
    ctx.fillRect(bx - 4, 30, 6, h - 64)
  }

  return finalizeTexture(canvas, { srgb: true, wrap: true, repeatX: 6, repeatY: 1, anisotropy: 4 })
}

/**
 * 23. Antique Ivory & Brass Grandfather Clock Dial Texture (256x256)
 */
export function createClockFaceTexture(): THREE.CanvasTexture {
  const size = 256
  const [canvas, ctx] = makeCanvas(size, size)

  ctx.fillStyle = '#b4883e'
  ctx.fillRect(0, 0, size, size)

  ctx.fillStyle = '#f2e6cc'
  ctx.beginPath()
  ctx.arc(128, 128, 96, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#684718'
  ctx.lineWidth = 4
  ctx.stroke()

  ctx.fillStyle = '#2b190e'
  ctx.font = '700 18px Georgia, serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('XII', 128, 52)
  ctx.fillText('III', 202, 128)
  ctx.fillText('VI', 128, 204)
  ctx.fillText('IX', 54, 128)

  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2
    ctx.strokeStyle = '#3b2412'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.moveTo(128 + Math.cos(ang) * 82, 128 + Math.sin(ang) * 82)
    ctx.lineTo(128 + Math.cos(ang) * 90, 128 + Math.sin(ang) * 90)
    ctx.stroke()
  }

  // Ornate clock hands (~10:10)
  ctx.strokeStyle = '#1b110a'
  ctx.lineWidth = 5
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(128, 128)
  ctx.lineTo(94, 98)
  ctx.stroke()
  ctx.lineWidth = 3.5
  ctx.beginPath()
  ctx.moveTo(128, 128)
  ctx.lineTo(176, 92)
  ctx.stroke()

  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 2 })
}

/**
 * 24. Animated Fireplace Flame ShaderMaterial
 */
export function createFireplaceFlameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float x = vUv.x * 2.0 - 1.0;
        float y = vUv.y;

        float sway = sin(y * 7.0 - uTime * 5.2 + x * 2.5) * 0.11 * y;
        float n1 = noise(vec2(vUv.x * 4.5, y * 4.0 - uTime * 3.2));
        float n2 = noise(vec2(vUv.x * 9.0 + 3.1, y * 7.5 - uTime * 5.1));
        float turb = n1 * 0.65 + n2 * 0.35;

        float width = mix(0.86, 0.14, pow(y, 0.85));
        float shape = smoothstep(width, width * 0.18, abs(x + sway));
        float verticalMask = smoothstep(0.0, 0.14, y) * smoothstep(1.0, 0.18, y + turb * 0.36);

        float flame = clamp(shape * verticalMask * (0.65 + turb * 0.85), 0.0, 1.0);
        vec3 crimson = vec3(0.95, 0.24, 0.04);
        vec3 amber = vec3(1.0, 0.58, 0.12);
        vec3 whiteGold = vec3(1.0, 0.93, 0.65);

        vec3 col = mix(crimson, amber, smoothstep(0.15, 0.62, flame));
        col = mix(col, whiteGold, smoothstep(0.65, 0.98, flame * (1.0 - y * 0.5)));

        gl_FragColor = vec4(col * 1.45, flame * 0.92);
      }
    `,
  })
}

/**
 * 25. Decorative Antique Leather Book Row Texture for Rear Vitrine Cabinets (512x256)
 */
export function createDecorativeSpineRowTexture(): THREE.CanvasTexture {
  const w = 512
  const h = 256
  const [canvas, ctx] = makeCanvas(w, h)

  ctx.fillStyle = '#241309'
  ctx.fillRect(0, 0, w, h)

  const tones = ['#3d191d', '#1c3326', '#212b3f', '#5b3719', '#4a291a', '#2c221b']
  let x = 6
  let idx = 0
  while (x < w - 12) {
    const bw = 18 + Math.floor(seeded(idx * 13 + 7) * 16)
    const bh = 185 + Math.floor(seeded(idx * 19 + 3) * 48)
    const by = h - bh
    ctx.fillStyle = tones[idx % tones.length]
    ctx.fillRect(x, by, bw - 2, bh)

    // Subtle spine shading & antique gold bands
    ctx.fillStyle = 'rgba(0, 0, 0, 0.24)'
    ctx.fillRect(x + bw - 6, by, 4, bh)
    ctx.fillStyle = '#b48d44'
    ctx.fillRect(x + 2, by + 18, bw - 6, 3)
    ctx.fillRect(x + 2, h - 24, bw - 6, 3)

    x += bw
    idx++
  }

  return finalizeTexture(canvas, { srgb: true, wrap: true, repeatX: 1, repeatY: 1, anisotropy: 4 })
}

/**
 * 26. Grand Chinese Moon Window Texture (1024x1024)
 * Sunlit garden courtyard trees, classic tiled courtyard wall, and crisp dark walnut mullions.
 */
export function createChineseMoonWindowTexture(): THREE.CanvasTexture {
  const size = 1024
  const [canvas, ctx] = makeCanvas(size, size)
  const cx = size / 2
  const cy = size / 2
  const r = size * 0.485

  ctx.clearRect(0, 0, size, size)
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.clip()

  // Warm backlit sunlit sky gradient
  const skyGrad = ctx.createLinearGradient(0, 0, 0, size)
  skyGrad.addColorStop(0, '#f6fbe8')
  skyGrad.addColorStop(0.45, '#e8f5dd')
  skyGrad.addColorStop(1, '#d3e8cc')
  ctx.fillStyle = skyGrad
  ctx.fillRect(0, 0, size, size)

  // Soft golden sun glow from upper-left
  const sunGlow = ctx.createRadialGradient(size * 0.34, size * 0.24, 24, size * 0.38, size * 0.28, 480)
  sunGlow.addColorStop(0, 'rgba(255, 252, 224, 0.95)')
  sunGlow.addColorStop(0.45, 'rgba(242, 248, 208, 0.52)')
  sunGlow.addColorStop(1, 'rgba(223, 240, 216, 0)')
  ctx.fillStyle = sunGlow
  ctx.fillRect(0, 0, size, size)

  // Classical gray Chinese tiled courtyard wall across lower third
  const wallTopY = size * 0.67
  ctx.fillStyle = '#c4c8bf'
  ctx.fillRect(0, wallTopY + 34, size, size - wallTopY)
  ctx.fillStyle = '#aeb4aa'
  for (let wy = wallTopY + 48; wy < size; wy += 36) {
    ctx.fillRect(0, wy, size, 3)
  }
  // Eaves / gray roof tiles capping the courtyard wall
  ctx.fillStyle = '#7b807a'
  ctx.fillRect(0, wallTopY, size, 38)
  for (let tx = 0; tx < size; tx += 28) {
    ctx.fillStyle = tx % 56 === 0 ? '#656b65' : '#8d928c'
    ctx.beginPath()
    ctx.arc(tx + 14, wallTopY + 34, 14, Math.PI, 0)
    ctx.fill()
  }

  // Sunlit tree trunk & overhanging branches from right courtyard
  ctx.strokeStyle = '#52463a'
  ctx.lineWidth = 34
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(size * 0.72, wallTopY + 36)
  ctx.quadraticCurveTo(size * 0.64, size * 0.48, size * 0.54, size * 0.32)
  ctx.stroke()

  ctx.lineWidth = 18
  ctx.beginPath()
  ctx.moveTo(size * 0.62, size * 0.44)
  ctx.quadraticCurveTo(size * 0.46, size * 0.34, size * 0.3, size * 0.28)
  ctx.moveTo(size * 0.56, size * 0.36)
  ctx.quadraticCurveTo(size * 0.68, size * 0.24, size * 0.84, size * 0.18)
  ctx.stroke()

  // Lush layered sunlit garden foliage clusters
  const foliageClusters: Array<[number, number, number, string]> = [
    [size * 0.56, size * 0.2, 195, 'rgba(92, 134, 72, 0.78)'],
    [size * 0.36, size * 0.24, 165, 'rgba(116, 158, 86, 0.75)'],
    [size * 0.74, size * 0.28, 175, 'rgba(78, 118, 62, 0.8)'],
    [size * 0.52, size * 0.36, 150, 'rgba(132, 174, 92, 0.72)'],
    [size * 0.24, size * 0.36, 125, 'rgba(122, 164, 88, 0.68)'],
    [size * 0.82, size * 0.46, 140, 'rgba(84, 124, 66, 0.76)'],
    [size * 0.16, size * 0.6, 110, 'rgba(94, 138, 72, 0.75)'],
  ]
  for (const [fx, fy, fr, col] of foliageClusters) {
    for (let i = 0; i < 24; i++) {
      const ang = seeded(i * 11 + fx) * Math.PI * 2
      const dist = seeded(i * 17 + fy) * fr * 0.72
      const lr = 24 + seeded(i * 23 + fr) * 44
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.arc(fx + Math.cos(ang) * dist, fy + Math.sin(ang) * dist, lr, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Sunlit bright leaf highlights
  for (let i = 0; i < 70; i++) {
    const lx = size * (0.18 + seeded(i * 7 + 3) * 0.7)
    const ly = size * (0.1 + seeded(i * 9 + 5) * 0.46)
    const lr = 10 + seeded(i * 13) * 18
    ctx.fillStyle = 'rgba(218, 240, 152, 0.45)'
    ctx.beginPath()
    ctx.arc(lx, ly, lr, 0, Math.PI * 2)
    ctx.fill()
  }

  // Crisp dark walnut timber mullions (2 vertical + 1 lower horizontal bar)
  ctx.fillStyle = '#3c2110'
  ctx.fillRect(size * 0.28 - 9, 0, 18, size)
  ctx.fillRect(size * 0.72 - 9, 0, 18, size)
  ctx.fillRect(0, size * 0.76 - 9, size, 18)

  // Subtle warm rim shadow & circular outer dark-wood casing border
  ctx.strokeStyle = '#2b160a'
  ctx.lineWidth = 34
  ctx.beginPath()
  ctx.arc(cx, cy, r - 6, 0, Math.PI * 2)
  ctx.stroke()

  ctx.restore()
  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 4 })
}

/**
 * 27. Traditional Chinese Vertical Hanging Scroll Texture (512x1024)
 */
export function createChineseScrollTexture(variant: 'calligraphy' | 'landscape'): THREE.CanvasTexture {
  const w = 512
  const h = 1024
  const [canvas, ctx] = makeCanvas(w, h)

  // Warm aged silk-brocade mounting border
  ctx.fillStyle = '#8e6f46'
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = '#654c2c'
  ctx.lineWidth = 10
  ctx.strokeRect(5, 5, w - 10, h - 10)

  // Subtle silk weave lines
  for (let y = 0; y < h; y += 6) {
    ctx.fillStyle = y % 12 === 0 ? 'rgba(255,244,216,0.06)' : 'rgba(40,26,12,0.06)'
    ctx.fillRect(0, y, w, 3)
  }

  // Inner Xuan paper panel
  const px = 46
  const py = 104
  const pw = w - 92
  const ph = h - 208
  ctx.fillStyle = '#e6d9be'
  ctx.fillRect(px, py, pw, ph)
  ctx.strokeStyle = '#b99b68'
  ctx.lineWidth = 4
  ctx.strokeRect(px - 4, py - 4, pw + 8, ph + 8)

  // Aged paper patina
  for (let i = 0; i < 40; i++) {
    const gx = px + seeded(i * 5 + 1) * pw
    const gy = py + seeded(i * 5 + 2) * ph
    const rad = 28 + seeded(i * 5 + 3) * 68
    const g = ctx.createRadialGradient(gx, gy, 2, gx, gy, rad)
    g.addColorStop(0, 'rgba(184, 158, 114, 0.16)')
    g.addColorStop(1, 'rgba(230, 217, 190, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(gx, gy, rad, 0, Math.PI * 2)
    ctx.fill()
  }

  if (variant === 'calligraphy') {
    // Expressive vertical brushed ink calligraphy columns
    const columns = [
      { x: px + pw * 0.72, top: py + 74, count: 6, scale: 1.0 },
      { x: px + pw * 0.48, top: py + 92, count: 6, scale: 0.96 },
      { x: px + pw * 0.24, top: py + 185, count: 5, scale: 0.62 },
    ]
    ctx.strokeStyle = '#1f1a17'
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    columns.forEach((col, cIdx) => {
      for (let r = 0; r < col.count; r++) {
        const cy = col.top + r * (110 * col.scale)
        const s = 34 * col.scale
        const seed = cIdx * 31 + r * 17
        ctx.lineWidth = (5.5 + seeded(seed) * 4.5) * col.scale
        // Horizontal, vertical & sweeping diagonal ink brush strokes
        ctx.beginPath()
        ctx.moveTo(col.x - s * (0.6 + seeded(seed + 1) * 0.3), cy - s * 0.35)
        ctx.lineTo(col.x + s * (0.6 + seeded(seed + 2) * 0.3), cy - s * 0.42)
        ctx.moveTo(col.x + (seeded(seed + 3) - 0.5) * s * 0.25, cy - s * 0.65)
        ctx.quadraticCurveTo(col.x, cy, col.x + (seeded(seed + 4) - 0.5) * s * 0.3, cy + s * 0.72)
        ctx.moveTo(col.x - s * 0.55, cy + s * 0.15)
        ctx.quadraticCurveTo(col.x, cy - s * 0.05, col.x + s * 0.58, cy + s * 0.45)
        ctx.stroke()
      }
    })

    // Vermilion red seal stamp
    ctx.fillStyle = '#a62820'
    ctx.fillRect(px + pw * 0.24 - 18, py + ph - 125, 36, 36)
    ctx.strokeStyle = '#e6d9be'
    ctx.lineWidth = 2
    ctx.strokeRect(px + pw * 0.24 - 12, py + ph - 119, 24, 24)
  } else {
    // Ink-wash mountain & pine landscape painting
    ctx.save()
    ctx.beginPath()
    ctx.rect(px, py, pw, ph)
    ctx.clip()

    // Distant misty mountain silhouettes
    const drawPeak = (baseY: number, peakX: number, peakH: number, col: string) => {
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.moveTo(px - 20, baseY)
      ctx.quadraticCurveTo(peakX - 90, baseY - peakH * 0.45, peakX, baseY - peakH)
      ctx.quadraticCurveTo(peakX + 85, baseY - peakH * 0.4, px + pw + 20, baseY)
      ctx.closePath()
      ctx.fill()
    }
    drawPeak(py + ph * 0.62, px + pw * 0.38, 255, 'rgba(98, 108, 112, 0.48)')
    drawPeak(py + ph * 0.72, px + pw * 0.68, 290, 'rgba(66, 74, 78, 0.65)')

    // Misty valley band
    const mist = ctx.createLinearGradient(0, py + ph * 0.58, 0, py + ph * 0.78)
    mist.addColorStop(0, 'rgba(230, 217, 190, 0)')
    mist.addColorStop(0.5, 'rgba(236, 226, 204, 0.85)')
    mist.addColorStop(1, 'rgba(230, 217, 190, 0)')
    ctx.fillStyle = mist
    ctx.fillRect(px, py + ph * 0.56, pw, ph * 0.24)

    // Foreground rocky cliff & gnarled ink pine tree
    ctx.fillStyle = '#333432'
    ctx.beginPath()
    ctx.moveTo(px, py + ph)
    ctx.lineTo(px, py + ph * 0.74)
    ctx.quadraticCurveTo(px + pw * 0.48, py + ph * 0.78, px + pw * 0.64, py + ph)
    ctx.closePath()
    ctx.fill()

    // Pine trunk & foliage pads
    ctx.strokeStyle = '#22201d'
    ctx.lineWidth = 14
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(px + pw * 0.34, py + ph * 0.8)
    ctx.quadraticCurveTo(px + pw * 0.22, py + ph * 0.62, px + pw * 0.46, py + ph * 0.46)
    ctx.stroke()

    for (const [tx, ty, rw] of [
      [px + pw * 0.48, py + ph * 0.45, 78],
      [px + pw * 0.34, py + ph * 0.5, 64],
      [px + pw * 0.62, py + ph * 0.52, 58],
    ]) {
      ctx.fillStyle = '#273128'
      ctx.beginPath()
      ctx.ellipse(tx, ty, rw, 22, -0.08, 0, Math.PI * 2)
      ctx.fill()
    }

    // Colophon calligraphy & vermilion seal
    ctx.strokeStyle = '#29231f'
    ctx.lineWidth = 3
    for (let r = 0; r < 5; r++) {
      const sy = py + 62 + r * 36
      ctx.beginPath()
      ctx.moveTo(px + pw - 52, sy)
      ctx.lineTo(px + pw - 36, sy + 12)
      ctx.moveTo(px + pw - 44, sy - 6)
      ctx.lineTo(px + pw - 44, sy + 18)
      ctx.stroke()
    }
    ctx.fillStyle = '#a62820'
    ctx.fillRect(px + pw - 56, py + 250, 26, 26)
    ctx.restore()
  }

  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 4 })
}

/**
 * 28. Sunlit Wood-Framed Glass Dome Skylight Texture (1024x1024)
 */
export function createGlassDomeSkyTexture(): THREE.CanvasTexture {
  const size = 1024
  const [canvas, ctx] = makeCanvas(size, size)

  // Vertical UV along dome latitude (top = apex sky, bottom = warm sunlit rim)
  const skyGrad = ctx.createLinearGradient(0, 0, 0, size)
  skyGrad.addColorStop(0, '#eef7fc')
  skyGrad.addColorStop(0.32, '#cfe4f4')
  skyGrad.addColorStop(0.7, '#dcebf2')
  skyGrad.addColorStop(1, '#f4ead4')
  ctx.fillStyle = skyGrad
  ctx.fillRect(0, 0, size, size)

  // Soft sunlit cloud wisps
  for (let i = 0; i < 24; i++) {
    const cx = seeded(i * 7 + 1) * size
    const cy = size * (0.14 + seeded(i * 7 + 2) * 0.56)
    const rad = 70 + seeded(i * 7 + 3) * 140
    const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, rad)
    g.addColorStop(0, 'rgba(255, 252, 242, 0.52)')
    g.addColorStop(1, 'rgba(255, 252, 242, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(cx, cy, rad, 0, Math.PI * 2)
    ctx.fill()
  }

  // Delicate glass pane highlight mullions
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)'
  ctx.lineWidth = 2
  for (let x = 0; x < size; x += 64) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, size)
    ctx.stroke()
  }

  return finalizeTexture(canvas, { srgb: true, wrap: true, anisotropy: 4 })
}

/**
 * 29. Traditional Chinese Golden Feng Shui Luopan Dial Texture (1024x1024)
 */
export function createLuopanDialTexture(): THREE.CanvasTexture {
  const size = 1024
  const [canvas, ctx] = makeCanvas(size, size)
  const cx = size / 2
  const cy = size / 2
  const R = size * 0.485

  // Brushed antique brass/gold background
  const bg = ctx.createRadialGradient(cx - R * 0.14, cy - R * 0.14, R * 0.18, cx, cy, R)
  bg.addColorStop(0, '#f3de97')
  bg.addColorStop(0.55, '#dcb654')
  bg.addColorStop(0.88, '#c59835')
  bg.addColorStop(1, '#9d721f')
  ctx.fillStyle = '#8b6318'
  ctx.fillRect(0, 0, size, size)

  ctx.beginPath()
  ctx.arc(cx, cy, R, 0, Math.PI * 2)
  ctx.fillStyle = bg
  ctx.fill()

  // Subtle concentric lathe sheen rings
  for (let i = 0; i < 64; i++) {
    const rr = R * (0.31 + (i / 64) * 0.67)
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(255, 245, 200, 0.08)' : 'rgba(92, 62, 12, 0.06)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(cx, cy, rr, 0, Math.PI * 2)
    ctx.stroke()
  }

  const drawRing = (rf: number, lw = 2.0, col = '#20180e') => {
    ctx.strokeStyle = col
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.arc(cx, cy, R * rf, 0, Math.PI * 2)
    ctx.stroke()
  }

  const drawRadialText = (
    text: string,
    angleRad: number,
    rf: number,
    fontPx: number,
    color = '#1b140c',
  ) => {
    ctx.save()
    ctx.translate(cx + Math.sin(angleRad) * (R * rf), cy - Math.cos(angleRad) * (R * rf))
    ctx.rotate(angleRad)
    ctx.fillStyle = color
    ctx.font = `bold ${fontPx}px "Noto Serif TC", "PMingLiU", serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 0, 0)
    ctx.restore()
  }

  // Concentric ring dividers
  for (const [rf, lw] of [
    [0.985, 3.0],
    [0.905, 2.2],
    [0.815, 2.2],
    [0.74, 1.8],
    [0.655, 2.0],
    [0.57, 2.0],
    [0.49, 2.0],
    [0.415, 2.2],
    [0.325, 2.5],
  ] as const) {
    drawRing(rf, lw)
  }

  // Outermost ring (0..355 degree ticks & labels)
  for (let deg = 0; deg < 360; deg++) {
    const a = (deg * Math.PI) / 180
    const isTen = deg % 10 === 0
    const isFive = deg % 5 === 0
    const r0 = R * 0.985
    const r1 = R * (isTen ? 0.948 : isFive ? 0.958 : 0.968)
    ctx.strokeStyle = '#1b140c'
    ctx.lineWidth = isTen ? 2.1 : isFive ? 1.5 : 0.9
    ctx.beginPath()
    ctx.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0)
    ctx.lineTo(cx + Math.sin(a) * r1, cy - Math.cos(a) * r1)
    ctx.stroke()
    if (isFive) {
      drawRadialText(String(deg), a, 0.927, 11, '#1b140c')
    }
  }

  // 28 Mansions ring
  const mansions = [
    '角十二太', '亢九太', '氐十六少', '房五太', '心六少', '尾十八', '箕九半',
    '斗廿二太', '牛七', '女十一', '虛九少', '危十六', '室十八少', '壁九太',
    '奎十八', '婁十二太', '胃十五少', '昴十一', '畢十六半', '觜參九半', '井三十少',
    '鬼', '柳十三半', '星六太', '張十七太', '翼二十太', '軫十八太', '角十二',
  ]
  for (let i = 0; i < 28; i++) {
    const a0 = (i / 28) * Math.PI * 2
    const aMid = ((i + 0.5) / 28) * Math.PI * 2
    ctx.strokeStyle = '#20180e'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(cx + Math.sin(a0) * R * 0.815, cy - Math.cos(a0) * R * 0.815)
    ctx.lineTo(cx + Math.sin(a0) * R * 0.905, cy - Math.cos(a0) * R * 0.905)
    ctx.stroke()
    drawRadialText(mansions[i], aMid, 0.86, 15, '#1b140c')

    // Crimson dot accents along inner border
    for (let d = -1; d <= 1; d++) {
      const ad = aMid + d * 0.022
      ctx.fillStyle = '#c81e1e'
      ctx.beginPath()
      ctx.arc(cx + Math.sin(ad) * R * 0.828, cy - Math.cos(ad) * R * 0.828, 2.1, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // 24-Mountain & Heavenly Stem/Earthly Branch Rings
  const mountains24 = [
    '子', '癸', '丑', '艮', '寅', '甲', '卯', '乙',
    '辰', '巽', '巳', '丙', '午', '丁', '未', '坤',
    '申', '庚', '酉', '辛', '戌', '乾', '亥', '壬',
  ]
  const stems72 = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
  const branches = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']

  // Dense 72-division Jiazi ring (0.74 .. 0.815)
  for (let i = 0; i < 72; i++) {
    const a0 = (i / 72) * Math.PI * 2
    const aMid = ((i + 0.5) / 72) * Math.PI * 2
    ctx.strokeStyle = '#20180e'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.moveTo(cx + Math.sin(a0) * R * 0.74, cy - Math.cos(a0) * R * 0.74)
    ctx.lineTo(cx + Math.sin(a0) * R * 0.815, cy - Math.cos(a0) * R * 0.815)
    ctx.stroke()
    const pair = `${stems72[i % 10]}${branches[i % 12]}`
    drawRadialText(pair, aMid, 0.778, 12, i % 3 === 1 ? '#b91c1c' : '#1b140c')
  }

  // Three main 24-mountain concentric bands (0.49 .. 0.74)
  for (const [rInner, rOuter, rfText, fontPx, phaseOffset] of [
    [0.655, 0.74, 0.698, 20, 0],
    [0.57, 0.655, 0.613, 19, 1],
    [0.49, 0.57, 0.53, 18, 0],
  ] as const) {
    for (let i = 0; i < 24; i++) {
      const a0 = ((i - 0.5) / 24) * Math.PI * 2
      const aMid = (i / 24) * Math.PI * 2
      ctx.strokeStyle = '#20180e'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(cx + Math.sin(a0) * R * rInner, cy - Math.cos(a0) * R * rInner)
      ctx.lineTo(cx + Math.sin(a0) * R * rOuter, cy - Math.cos(a0) * R * rOuter)
      ctx.stroke()
      const isRed = (i + phaseOffset) % 2 === 0
      drawRadialText(mountains24[i], aMid, rfText, fontPx, isRed ? '#c81e1e' : '#18120c')
    }
  }

  // Inner 24 sub-grid ring (0.415 .. 0.49)
  for (let i = 0; i < 48; i++) {
    const a0 = (i / 48) * Math.PI * 2
    const aMid = ((i + 0.5) / 48) * Math.PI * 2
    ctx.strokeStyle = '#20180e'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.moveTo(cx + Math.sin(a0) * R * 0.415, cy - Math.cos(a0) * R * 0.415)
    ctx.lineTo(cx + Math.sin(a0) * R * 0.49, cy - Math.cos(a0) * R * 0.49)
    ctx.stroke()
    drawRadialText(stems72[i % 10], aMid, 0.453, 12, '#1b140c')
  }

  // Eight Trigrams (Bagua) ring (0.325 .. 0.415)
  const trigrams: Array<[number, number, number]> = [
    [1, 1, 1], // 乾
    [0, 1, 1], // 兌
    [1, 0, 1], // 離
    [0, 0, 1], // 震
    [1, 1, 0], // 巽
    [0, 1, 0], // 坎
    [1, 0, 0], // 艮
    [0, 0, 0], // 坤
  ]
  for (let i = 0; i < 8; i++) {
    const a0 = ((i - 0.5) / 8) * Math.PI * 2
    const aMid = (i / 8) * Math.PI * 2
    ctx.strokeStyle = '#20180e'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(cx + Math.sin(a0) * R * 0.325, cy - Math.cos(a0) * R * 0.325)
    ctx.lineTo(cx + Math.sin(a0) * R * 0.415, cy - Math.cos(a0) * R * 0.415)
    ctx.stroke()

    const bars = trigrams[i]
    for (let b = 0; b < 3; b++) {
      const rBar = R * (0.348 + b * 0.022)
      ctx.save()
      ctx.translate(cx + Math.sin(aMid) * rBar, cy - Math.cos(aMid) * rBar)
      ctx.rotate(aMid)
      ctx.fillStyle = '#18120c'
      if (bars[b] === 1) {
        ctx.fillRect(-18, -3, 36, 5.5)
      } else {
        ctx.fillRect(-18, -3, 14, 5.5)
        ctx.fillRect(4, -3, 14, 5.5)
      }
      ctx.restore()
    }
  }

  // Center Ivory Heaven Pool (天池)
  ctx.beginPath()
  ctx.arc(cx, cy, R * 0.305, 0, Math.PI * 2)
  ctx.fillStyle = '#fbf8f2'
  ctx.fill()

  drawRing(0.282, 2.0, '#b91c1c')
  for (let deg = 0; deg < 360; deg += 5) {
    const a = (deg * Math.PI) / 180
    const isMajor = deg % 30 === 0
    ctx.strokeStyle = '#b91c1c'
    ctx.lineWidth = isMajor ? 2.0 : 1.1
    ctx.beginPath()
    ctx.moveTo(cx + Math.sin(a) * R * 0.282, cy - Math.cos(a) * R * 0.282)
    ctx.lineTo(cx + Math.sin(a) * R * (isMajor ? 0.248 : 0.264), cy - Math.cos(a) * R * (isMajor ? 0.248 : 0.264))
    ctx.stroke()
  }

  // Crimson radial Heaven Pool crosshairs (Tianxin Shidao + diagonals)
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    ctx.strokeStyle = i % 2 === 0 ? '#b91c1c' : 'rgba(185, 28, 28, 0.55)'
    ctx.lineWidth = i % 2 === 0 ? 1.8 : 1.2
    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.lineTo(cx + Math.sin(a) * R * 0.275, cy - Math.cos(a) * R * 0.275)
    ctx.stroke()
  }

  drawRadialText('0', 0, 0.23, 13, '#b91c1c')
  drawRadialText('90', Math.PI / 2, 0.23, 13, '#b91c1c')
  drawRadialText('180', Math.PI, 0.23, 13, '#b91c1c')
  drawRadialText('270', (Math.PI * 3) / 2, 0.23, 13, '#b91c1c')
  drawRadialText('北', 0, 0.145, 16, '#b91c1c')
  drawRadialText('東', Math.PI / 2, 0.145, 16, '#b91c1c')
  drawRadialText('南', Math.PI, 0.145, 16, '#b91c1c')
  drawRadialText('西', (Math.PI * 3) / 2, 0.145, 16, '#b91c1c')

  return finalizeTexture(canvas, { srgb: true, wrap: false, anisotropy: 8 })
}

/**
 * 30. Gilded Engraved Celestial Globe Equirectangular Texture (1024x512)
 */
export function createCelestialGlobeTexture(): THREE.CanvasTexture {
  const width = 1024
  const height = 512
  const [canvas, ctx] = makeCanvas(width, height)

  const grad = ctx.createLinearGradient(0, 0, 0, height)
  grad.addColorStop(0, '#be9337')
  grad.addColorStop(0.28, '#e8cb7d')
  grad.addColorStop(0.5, '#f2d98e')
  grad.addColorStop(0.72, '#d6ae4b')
  grad.addColorStop(1, '#aa7d24')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, width, height)

  // Subtle bronze patina stipple
  for (let i = 0; i < 1600; i++) {
    const x = seeded(i * 3 + 11) * width
    const y = seeded(i * 3 + 17) * height
    const r = 1 + seeded(i * 3 + 23) * 3.5
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 248, 215, 0.14)' : 'rgba(92, 62, 12, 0.11)'
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }

  // Celestial RA/Dec meridians and parallels
  ctx.strokeStyle = 'rgba(72, 48, 10, 0.42)'
  ctx.lineWidth = 1.2
  for (let i = 0; i <= 12; i++) {
    const x = (i / 12) * width
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, height)
    ctx.stroke()
  }
  for (let j = 1; j < 8; j++) {
    const y = (j / 8) * height
    ctx.lineWidth = j === 4 ? 2.2 : 1.1
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(width, y)
    ctx.stroke()
  }

  // Sine-wave Ecliptic path with graduation ticks
  ctx.strokeStyle = 'rgba(62, 38, 6, 0.72)'
  ctx.lineWidth = 2.0
  ctx.beginPath()
  for (let px = 0; px <= width; px += 4) {
    const py = height * (0.5 - 0.19 * Math.sin((px / width) * Math.PI * 2))
    if (px === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()

  // Constellation asterisms & engraved star bursts
  for (let c = 0; c < 18; c++) {
    const bx = seeded(c * 19 + 5) * width
    const by = height * (0.16 + seeded(c * 19 + 9) * 0.68)
    const pts: Array<[number, number]> = []
    const nPts = 4 + (c % 3)
    for (let k = 0; k < nPts; k++) {
      const px = (bx + (seeded(c * 31 + k * 5) - 0.5) * 110 + width) % width
      const py = Math.max(24, Math.min(height - 24, by + (seeded(c * 31 + k * 7) - 0.5) * 70))
      pts.push([px, py])
    }
    ctx.strokeStyle = 'rgba(68, 44, 8, 0.55)'
    ctx.lineWidth = 1.3
    ctx.beginPath()
    for (let k = 0; k < pts.length; k++) {
      if (k === 0 || Math.abs(pts[k][0] - pts[k - 1][0]) > width * 0.4) {
        ctx.moveTo(pts[k][0], pts[k][1])
      } else {
        ctx.lineTo(pts[k][0], pts[k][1])
      }
    }
    ctx.stroke()
    for (const [sx, sy] of pts) {
      ctx.fillStyle = '#3d2707'
      ctx.beginPath()
      ctx.arc(sx, sy, 2.8, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#fff5cf'
      ctx.beginPath()
      ctx.arc(sx - 0.7, sy - 0.7, 1.1, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Scattered fine celestial stars
  for (let s = 0; s < 140; s++) {
    const sx = seeded(s * 13 + 7) * width
    const sy = seeded(s * 13 + 19) * height
    ctx.fillStyle = s % 4 === 0 ? '#3a2508' : 'rgba(72, 48, 12, 0.65)'
    ctx.beginPath()
    ctx.arc(sx, sy, s % 7 === 0 ? 2.2 : 1.1, 0, Math.PI * 2)
    ctx.fill()
  }

  return finalizeTexture(canvas, { srgb: true, wrap: true, anisotropy: 8 })
}

/**
 * 31. Royal Cobalt Blue & Gold Enamel Meridian / Plinth Band Texture (512x128)
 */
export function createEnamelBlueMeridianTexture(): THREE.CanvasTexture {
  const width = 512
  const height = 128
  const [canvas, ctx] = makeCanvas(width, height)

  const grad = ctx.createLinearGradient(0, 0, 0, height)
  grad.addColorStop(0, '#14254f')
  grad.addColorStop(0.5, '#254791')
  grad.addColorStop(1, '#122045')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, width, height)

  // Upper & lower gilded enamel trim rails
  ctx.fillStyle = '#dfb54c'
  ctx.fillRect(0, 0, width, 12)
  ctx.fillRect(0, height - 12, width, 12)

  // Gilded degree ticks & celestial star motifs
  ctx.strokeStyle = '#ebd082'
  for (let x = 0; x < width; x += 16) {
    const major = x % 64 === 0
    ctx.lineWidth = major ? 2.2 : 1.1
    ctx.beginPath()
    ctx.moveTo(x, 16)
    ctx.lineTo(x, major ? 34 : 26)
    ctx.moveTo(x, height - 16)
    ctx.lineTo(x, height - (major ? 34 : 26))
    ctx.stroke()
    if (major) {
      ctx.fillStyle = '#f2d88c'
      ctx.beginPath()
      ctx.arc(x + 32, height / 2, 3.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  return finalizeTexture(canvas, { srgb: true, wrap: true, anisotropy: 4 })
}
