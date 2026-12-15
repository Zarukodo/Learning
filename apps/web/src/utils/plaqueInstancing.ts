import * as THREE from 'three'

export interface InstancedPlaqueSpec {
  text: string
  accentHex: string
  position: [number, number, number]
  rotY: number
}

export interface InstancedPlaqueGroupHandle {
  group: THREE.Group
  dispose: () => void
}

/**
 * Renders up to 180+ mahogany-and-brass bay plaques in two instanced draw calls
 * using a packed CanvasTexture atlas so aisle performance stays silky smooth.
 */
export function createInstancedPlaqueGroup(
  specs: InstancedPlaqueSpec[],
  brassMat: THREE.Material,
  size: [number, number] = [2.04, 0.44],
): InstancedPlaqueGroupHandle {
  const count = Math.max(1, specs.length)
  const [w, h] = size

  const cols = 12
  const rows = Math.max(1, Math.ceil(count / cols))
  const cellW = 340
  const cellH = Math.min(85, Math.floor(4096 / rows))

  const canvas = document.createElement('canvas')
  canvas.width = cols * cellW
  canvas.height = rows * cellH
  const ctx = canvas.getContext('2d')!

  ctx.fillStyle = '#20130c'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  const rects = new Float32Array(count * 4)

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]
    const col = i % cols
    const row = Math.floor(i / cols)
    const x0 = col * cellW
    const y0 = row * cellH

    ctx.save()
    ctx.beginPath()
    ctx.rect(x0, y0, cellW, cellH)
    ctx.clip()

    // Deep mahogany background
    ctx.fillStyle = '#20130c'
    ctx.fillRect(x0, y0, cellW, cellH)

    // Double antique gold border
    ctx.strokeStyle = '#c8a252'
    ctx.lineWidth = 3
    ctx.strokeRect(x0 + 4, y0 + 4, cellW - 8, cellH - 8)
    ctx.lineWidth = 1.2
    ctx.strokeStyle = 'rgba(232, 200, 120, 0.55)'
    ctx.strokeRect(x0 + 9, y0 + 9, cellW - 18, cellH - 18)

    // Left leather accent stripe
    ctx.fillStyle = spec.accentHex || '#c8a252'
    ctx.fillRect(x0 + 13, y0 + 13, 10, cellH - 26)

    // Auto-fitted baroque serif plaque label
    const maxTextWidth = cellW - 44
    let fontSize = Math.round(cellH * 0.25)
    ctx.fillStyle = '#f6ebd2'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    while (fontSize > 11) {
      ctx.font = `700 ${fontSize}px "Playfair Display", "Noto Serif TC", Georgia, serif`
      if (ctx.measureText(spec.text).width <= maxTextWidth) break
      fontSize -= 1
    }
    ctx.fillText(spec.text, x0 + 24 + (cellW - 34) * 0.5, y0 + cellH * 0.52, maxTextWidth)

    ctx.restore()

    const uScale = 1 / cols
    const vScale = 1 / rows
    rects[i * 4 + 0] = col * uScale
    rects[i * 4 + 1] = 1 - (row + 1) * vScale
    rects[i * 4 + 2] = uScale
    rects[i * 4 + 3] = vScale
  }

  const atlasTex = new THREE.CanvasTexture(canvas)
  atlasTex.colorSpace = THREE.SRGBColorSpace
  atlasTex.minFilter = THREE.LinearMipmapLinearFilter
  atlasTex.magFilter = THREE.LinearFilter
  atlasTex.anisotropy = 4
  atlasTex.needsUpdate = true

  const faceGeo = new THREE.PlaneGeometry(w, h)
  faceGeo.setAttribute('aAtlasRect', new THREE.InstancedBufferAttribute(rects, 4))

  const faceMat = new THREE.MeshStandardMaterial({
    map: atlasTex,
    roughness: 0.52,
    metalness: 0.08,
  })
  faceMat.customProgramCacheKey = () => 'instanced-plaque-face-v1'
  faceMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <uv_pars_vertex>',
        `#include <uv_pars_vertex>
attribute vec4 aAtlasRect;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
#ifdef USE_MAP
  vMapUv = aAtlasRect.xy + uv * aAtlasRect.zw;
#endif`,
      )

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * 0.28;`,
    )
  }

  const backGeo = new THREE.BoxGeometry(w + 0.08, h + 0.06, 0.04)

  const faceMesh = new THREE.InstancedMesh(faceGeo, faceMat, count)
  const backMesh = new THREE.InstancedMesh(backGeo, brassMat, count)
  faceMesh.count = specs.length
  backMesh.count = specs.length
  faceMesh.frustumCulled = false
  backMesh.frustumCulled = false

  const dummyMatrix = new THREE.Matrix4()
  const dummyQuat = new THREE.Quaternion()
  const dummyEuler = new THREE.Euler()
  const dummyPos = new THREE.Vector3()
  const unitScale = new THREE.Vector3(1, 1, 1)

  for (let i = 0; i < specs.length; i++) {
    const s = specs[i]
    dummyQuat.setFromEuler(dummyEuler.set(0, s.rotY, 0))
    dummyPos.set(s.position[0], s.position[1], s.position[2])
    dummyMatrix.compose(dummyPos, dummyQuat, unitScale)
    faceMesh.setMatrixAt(i, dummyMatrix)

    dummyPos.set(
      s.position[0] - Math.sin(s.rotY) * 0.024,
      s.position[1],
      s.position[2] - Math.cos(s.rotY) * 0.024,
    )
    dummyMatrix.compose(dummyPos, dummyQuat, unitScale)
    backMesh.setMatrixAt(i, dummyMatrix)
  }

  faceMesh.instanceMatrix.needsUpdate = true
  backMesh.instanceMatrix.needsUpdate = true

  const group = new THREE.Group()
  group.add(backMesh, faceMesh)

  return {
    group,
    dispose: () => {
      faceGeo.dispose()
      backGeo.dispose()
      atlasTex.dispose()
      faceMat.dispose()
    },
  }
}
