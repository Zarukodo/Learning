import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { Reflector } from 'three/examples/jsm/objects/Reflector.js'
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  NormalPass,
  RenderPass,
  SMAAEffect,
  SSAOEffect,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing'
import type { PaperListItem } from '../features/library/LibraryPage'
import { useDisplaySettingsStore } from '../stores/displaySettingsStore'
import { useI18nStore } from '../stores/i18nStore'
import { CatalogPoolItem, HeldBookState, SpatialQualityMode, useSpatialStore } from '../stores/spatialStore'
import {
  playBookBounceSound,
  playGlassShatterSound,
  playHeavySmashSound,
  playLibrarianDizzySound,
  playLibrarianHitSound,
  playPickupSound,
  playPunchSound,
  playRestoreAllSound,
  playStoneBreakSound,
  playWhooshSound,
  playWoodBreakSound,
} from '../utils/soundEffects'
import {
  createInstancedBookGroup,
  InstancedBookGroupHandle,
  InstancedBookSpec,
  pickClassicalBookStyle,
} from '../utils/bookInstancing'
import {
  createAubussonRugTexture,
  createBrushedBrassPBR,
  createCarvedFriezePanelPBR,
  createCelestialGlobeTexture,
  createChineseMoonWindowTexture,
  createChineseScrollTexture,
  createCreamUpholsteryPBR,
  createDarkEspressoWoodPBR,
  createDarkSlateStonePBR,
  createDustParticleTexture,
  createEnamelBlueMeridianTexture,
  createFireplaceFlameMaterial,
  createFloralPillowTexture,
  createGlassDomeSkyTexture,
  createHoneyWalnutPBR,
  createLuopanDialTexture,
  createMarquetryWoodPBR,
  createPolishedHardwoodFloorPBR,
  createWoodBalusterPanelTexture,
} from '../utils/proceduralMaterials'
import { createInstancedPlaqueGroup, InstancedPlaqueSpec } from '../utils/plaqueInstancing'
import {
  assignLeftBaysToCategories,
  classifyPaperToCategory,
  groupPapersByTaxonomy,
  ShelfCategory,
  STACK_BAY_DIST_XS,
  STACK_FLOOR_YS,
  STACK_ROW_ZS,
  WING_SHELF_BAYS,
} from '../utils/shelfTaxonomy'

export type LibrarySceneMode =
  | 'auth'
  | 'onboarding'
  | 'library'
  | 'organize'
  | 'reader'
  | 'discovery'
  | 'nebula'
  | 'collision'
  | 'taste'
  | 'settings'

export interface LibraryQualityConfig {
  postprocessing: boolean
  ssao: boolean
  bloom: boolean
  shadows: boolean
  shadowMapSize: number
  maxDpr: number
  reflector: boolean
}

/**
 * One-click quality presets for switching between cinematic post-processing
 * and integrated-GPU friendly direct rendering.
 */
export const DEFAULT_QUALITY_MODE: SpatialQualityMode = 'high'

export const LIBRARY_QUALITY_PRESETS: Record<SpatialQualityMode, LibraryQualityConfig> = {
  high: {
    postprocessing: true,
    ssao: true,
    bloom: true,
    shadows: true,
    shadowMapSize: 2048,
    maxDpr: 1.75,
    reflector: true,
  },
  low: {
    postprocessing: false,
    ssao: false,
    bloom: false,
    shadows: false,
    shadowMapSize: 1024,
    maxDpr: 1.0,
    reflector: false,
  },
}

interface CameraTarget {
  pos: [number, number, number]
  lookAt: [number, number, number]
}

const CAMERA_PRESETS: Record<LibrarySceneMode, CameraTarget> = {
  auth: { pos: [0, 2.35, 11.4], lookAt: [0, 3.8, -14.0] },
  onboarding: { pos: [0.35, 2.2, 9.2], lookAt: [0, 3.6, -13.0] },
  library: { pos: [0.2, 2.3, 10.0], lookAt: [-0.4, 3.6, -13.0] },
  organize: { pos: [0.4, 1.78, 6.2], lookAt: [3.6, 1.12, 3.0] },
  reader: { pos: [-0.6, 1.72, 1.7], lookAt: [-3.6, 0.95, -0.6] },
  discovery: { pos: [0, 1.95, -10.2], lookAt: [0, 1.9, -16.4] },
  nebula: { pos: [0, 2.05, -9.8], lookAt: [0, 2.1, -16.0] },
  collision: { pos: [-1.1, 1.82, 1.4], lookAt: [-3.6, 1.0, -0.6] },
  taste: { pos: [0.4, 1.78, -9.2], lookAt: [2.8, 0.95, -12.6] },
  settings: { pos: [-0.6, 1.78, 6.2], lookAt: [-3.5, 0.95, 3.2] },
}

interface StationDef {
  id: string
  route: string
  titleKey: string
  subtitleKey: string
  pos: [number, number, number]
  labelOffsetY: number
}

type LeftBookMeta = {
  kind: 'user_book'
  paper: PaperListItem
  section: 'active' | 'completed'
  categoryId: string
  categoryName: string
  coverHex: string
}

type RightBookMeta = {
  kind: 'catalog_book'
  item: CatalogPoolItem
  coverHex: string
}

type FloorLevel = 1 | 2 | 3

interface ClimbAnimState {
  active: boolean
  fromFloor: FloorLevel
  toFloor: FloorLevel
  tier: 1 | 2
  side: 'left' | 'right'
  progress: number
  duration: number
  startPos: THREE.Vector3
  startYaw: number
  startPitch: number
}

function normalizeAngleDelta(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2)
  if (diff > Math.PI) diff -= Math.PI * 2
  if (diff < -Math.PI) diff += Math.PI * 2
  return diff
}

const DISPLAY_GAMMA_FRAG = `
uniform float uGamma;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 safeRgb = max(inputColor.rgb, vec3(0.0));
  outputColor = vec4(pow(safeRgb, vec3(1.0 / max(uGamma, 0.1))), inputColor.a);
}
`

class DisplayGammaEffect extends Effect {
  constructor(gamma = 1.0) {
    super('DisplayGammaEffect', DISPLAY_GAMMA_FRAG, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([['uGamma', new THREE.Uniform(gamma)]]),
    })
  }

  get gamma(): number {
    return (this.uniforms.get('uGamma')?.value as number) ?? 1.0
  }

  set gamma(value: number) {
    const u = this.uniforms.get('uGamma')
    if (u) u.value = value
  }
}

interface ThreeLibraryHallProps {
  mode: LibrarySceneMode
  calmOverlay?: boolean
  onSelectStation?: (route: string) => void
  onOpenPaper?: (paperId: string) => void
  onInspectCatalogItem?: (item: CatalogPoolItem) => void
  onOpenTaxonomy?: () => void
  onOpenLibrarian?: () => void
  onOpenExitDoor?: () => void
}

export function ThreeLibraryHall({
  mode,
  calmOverlay = false,
  onSelectStation,
  onOpenPaper,
  onInspectCatalogItem,
  onOpenTaxonomy,
  onOpenLibrarian,
  onOpenExitDoor,
}: ThreeLibraryHallProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const targetModeRef = useRef<LibrarySceneMode>(mode)
  const onSelectStationRef = useRef(onSelectStation)
  const onOpenPaperRef = useRef(onOpenPaper)
  const onInspectCatalogRef = useRef(onInspectCatalogItem)
  const onOpenTaxonomyRef = useRef(onOpenTaxonomy)
  const onOpenLibrarianRef = useRef(onOpenLibrarian)
  const onOpenExitDoorRef = useRef(onOpenExitDoor)

  useEffect(() => {
    targetModeRef.current = mode
  }, [mode])

  useEffect(() => {
    onSelectStationRef.current = onSelectStation
  }, [onSelectStation])

  useEffect(() => {
    onOpenPaperRef.current = onOpenPaper
  }, [onOpenPaper])

  useEffect(() => {
    onInspectCatalogRef.current = onInspectCatalogItem
  }, [onInspectCatalogItem])

  useEffect(() => {
    onOpenTaxonomyRef.current = onOpenTaxonomy
  }, [onOpenTaxonomy])

  useEffect(() => {
    onOpenLibrarianRef.current = onOpenLibrarian
  }, [onOpenLibrarian])

  useEffect(() => {
    onOpenExitDoorRef.current = onOpenExitDoor
  }, [onOpenExitDoor])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: false,
        powerPreference: 'high-performance',
        stencil: false,
        depth: true,
      })
    } catch {
      return
    }

    const initialQuality = useSpatialStore.getState().qualityMode ?? DEFAULT_QUALITY_MODE
    let activeQuality: LibraryQualityConfig = LIBRARY_QUALITY_PRESETS[initialQuality]

    const width = container.clientWidth || window.innerWidth
    const height = container.clientHeight || window.innerHeight
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, activeQuality.maxDpr))
    renderer.setSize(width, height)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.08
    renderer.shadowMap.enabled = activeQuality.shadows
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#1d120a')
    scene.fog = new THREE.FogExp2('#24160c', 0.0052)

    // Indoor manor IBL via RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(renderer)
    const roomEnv = new RoomEnvironment()
    const envRT = pmrem.fromScene(roomEnv, 0.04)
    scene.environment = envRT.texture
    scene.environmentIntensity = 0.36
    roomEnv.dispose()
    pmrem.dispose()

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 140)
    camera.rotation.order = 'YXZ'
    const initPreset = CAMERA_PRESETS[targetModeRef.current]
    camera.position.set(...initPreset.pos)

    // --- Natural Skylight Dome + Warm Manor Lighting Rig ---
    const ambientLight = new THREE.AmbientLight('#f7e8d0', 0.48)
    scene.add(ambientLight)

    const hemiLight = new THREE.HemisphereLight('#dcebf8', '#663a1c', 0.92)
    scene.add(hemiLight)

    const sunLight = new THREE.DirectionalLight('#fff2d6', 1.65)
    sunLight.position.set(4.5, 16, -2)
    sunLight.target.position.set(0, 1.5, -8)
    sunLight.castShadow = activeQuality.shadows
    sunLight.shadow.mapSize.set(activeQuality.shadowMapSize, activeQuality.shadowMapSize)
    sunLight.shadow.camera.near = 1
    sunLight.shadow.camera.far = 56
    sunLight.shadow.camera.left = -20
    sunLight.shadow.camera.right = 20
    sunLight.shadow.camera.top = 20
    sunLight.shadow.camera.bottom = -20
    sunLight.shadow.bias = -0.0004
    sunLight.shadow.normalBias = 0.025
    scene.add(sunLight, sunLight.target)

    const fireplaceLight = new THREE.PointLight('#ff8a28', 2.4, 16, 1.5)
    fireplaceLight.position.set(0, 1.15, -22.5)
    scene.add(fireplaceLight)

    const moonWindowLight = new THREE.PointLight('#dff4d8', 1.25, 18, 1.5)
    moonWindowLight.position.set(0, 11.4, -21.9)
    scene.add(moonWindowLight)

    const lampLeftLight = new THREE.PointLight('#ffd292', 1.35, 16, 1.55)
    lampLeftLight.position.set(-5.2, 2.0, -0.6)
    scene.add(lampLeftLight)

    const lampRightLight = new THREE.PointLight('#ffd292', 1.35, 16, 1.55)
    lampRightLight.position.set(5.2, 2.0, -8.2)
    scene.add(lampRightLight)

    for (const side of [-1, 1] as const) {
      for (const floorY of STACK_FLOOR_YS) {
        const wingLight = new THREE.PointLight('#ffd99e', 2.6, 24, 1.1)
        wingLight.position.set(side * 15.8, floorY + 3.45, -4.9)
        scene.add(wingLight)
      }
    }

    // --- Post-processing Pipeline ---
    const composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0,
    })
    const renderPass = new RenderPass(scene, camera)
    const normalPass = new NormalPass(scene, camera)
    const ssaoEffect = new SSAOEffect(camera, normalPass.texture, {
      blendFunction: BlendFunction.MULTIPLY,
      samples: 11,
      rings: 7,
      worldDistanceThreshold: 36,
      worldDistanceFalloff: 6,
      worldProximityThreshold: 0.65,
      worldProximityFalloff: 0.3,
      minRadiusScale: 0.15,
      luminanceInfluence: 0.55,
      radius: 0.085,
      intensity: 1.3,
      bias: 0.025,
      fade: 0.015,
      resolutionScale: 0.75,
    })
    const bloomEffect = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: 0.94,
      luminanceSmoothing: 0.28,
      intensity: 0.3,
    })
    const toneMappingEffect = new ToneMappingEffect({
      mode: ToneMappingMode.ACES_FILMIC,
    })
    const displayGammaEffect = new DisplayGammaEffect(1.0)
    const smaaEffect = new SMAAEffect()

    composer.addPass(renderPass)
    composer.addPass(normalPass)
    composer.addPass(new EffectPass(camera, ssaoEffect))
    composer.addPass(new EffectPass(camera, bloomEffect, toneMappingEffect, displayGammaEffect, smaaEffect))

    let displaySettings = useDisplaySettingsStore.getState()
    const syncDisplayComfort = () => {
      displaySettings = useDisplaySettingsStore.getState()
      const exploringNow = useSpatialStore.getState().exploreMode
      const effGamma = exploringNow
        ? displaySettings.gamma
        : Math.pow(displaySettings.gamma, 0.45)
      displayGammaEffect.gamma = effGamma
      renderer.toneMappingExposure = activeQuality.postprocessing
        ? 1.08
        : 1.08 * Math.pow(effGamma, 1.35)
    }
    syncDisplayComfort()

    // --- Procedural PBR Materials & Disposables ---
    const disposables: Array<{ dispose: () => void }> = []
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      disposables.push(g)
      return g
    }
    const trackMat = <T extends THREE.Material>(m: T): T => {
      disposables.push(m)
      return m
    }

    const walnutPBR = createHoneyWalnutPBR()
    const espressoPBR = createDarkEspressoWoodPBR()
    const marquetryPBR = createMarquetryWoodPBR()
    const brassPBR = createBrushedBrassPBR()
    const floorPBR = createPolishedHardwoodFloorPBR()
    const friezePBR = createCarvedFriezePanelPBR()
    const upholsteryPBR = createCreamUpholsteryPBR()
    const slatePBR = createDarkSlateStonePBR()

    const aubussonRugTex = createAubussonRugTexture()
    const floralPillowTex = createFloralPillowTexture()
    const balusterPanelTex = createWoodBalusterPanelTexture()
    balusterPanelTex.repeat.set(1, 1)
    const moonWindowTex = createChineseMoonWindowTexture()
    const calligraphyScrollTex = createChineseScrollTexture('calligraphy')
    const landscapeScrollTex = createChineseScrollTexture('landscape')
    const glassDomeSkyTex = createGlassDomeSkyTexture()
    const dustTex = createDustParticleTexture()
    const fireplaceFlameMat = createFireplaceFlameMaterial()

    const floorReflector = new Reflector(new THREE.PlaneGeometry(50, 56), {
      clipBias: 0.003,
      textureWidth: Math.min(1024, Math.floor(width * 0.65)),
      textureHeight: Math.min(1024, Math.floor(height * 0.65)),
      color: 0xa67449,
    })
    floorReflector.rotation.x = -Math.PI / 2
    floorReflector.position.set(0, -0.004, -1.0)
    floorReflector.visible = activeQuality.reflector
    scene.add(floorReflector)

    const polishedFloorMat = new THREE.MeshPhysicalMaterial({
      map: floorPBR.map,
      bumpMap: floorPBR.bumpMap,
      bumpScale: 0.012,
      roughnessMap: floorPBR.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      clearcoat: 0.65,
      clearcoatRoughness: 0.18,
      transparent: activeQuality.reflector,
      opacity: activeQuality.reflector ? 0.78 : 1.0,
    })

    const walnutMat = new THREE.MeshStandardMaterial({
      map: walnutPBR.map,
      bumpMap: walnutPBR.bumpMap,
      bumpScale: 0.016,
      roughnessMap: walnutPBR.roughnessMap,
      roughness: 1.0,
      metalness: 0.05,
    })

    const darkBackMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#241208',
        roughness: 0.85,
        metalness: 0.02,
      }),
    )

    const espressoMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: espressoPBR.map,
        bumpMap: espressoPBR.bumpMap,
        bumpScale: 0.014,
        roughnessMap: espressoPBR.roughnessMap,
        roughness: 1.0,
        metalness: 0.06,
      }),
    )

    const marquetryMat = new THREE.MeshStandardMaterial({
      map: marquetryPBR.map,
      bumpMap: marquetryPBR.bumpMap,
      bumpScale: 0.012,
      roughnessMap: marquetryPBR.roughnessMap,
      roughness: 1.0,
      metalness: 0.08,
    })

    const brassMat = new THREE.MeshStandardMaterial({
      map: brassPBR.map,
      bumpMap: brassPBR.bumpMap,
      bumpScale: 0.008,
      roughnessMap: brassPBR.roughnessMap,
      roughness: 1.0,
      metalness: 0.84,
      envMapIntensity: 1.25,
    })

    const ironBronzeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#3e2d1e',
        roughness: 0.38,
        metalness: 0.78,
      }),
    )

    const carvedFriezeMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: friezePBR.map,
        bumpMap: friezePBR.bumpMap,
        bumpScale: 0.024,
        roughnessMap: friezePBR.roughnessMap,
        roughness: 1.0,
        metalness: 0.04,
      }),
    )

    const woodBalusterMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: balusterPanelTex,
        transparent: true,
        alphaTest: 0.35,
        side: THREE.DoubleSide,
        roughness: 0.45,
        metalness: 0.06,
      }),
    )

    const aubussonRugMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: aubussonRugTex,
        transparent: true,
        alphaTest: 0.12,
        roughness: 0.92,
        metalness: 0.01,
      }),
    )

    const creamUpholsteryMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: upholsteryPBR.map,
        bumpMap: upholsteryPBR.bumpMap,
        bumpScale: 0.012,
        roughnessMap: upholsteryPBR.roughnessMap,
        roughness: 1.0,
        metalness: 0.02,
      }),
    )

    const floralPillowMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: floralPillowTex,
        roughness: 0.85,
        metalness: 0.02,
      }),
    )

    const darkSlateMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: slatePBR.map,
        bumpMap: slatePBR.bumpMap,
        bumpScale: 0.012,
        roughnessMap: slatePBR.roughnessMap,
        roughness: 1.0,
        metalness: 0.08,
      }),
    )

    const moonWindowMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: moonWindowTex,
        emissive: '#e9f6df',
        emissiveMap: moonWindowTex,
        emissiveIntensity: 0.72,
        roughness: 0.35,
        metalness: 0.02,
      }),
    )

    const calligraphyScrollMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: calligraphyScrollTex,
        roughness: 0.78,
        metalness: 0.02,
      }),
    )

    const landscapeScrollMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: landscapeScrollTex,
        roughness: 0.78,
        metalness: 0.02,
      }),
    )

    const glassDomeMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: glassDomeSkyTex,
        emissive: '#e2eef8',
        emissiveMap: glassDomeSkyTex,
        emissiveIntensity: 0.7,
        roughness: 0.18,
        metalness: 0.06,
        side: THREE.DoubleSide,
      }),
    )

    const warmBulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fff4d4',
        emissive: '#ffd280',
        emissiveIntensity: 2.0,
        roughness: 0.2,
      }),
    )

    const lampShadeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f8ebd0',
        emissive: '#ffe4ad',
        emissiveIntensity: 1.15,
        roughness: 0.7,
        side: THREE.DoubleSide,
      }),
    )

    const darkLeatherMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#251710',
        roughness: 0.45,
        metalness: 0.08,
      }),
    )

    const crystalMat = new THREE.MeshPhysicalMaterial({
      color: '#d8efff',
      roughness: 0.08,
      metalness: 0.1,
      transmission: 0.62,
      ior: 1.5,
    })

    // --- Universal Pickable/Destructible Scene Objects, Destructible Architecture & Debris ---
    type MaterialKind = 'wood' | 'glass' | 'metal' | 'fabric' | 'stone'

    interface SceneObjectEntry {
      id: string
      titleZh: string
      titleEn: string
      colorHex: string
      weight: 'light' | 'medium' | 'heavy'
      material: MaterialKind
      debrisColors: string[]
      stationId?: string
      group: THREE.Group
      hitMesh: THREE.Mesh
      origPos: THREE.Vector3
      origQuat: THREE.Quaternion
      origScale: THREE.Vector3
      localCenter: THREE.Vector3
      localMinY: number
      handScale: number
      radius: number
      hp: number
      maxHp: number
      state: 'idle' | 'held' | 'thrown' | 'settled' | 'destroyed'
      vel: THREE.Vector3
      angVel: THREE.Vector3
      hitCooldown: number
      shakeTimer: number
      popScaleProgress: number
      linkedLight?: THREE.Light
      origLightIntensity?: number
    }

    interface DestructibleArchEntry {
      id: string
      nameZh: string
      nameEn: string
      material: MaterialKind
      debrisColors: string[]
      objects: THREE.Object3D[]
      hitMeshes: THREE.Mesh[]
      hp: number
      maxHp: number
      destroyed: boolean
      shakeTimer: number
      origPositions: THREE.Vector3[]
      linkedLight?: THREE.Light
      origLightIntensity?: number
    }

    interface DebrisChunk {
      mesh: THREE.Mesh
      mat: THREE.MeshStandardMaterial
      vel: THREE.Vector3
      angVel: THREE.Vector3
      settled: boolean
    }

    const sharedInteractHitMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }))
    const sceneObjects: SceneObjectEntry[] = []
    const sceneObjectHitMeshes: THREE.Mesh[] = []
    const destructibleArch: DestructibleArchEntry[] = []
    const archHitMeshes: THREE.Mesh[] = []
    const instancedBackups: Array<{ mesh: THREE.InstancedMesh; origMatrices: Float32Array }> = []
    const brokenRowKeys = new Set<string>()
    const brokenLanternIndices = new Set<number>()
    const debrisChunks: DebrisChunk[] = []
    const crackDecals: THREE.Mesh[] = []
    const chaosSet = new Set<string>()

    const bumpChaos = (key: string) => {
      if (!chaosSet.has(key)) {
        chaosSet.add(key)
        useSpatialStore.getState().setChaosCount(chaosSet.size)
      }
    }

    const crackCanvas = document.createElement('canvas')
    crackCanvas.width = 256
    crackCanvas.height = 256
    const cCtx = crackCanvas.getContext('2d')
    if (cCtx) {
      cCtx.clearRect(0, 0, 256, 256)
      cCtx.strokeStyle = 'rgba(24, 14, 10, 0.85)'
      cCtx.lineCap = 'round'
      for (let i = 0; i < 11; i++) {
        const ang = (i / 11) * Math.PI * 2 + ((i % 3) - 1) * 0.14
        let cx = 128
        let cy = 128
        cCtx.beginPath()
        cCtx.moveTo(cx, cy)
        cCtx.lineWidth = 4 - (i % 2)
        for (let seg = 1; seg <= 4; seg++) {
          const r = seg * 25
          const jitter = Math.sin(i * 3.1 + seg * 2.7) * 14
          cx = 128 + Math.cos(ang) * r + Math.sin(ang) * jitter
          cy = 128 + Math.sin(ang) * r - Math.cos(ang) * jitter
          cCtx.lineTo(cx, cy)
        }
        cCtx.stroke()
      }
      cCtx.fillStyle = 'rgba(18, 10, 6, 0.55)'
      cCtx.beginPath()
      cCtx.arc(128, 128, 12, 0, Math.PI * 2)
      cCtx.fill()
    }
    const crackDecalTex = new THREE.CanvasTexture(crackCanvas)
    crackDecalTex.colorSpace = THREE.SRGBColorSpace
    disposables.push(crackDecalTex)
    const crackDecalMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: crackDecalTex,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    )
    const crackDecalGeo = trackGeo(new THREE.PlaneGeometry(0.75, 0.75))

    const woodChunkGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.08, 0.24))
    const glassShardGeo = trackGeo(new THREE.TetrahedronGeometry(0.12, 0))
    const stoneChunkGeo = trackGeo(new THREE.DodecahedronGeometry(0.14, 0))
    const metalChunkGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.1, 0.15))

    const playMaterialBreakSound = (mat: MaterialKind) => {
      if (mat === 'glass') playGlassShatterSound()
      else if (mat === 'stone') playStoneBreakSound()
      else if (mat === 'metal') playHeavySmashSound()
      else playWoodBreakSound()
    }

    const spawnDebris = (
      pos: THREE.Vector3,
      material: MaterialKind,
      colors: string[],
      count = 14,
    ) => {
      const geo =
        material === 'glass'
          ? glassShardGeo
          : material === 'stone'
          ? stoneChunkGeo
          : material === 'metal'
          ? metalChunkGeo
          : woodChunkGeo
      for (let i = 0; i < count; i++) {
        while (debrisChunks.length >= 140) {
          const oldest = debrisChunks.shift()
          if (oldest) {
            scene.remove(oldest.mesh)
            oldest.mat.dispose()
          }
        }
        const c = colors[i % colors.length] ?? '#7a4b2a'
        const mat = new THREE.MeshStandardMaterial({
          color: c,
          roughness: material === 'glass' ? 0.15 : material === 'metal' ? 0.35 : 0.78,
          metalness: material === 'metal' ? 0.72 : 0.06,
          transparent: material === 'glass',
          opacity: material === 'glass' ? 0.8 : 1,
        })
        const mesh = new THREE.Mesh(geo, mat)
        mesh.position.copy(pos)
        const s = 0.55 + Math.random() * 0.9
        mesh.scale.set(s, s, s)
        mesh.castShadow = true
        const ang = Math.random() * Math.PI * 2
        const spd = 2.2 + Math.random() * 5.2
        const vel = new THREE.Vector3(
          Math.cos(ang) * spd,
          2.0 + Math.random() * 4.5,
          Math.sin(ang) * spd,
        )
        const angVel = new THREE.Vector3(
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
        )
        scene.add(mesh)
        debrisChunks.push({ mesh, mat, vel, angVel, settled: false })
      }
    }

    const spawnCrackDecal = (point: THREE.Vector3, normal?: THREE.Vector3) => {
      while (crackDecals.length >= 60) {
        const oldest = crackDecals.shift()
        if (oldest) scene.remove(oldest)
      }
      const decal = new THREE.Mesh(crackDecalGeo, crackDecalMat)
      const n = normal ? normal.clone().normalize() : new THREE.Vector3(0, 1, 0)
      decal.position.copy(point).addScaledVector(n, 0.014)
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n)
      decal.quaternion.copy(q)
      decal.rotateZ(Math.random() * Math.PI * 2)
      const sc = 0.7 + Math.random() * 0.7
      decal.scale.setScalar(sc)
      scene.add(decal)
      crackDecals.push(decal)
    }

    const registerSceneObject = (
      group: THREE.Group,
      opts: {
        id: string
        titleZh: string
        titleEn: string
        colorHex: string
        weight: 'light' | 'medium' | 'heavy'
        material: MaterialKind
        debrisColors?: string[]
        stationId?: string
        hp?: number
        linkedLight?: THREE.Light
      },
    ): SceneObjectEntry => {
      const savedPos = group.position.clone()
      const savedQuat = group.quaternion.clone()
      const savedScale = group.scale.clone()
      group.position.set(0, 0, 0)
      group.quaternion.identity()
      group.scale.set(1, 1, 1)
      group.updateMatrixWorld(true)
      const localBox = new THREE.Box3().setFromObject(group)
      group.position.copy(savedPos)
      group.quaternion.copy(savedQuat)
      group.scale.copy(savedScale)
      group.updateMatrixWorld(true)

      const size = new THREE.Vector3()
      const localCenter = new THREE.Vector3()
      localBox.getSize(size)
      localBox.getCenter(localCenter)
      const maxDim = Math.max(size.x, size.y, size.z, 0.2)
      const handScale = Math.min(1.0, 0.44 / maxDim)
      const radius = Math.max(0.28, Math.min(1.2, Math.max(size.x, size.z) * 0.48))

      const hitMesh = new THREE.Mesh(
        trackGeo(
          new THREE.BoxGeometry(
            Math.max(0.28, size.x),
            Math.max(0.28, size.y),
            Math.max(0.28, size.z),
          ),
        ),
        sharedInteractHitMat,
      )
      hitMesh.position.copy(localCenter)
      group.add(hitMesh)

      const maxHp =
        opts.hp ?? (opts.weight === 'light' ? 2 : opts.weight === 'medium' ? 3 : 4)
      const entry: SceneObjectEntry = {
        id: opts.id,
        titleZh: opts.titleZh,
        titleEn: opts.titleEn,
        colorHex: opts.colorHex,
        weight: opts.weight,
        material: opts.material,
        debrisColors:
          opts.debrisColors ??
          (opts.material === 'glass'
            ? ['#d8f0f2', '#93c5fd', '#ffffff']
            : opts.material === 'metal'
            ? ['#c59b48', '#fbbf24', '#4a3728']
            : opts.material === 'fabric'
            ? ['#f5ebd8', '#d6336c', '#6b252b']
            : opts.material === 'stone'
            ? ['#475569', '#334155', '#94a3b8']
            : ['#6b3f1c', '#4a2a12', '#c59b48']),
        stationId: opts.stationId,
        group,
        hitMesh,
        origPos: savedPos,
        origQuat: savedQuat,
        origScale: savedScale,
        localCenter,
        localMinY: Number.isFinite(localBox.min.y) ? localBox.min.y : 0,
        handScale,
        radius,
        hp: maxHp,
        maxHp,
        state: 'idle',
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        hitCooldown: 0,
        shakeTimer: 0,
        popScaleProgress: 1,
        linkedLight: opts.linkedLight,
        origLightIntensity: opts.linkedLight?.intensity,
      }
      hitMesh.userData = { kind: 'scene_object', entry }
      sceneObjects.push(entry)
      sceneObjectHitMeshes.push(hitMesh)
      return entry
    }

    const registerDestructibleArch = (
      objects: THREE.Object3D[],
      opts: {
        id: string
        nameZh: string
        nameEn: string
        material: MaterialKind
        debrisColors?: string[]
        hp?: number
        linkedLight?: THREE.Light
      },
    ): DestructibleArchEntry => {
      const hitMeshes: THREE.Mesh[] = []
      const origPositions = objects.map((o) => o.position.clone())
      const maxHp = opts.hp ?? (opts.material === 'glass' ? 2 : 4)
      const entry: DestructibleArchEntry = {
        id: opts.id,
        nameZh: opts.nameZh,
        nameEn: opts.nameEn,
        material: opts.material,
        debrisColors:
          opts.debrisColors ??
          (opts.material === 'glass'
            ? ['#bae6fd', '#e0f2fe', '#c59b48']
            : opts.material === 'stone'
            ? ['#475569', '#334155', '#f97316']
            : ['#5c3419', '#3b1f0e', '#c59b48']),
        objects,
        hitMeshes,
        hp: maxHp,
        maxHp,
        destroyed: false,
        shakeTimer: 0,
        origPositions,
        linkedLight: opts.linkedLight,
        origLightIntensity: opts.linkedLight?.intensity,
      }
      for (const obj of objects) {
        obj.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const m = child as THREE.Mesh
            m.userData.archEntry = entry
            hitMeshes.push(m)
            archHitMeshes.push(m)
          }
        })
      }
      destructibleArch.push(entry)
      return entry
    }

    // 1. Polished Wide-Plank Chestnut Hardwood Floor (spanning atrium, both wings & south entrance vestibule)
    const floorGeo = new THREE.PlaneGeometry(50, 56)
    const floor = new THREE.Mesh(floorGeo, polishedFloorMat)
    floor.rotation.x = -Math.PI / 2
    floor.position.set(0, 0, -1.0)
    floor.receiveShadow = true
    scene.add(floor)

    // 2. Victorian Rectangular Hipped Barrel-Dome Glass Vault (flush on all 4 walls & corners at y = 15.4 .. 21.0)
    const VAULT_RX = 9.6
    const VAULT_Z_REAR = -24.0
    const VAULT_Z_FRONT = 14.8
    const VAULT_Z_HIP_REAR = VAULT_Z_REAR + VAULT_RX // -14.4
    const VAULT_Z_HIP_FRONT = VAULT_Z_FRONT - VAULT_RX // +5.2
    const VAULT_Y_BASE = 15.4
    const VAULT_H = 5.6

    function buildHippedGlassVaultGeometry(): THREE.BufferGeometry {
      const positions: number[] = []
      const uvs: number[] = []
      const indices: number[] = []

      const pushQuadGrid = (
        rows: number,
        cols: number,
        evalPoint: (u: number, phi: number) => [number, number, number],
      ) => {
        const baseVertex = positions.length / 3
        for (let r = 0; r <= rows; r++) {
          const v = r / rows
          const phi = v * (Math.PI / 2)
          const uvY = Math.sin(phi)
          for (let c = 0; c <= cols; c++) {
            const u = c / cols
            const [x, y, z] = evalPoint(u, phi)
            positions.push(x, y, z)
            uvs.push(u, uvY)
          }
        }
        const stride = cols + 1
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const a = baseVertex + r * stride + c
            const b = a + 1
            const d = a + stride
            const e = d + 1
            indices.push(a, b, e, a, e, d)
          }
        }
      }

      const N = 18
      // Left facet (x <= 0, inward normal faces +X/-Y)
      pushQuadGrid(N, 16, (u, phi) => {
        const cosP = Math.cos(phi)
        const sinP = Math.sin(phi)
        const z0 = VAULT_Z_HIP_REAR - VAULT_RX * cosP
        const z1 = VAULT_Z_HIP_FRONT + VAULT_RX * cosP
        return [-VAULT_RX * cosP, VAULT_Y_BASE + VAULT_H * sinP, z0 + (z1 - z0) * u]
      })
      // Right facet (x >= 0, inward normal faces -X/-Y)
      pushQuadGrid(N, 16, (u, phi) => {
        const cosP = Math.cos(phi)
        const sinP = Math.sin(phi)
        const z0 = VAULT_Z_HIP_FRONT + VAULT_RX * cosP
        const z1 = VAULT_Z_HIP_REAR - VAULT_RX * cosP
        return [VAULT_RX * cosP, VAULT_Y_BASE + VAULT_H * sinP, z0 + (z1 - z0) * u]
      })
      // Rear facet (z <= VAULT_Z_HIP_REAR, inward normal faces +Z/-Y)
      pushQuadGrid(N, 12, (u, phi) => {
        const cosP = Math.cos(phi)
        const sinP = Math.sin(phi)
        const xSpan = VAULT_RX * cosP
        return [-xSpan + 2 * xSpan * u, VAULT_Y_BASE + VAULT_H * sinP, VAULT_Z_HIP_REAR - xSpan]
      })
      // Front facet (z >= VAULT_Z_HIP_FRONT, inward normal faces -Z/-Y)
      pushQuadGrid(N, 12, (u, phi) => {
        const cosP = Math.cos(phi)
        const sinP = Math.sin(phi)
        const xSpan = VAULT_RX * cosP
        return [xSpan - 2 * xSpan * u, VAULT_Y_BASE + VAULT_H * sinP, VAULT_Z_HIP_FRONT + xSpan]
      })

      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
      geo.setIndex(indices)
      geo.computeVertexNormals()
      return geo
    }

    const vaultGroup = new THREE.Group()
    const vaultShell = new THREE.Mesh(trackGeo(buildHippedGlassVaultGeometry()), glassDomeMat)
    vaultGroup.add(vaultShell)
    const vaultRibMeshes: THREE.Object3D[] = []

    // 4 corner hip arch ribs from rectangular corners to ridge apexes
    for (const sx of [-1, 1]) {
      for (const [zHip, zDir] of [
        [VAULT_Z_HIP_REAR, -1],
        [VAULT_Z_HIP_FRONT, 1],
      ] as const) {
        const hipPts: THREE.Vector3[] = []
        for (let i = 0; i <= 24; i++) {
          const phi = (i / 24) * (Math.PI / 2)
          const cosP = Math.cos(phi)
          const sinP = Math.sin(phi)
          hipPts.push(
            new THREE.Vector3(
              sx * VAULT_RX * cosP,
              VAULT_Y_BASE + VAULT_H * sinP,
              zHip + zDir * VAULT_RX * cosP,
            ),
          )
        }
        const hipCurve = new THREE.CatmullRomCurve3(hipPts)
        const hipRib = new THREE.Mesh(
          trackGeo(new THREE.TubeGeometry(hipCurve, 28, 0.16, 8, false)),
          espressoMat,
        )
        vaultGroup.add(hipRib)
        vaultRibMeshes.push(hipRib)
      }
    }

    // Central ridge beam + carved mahogany & brass apex bosses
    const ridgeBeam = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.32, 0.34, 19.9)),
      espressoMat,
    )
    ridgeBeam.position.set(0, VAULT_Y_BASE + VAULT_H - 0.02, -4.6)
    vaultGroup.add(ridgeBeam)
    vaultRibMeshes.push(ridgeBeam)

    const apexBossGeo = trackGeo(new THREE.SphereGeometry(0.28, 16, 12))
    const apexRingGeo = trackGeo(new THREE.CylinderGeometry(0.36, 0.36, 0.12, 16))
    for (const zApex of [VAULT_Z_HIP_REAR, VAULT_Z_HIP_FRONT]) {
      const boss = new THREE.Mesh(apexBossGeo, espressoMat)
      boss.position.set(0, VAULT_Y_BASE + VAULT_H - 0.02, zApex)
      const collar = new THREE.Mesh(apexRingGeo, brassMat)
      collar.position.set(0, VAULT_Y_BASE + VAULT_H - 0.14, zApex)
      vaultGroup.add(boss, collar)
      vaultRibMeshes.push(boss, collar)
    }

    // 6 transverse barrel arch ribs along the central vault span
    for (const zRib of [VAULT_Z_HIP_REAR, -11.2, -7.0, -2.8, 1.4, VAULT_Z_HIP_FRONT]) {
      const archPts: THREE.Vector3[] = []
      for (let i = 0; i <= 28; i++) {
        const theta = (i / 28) * Math.PI
        archPts.push(
          new THREE.Vector3(
            -VAULT_RX * Math.cos(theta),
            VAULT_Y_BASE + VAULT_H * Math.sin(theta),
            zRib,
          ),
        )
      }
      const archCurve = new THREE.CatmullRomCurve3(archPts)
      const archRib = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(archCurve, 32, 0.13, 8, false)),
        espressoMat,
      )
      vaultGroup.add(archRib)
      vaultRibMeshes.push(archRib)
    }

    // Rear & front hip-end jack-ribs (center spine + ±4.8m flanking jack-ribs meeting diagonal hips)
    for (const [zHip, zDir] of [
      [VAULT_Z_HIP_REAR, -1],
      [VAULT_Z_HIP_FRONT, 1],
    ] as const) {
      for (const xJack of [0, -4.8, 4.8]) {
        const cosMax = Math.abs(xJack) / VAULT_RX
        const phiEnd = Math.acos(cosMax)
        const jackPts: THREE.Vector3[] = []
        for (let i = 0; i <= 18; i++) {
          const phi = (i / 18) * phiEnd
          jackPts.push(
            new THREE.Vector3(
              xJack,
              VAULT_Y_BASE + VAULT_H * Math.sin(phi),
              zHip + zDir * VAULT_RX * Math.cos(phi),
            ),
          )
        }
        const jackCurve = new THREE.CatmullRomCurve3(jackPts)
        const jackRib = new THREE.Mesh(
          trackGeo(new THREE.TubeGeometry(jackCurve, 20, 0.12, 8, false)),
          espressoMat,
        )
        vaultGroup.add(jackRib)
        vaultRibMeshes.push(jackRib)
      }
    }

    // 3 concentric rectangular purlin rings hugging the 4 vault facets
    for (const phi of [0.35, 0.72, 1.10]) {
      const rx = VAULT_RX * Math.cos(phi)
      const py = VAULT_Y_BASE + VAULT_H * Math.sin(phi)
      const zMin = VAULT_Z_HIP_REAR - rx
      const zMax = VAULT_Z_HIP_FRONT + rx
      const zSpan = zMax - zMin
      const zMid = (zMin + zMax) * 0.5

      const sidePurlinGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.18, zSpan + 0.18))
      const endPurlinGeo = trackGeo(new THREE.BoxGeometry(rx * 2 + 0.18, 0.18, 0.18))
      for (const sx of [-1, 1]) {
        const sidePurlin = new THREE.Mesh(sidePurlinGeo, espressoMat)
        sidePurlin.position.set(sx * rx, py, zMid)
        vaultGroup.add(sidePurlin)
        vaultRibMeshes.push(sidePurlin)
      }
      for (const zEnd of [zMin, zMax]) {
        const endPurlin = new THREE.Mesh(endPurlinGeo, espressoMat)
        endPurlin.position.set(0, py, zEnd)
        vaultGroup.add(endPurlin)
        vaultRibMeshes.push(endPurlin)
      }
    }
    scene.add(vaultGroup)
    registerDestructibleArch([vaultShell], {
      id: 'arch_glass_dome',
      nameZh: '天頂玻璃穹頂',
      nameEn: 'Skylight Glass Dome',
      material: 'glass',
      hp: 3,
      linkedLight: sunLight,
    })
    registerDestructibleArch(vaultRibMeshes, {
      id: 'arch_vault_ribs',
      nameZh: '穹頂木質拱肋結構',
      nameEn: 'Vault Timber Ribs',
      material: 'wood',
      hp: 5,
    })

    // Clerestory wall band (y = 12.75..15.55) & continuous y = 15.4 load-bearing perimeter cornice frame
    const clerestoryGeo = trackGeo(new THREE.BoxGeometry(0.45, 2.8, 39.4))
    const sideCorniceGeo = trackGeo(new THREE.BoxGeometry(0.55, 0.36, 39.4))
    for (const side of [-1, 1]) {
      const clerestory = new THREE.Mesh(clerestoryGeo, walnutMat)
      clerestory.position.set(side * 9.8, 14.15, -4.6)
      const sideCornice = new THREE.Mesh(sideCorniceGeo, espressoMat)
      sideCornice.position.set(side * 9.55, VAULT_Y_BASE, -4.6)
      scene.add(clerestory, sideCornice)
      registerDestructibleArch([clerestory, sideCornice], {
        id: `arch_clerestory_${side}`,
        nameZh: side === -1 ? '左側高窗牆帶' : '右側高窗牆帶',
        nameEn: side === -1 ? 'Left Clerestory Wall' : 'Right Clerestory Wall',
        material: 'wood',
        hp: 4,
      })
    }

    const endCorniceGeo = trackGeo(new THREE.BoxGeometry(19.6, 0.36, 0.55))
    for (const zCornice of [-23.95, 14.75]) {
      const endCornice = new THREE.Mesh(endCorniceGeo, espressoMat)
      endCornice.position.set(0, VAULT_Y_BASE, zCornice)
      scene.add(endCornice)
      registerDestructibleArch([endCornice], {
        id: `arch_end_cornice_${zCornice}`,
        nameZh: '頂部簷口橫樑',
        nameEn: 'Perimeter Cornice Beam',
        material: 'wood',
        hp: 4,
      })
    }

    // South Wall Grand Entrance Archway Portal (z = 15.05) + Transition Vestibule (z = 14.8..22.6) + Grand Double Doors
    const frontSidePierGeo = trackGeo(new THREE.BoxGeometry(5.8, 15.5, 0.5))
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(frontSidePierGeo, espressoMat)
      pier.position.set(side * 7.3, 7.75, 15.05)
      pier.receiveShadow = true
      scene.add(pier)
      registerDestructibleArch([pier], {
        id: `arch_south_pier_${side}`,
        nameZh: side === -1 ? '南側左牆柱' : '南側右牆柱',
        nameEn: side === -1 ? 'South Left Wall Pier' : 'South Right Wall Pier',
        material: 'wood',
        hp: 5,
      })
    }
    const portalSpandrel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.8, 7.9, 0.5)), espressoMat)
    portalSpandrel.position.set(0, 11.55, 15.05)
    scene.add(portalSpandrel)
    registerDestructibleArch([portalSpandrel], {
      id: 'arch_portal_spandrel',
      nameZh: '南門拱頂上牆',
      nameEn: 'South Portal Spandrel',
      material: 'wood',
      hp: 5,
    })

    // Sculpted Portal Surround (x in [-4.4, +4.4], y in [0, 7.6])
    const portalPillarGeo = trackGeo(new THREE.BoxGeometry(0.46, 7.8, 0.68))
    const portalPlinthGeo = trackGeo(new THREE.BoxGeometry(0.62, 0.42, 0.78))
    for (const side of [-1, 1]) {
      const pPillar = new THREE.Mesh(portalPillarGeo, walnutMat)
      pPillar.position.set(side * 4.48, 3.9, 15.02)
      pPillar.castShadow = true
      pPillar.receiveShadow = true
      const pPlinth = new THREE.Mesh(portalPlinthGeo, espressoMat)
      pPlinth.position.set(side * 4.48, 0.21, 15.02)
      scene.add(pPillar, pPlinth)
      registerDestructibleArch([pPillar, pPlinth], {
        id: `arch_portal_pillar_${side}`,
        nameZh: side === -1 ? '入口左門柱' : '入口右門柱',
        nameEn: side === -1 ? 'Left Portal Pillar' : 'Right Portal Pillar',
        material: 'wood',
        hp: 4,
      })

      // Clean carved walnut wainscot paneling & brass sconce on inner south flanking walls
      const southWainscot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 3.2, 0.12)), walnutMat)
      southWainscot.position.set(side * 7.0, 1.6, 14.74)
      const southWainscotTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.35, 2.5, 0.08)), espressoMat)
      southWainscotTrim.position.set(side * 7.0, 1.6, 14.66)
      const sPlate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.24, 0.04)), brassMat)
      sPlate.position.set(side * 7.0, 2.25, 14.6)
      const sBulb = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.045, 0.07, 0.14, 10)), lampShadeMat)
      sBulb.position.set(side * 7.0, 2.34, 14.48)
      scene.add(southWainscot, southWainscotTrim, sPlate, sBulb)
      registerDestructibleArch([southWainscot, southWainscotTrim, sPlate, sBulb], {
        id: `arch_south_wainscot_${side}`,
        nameZh: '南牆護牆板與壁燈',
        nameEn: 'South Wainscot & Sconce',
        material: 'wood',
        hp: 3,
      })
    }

    const portalLintel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.9, 0.54, 0.74)), espressoMat)
    portalLintel.position.set(0, 7.78, 15.02)
    const portalBrassTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.96, 0.08, 0.78)), brassMat)
    portalBrassTrim.position.set(0, 7.51, 15.02)
    scene.add(portalLintel, portalBrassTrim)
    registerDestructibleArch([portalLintel, portalBrassTrim], {
      id: 'arch_portal_lintel',
      nameZh: '入口門楣橫樑',
      nameEn: 'Entrance Portal Lintel',
      material: 'wood',
      hp: 4,
    })

    // Sealed front/rear corner wainscot panels leaving z in [-21.0, +11.4] open into bookstack wings
    const frontSideSealGeo = trackGeo(new THREE.BoxGeometry(0.5, 12.9, 3.6))
    const rearSideSealGeo = trackGeo(new THREE.BoxGeometry(0.5, 12.9, 3.2))
    for (const side of [-1, 1]) {
      const frontSeal = new THREE.Mesh(frontSideSealGeo, walnutMat)
      frontSeal.position.set(side * 9.6, 6.45, 13.15)
      frontSeal.receiveShadow = true
      const rearSeal = new THREE.Mesh(rearSideSealGeo, walnutMat)
      rearSeal.position.set(side * 9.6, 6.45, -22.55)
      rearSeal.receiveShadow = true
      scene.add(frontSeal, rearSeal)
      registerDestructibleArch([frontSeal], {
        id: `arch_front_seal_${side}`,
        nameZh: '前側護牆壁板',
        nameEn: 'Front Wing Corner Wall',
        material: 'wood',
        hp: 4,
      })
      registerDestructibleArch([rearSeal], {
        id: `arch_rear_seal_${side}`,
        nameZh: '後側護牆壁板',
        nameEn: 'Rear Wing Corner Wall',
        material: 'wood',
        hp: 4,
      })
    }

    // Entrance Transition Vestibule (x in [-5.6, +5.6], z in [14.8, 22.6], y in [0, 8.0])
    const vestibuleWallGeo = trackGeo(new THREE.BoxGeometry(0.5, 8.2, 8.0))
    const vestibuleBeamGeo = trackGeo(new THREE.BoxGeometry(11.4, 0.28, 0.36))
    const vestibulePilasterGeo = trackGeo(new THREE.BoxGeometry(0.28, 7.8, 0.34))
    for (const side of [-1, 1]) {
      const vWall = new THREE.Mesh(vestibuleWallGeo, walnutMat)
      vWall.position.set(side * 5.85, 4.1, 18.8)
      vWall.receiveShadow = true
      const vDado = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 1.3, 7.6)), espressoMat)
      vDado.position.set(side * 5.56, 0.65, 18.8)
      scene.add(vWall, vDado)
      registerDestructibleArch([vWall, vDado], {
        id: `arch_vestibule_wall_${side}`,
        nameZh: side === -1 ? '門廳左側牆面' : '門廳右側牆面',
        nameEn: side === -1 ? 'Vestibule Left Wall' : 'Vestibule Right Wall',
        material: 'wood',
        hp: 4,
      })

      for (const pz of [16.8, 20.6]) {
        const vPil = new THREE.Mesh(vestibulePilasterGeo, espressoMat)
        vPil.position.set(side * 5.54, 3.9, pz)
        scene.add(vPil)
        registerDestructibleArch([vPil], {
          id: `arch_vestibule_pilaster_${side}_${pz}`,
          nameZh: '門廳壁柱',
          nameEn: 'Vestibule Pilaster',
          material: 'wood',
          hp: 3,
        })
      }

      // Flanking walnut console tables inside the vestibule (pickable & destructible!)
      const consoleGroup = new THREE.Group()
      consoleGroup.position.set(side * 5.05, 0, 18.7)
      const consoleTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.7, 0.06, 1.8)), walnutMat)
      consoleTop.position.set(0, 0.85, 0)
      const consoleBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.62, 0.82, 1.6)), espressoMat)
      consoleBody.position.set(0, 0.41, 0)
      consoleGroup.add(consoleTop, consoleBody)
      scene.add(consoleGroup)
      registerSceneObject(consoleGroup, {
        id: `obj_console_table_${side}`,
        titleZh: side === -1 ? '門廳左玄關桌' : '門廳右玄關桌',
        titleEn: side === -1 ? 'Left Vestibule Console Table' : 'Right Vestibule Console Table',
        colorHex: '#6b3f1c',
        weight: 'heavy',
        material: 'wood',
      })

      const consoleLampGroup = new THREE.Group()
      consoleLampGroup.position.set(side * 5.05, 0.88, 18.7)
      const cLampStem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.055, 0.36, 10)), brassMat)
      cLampStem.position.set(0, 0.18, 0)
      const cLampShade = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.18, 0.2, 14)), lampShadeMat)
      cLampShade.position.set(0, 0.42, 0)
      consoleLampGroup.add(cLampStem, cLampShade)
      scene.add(consoleLampGroup)
      registerSceneObject(consoleLampGroup, {
        id: `obj_console_lamp_${side}`,
        titleZh: side === -1 ? '門廳左玄關檯燈' : '門廳右玄關檯燈',
        titleEn: side === -1 ? 'Left Vestibule Table Lamp' : 'Right Vestibule Table Lamp',
        colorHex: '#f6d598',
        weight: 'light',
        material: 'glass',
      })
    }

    const vestibuleCeiling = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(12.2, 0.35, 8.2)), espressoMat)
    vestibuleCeiling.position.set(0, 8.05, 18.8)
    scene.add(vestibuleCeiling)
    const vestibuleBeams: THREE.Object3D[] = [vestibuleCeiling]
    for (const bz of [16.8, 18.8, 20.6]) {
      const beam = new THREE.Mesh(vestibuleBeamGeo, walnutMat)
      beam.position.set(0, 7.78, bz)
      scene.add(beam)
      vestibuleBeams.push(beam)
    }
    registerDestructibleArch(vestibuleBeams, {
      id: 'arch_vestibule_ceiling',
      nameZh: '門廳天花板與木樑',
      nameEn: 'Vestibule Ceiling & Beams',
      material: 'wood',
      hp: 4,
    })

    // Hanging Brass Vestibule Chandelier Lantern (pickable & destructible!)
    const foyerLight = new THREE.PointLight('#ffd699', 2.6, 20, 1.15)
    foyerLight.position.set(0, 5.8, 18.6)
    scene.add(foyerLight)

    const vestibuleChandelierGroup = new THREE.Group()
    vestibuleChandelierGroup.position.set(0, 6.56, 18.6)
    const vChain = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 1.3, 8)), brassMat)
    vChain.position.set(0, 0.66, 0)
    const vCap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.46, 0.18, 16)), espressoMat)
    vCap.position.set(0, 0, 0)
    const vLanternShade = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.34, 0.24, 0.5, 16)), lampShadeMat)
    vLanternShade.position.set(0, -0.32, 0)
    const vBottomFinial = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.16, 0.22, 12)), brassMat)
    vBottomFinial.rotation.x = Math.PI
    vBottomFinial.position.set(0, -0.66, 0)
    vestibuleChandelierGroup.add(vChain, vCap, vLanternShade, vBottomFinial)
    scene.add(vestibuleChandelierGroup)
    registerSceneObject(vestibuleChandelierGroup, {
      id: 'obj_vestibule_chandelier',
      titleZh: '門廳黃銅吊燈',
      titleEn: 'Vestibule Brass Chandelier',
      colorHex: '#f6d598',
      weight: 'medium',
      material: 'glass',
      linkedLight: foyerLight,
    })

    // Burgundy & Brass Entrance Runner Carpet guiding guests through the vestibule
    const runnerMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#5c1d24',
        roughness: 0.92,
        metalness: 0.02,
      }),
    )
    const runnerGroup = new THREE.Group()
    runnerGroup.position.set(0, 0.01, 18.5)
    const runnerRug = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.4, 0.018, 7.6)), runnerMat)
    runnerRug.receiveShadow = true
    runnerGroup.add(runnerRug)
    for (const side of [-1, 1]) {
      const rBorder = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 0.02, 7.6)), brassMat)
      rBorder.position.set(side * 1.62, 0.002, 0)
      runnerGroup.add(rBorder)
    }
    scene.add(runnerGroup)
    registerSceneObject(runnerGroup, {
      id: 'obj_entrance_runner',
      titleZh: '門廳紅金迎賓長地毯',
      titleEn: 'Entrance Runner Carpet',
      colorHex: '#5c1d24',
      weight: 'medium',
      material: 'fabric',
    })

    // Grand Double-Leaf Library Entrance Doors (z = 22.36) + Daylight Transom Fanlight
    const vestibuleEndWall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(12.2, 8.2, 0.6)), espressoMat)
    vestibuleEndWall.position.set(0, 4.1, 22.75)
    vestibuleEndWall.receiveShadow = true
    scene.add(vestibuleEndWall)
    registerDestructibleArch([vestibuleEndWall], {
      id: 'arch_vestibule_end_wall',
      nameZh: '大門外牆壁體',
      nameEn: 'South Entrance End Wall',
      material: 'wood',
      hp: 5,
    })

    const fanlightDaylightMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f4f8ff',
        emissive: '#dbeafe',
        emissiveIntensity: 0.85,
        roughness: 0.22,
        metalness: 0.02,
      }),
    )

    // Outer door architrave frame + transom mullion lintel
    const doorBrassMat = brassMat.clone()

    const doorCrown = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.2, 0.34, 0.42)), walnutMat)
    doorCrown.position.set(0, 4.92, 22.34)
    const doorCrownTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.3, 0.08, 0.46)), brassMat)
    doorCrownTrim.position.set(0, 4.74, 22.34)
    scene.add(doorCrown, doorCrownTrim)
    const doorArchFrameObjs: THREE.Object3D[] = [doorCrown, doorCrownTrim]
    const doorSidelightObjs: THREE.Object3D[] = []
    const doorLeavesObjs: THREE.Object3D[] = []

    for (const side of [-1, 1]) {
      const innerJamb = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 5.0, 0.36)), espressoMat)
      innerJamb.position.set(side * 2.18, 2.5, 22.34)
      const outerJamb = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 5.1, 0.4)), walnutMat)
      outerJamb.position.set(side * 3.0, 2.55, 22.34)
      scene.add(innerJamb, outerJamb)
      doorArchFrameObjs.push(innerJamb, outerJamb)

      // Flanking frosted glass sidelight windows
      const sidelight = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.54, 4.2)), fanlightDaylightMat)
      sidelight.position.set(side * 2.58, 2.55, 22.34)
      sidelight.rotation.y = Math.PI
      scene.add(sidelight)
      doorSidelightObjs.push(sidelight)
      for (const sy of [1.5, 2.55, 3.6]) {
        const sBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.58, 0.06, 0.06)), espressoMat)
        sBar.position.set(side * 2.58, sy, 22.31)
        scene.add(sBar)
        doorSidelightObjs.push(sBar)
      }

      // Tall Mahogany Door Leaf + Carved Panels + Brass Inlay & Handles
      const doorLeaf = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.04, 4.8, 0.16)), espressoMat)
      doorLeaf.position.set(side * 1.04, 2.4, 22.36)
      doorLeaf.castShadow = true
      scene.add(doorLeaf)
      doorLeavesObjs.push(doorLeaf)

      for (const py of [1.05, 2.45, 3.85]) {
        const dPanel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.48, 1.05, 0.06)), walnutMat)
        dPanel.position.set(side * 1.04, py, 22.27)
        const dBrass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.56, 1.13, 0.03)), brassMat)
        dBrass.position.set(side * 1.04, py, 22.28)
        scene.add(dBrass, dPanel)
        doorLeavesObjs.push(dBrass, dPanel)
      }

      const kickplate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.86, 0.36, 0.04)), brassMat)
      kickplate.position.set(side * 1.04, 0.22, 22.26)
      const handlePlate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, 0.68, 0.03)), doorBrassMat)
      handlePlate.position.set(side * 0.24, 1.75, 22.26)
      const handleBar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.56, 10)), doorBrassMat)
      handleBar.position.set(side * 0.24, 1.75, 22.19)
      scene.add(kickplate, handlePlate, handleBar)
      doorLeavesObjs.push(kickplate, handlePlate, handleBar)
    }

    // Center Brass Astragal Seam
    const centerAstragal = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 4.78, 0.2)), doorBrassMat)
    centerAstragal.position.set(0, 2.39, 22.32)
    scene.add(centerAstragal)
    doorLeavesObjs.push(centerAstragal)

    // Semi-Circular Daylight Fanlight Transom Window above the Double Doors
    const fanlightGlass = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(2.05, 36, 0, Math.PI)),
      fanlightDaylightMat,
    )
    fanlightGlass.position.set(0, 4.95, 22.36)
    fanlightGlass.rotation.y = Math.PI
    const fanlightRim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(2.08, 0.12, 12, 36, Math.PI)),
      espressoMat,
    )
    fanlightRim.position.set(0, 4.95, 22.3)
    scene.add(fanlightGlass, fanlightRim)
    const fanlightObjs: THREE.Object3D[] = [fanlightGlass, fanlightRim]

    const fanSpokeGeo = trackGeo(new THREE.BoxGeometry(0.06, 2.04, 0.06))
    for (const ang of [-0.95, -0.48, 0, 0.48, 0.95]) {
      const spoke = new THREE.Mesh(fanSpokeGeo, espressoMat)
      spoke.position.set(-Math.sin(ang) * 1.02, 4.95 + Math.cos(ang) * 1.02, 22.32)
      spoke.rotation.z = ang
      scene.add(spoke)
      fanlightObjs.push(spoke)
    }

    registerDestructibleArch(doorArchFrameObjs, {
      id: 'arch_door_frame',
      nameZh: '大門雕花門框',
      nameEn: 'Entrance Door Architrave',
      material: 'wood',
      hp: 4,
    })
    registerDestructibleArch(doorSidelightObjs, {
      id: 'arch_door_sidelights',
      nameZh: '大門兩側磨砂窗',
      nameEn: 'Door Frosted Sidelights',
      material: 'glass',
      hp: 2,
    })
    registerDestructibleArch(doorLeavesObjs, {
      id: 'arch_door_leaves',
      nameZh: '紅木雙開大門',
      nameEn: 'Grand Double Doors',
      material: 'wood',
      hp: 4,
    })
    registerDestructibleArch(fanlightObjs, {
      id: 'arch_door_fanlight',
      nameZh: '半圓採光氣窗',
      nameEn: 'Entrance Fanlight Glass',
      material: 'glass',
      hp: 2,
    })

    // 3. Three-Story Atrium Mezzanines, Deep Double-Sided Bookstack Wings (180 bays/wing) & Ladders
    const corniceGeo = trackGeo(new THREE.BoxGeometry(1.1, 0.26, 32.4))
    const friezeGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.52, 32.4))
    const goldTrimGeo = trackGeo(new THREE.BoxGeometry(1.14, 0.07, 32.4))

    // Full-height 3-story pilasters along atrium-wing colonnade (aligned to row ends, unobstructed aisles)
    const pilasterShaftGeo = trackGeo(new THREE.BoxGeometry(0.38, 12.4, 0.42))
    const pilasterBaseGeo = trackGeo(new THREE.BoxGeometry(0.52, 0.34, 0.52))
    const pilasterCapGeo = trackGeo(new THREE.BoxGeometry(0.54, 0.24, 0.54))
    const pinnacleBaseGeo = trackGeo(new THREE.BoxGeometry(0.4, 0.3, 0.4))
    const pinnacleSpireGeo = trackGeo(new THREE.ConeGeometry(0.11, 0.36, 4))

    // Expanded 2F (y = 4.20..4.30) & 3F (y = 8.50..8.60) Mezzanine Decks & Deep Wing Floors
    const balcony2FFloorGeo = trackGeo(new THREE.BoxGeometry(4.25, 0.2, 35.1))
    const balcony3FFloorGeo = trackGeo(new THREE.BoxGeometry(2.85, 0.2, 35.1))
    const balconyFaceTrimGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.24, 35.1))

    const wingSlabGeo = trackGeo(new THREE.BoxGeometry(14.3, 0.2, 32.5))
    const wingRoofGeo = trackGeo(new THREE.BoxGeometry(14.3, 0.24, 32.5))
    const wingOuterWallGeo = trackGeo(new THREE.BoxGeometry(0.5, 13.1, 33.0))
    const wingEndWallGeo = trackGeo(new THREE.BoxGeometry(14.6, 13.1, 0.5))

    // 0.95m Realistic Balustrade Heights (2F panel 4.78 / rail 5.25; 3F panel 9.08 / rail 9.55)
    // Scale UV X proportionally by panel physical width so spindle pitch (~0.60m) matches uniformly everywhere
    const createBalustradePanelGeo = (width: number, height = 0.86) => {
      const geo = trackGeo(new THREE.PlaneGeometry(width, height))
      const tileRepeats = Math.max(0.25, width / 2.4)
      const uvAttr = geo.attributes.uv
      for (let i = 0; i < uvAttr.count; i++) {
        uvAttr.setX(i, uvAttr.getX(i) * tileRepeats)
      }
      uvAttr.needsUpdate = true
      return geo
    }

    const rail2FBackGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.09, 14.8))
    const rail2FFrontGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.09, 15.2))
    const panel2FBackGeo = createBalustradePanelGeo(14.8)
    const panel2FFrontGeo = createBalustradePanelGeo(15.2)
    const frontEndTrim2FGeo = trackGeo(new THREE.BoxGeometry(4.25, 0.24, 0.14))
    const frontEndRail2FGeo = trackGeo(new THREE.BoxGeometry(4.2, 0.09, 0.1))
    const frontEndPanel2FGeo = createBalustradePanelGeo(4.2)

    const rail3FBackGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.09, 21.4))
    const rail3FFrontGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.09, 9.8))
    const panel3FBackGeo = createBalustradePanelGeo(21.4)
    const panel3FFrontGeo = createBalustradePanelGeo(9.8)
    const frontEndTrim3FGeo = trackGeo(new THREE.BoxGeometry(2.85, 0.24, 0.14))
    const frontEndRail3FGeo = trackGeo(new THREE.BoxGeometry(2.8, 0.09, 0.1))
    const frontEndPanel3FGeo = createBalustradePanelGeo(2.8)
    const newelPostGeo = trackGeo(new THREE.BoxGeometry(0.14, 1.02, 0.14))

    const ladderMatByTierSide: Record<
      '1_left' | '1_right' | '2_left' | '2_right',
      { wood: THREE.MeshStandardMaterial; rung: THREE.MeshStandardMaterial }
    > = {
      '1_left': { wood: walnutMat.clone(), rung: brassMat.clone() },
      '1_right': { wood: walnutMat.clone(), rung: brassMat.clone() },
      '2_left': { wood: walnutMat.clone(), rung: brassMat.clone() },
      '2_right': { wood: walnutMat.clone(), rung: brassMat.clone() },
    }

    const treadGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.032, 0.64))
    const hookGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.7, 8))
    const hookArmGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.03, 0.04))

    /**
     * Builds an exact non-clipping leaning library ladder from floor foot (footX, footY)
     * up to balcony trim edge (|footX| + D, footY + H) with level horizontal treads.
     */
    const buildLadder = (
      side: -1 | 1,
      tier: 1 | 2,
      footX: number,
      footY: number,
      zPos: number,
      D: number,
      H: number,
    ) => {
      const L = Math.hypot(D, H)
      const theta = Math.atan2(D, H)
      const key = `${tier}_${side === -1 ? 'left' : 'right'}` as const
      const lMats = ladderMatByTierSide[key]
      const ladder = new THREE.Group()

      const railGeo = trackGeo(new THREE.BoxGeometry(0.065, L, 0.045))
      const leftRail = new THREE.Mesh(railGeo, lMats.wood)
      leftRail.position.set(0, L * 0.5, -0.32)
      leftRail.castShadow = true
      const rightRail = new THREE.Mesh(railGeo, lMats.wood)
      rightRail.position.set(0, L * 0.5, 0.32)
      rightRail.castShadow = true
      ladder.add(leftRail, rightRail)

      for (let r = 0.3; r <= L - 0.28; r += 0.3) {
        const tread = new THREE.Mesh(treadGeo, lMats.wood)
        tread.position.set(0, r, 0)
        tread.rotation.z = side * theta
        tread.castShadow = true
        ladder.add(tread)
      }

      const topRoller = new THREE.Mesh(hookGeo, lMats.rung)
      topRoller.rotation.x = Math.PI / 2
      topRoller.position.set(0, L - 0.02, 0)
      ladder.add(topRoller)

      for (const dz of [-0.32, 0.32]) {
        const lip = new THREE.Mesh(hookArmGeo, lMats.rung)
        lip.position.set(side * 0.06, L - 0.02, dz)
        lip.rotation.z = side * theta
        ladder.add(lip)
      }

      ladder.position.set(footX, footY, zPos)
      ladder.rotation.z = side * -theta
      scene.add(ladder)
      registerSceneObject(ladder, {
        id: `obj_ladder_${key}`,
        titleZh: `${tier}F ${side === -1 ? '左側' : '右側'}滑輪木梯`,
        titleEn: `${tier}F ${side === -1 ? 'Left' : 'Right'} Rolling Ladder`,
        colorHex: '#8c5628',
        weight: 'medium',
        material: 'wood',
      })
    }

    for (const side of [-1, 1] as const) {
      // 2F Atrium Mezzanine Gallery (|x| in [5.35, 9.6], y = 4.20 -> top 4.30)
      const balcony2F = new THREE.Mesh(balcony2FFloorGeo, walnutMat)
      balcony2F.position.set(side * 7.475, 4.2, -6.35)
      balcony2F.receiveShadow = true
      scene.add(balcony2F)

      const faceTrim2F = new THREE.Mesh(balconyFaceTrimGeo, espressoMat)
      faceTrim2F.position.set(side * 5.36, 4.2, -6.35)
      scene.add(faceTrim2F)

      const topRail2FBack = new THREE.Mesh(rail2FBackGeo, espressoMat)
      topRail2FBack.position.set(side * 5.4, 5.25, -13.2)
      const topRail2FFront = new THREE.Mesh(rail2FFrontGeo, espressoMat)
      topRail2FFront.position.set(side * 5.4, 5.25, 3.6)
      const panel2FBack = new THREE.Mesh(panel2FBackGeo, woodBalusterMat)
      panel2FBack.position.set(side * 5.4, 4.78, -13.2)
      panel2FBack.rotation.y = Math.PI / 2
      const panel2FFront = new THREE.Mesh(panel2FFrontGeo, woodBalusterMat)
      panel2FFront.position.set(side * 5.4, 4.78, 3.6)
      panel2FFront.rotation.y = Math.PI / 2
      const frontEndTrim2F = new THREE.Mesh(frontEndTrim2FGeo, espressoMat)
      frontEndTrim2F.position.set(side * 7.475, 4.2, 11.2)
      const frontEndRail2F = new THREE.Mesh(frontEndRail2FGeo, espressoMat)
      frontEndRail2F.position.set(side * 7.5, 5.25, 11.2)
      const frontEndPanel2F = new THREE.Mesh(frontEndPanel2FGeo, woodBalusterMat)
      frontEndPanel2F.position.set(side * 7.5, 4.78, 11.2)
      scene.add(
        topRail2FBack,
        topRail2FFront,
        panel2FBack,
        panel2FFront,
        frontEndTrim2F,
        frontEndRail2F,
        frontEndPanel2F,
      )
      const rail2FBackObjs: THREE.Object3D[] = [topRail2FBack, panel2FBack]
      const rail2FFrontObjs: THREE.Object3D[] = [topRail2FFront, panel2FFront, frontEndTrim2F, frontEndRail2F, frontEndPanel2F]
      for (const [nx, nz] of [
        [5.4, -20.6],
        [5.4, -5.8],
        [5.4, -4.0],
        [5.4, 11.2],
        [9.52, 11.2],
      ]) {
        const post2F = new THREE.Mesh(newelPostGeo, espressoMat)
        post2F.position.set(side * nx, 4.78, nz)
        scene.add(post2F)
        if (nz < -5) rail2FBackObjs.push(post2F)
        else rail2FFrontObjs.push(post2F)
      }
      registerDestructibleArch(rail2FBackObjs, {
        id: `arch_rail_2f_back_${side}`,
        nameZh: '2F 後段迴廊欄杆',
        nameEn: '2F Rear Balustrade',
        material: 'wood',
        hp: 3,
      })
      registerDestructibleArch(rail2FFrontObjs, {
        id: `arch_rail_2f_front_${side}`,
        nameZh: '2F 前段迴廊欄杆',
        nameEn: '2F Front Balustrade',
        material: 'wood',
        hp: 3,
      })

      // 3F Atrium Stepped Mezzanine Gallery (|x| in [6.75, 9.6], y = 8.50 -> top 8.60)
      const balcony3F = new THREE.Mesh(balcony3FFloorGeo, walnutMat)
      balcony3F.position.set(side * 8.175, 8.5, -6.35)
      balcony3F.receiveShadow = true
      scene.add(balcony3F)

      const faceTrim3F = new THREE.Mesh(balconyFaceTrimGeo, espressoMat)
      faceTrim3F.position.set(side * 6.76, 8.5, -6.35)
      scene.add(faceTrim3F)

      const topRail3FBack = new THREE.Mesh(rail3FBackGeo, espressoMat)
      topRail3FBack.position.set(side * 6.8, 9.55, -11.1)
      const topRail3FFront = new THREE.Mesh(rail3FFrontGeo, espressoMat)
      topRail3FFront.position.set(side * 6.8, 9.55, 6.3)
      const panel3FBack = new THREE.Mesh(panel3FBackGeo, woodBalusterMat)
      panel3FBack.position.set(side * 6.8, 9.08, -11.1)
      panel3FBack.rotation.y = Math.PI / 2
      const panel3FFront = new THREE.Mesh(panel3FFrontGeo, woodBalusterMat)
      panel3FFront.position.set(side * 6.8, 9.08, 6.3)
      panel3FFront.rotation.y = Math.PI / 2
      const frontEndTrim3F = new THREE.Mesh(frontEndTrim3FGeo, espressoMat)
      frontEndTrim3F.position.set(side * 8.175, 8.5, 11.2)
      const frontEndRail3F = new THREE.Mesh(frontEndRail3FGeo, espressoMat)
      frontEndRail3F.position.set(side * 8.2, 9.55, 11.2)
      const frontEndPanel3F = new THREE.Mesh(frontEndPanel3FGeo, woodBalusterMat)
      frontEndPanel3F.position.set(side * 8.2, 9.08, 11.2)
      scene.add(
        topRail3FBack,
        topRail3FFront,
        panel3FBack,
        panel3FFront,
        frontEndTrim3F,
        frontEndRail3F,
        frontEndPanel3F,
      )
      const rail3FBackObjs: THREE.Object3D[] = [topRail3FBack, panel3FBack]
      const rail3FFrontObjs: THREE.Object3D[] = [topRail3FFront, panel3FFront, frontEndTrim3F, frontEndRail3F, frontEndPanel3F]
      for (const [nx, nz] of [
        [6.8, -21.8],
        [6.8, -0.4],
        [6.8, 1.4],
        [6.8, 11.2],
        [9.52, 11.2],
      ]) {
        const post3F = new THREE.Mesh(newelPostGeo, espressoMat)
        post3F.position.set(side * nx, 9.08, nz)
        scene.add(post3F)
        if (nz < 0) rail3FBackObjs.push(post3F)
        else rail3FFrontObjs.push(post3F)
      }
      registerDestructibleArch(rail3FBackObjs, {
        id: `arch_rail_3f_back_${side}`,
        nameZh: '3F 後段迴廊欄杆',
        nameEn: '3F Rear Balustrade',
        material: 'wood',
        hp: 3,
      })
      registerDestructibleArch(rail3FFrontObjs, {
        id: `arch_rail_3f_front_${side}`,
        nameZh: '3F 前段迴廊欄杆',
        nameEn: '3F Front Balustrade',
        material: 'wood',
        hp: 3,
      })

      // Deep 3-Story Bookstack Wing Slabs, Roof Ceiling & Outer Enclosure Walls (|x| in [9.6, 23.8])
      const wing2FFloor = new THREE.Mesh(wingSlabGeo, walnutMat)
      wing2FFloor.position.set(side * 16.75, 4.2, -4.8)
      wing2FFloor.receiveShadow = true
      const wing3FFloor = new THREE.Mesh(wingSlabGeo, walnutMat)
      wing3FFloor.position.set(side * 16.75, 8.5, -4.8)
      wing3FFloor.receiveShadow = true
      const wingRoof = new THREE.Mesh(wingRoofGeo, espressoMat)
      wingRoof.position.set(side * 16.75, 12.82, -4.8)
      const wingOuter = new THREE.Mesh(wingOuterWallGeo, walnutMat)
      wingOuter.position.set(side * 23.85, 6.5, -4.8)
      wingOuter.receiveShadow = true
      const wingRear = new THREE.Mesh(wingEndWallGeo, walnutMat)
      wingRear.position.set(side * 16.75, 6.5, -21.25)
      wingRear.receiveShadow = true
      const wingFront = new THREE.Mesh(wingEndWallGeo, walnutMat)
      wingFront.position.set(side * 16.75, 6.5, 11.65)
      wingFront.receiveShadow = true
      scene.add(wing2FFloor, wing3FFloor, wingRoof, wingOuter, wingRear, wingFront)
      registerDestructibleArch([wingOuter], {
        id: `arch_wing_outer_${side}`,
        nameZh: side === -1 ? '西翼外牆壁板' : '東翼外牆壁板',
        nameEn: side === -1 ? 'West Wing Outer Wall' : 'East Wing Outer Wall',
        material: 'wood',
        hp: 5,
      })
      registerDestructibleArch([wingRear], {
        id: `arch_wing_rear_${side}`,
        nameZh: '書庫後端封牆',
        nameEn: 'Wing Rear Enclosure Wall',
        material: 'wood',
        hp: 5,
      })
      registerDestructibleArch([wingFront], {
        id: `arch_wing_front_${side}`,
        nameZh: '書庫前端封牆',
        nameEn: 'Wing Front Enclosure Wall',
        material: 'wood',
        hp: 5,
      })

      // Continuous upper carved frieze & cornice framing the atrium-wing colonnade opening
      const frieze = new THREE.Mesh(friezeGeo, carvedFriezeMat)
      frieze.position.set(side * 9.52, 12.55, -4.8)
      const cornice = new THREE.Mesh(corniceGeo, espressoMat)
      cornice.position.set(side * 9.3, 12.82, -4.8)
      const goldTrim = new THREE.Mesh(goldTrimGeo, brassMat)
      goldTrim.position.set(side * 9.3, 12.68, -4.8)
      scene.add(frieze, cornice, goldTrim)
      registerDestructibleArch([frieze, cornice, goldTrim], {
        id: `arch_frieze_${side}`,
        nameZh: '雕花楣飾與金線線板',
        nameEn: 'Carved Frieze & Cornice',
        material: 'wood',
        hp: 4,
      })

      // Full-height 3-story pilasters aligned with the 6 bookcase row ends + wing boundaries
      const colX = side * 9.55
      for (const colZ of [-20.8, -16.9, -12.5, -8.1, -1.7, 2.7, 7.1, 11.2]) {
        const pBase = new THREE.Mesh(pilasterBaseGeo, espressoMat)
        pBase.position.set(colX, 0.17, colZ)
        pBase.receiveShadow = true

        const pShaft = new THREE.Mesh(pilasterShaftGeo, walnutMat)
        pShaft.position.set(colX, 6.5, colZ)
        pShaft.castShadow = true
        pShaft.receiveShadow = true

        const pCap = new THREE.Mesh(pilasterCapGeo, espressoMat)
        pCap.position.set(colX, 12.65, colZ)

        const pFinialBase = new THREE.Mesh(pinnacleBaseGeo, walnutMat)
        pFinialBase.position.set(colX, 12.95, colZ)

        const pFinialSpire = new THREE.Mesh(pinnacleSpireGeo, espressoMat)
        pFinialSpire.position.set(colX, 13.28, colZ)
        pFinialSpire.rotation.y = Math.PI / 4

        scene.add(pBase, pShaft, pCap, pFinialBase, pFinialSpire)
        registerDestructibleArch([pBase, pShaft, pCap, pFinialBase, pFinialSpire], {
          id: `arch_pilaster_${side}_${colZ}`,
          nameZh: '三層通高木壁柱',
          nameEn: '3-Story Colonnade Pilaster',
          material: 'wood',
          hp: 4,
        })
      }

      // Atrium-facing warm sconces mounted along the bookcase pilasters on 1F, 2F & 3F
      for (const sz of [-16.9, -8.1, 2.7, 11.2]) {
        const sconceX = side * 9.32
        for (const sy of [2.15, 6.45, 10.75]) {
          const sconceGroup = new THREE.Group()
          sconceGroup.position.set(sconceX, sy, sz)
          const plate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.04, 0.22, 0.12)), brassMat)
          sconceGroup.add(plate)
          for (const dz of [-0.12, 0.12]) {
            const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.028, 0.028)), brassMat)
            arm.position.set(-side * 0.07, -0.03, dz)
            const bulb = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.036, 0.055, 0.11, 8)), lampShadeMat)
            bulb.position.set(-side * 0.12, 0.06, dz)
            sconceGroup.add(arm, bulb)
          }
          scene.add(sconceGroup)
          registerSceneObject(sconceGroup, {
            id: `obj_wall_sconce_${side}_${sz}_${sy}`,
            titleZh: '柱面雙臂黃銅壁燈',
            titleEn: 'Colonnade Brass Sconce',
            colorHex: '#f6d598',
            weight: 'light',
            material: 'glass',
            hp: 1,
          })
        }
      }

      // Exact non-clipping Tier 1 (1F<->2F at z=-4.9) & Tier 2 (2F<->3F at z=+0.5) Ladders
      buildLadder(side, 1, side * 4.02, 0.0, -4.9, 1.24, 4.32)
      buildLadder(side, 2, side * 5.64, 4.3, 0.5, 1.02, 4.32)
    }

    // Instanced 36 Double-Sided Bookcase Rows (2 wings × 3 floors × 6 rows = 360 bays) & Aisle Lanterns
    const TOTAL_ROWS = 36
    const rowPlinthInst = new THREE.InstancedMesh(trackGeo(new THREE.BoxGeometry(12.14, 0.18, 0.82)), espressoMat, TOTAL_ROWS)
    const rowBackInst = new THREE.InstancedMesh(trackGeo(new THREE.BoxGeometry(12.02, 2.52, 0.06)), darkBackMat, TOTAL_ROWS)
    const rowShelfInst = new THREE.InstancedMesh(trackGeo(new THREE.BoxGeometry(12.02, 0.045, 0.78)), walnutMat, TOTAL_ROWS * 6)
    const rowDividerInst = new THREE.InstancedMesh(trackGeo(new THREE.BoxGeometry(0.08, 2.5, 0.8)), walnutMat, TOTAL_ROWS * 6)
    const rowCrownInst = new THREE.InstancedMesh(trackGeo(new THREE.BoxGeometry(12.22, 0.12, 0.88)), espressoMat, TOTAL_ROWS)
    const rowGoldTrimInst = new THREE.InstancedMesh(trackGeo(new THREE.BoxGeometry(12.24, 0.04, 0.9)), brassMat, TOTAL_ROWS)
    const rowRiserInst = new THREE.InstancedMesh(trackGeo(new THREE.BoxGeometry(12.08, 0.56, 0.14)), espressoMat, TOTAL_ROWS)
    const rowEndCapInst = new THREE.InstancedMesh(trackGeo(new THREE.BoxGeometry(0.12, 3.24, 0.86)), walnutMat, TOTAL_ROWS * 2)

    for (const im of [rowPlinthInst, rowBackInst, rowShelfInst, rowDividerInst, rowCrownInst, rowGoldTrimInst, rowRiserInst, rowEndCapInst]) {
      im.castShadow = true
      im.receiveShadow = true
    }

    const instM = new THREE.Matrix4()
    let rowIdxCounter = 0
    let shelfIdxCounter = 0
    let divIdxCounter = 0
    let endIdxCounter = 0

    for (const side of [-1, 1] as const) {
      const midX = side * 15.9
      for (const floorY of STACK_FLOOR_YS) {
        for (const zRow of STACK_ROW_ZS) {
          instM.makeTranslation(midX, floorY + 0.09, zRow)
          rowPlinthInst.setMatrixAt(rowIdxCounter, instM)

          instM.makeTranslation(midX, floorY + 1.4, zRow)
          rowBackInst.setMatrixAt(rowIdxCounter, instM)

          instM.makeTranslation(midX, floorY + 2.68, zRow)
          rowCrownInst.setMatrixAt(rowIdxCounter, instM)

          instM.makeTranslation(midX, floorY + 2.61, zRow)
          rowGoldTrimInst.setMatrixAt(rowIdxCounter, instM)

          instM.makeTranslation(midX, floorY + 3.02, zRow)
          rowRiserInst.setMatrixAt(rowIdxCounter, instM)
          rowIdxCounter++

          for (const dy of [0.2, 0.68, 1.16, 1.64, 2.12, 2.6]) {
            instM.makeTranslation(midX, floorY + dy, zRow)
            rowShelfInst.setMatrixAt(shelfIdxCounter++, instM)
          }

          for (const distX of [9.9, 12.3, 14.7, 17.1, 19.5, 21.9]) {
            instM.makeTranslation(side * distX, floorY + 1.4, zRow)
            rowDividerInst.setMatrixAt(divIdxCounter++, instM)
          }

          for (const endX of [9.86, 21.94]) {
            instM.makeTranslation(side * endX, floorY + 1.62, zRow)
            rowEndCapInst.setMatrixAt(endIdxCounter++, instM)
          }
        }
      }
    }

    for (const im of [rowPlinthInst, rowBackInst, rowShelfInst, rowDividerInst, rowCrownInst, rowGoldTrimInst, rowRiserInst, rowEndCapInst]) {
      im.instanceMatrix.needsUpdate = true
      scene.add(im)
      instancedBackups.push({
        mesh: im,
        origMatrices: new Float32Array(im.instanceMatrix.array),
      })
    }

    // Warm Aisle Ceiling Lanterns along all 7 aisles on every floor (84 fixtures)
    const AISLE_ZS = [-19.1, -14.7, -10.3, -4.9, 0.5, 4.9, 9.25] as const
    const TOTAL_LANTERNS = 2 * 3 * AISLE_ZS.length * 2
    const lanternStemInst = new THREE.InstancedMesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 0.24, 8)), brassMat, TOTAL_LANTERNS)
    const lanternShadeInst = new THREE.InstancedMesh(trackGeo(new THREE.CylinderGeometry(0.14, 0.2, 0.18, 12)), lampShadeMat, TOTAL_LANTERNS)
    let lanternIdx = 0
    for (const side of [-1, 1] as const) {
      for (const floorY of STACK_FLOOR_YS) {
        for (const az of AISLE_ZS) {
          for (const lx of [13.5, 18.3]) {
            instM.makeTranslation(side * lx, floorY + 3.98, az)
            lanternStemInst.setMatrixAt(lanternIdx, instM)
            instM.makeTranslation(side * lx, floorY + 3.84, az)
            lanternShadeInst.setMatrixAt(lanternIdx, instM)
            lanternIdx++
          }
        }
      }
    }
    lanternStemInst.instanceMatrix.needsUpdate = true
    lanternShadeInst.instanceMatrix.needsUpdate = true
    scene.add(lanternStemInst, lanternShadeInst)
    instancedBackups.push(
      { mesh: lanternStemInst, origMatrices: new Float32Array(lanternStemInst.instanceMatrix.array) },
      { mesh: lanternShadeInst, origMatrices: new Float32Array(lanternShadeInst.instanceMatrix.array) },
    )

    // 4. Expanded Rear Wall (inner face z = -24.0, top flush into y = 15.4 cornice): 1F Fireplace + Upper Chinese Moon Window + Twin Vertical Scrolls
    const backWall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(20.4, 15.5, 0.6)), espressoMat)
    backWall.position.set(0, 7.75, -24.3)
    backWall.receiveShadow = true
    scene.add(backWall)
    registerDestructibleArch([backWall], {
      id: 'arch_back_wall',
      nameZh: '北側大牆面',
      nameEn: 'North Rear Wall',
      material: 'wood',
      hp: 6,
    })

    // Expanded Rear 2F connecting deck & balustrade (y = 4.20, z = -20.6)
    const rearBalcony2F = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(19.2, 0.2, 3.35)), walnutMat)
    rearBalcony2F.position.set(0, 4.2, -22.225)
    rearBalcony2F.receiveShadow = true
    const rearTopRail2F = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(10.8, 0.1, 0.1)), espressoMat)
    rearTopRail2F.position.set(0, 5.25, -20.6)
    const rearBalustrade2F = new THREE.Mesh(createBalustradePanelGeo(10.8), woodBalusterMat)
    rearBalustrade2F.position.set(0, 4.78, -20.6)
    scene.add(rearBalcony2F, rearTopRail2F, rearBalustrade2F)
    registerDestructibleArch([rearTopRail2F, rearBalustrade2F], {
      id: 'arch_rear_rail_2f',
      nameZh: '2F 北側連廊欄杆',
      nameEn: '2F Rear Balcony Balustrade',
      material: 'wood',
      hp: 3,
    })

    // Expanded Rear 3F connecting deck & stepped-outward balustrade (y = 8.50, z = -21.8)
    const rearBalcony3F = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(19.2, 0.2, 2.15)), walnutMat)
    rearBalcony3F.position.set(0, 8.5, -22.825)
    rearBalcony3F.receiveShadow = true
    const rearTopRail3F = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13.6, 0.1, 0.1)), espressoMat)
    rearTopRail3F.position.set(0, 9.55, -21.8)
    const rearBalustrade3F = new THREE.Mesh(createBalustradePanelGeo(13.6), woodBalusterMat)
    rearBalustrade3F.position.set(0, 9.08, -21.8)
    scene.add(rearBalcony3F, rearTopRail3F, rearBalustrade3F)
    registerDestructibleArch([rearTopRail3F, rearBalustrade3F], {
      id: 'arch_rear_rail_3f',
      nameZh: '3F 北側連廊欄杆',
      nameEn: '3F Rear Balcony Balustrade',
      material: 'wood',
      hp: 3,
    })

    // Clean carved wood wainscoting panels flanking the 1F fireplace (zero fake books)
    for (const wx of [-5.4, 5.4]) {
      const wPanel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.6, 3.2, 0.14)), walnutMat)
      wPanel.position.set(wx, 1.6, -23.82)
      const wFrame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.1, 2.5, 0.08)), espressoMat)
      wFrame.position.set(wx, 1.6, -23.72)
      scene.add(wPanel, wFrame)
      registerDestructibleArch([wPanel, wFrame], {
        id: `arch_rear_wainscot_${wx}`,
        nameZh: '壁爐旁雕花護牆板',
        nameEn: 'Fireplace Flanking Wainscot',
        material: 'wood',
        hp: 3,
      })
    }

    // Realistic Human-Scale Slate & Carved Walnut 1F Fireplace (Mantel height = 1.85m, flush against z = -24.2)
    const hearthSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.6, 0.1, 1.15)), darkSlateMat)
    hearthSlab.position.set(0, 0.05, -23.4)
    hearthSlab.receiveShadow = true
    scene.add(hearthSlab)

    const fireplaceBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.9, 1.75, 0.3)), darkSlateMat)
    fireplaceBack.position.set(0, 0.88, -23.82)
    scene.add(fireplaceBack)

    const fireboxDarkInterior = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.65, 1.3, 0.25)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#0f0a07', roughness: 0.95 })),
    )
    fireboxDarkInterior.position.set(0, 0.72, -23.66)
    scene.add(fireboxDarkInterior)

    const fireplaceStoneObjs: THREE.Object3D[] = [hearthSlab, fireplaceBack, fireboxDarkInterior]
    for (const side of [-1, 1]) {
      const jamb = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.48, 1.55, 0.44)), darkSlateMat)
      jamb.position.set(side * 1.06, 0.8, -23.52)
      jamb.castShadow = true

      const outerCol = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.34, 1.8, 0.48)), walnutMat)
      outerCol.position.set(side * 1.47, 0.9, -23.48)
      outerCol.castShadow = true
      scene.add(jamb, outerCol)
      fireplaceStoneObjs.push(jamb, outerCol)
    }

    const slateLintels = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.65, 0.4, 0.45)), darkSlateMat)
    slateLintels.position.set(0, 1.56, -23.52)
    const mantelShelf = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.5, 0.14, 0.62)), espressoMat)
    mantelShelf.position.set(0, 1.85, -23.42)
    mantelShelf.castShadow = true
    scene.add(slateLintels, mantelShelf)
    fireplaceStoneObjs.push(slateLintels, mantelShelf)
    registerDestructibleArch(fireplaceStoneObjs, {
      id: 'arch_fireplace_masonry',
      nameZh: '石砌壁爐與胡桃木壁爐架',
      nameEn: 'Slate Fireplace & Mantel',
      material: 'stone',
      hp: 4,
    })

    const emberBed = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.15, 0.11, 0.36)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: '#3b1506',
          emissive: '#ff5210',
          emissiveIntensity: 1.45,
          roughness: 0.85,
        }),
      ),
    )
    emberBed.position.set(0, 0.15, -23.46)
    scene.add(emberBed)

    const logGeo = trackGeo(new THREE.CylinderGeometry(0.075, 0.09, 0.95, 8))
    const logMat = trackMat(new THREE.MeshStandardMaterial({ color: '#26140a', roughness: 0.92 }))
    const logAngles: Array<{ pos: [number, number, number]; rot: [number, number, number] }> = [
      { pos: [0, 0.24, -23.46], rot: [0.1, 0.2, Math.PI / 2 - 0.12] },
      { pos: [-0.1, 0.29, -23.42], rot: [-0.2, -0.35, Math.PI / 2 + 0.18] },
      { pos: [0.14, 0.27, -23.48], rot: [0.15, 0.4, Math.PI / 2 - 0.22] },
    ]
    logAngles.forEach((lg, idx) => {
      const logGroup = new THREE.Group()
      logGroup.position.set(...lg.pos)
      logGroup.rotation.set(...lg.rot)
      const log = new THREE.Mesh(logGeo, logMat)
      logGroup.add(log)
      scene.add(logGroup)
      registerSceneObject(logGroup, {
        id: `obj_fireplace_log_${idx}`,
        titleZh: `壁爐燃燒木柴 #${idx + 1}`,
        titleEn: `Fireplace Log #${idx + 1}`,
        colorHex: '#3b1f0e',
        weight: 'light',
        material: 'wood',
        hp: 2,
      })
    })

    const flamePlaneGeo = trackGeo(new THREE.PlaneGeometry(1.15, 1.05))
    const flameObjs: THREE.Object3D[] = [emberBed]
    for (const rotY of [0, -0.42, 0.42]) {
      const flame = new THREE.Mesh(flamePlaneGeo, fireplaceFlameMat)
      flame.position.set(0, 0.68, -23.45)
      flame.rotation.y = rotY
      scene.add(flame)
      flameObjs.push(flame)
    }

    const sparkCount = 24
    const sparkPositions = new Float32Array(sparkCount * 3)
    for (let i = 0; i < sparkCount; i++) {
      sparkPositions[i * 3] = (Math.random() - 0.5) * 0.95
      sparkPositions[i * 3 + 1] = 0.2 + Math.random() * 0.95
      sparkPositions[i * 3 + 2] = -23.46 + (Math.random() - 0.5) * 0.18
    }
    const sparkGeo = trackGeo(new THREE.BufferGeometry())
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3))
    const sparkMat = trackMat(
      new THREE.PointsMaterial({
        map: dustTex,
        color: '#ff9d3b',
        size: 0.07,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    )
    const fireSparks = new THREE.Points(sparkGeo, sparkMat)
    scene.add(fireSparks)
    flameObjs.push(fireSparks)
    registerDestructibleArch(flameObjs, {
      id: 'arch_fireplace_fire',
      nameZh: '壁爐餘燼與火焰',
      nameEn: 'Fireplace Embers & Flames',
      material: 'stone',
      debrisColors: ['#ff5210', '#fbbf24', '#26140a'],
      hp: 2,
      linkedLight: fireplaceLight,
    })

    // Upper-Center Rear Wall: Grand Chinese Moon Window (y = 12.2, radius = 2.45, flush at z = -23.86)
    const moonGlass = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(2.45, 48)), moonWindowMat)
    moonGlass.position.set(0, 12.2, -23.86)
    const moonRim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(2.48, 0.13, 14, 56)), espressoMat)
    moonRim.position.set(0, 12.2, -23.8)
    scene.add(moonGlass, moonRim)
    const moonObjs: THREE.Object3D[] = [moonGlass, moonRim]

    const moonVertMullionGeo = trackGeo(new THREE.BoxGeometry(0.085, 4.35, 0.08))
    for (const mx of [-1.06, 1.06]) {
      const mv = new THREE.Mesh(moonVertMullionGeo, espressoMat)
      mv.position.set(mx, 12.2, -23.81)
      scene.add(mv)
      moonObjs.push(mv)
    }
    const moonHorizMullion = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.2, 0.085, 0.08)), espressoMat)
    moonHorizMullion.position.set(0, 10.95, -23.81)
    scene.add(moonHorizMullion)
    moonObjs.push(moonHorizMullion)
    registerDestructibleArch(moonObjs, {
      id: 'arch_moon_window',
      nameZh: '北牆中式月洞窗',
      nameEn: 'Grand Chinese Moon Window',
      material: 'glass',
      hp: 2,
      linkedLight: moonWindowLight,
    })

    // Flanking Vertical Chinese Hanging Scrolls (Left = Calligraphy, Right = Ink-Wash Landscape)
    const scrollPlaneGeo = trackGeo(new THREE.PlaneGeometry(1.65, 4.2))
    const scrollStaveGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 1.88, 12))
    const scrollCapGeo = trackGeo(new THREE.CylinderGeometry(0.048, 0.048, 0.08, 12))
    const buildHangingScroll = (
      x: number,
      mat: THREE.Material,
      id: string,
      titleZh: string,
      titleEn: string,
    ) => {
      const sg = new THREE.Group()
      sg.position.set(x, 12.1, -23.82)

      const canvasMesh = new THREE.Mesh(scrollPlaneGeo, mat)
      sg.add(canvasMesh)

      const topBar = new THREE.Mesh(scrollStaveGeo, espressoMat)
      topBar.rotation.z = Math.PI / 2
      topBar.position.set(0, 2.11, 0.04)
      const botBar = new THREE.Mesh(scrollStaveGeo, espressoMat)
      botBar.rotation.z = Math.PI / 2
      botBar.position.set(0, -2.11, 0.05)
      sg.add(topBar, botBar)

      for (const cx of [-0.97, 0.97]) {
        const cap = new THREE.Mesh(scrollCapGeo, brassMat)
        cap.rotation.z = Math.PI / 2
        cap.position.set(cx, -2.11, 0.05)
        sg.add(cap)
      }

      const cordL = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.8, 6)), brassMat)
      cordL.position.set(-0.32, 2.38, 0.03)
      cordL.rotation.z = -0.82
      const cordR = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.8, 6)), brassMat)
      cordR.position.set(0.32, 2.38, 0.03)
      cordR.rotation.z = 0.82
      const hook = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.048, 10, 10)), brassMat)
      hook.position.set(0, 2.66, 0.04)
      sg.add(cordL, cordR, hook)
      scene.add(sg)
      registerSceneObject(sg, {
        id,
        titleZh,
        titleEn,
        colorHex: '#f5ecd8',
        weight: 'light',
        material: 'fabric',
        hp: 2,
      })
    }
    buildHangingScroll(-4.75, calligraphyScrollMat, 'obj_scroll_left', '書法掛軸', 'Calligraphy Hanging Scroll')
    buildHangingScroll(4.75, landscapeScrollMat, 'obj_scroll_right', '水墨山水掛軸', 'Landscape Hanging Scroll')

    // 4b. Four Realistic-Scale Standing Floor Lamps (Total height ~1.72m)
    const buildFloorLamp = (lx: number, lz: number, idx: number) => {
      const lamp = new THREE.Group()
      lamp.position.set(lx, 0, lz)
      const base = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.16, 0.21, 0.06, 16)), ironBronzeMat)
      base.position.y = 0.03
      const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.034, 1.42, 10)), ironBronzeMat)
      pole.position.y = 0.74
      const shade = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.17, 0.26, 0.34, 18, 1, true)),
        lampShadeMat,
      )
      shade.position.y = 1.55
      const bulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.06, 10, 10)), warmBulbMat)
      bulb.position.y = 1.52
      lamp.add(base, pole, shade, bulb)
      scene.add(lamp)
      registerSceneObject(lamp, {
        id: `obj_floor_lamp_${idx}`,
        titleZh: `典雅黃銅落地燈 #${idx + 1}`,
        titleEn: `Standing Floor Lamp #${idx + 1}`,
        colorHex: '#c59b48',
        weight: 'medium',
        material: 'glass',
        hp: 2,
      })
    }
    buildFloorLamp(-3.8, -20.4, 0)
    buildFloorLamp(3.8, -20.4, 1)
    buildFloorLamp(-5.8, -8.8, 2)
    buildFloorLamp(5.8, -10.4, 3)

    // 4c. Fireside Lounge Ensemble (Realistic Human Proportions, shifted deeper to z = -15.8)
    const rug = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(3.1, 64)), aubussonRugMat)
    rug.rotation.x = -Math.PI / 2
    rug.position.set(0, 0.012, -15.8)
    rug.receiveShadow = true
    scene.add(rug)
    registerDestructibleArch([rug], {
      id: 'arch_aubusson_rug',
      nameZh: '波斯圓形大地毯',
      nameEn: 'Aubusson Lounge Rug',
      material: 'fabric',
      debrisColors: ['#5c1d24', '#c59b48', '#f5ecd8'],
      hp: 2,
    })

    const buildWingbackChair = (x: number, z: number, rotY: number, idx: number) => {
      const chair = new THREE.Group()
      chair.position.set(x, 0, z)
      chair.rotation.y = rotY

      const legGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.02, 0.24, 8))
      for (const [lx, lz] of [
        [-0.36, -0.34],
        [0.36, -0.34],
        [-0.36, 0.34],
        [0.36, 0.34],
      ]) {
        const leg = new THREE.Mesh(legGeo, espressoMat)
        leg.position.set(lx, 0.12, lz)
        leg.castShadow = true
        chair.add(leg)
      }

      const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 0.2, 0.82)), creamUpholsteryMat)
      seat.position.set(0, 0.34, 0)
      seat.castShadow = true
      seat.receiveShadow = true

      const backrest = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 0.72, 0.18)), creamUpholsteryMat)
      backrest.position.set(0, 0.74, -0.32)
      backrest.rotation.x = -0.1
      backrest.castShadow = true

      const armGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.3, 0.72))
      const wingGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.46, 0.3))
      for (const side of [-1, 1]) {
        const arm = new THREE.Mesh(armGeo, creamUpholsteryMat)
        arm.position.set(side * 0.37, 0.52, 0.02)
        arm.castShadow = true
        const wing = new THREE.Mesh(wingGeo, creamUpholsteryMat)
        wing.position.set(side * 0.39, 0.86, -0.22)
        chair.add(arm, wing)
      }

      const pillow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.36, 0.32, 0.11)), floralPillowMat)
      pillow.position.set(0, 0.58, -0.16)
      pillow.rotation.set(-0.34, 0.08, 0.12)
      pillow.castShadow = true

      chair.add(seat, backrest, pillow)
      scene.add(chair)
      registerSceneObject(chair, {
        id: `obj_wingback_chair_${idx}`,
        titleZh: idx === 0 ? '左側法式翼背沙發椅' : '右側法式翼背沙發椅',
        titleEn: idx === 0 ? 'Left Wingback Armchair' : 'Right Wingback Armchair',
        colorHex: '#efe5d6',
        weight: 'heavy',
        material: 'fabric',
      })
    }
    buildWingbackChair(-2.3, -16.0, 0.65, 0)
    buildWingbackChair(2.3, -16.0, -0.65, 1)

    // Cream Upholstered 2-Seat Loveseat Sofa & companion tea table
    const sofaGroup = new THREE.Group()
    sofaGroup.position.set(5.1, 0, -8.2)
    sofaGroup.rotation.y = -Math.PI / 2 - 0.16
    const sofaLegGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.02, 0.22, 8))
    for (const [lx, lz] of [
      [-0.86, -0.36],
      [0.86, -0.36],
      [-0.86, 0.36],
      [0.86, 0.36],
    ]) {
      const sLeg = new THREE.Mesh(sofaLegGeo, espressoMat)
      sLeg.position.set(lx, 0.11, lz)
      sofaGroup.add(sLeg)
    }
    const sofaBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.94, 0.22, 0.88)), creamUpholsteryMat)
    sofaBase.position.set(0, 0.33, 0)
    sofaBase.castShadow = true
    sofaBase.receiveShadow = true
    const sofaBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.94, 0.54, 0.2)), creamUpholsteryMat)
    sofaBack.position.set(0, 0.66, -0.34)
    sofaBack.rotation.x = -0.08
    sofaBack.castShadow = true
    sofaGroup.add(sofaBase, sofaBack)
    for (const side of [-1, 1]) {
      const sArm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.2, 0.34, 0.86)), creamUpholsteryMat)
      sArm.position.set(side * 0.88, 0.54, 0)
      const sPillow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.38, 0.34, 0.12)), floralPillowMat)
      sPillow.position.set(side * 0.56, 0.58, -0.16)
      sPillow.rotation.set(-0.32, side * -0.2, side * 0.12)
      sofaGroup.add(sArm, sPillow)
    }
    scene.add(sofaGroup)
    registerSceneObject(sofaGroup, {
      id: 'obj_loveseat_sofa',
      titleZh: '奶油布藝雙人沙發',
      titleEn: 'Cream Loveseat Sofa',
      colorHex: '#efe5d6',
      weight: 'heavy',
      material: 'fabric',
      hp: 5,
    })

    const teaTableGroup = new THREE.Group()
    teaTableGroup.position.set(4.7, 0, -6.2)
    const teaTop = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.42, 0.42, 0.05, 20)), walnutMat)
    teaTop.position.set(0, 0.62, 0)
    teaTop.castShadow = true
    const teaCol = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.07, 0.11, 0.54, 12)), espressoMat)
    teaCol.position.set(0, 0.32, 0)
    const teaBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.3, 0.07, 16)), espressoMat)
    teaBase.position.set(0, 0.035, 0)
    teaTableGroup.add(teaTop, teaCol, teaBase)
    scene.add(teaTableGroup)
    registerSceneObject(teaTableGroup, {
      id: 'obj_tea_table',
      titleZh: '胡桃木小圓茶几',
      titleEn: 'Walnut Pedestal Tea Table',
      colorHex: '#6b3f1c',
      weight: 'medium',
      material: 'wood',
    })

    // 5. Dynamic 3-Story Auto-Classified Instanced Bookshelves (Realistic 0.34m Folio Books)
    const dynamicGroup = new THREE.Group()
    const plaquesGroup = new THREE.Group()
    const deskBooksGroup = new THREE.Group()
    scene.add(dynamicGroup)
    scene.add(plaquesGroup)
    scene.add(deskBooksGroup)

    // Invisible 180+180 Bay Hitboxes & Golden Placement Highlight for Manual 3D Book Moving
    const BAY_COUNT = WING_SHELF_BAYS.length
    const bayHitGeo = trackGeo(new THREE.BoxGeometry(2.32, 2.44, 0.38))
    const bayHitMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }))
    const leftBayHitInst = new THREE.InstancedMesh(bayHitGeo, bayHitMat, BAY_COUNT)
    const rightBayHitInst = new THREE.InstancedMesh(bayHitGeo, bayHitMat, BAY_COUNT)
    for (const bay of WING_SHELF_BAYS) {
      instM.makeTranslation(-bay.distX, bay.floorY + 1.4, bay.zRow + bay.faceSign * 0.22)
      leftBayHitInst.setMatrixAt(bay.index, instM)
      instM.makeTranslation(bay.distX, bay.floorY + 1.4, bay.zRow + bay.faceSign * 0.22)
      rightBayHitInst.setMatrixAt(bay.index, instM)
    }
    leftBayHitInst.instanceMatrix.needsUpdate = true
    rightBayHitInst.instanceMatrix.needsUpdate = true
    leftBayHitInst.computeBoundingBox()
    leftBayHitInst.computeBoundingSphere()
    rightBayHitInst.computeBoundingBox()
    rightBayHitInst.computeBoundingSphere()
    scene.add(leftBayHitInst, rightBayHitInst)

    const shelfDropHighlight = new THREE.Group()
    const dropBoxGeo = trackGeo(new THREE.BoxGeometry(2.34, 2.46, 0.42))
    const dropBoxMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      }),
    )
    const dropEdgeGeo = trackGeo(new THREE.EdgesGeometry(dropBoxGeo))
    const dropEdgeMat = trackMat(new THREE.LineBasicMaterial({ color: '#fbbf24' }))
    shelfDropHighlight.add(
      new THREE.Mesh(dropBoxGeo, dropBoxMat),
      new THREE.LineSegments(dropEdgeGeo, dropEdgeMat),
    )
    shelfDropHighlight.visible = false
    scene.add(shelfDropHighlight)

    // First-person held book prop (shown in foreground when carrying a book)
    const heldBookGroup = new THREE.Group()
    const heldCoverMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#6b252b', roughness: 0.52, metalness: 0.08 }),
    )
    const heldPagesMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#f5ecd8', roughness: 0.85, metalness: 0.02 }),
    )
    const heldCoverMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.18, 0.25, 0.044)),
      heldCoverMat,
    )
    const heldPagesMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.168, 0.238, 0.036)),
      heldPagesMat,
    )
    heldPagesMesh.position.set(0.009, 0, 0)
    const heldBandGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.012, 0.048))
    const heldBandTop = new THREE.Mesh(heldBandGeo, brassMat)
    heldBandTop.position.set(-0.082, 0.082, 0)
    const heldBandBot = new THREE.Mesh(heldBandGeo, brassMat)
    heldBandBot.position.set(-0.082, -0.082, 0)
    heldBookGroup.add(heldCoverMesh, heldPagesMesh, heldBandTop, heldBandBot)
    heldBookGroup.visible = false
    scene.add(heldBookGroup)

    // First-person gloved fist prop (shown briefly when punching bare-handed)
    const fistGroup = new THREE.Group()
    const fistGloveMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#f3e7d9', roughness: 0.48, metalness: 0.05 }),
    )
    const fistKnuckleMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.115, 0.095, 0.12)),
      fistGloveMat,
    )
    const fistThumbMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.052, 0.048, 0.072)),
      fistGloveMat,
    )
    fistThumbMesh.position.set(-0.062, -0.012, -0.01)
    const fistCuffMesh = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.054, 0.058, 0.045, 14)),
      brassMat,
    )
    fistCuffMesh.rotation.x = Math.PI / 2
    fistCuffMesh.position.set(0, -0.01, 0.078)
    const fistArmMesh = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.048, 0.052, 0.18, 12)),
      walnutMat,
    )
    fistArmMesh.rotation.x = Math.PI / 2
    fistArmMesh.position.set(0, -0.014, 0.18)
    fistGroup.add(fistKnuckleMesh, fistThumbMesh, fistCuffMesh, fistArmMesh)
    fistGroup.visible = false
    scene.add(fistGroup)

    // Atrium Pickable Prop Book Stand ([-2.35, 0, 6.2]) — 5 hardcover tomes ready to grab & wield
    const propStandX = -2.35
    const propStandZ = 6.2
    const propStandGroup = new THREE.Group()
    propStandGroup.position.set(propStandX, 0, propStandZ)
    const propPlinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 0.06, 0.56)), espressoMat)
    propPlinth.position.set(0, 0.03, 0)
    propPlinth.castShadow = true
    propPlinth.receiveShadow = true
    const propPedestal = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.62, 0.42)), marquetryMat)
    propPedestal.position.set(0, 0.37, 0)
    propPedestal.castShadow = true
    propPedestal.receiveShadow = true
    const propTopSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.84, 0.05, 0.64)), walnutMat)
    propTopSlab.position.set(0, 0.705, 0)
    propTopSlab.castShadow = true
    propTopSlab.receiveShadow = true
    const propTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.86, 0.022, 0.66)), brassMat)
    propTrim.position.set(0, 0.675, 0)
    propStandGroup.add(propPlinth, propPedestal, propTopSlab, propTrim)
    scene.add(propStandGroup)
    registerSceneObject(propStandGroup, {
      id: 'obj_prop_book_stand',
      titleZh: '中庭硬殼書展示台',
      titleEn: 'Atrium Display Table',
      colorHex: '#6b3f1c',
      weight: 'medium',
      material: 'wood',
    })

    interface PropBookEntry {
      id: string
      titleZh: string
      titleEn: string
      coverHex: string
      group: THREE.Group
      hitMesh: THREE.Mesh
      basePos: THREE.Vector3
      baseRotY: number
    }

    const PROP_BOOK_SPECS = [
      {
        id: 'prop_principia',
        titleZh: '自然哲學的數學原理（精裝磚頭版）',
        titleEn: 'Principia Mathematica (Hardcover Brick)',
        coverHex: '#7c2d12',
        dx: -0.14,
        dy: 0.752,
        dz: 0.02,
        rotY: 0.14,
      },
      {
        id: 'prop_encyclopedia',
        titleZh: '大百科全書合訂厚本',
        titleEn: 'Grand Encyclopedia Omnibus',
        coverHex: '#1e3a5f',
        dx: -0.13,
        dy: 0.802,
        dz: 0.01,
        rotY: -0.09,
      },
      {
        id: 'prop_calculus',
        titleZh: '高階微積分重裝本',
        titleEn: 'Heavyweight Advanced Calculus',
        coverHex: '#6b252b',
        dx: 0.16,
        dy: 0.752,
        dz: -0.03,
        rotY: -0.22,
      },
      {
        id: 'prop_codex',
        titleZh: '古典法典精裝本',
        titleEn: 'Classical Leather Codex',
        coverHex: '#2f4f3e',
        dx: 0.15,
        dy: 0.802,
        dz: -0.02,
        rotY: 0.18,
      },
      {
        id: 'prop_history',
        titleZh: '萬物結構通史',
        titleEn: 'Universal History of Structures',
        coverHex: '#4c1d95',
        dx: 0.02,
        dy: 0.852,
        dz: 0.02,
        rotY: 0.34,
      },
    ]

    const propBookGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.044, 0.31))
    const propPagesGeo = trackGeo(new THREE.BoxGeometry(0.224, 0.034, 0.294))
    const propHitGeo = trackGeo(new THREE.BoxGeometry(0.3, 0.1, 0.36))
    const propPagesMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#f4ebd6', roughness: 0.85, metalness: 0.02 }),
    )
    const propHitMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }))
    const propBooks: PropBookEntry[] = []
    const propBookMeshes: THREE.Mesh[] = []

    const getPropBookTitle = (entry: PropBookEntry) =>
      useI18nStore.getState().locale === 'en' ? entry.titleEn : entry.titleZh

    for (const spec of PROP_BOOK_SPECS) {
      const grp = new THREE.Group()
      const cMat = trackMat(
        new THREE.MeshStandardMaterial({ color: spec.coverHex, roughness: 0.52, metalness: 0.08 }),
      )
      const cover = new THREE.Mesh(propBookGeo, cMat)
      cover.castShadow = true
      const pages = new THREE.Mesh(propPagesGeo, propPagesMat)
      pages.position.set(0.008, 0, 0)
      const hitMesh = new THREE.Mesh(propHitGeo, propHitMat)
      grp.add(cover, pages, hitMesh)
      const basePos = new THREE.Vector3(propStandX + spec.dx, spec.dy, propStandZ + spec.dz)
      grp.position.copy(basePos)
      grp.rotation.y = spec.rotY
      scene.add(grp)

      const entry: PropBookEntry = {
        id: spec.id,
        titleZh: spec.titleZh,
        titleEn: spec.titleEn,
        coverHex: spec.coverHex,
        group: grp,
        hitMesh,
        basePos,
        baseRotY: spec.rotY,
      }
      hitMesh.userData = { kind: 'prop_book', entry }
      propBooks.push(entry)
      propBookMeshes.push(hitMesh)
    }

    interface ThrownBookEntry {
      book: HeldBookState
      group: THREE.Group
      hitMesh: THREE.Mesh
      vel: THREE.Vector3
      angVel: THREE.Vector3
      settled: boolean
      settledAge: number
      hitCooldown: number
      disposeMats: THREE.Material[]
    }

    const thrownBooks: ThrownBookEntry[] = []
    const thrownBookGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.25, 0.044))
    const thrownPagesGeo = trackGeo(new THREE.BoxGeometry(0.168, 0.238, 0.036))
    const thrownHitGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.34, 0.22))

    interface ImpactParticle {
      mesh: THREE.Mesh
      mat: THREE.MeshBasicMaterial
      vel: THREE.Vector3
      age: number
      maxAge: number
      isRing?: boolean
    }
    const impactParticles: ImpactParticle[] = []
    const impactShardGeo = trackGeo(new THREE.OctahedronGeometry(0.036, 0))
    const impactRingGeo = trackGeo(new THREE.RingGeometry(0.12, 0.17, 24))

    const getHeldBookId = (b: HeldBookState): string =>
      b.kind === 'user_book'
        ? `user:${b.paper.id}`
        : b.kind === 'catalog_book'
        ? `cat:${b.item.catalog_paper.id}`
        : b.kind === 'scene_object'
        ? `object:${b.objectId}`
        : `prop:${b.propId}`

    const getHeldBookTitle = (b: HeldBookState): string =>
      b.kind === 'user_book'
        ? b.paper.title
        : b.kind === 'catalog_book'
        ? b.item.catalog_paper.title
        : b.title

    const syncPropBooksVisibility = () => {
      const held = useSpatialStore.getState().heldBook
      for (const pb of propBooks) {
        const isHeld = held?.kind === 'prop_book' && held.propId === pb.id
        const isThrown = thrownBooks.some(
          (tb) => tb.book.kind === 'prop_book' && tb.book.propId === pb.id,
        )
        const visible = !isHeld && !isThrown
        pb.group.visible = visible
        pb.hitMesh.visible = visible
      }
    }

    const disposeThrownEntry = (entry: ThrownBookEntry) => {
      scene.remove(entry.group)
      for (const m of entry.disposeMats) m.dispose()
    }

    const leftBayOwnerMap = new Map<number, ShelfCategory>()
    let leftBooksHandle: InstancedBookGroupHandle<LeftBookMeta> | null = null
    let rightBooksHandle: InstancedBookGroupHandle<RightBookMeta> | null = null
    let shelfDisposables: Array<{ dispose: () => void }> = []
    let deskBookDisposables: Array<{ dispose: () => void }> = []

    const rebuildDeskBooks = () => {
      for (const d of deskBookDisposables) d.dispose()
      deskBookDisposables = []
      deskBooksGroup.clear()

      const { deskPaperIds, libraryPapers, shelfTaxonomy } = useSpatialStore.getState()
      if (!deskPaperIds.length || !libraryPapers.length) return
      const paperMap = new Map(libraryPapers.map((p) => [p.id, p]))
      const pagesMat = new THREE.MeshStandardMaterial({ color: '#f4ebd6', roughness: 0.85 })
      deskBookDisposables.push(pagesMat)
      const deskBookGeo = new THREE.BoxGeometry(0.24, 0.034, 0.31)
      const deskPagesGeo = new THREE.BoxGeometry(0.225, 0.026, 0.295)
      deskBookDisposables.push(deskBookGeo, deskPagesGeo)

      let stackIdx = 0
      for (const pid of deskPaperIds) {
        if (stackIdx >= 6) break
        const paper = paperMap.get(pid)
        if (!paper) continue
        const cat = classifyPaperToCategory(paper, shelfTaxonomy)
        const coverMat = new THREE.MeshStandardMaterial({
          color: cat.colorHex,
          roughness: 0.55,
          metalness: 0.08,
        })
        deskBookDisposables.push(coverMat)

        const bookUnit = new THREE.Group()
        const cover = new THREE.Mesh(deskBookGeo, coverMat)
        cover.castShadow = true
        const pages = new THREE.Mesh(deskPagesGeo, pagesMat)
        pages.position.set(0.008, 0, 0)
        bookUnit.add(cover, pages)
        bookUnit.position.set(
          -3.6 + 0.14 + (stackIdx % 2) * 0.015,
          0.802 + stackIdx * 0.036,
          -0.6 - 0.52 + (stackIdx % 3) * 0.012,
        )
        bookUnit.rotation.y = (stackIdx % 2 === 0 ? 1 : -1) * (0.08 + stackIdx * 0.03)
        deskBooksGroup.add(bookUnit)
        stackIdx++
      }
    }

    const rebuildRealShelves = () => {
      for (const d of shelfDisposables) d.dispose()
      shelfDisposables = []
      leftBooksHandle?.dispose()
      leftBooksHandle = null
      rightBooksHandle?.dispose()
      rightBooksHandle = null
      dynamicGroup.clear()
      plaquesGroup.clear()

      const curHovered = useSpatialStore.getState().hoveredTarget
      if (curHovered && (curHovered.kind === 'user_book' || curHovered.kind === 'catalog_book')) {
        useSpatialStore.getState().setHoveredTarget(null)
      }

      const { libraryPapers, catalogPool, shelfTaxonomy, heldBook } = useSpatialStore.getState()
      const { t } = useI18nStore.getState()

      const buildSlotsForBays = (
        side: -1 | 1,
        bays: typeof WING_SHELF_BAYS,
      ) => {
        const slots: Array<{
          x: number
          y: number
          z: number
          bayIdx: number
          faceSign: 1 | -1
        }> = []
        for (const bay of bays) {
          for (const dy of [0.4, 0.88, 1.36, 1.84, 2.32]) {
            const y = bay.floorY + dy
            for (let i = 0; i < 20; i++) {
              const x = side * bay.distX - 1.045 + i * 0.11
              const z = bay.zRow + bay.faceSign * 0.2
              slots.push({ x, y, z, bayIdx: bay.index, faceSign: bay.faceSign })
            }
          }
        }
        return slots
      }

      // Left Bookstack Wing (180 bays across 3 floors × 6 double-sided rows)
      const grouped = groupPapersByTaxonomy(libraryPapers, shelfTaxonomy)
      const bayAssignments = assignLeftBaysToCategories(shelfTaxonomy.categories)
      const leftSpecs: InstancedBookSpec<LeftBookMeta>[] = []
      const leftBayCounts = new Map<number, number>()
      leftBayOwnerMap.clear()

      bayAssignments.forEach((assign, idx) => {
        for (const b of assign.bays) {
          leftBayOwnerMap.set(b.index, assign.category)
        }
        const bucket = grouped[idx]
        const list = bucket ? bucket.papers : []
        const slots = buildSlotsForBays(-1, assign.bays)

        list.forEach((paper, pIdx) => {
          const slot = slots[pIdx]
          if (!slot) return
          const bayMeta = WING_SHELF_BAYS[slot.bayIdx]
          if (bayMeta && brokenRowKeys.has(`left:${bayMeta.floor - 1}:${bayMeta.rowIdx}`)) {
            return
          }
          if (
            (heldBook?.kind === 'user_book' && heldBook.paper.id === paper.id) ||
            thrownBooks.some((tb) => tb.book.kind === 'user_book' && tb.book.paper.id === paper.id)
          ) {
            return
          }
          leftBayCounts.set(slot.bayIdx, (leftBayCounts.get(slot.bayIdx) ?? 0) + 1)
          const section: 'active' | 'completed' =
            paper.lifecycle_stage === 'transformed' ? 'completed' : 'active'

          leftSpecs.push({
            id: paper.id,
            title: paper.title,
            badge: paper.primary_discipline,
            role: section,
            coverHexOverride: assign.category.colorHex,
            position: [slot.x, slot.y, slot.z],
            hoverDir: slot.faceSign,
            meta: {
              kind: 'user_book',
              paper,
              section,
              categoryId: assign.category.id,
              categoryName: assign.category.name,
              coverHex: assign.category.colorHex,
            },
          })
        })
      })

      if (leftSpecs.length > 0) {
        leftBooksHandle = createInstancedBookGroup({
          books: leftSpecs,
          dimensions: [0.095, 0.34, 0.26],
          facePreset: 'dualZ',
          tiltAxis: 'z',
        })
        dynamicGroup.add(leftBooksHandle.mesh)
      }

      // Right Bookstack Wing: Shared Exploration Pool (180 bays across 3 floors × 6 double-sided rows)
      const rightSlots = buildSlotsForBays(1, WING_SHELF_BAYS)
      const rightSpecs: InstancedBookSpec<RightBookMeta>[] = []
      const rightBayCounts = new Map<number, number>()
      catalogPool.forEach((item, idx) => {
        const slot = rightSlots[idx]
        if (!slot) return
        const bayMeta = WING_SHELF_BAYS[slot.bayIdx]
        if (bayMeta && brokenRowKeys.has(`right:${bayMeta.floor - 1}:${bayMeta.rowIdx}`)) {
          return
        }
        if (
          (heldBook?.kind === 'catalog_book' &&
            heldBook.item.catalog_paper.id === item.catalog_paper.id) ||
          thrownBooks.some(
            (tb) =>
              tb.book.kind === 'catalog_book' &&
              tb.book.item.catalog_paper.id === item.catalog_paper.id,
          )
        ) {
          return
        }
        rightBayCounts.set(slot.bayIdx, (rightBayCounts.get(slot.bayIdx) ?? 0) + 1)
        const isSaved = Boolean(item.saved_paper_id)
        const role = isSaved ? 'pool_saved' : 'pool_new'
        const coverHex = pickClassicalBookStyle(item.catalog_paper.id, role).coverHex
        rightSpecs.push({
          id: item.catalog_paper.id,
          title: item.catalog_paper.title,
          badge: item.catalog_paper.primary_discipline,
          role,
          position: [slot.x, slot.y, slot.z],
          hoverDir: slot.faceSign,
          meta: { kind: 'catalog_book', item, coverHex },
        })
      })

      if (rightSpecs.length > 0) {
        rightBooksHandle = createInstancedBookGroup({
          books: rightSpecs,
          dimensions: [0.095, 0.34, 0.26],
          facePreset: 'dualZ',
          tiltAxis: 'z',
        })
        dynamicGroup.add(rightBooksHandle.mesh)
      }

      // 360 Instanced Bookcase-Top Plaques (180 Left + 180 Right mounted atop each bay riser beam)
      const leftPlaqueSpecs: InstancedPlaqueSpec[] = WING_SHELF_BAYS.filter(
        (bay) => !brokenRowKeys.has(`left:${bay.floor - 1}:${bay.rowIdx}`),
      ).map((bay) => {
        const owner = leftBayOwnerMap.get(bay.index) ?? bayAssignments[0]?.category
        const bayCount = leftBayCounts.get(bay.index) ?? 0
        return {
          text: `${owner ? owner.name : 'Collection'} · ${bay.code} (${bayCount})`,
          accentHex: owner?.colorHex ?? '#c89d42',
          position: [-bay.distX, bay.floorY + 3.02, bay.zRow + bay.faceSign * 0.115],
          rotY: bay.faceSign === 1 ? 0 : Math.PI,
        }
      })

      const rightPlaqueSpecs: InstancedPlaqueSpec[] = WING_SHELF_BAYS.filter(
        (bay) => !brokenRowKeys.has(`right:${bay.floor - 1}:${bay.rowIdx}`),
      ).map((bay) => {
        const bayCount = rightBayCounts.get(bay.index) ?? 0
        return {
          text: `${t('nav.shelfPoolZone', { count: bayCount })} · ${bay.code}`,
          accentHex: '#c89d42',
          position: [bay.distX, bay.floorY + 3.02, bay.zRow + bay.faceSign * 0.115],
          rotY: bay.faceSign === 1 ? 0 : Math.PI,
        }
      })

      const leftPlaques = createInstancedPlaqueGroup(leftPlaqueSpecs, brassMat, [2.04, 0.44])
      const rightPlaques = createInstancedPlaqueGroup(rightPlaqueSpecs, brassMat, [2.04, 0.44])
      shelfDisposables.push(leftPlaques, rightPlaques)
      plaquesGroup.add(leftPlaques.group, rightPlaques.group)
      rebuildDeskBooks()
    }

    rebuildRealShelves()

    const unsubSpatial = useSpatialStore.subscribe((state, prev) => {
      if (prev.heldBook?.kind === 'scene_object' && state.heldBook?.kind !== 'scene_object') {
        const prevObj = sceneObjects.find((o) => o.id === (prev.heldBook as { objectId: string }).objectId)
        if (prevObj && prevObj.state === 'held') {
          prevObj.state = 'idle'
          prevObj.group.position.copy(prevObj.origPos)
          prevObj.group.quaternion.copy(prevObj.origQuat)
          prevObj.group.scale.copy(prevObj.origScale)
          prevObj.group.visible = true
          prevObj.hitMesh.visible = true
        }
      }
      if (
        state.libraryPapers !== prev.libraryPapers ||
        state.catalogPool !== prev.catalogPool ||
        state.shelfTaxonomy !== prev.shelfTaxonomy ||
        state.heldBook !== prev.heldBook
      ) {
        rebuildRealShelves()
        syncPropBooksVisibility()
      } else if (state.deskPaperIds !== prev.deskPaperIds) {
        rebuildDeskBooks()
      }
      if (state.exploreMode !== prev.exploreMode) {
        syncDisplayComfort()
      }
      if (state.qualityMode !== prev.qualityMode) {
        activeQuality = LIBRARY_QUALITY_PRESETS[state.qualityMode]
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, activeQuality.maxDpr))
        renderer.shadowMap.enabled = activeQuality.shadows
        sunLight.castShadow = activeQuality.shadows
        if (sunLight.shadow.mapSize.x !== activeQuality.shadowMapSize) {
          sunLight.shadow.mapSize.set(activeQuality.shadowMapSize, activeQuality.shadowMapSize)
          sunLight.shadow.map?.dispose()
          sunLight.shadow.map = null
        }
        floorReflector.visible = activeQuality.reflector
        polishedFloorMat.transparent = activeQuality.reflector
        polishedFloorMat.opacity = activeQuality.reflector ? 0.78 : 1.0
        polishedFloorMat.needsUpdate = true
        syncDisplayComfort()
      }
    })

    const unsubDisplay = useDisplaySettingsStore.subscribe((next, prev) => {
      syncDisplayComfort()
      if (next.fov !== prev.fov && useSpatialStore.getState().exploreMode) {
        camFov = next.fov
      }
    })

    const unsubI18n = useI18nStore.subscribe((state, prev) => {
      if (state.locale !== prev.locale) {
        rebuildRealShelves()
      }
    })

    // 6. Interactive Manor Stations (Open Center Aisle Layout, Human-Scale Proportions)
    const stationDefs: StationDef[] = [
      {
        id: 'taxonomy',
        route: '__TAXONOMY__',
        titleKey: 'nav.stationTaxonomyTitle',
        subtitleKey: 'nav.stationTaxonomySub',
        pos: [3.6, 1.15, -0.6],
        labelOffsetY: 1.25,
      },
      {
        id: 'workbench',
        route: '/settings/models',
        titleKey: 'nav.stationWorkbenchTitle',
        subtitleKey: 'nav.stationWorkbenchSub',
        pos: [-3.5, 0.95, 3.2],
        labelOffsetY: 1.1,
      },
      {
        id: 'compass',
        route: '/taste',
        titleKey: 'nav.stationCompassTitle',
        subtitleKey: 'nav.stationCompassSub',
        pos: [2.8, 0.92, -12.6],
        labelOffsetY: 1.1,
      },
      {
        id: 'map',
        route: '/discovery',
        titleKey: 'nav.stationMapTitle',
        subtitleKey: 'nav.stationMapSub',
        pos: [0, 1.62, -15.8],
        labelOffsetY: 1.15,
      },
      {
        id: 'desk',
        route: '__LATEST_PAPER__',
        titleKey: 'nav.stationDeskTitle',
        subtitleKey: 'nav.stationDeskSub',
        pos: [-3.6, 0.92, -0.6],
        labelOffsetY: 1.15,
      },
      {
        id: 'organize',
        route: '/organize',
        titleKey: 'nav.stationOrganizeTitle',
        subtitleKey: 'nav.stationOrganizeSub',
        pos: [3.5, 1.15, 3.2],
        labelOffsetY: 1.18,
      },
      {
        id: 'librarian',
        route: '__LIBRARIAN__',
        titleKey: 'nav.stationLibrarianTitle',
        subtitleKey: 'nav.stationLibrarianSub',
        pos: [0.4, 0.88, 1.8],
        labelOffsetY: 0.82,
      },
      {
        id: 'exit_door',
        route: '__EXIT_DOOR__',
        titleKey: 'nav.stationDoorTitle',
        subtitleKey: 'nav.stationDoorSub',
        pos: [0, 2.4, 22.15],
        labelOffsetY: 1.55,
      },
    ]

    const stationHitMeshes: THREE.Mesh[] = []
    const animatedProps: {
      celestialGlobe?: THREE.Mesh
      celestialGlobeAssembly?: THREE.Group
      compassNeedle?: THREE.Object3D
      sortingHat?: THREE.Group
      whiteboardCards?: THREE.Group
      librarian?: THREE.Group
      robot?: {
        group: THREE.Group
        head: THREE.Group
        rightArm: THREE.Group
        baseY: number
      }
    } = {}

    const luopanTex = createLuopanDialTexture()
    const celestialGlobeTex = createCelestialGlobeTexture()
    const enamelBlueTex = createEnamelBlueMeridianTexture()
    disposables.push(luopanTex, celestialGlobeTex, enamelBlueTex)

    const mapGoldMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#dbb14c',
        emissive: '#8c6216',
        emissiveIntensity: 0.18,
        roughness: 0.24,
        metalness: 0.88,
      }),
    )
    const mapBlueEnamelMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: enamelBlueTex,
        color: '#ffffff',
        emissive: '#0f2254',
        emissiveIntensity: 0.18,
        roughness: 0.24,
        metalness: 0.32,
      }),
    )
    const mapGlobeMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: celestialGlobeTex,
        color: '#ffffff',
        emissive: '#7a5414',
        emissiveIntensity: 0.22,
        roughness: 0.28,
        metalness: 0.72,
      }),
    )

    const compassRimMat = trackMat(brassMat.clone())
    const compassNeedleMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#c81e1e',
        emissive: '#7f1d1d',
        emissiveIntensity: 0.22,
        roughness: 0.28,
        metalness: 0.35,
      }),
    )
    const luopanTopMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: luopanTex,
        color: '#ffffff',
        emissive: '#593e0c',
        emissiveIntensity: 0.12,
        roughness: 0.34,
        metalness: 0.52,
      }),
    )
    const luopanSilverMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        roughness: 0.22,
        metalness: 0.85,
      }),
    )
    const luopanGlassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.22,
        roughness: 0.06,
        metalness: 0.08,
        depthWrite: false,
      }),
    )

    const workbenchBrassMat = trackMat(brassMat.clone())
    const robotBodyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#efe5d3',
        roughness: 0.3,
        metalness: 0.38,
      }),
    )
    const robotJointMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#3b2d26',
        roughness: 0.45,
        metalness: 0.65,
      }),
    )
    const robotVisorMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#121b26',
        roughness: 0.14,
        metalness: 0.45,
      }),
    )
    const robotEyeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#7dd3fc',
        emissive: '#38bdf8',
        emissiveIntensity: 0.95,
        roughness: 0.18,
        metalness: 0.1,
      }),
    )
    const robotAntennaMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fde68a',
        emissive: '#f59e0b',
        emissiveIntensity: 0.85,
        roughness: 0.2,
        metalness: 0.25,
      }),
    )
    const taxonomyTrimMat = brassMat.clone()
    const sortingHatMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#4a2f1d',
        roughness: 0.78,
        metalness: 0.06,
      }),
    )
    const sortingHatBandMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#5c1d24',
        roughness: 0.72,
        metalness: 0.05,
      }),
    )
    const deskPageMat = new THREE.MeshStandardMaterial({
      color: '#f7efe0',
      roughness: 0.85,
      metalness: 0.02,
    })
    const deskTrimMat = brassMat.clone()

    // Helper: Realistic-Scale Manor Mahogany Cabinet Table (returns a pickable Group)
    const buildManorCabinetTable = (
      x: number,
      z: number,
      w: number,
      d: number,
      trimMaterial: THREE.Material,
      height = 0.78,
    ) => {
      const tblGroup = new THREE.Group()
      tblGroup.position.set(x, 0, z)

      const plinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.1, 0.1, d + 0.1)), espressoMat)
      plinth.position.set(0, 0.05, 0)
      plinth.castShadow = true
      plinth.receiveShadow = true

      const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, height - 0.18, d)), marquetryMat)
      body.position.set(0, 0.1 + (height - 0.18) / 2, 0)
      body.castShadow = true
      body.receiveShadow = true

      const topSlab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.14, 0.06, d + 0.14)), walnutMat)
      topSlab.position.set(0, height - 0.03, 0)
      topSlab.castShadow = true
      topSlab.receiveShadow = true

      const trim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.16, 0.03, d + 0.16)), trimMaterial)
      trim.position.set(0, height - 0.065, 0)

      tblGroup.add(plinth, body, topSlab, trim)
      scene.add(tblGroup)
      return tblGroup
    }

    // Landmark 1: 藏書分類臺 ([3.6, -0.6], East directly opposite Desk) — Vertical Wooden Coat Rack with Sorting Hat
    const taxX = 3.6
    const taxZ = -0.6
    const coatRackGroup = new THREE.Group()
    coatRackGroup.position.set(taxX, 0, taxZ)

    // 4 arched cabriole tripod-style wooden legs + brass foot ferrules
    for (let i = 0; i < 4; i++) {
      const legGrp = new THREE.Group()
      legGrp.rotation.y = (i * Math.PI) / 2 + Math.PI / 4
      const legCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.05, 0.34, 0),
        new THREE.Vector3(0.18, 0.25, 0),
        new THREE.Vector3(0.28, 0.12, 0),
        new THREE.Vector3(0.34, 0.028, 0),
      ])
      const legMesh = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(legCurve, 16, 0.028, 8, false)),
        espressoMat,
      )
      legMesh.castShadow = true
      legMesh.receiveShadow = true
      const footCap = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.028, 0.035, 0.045, 12)),
        taxonomyTrimMat,
      )
      footCap.position.set(0.34, 0.0225, 0)
      footCap.castShadow = true

      const spoke = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8)),
        taxonomyTrimMat,
      )
      spoke.rotation.z = Math.PI / 2
      spoke.position.set(0.1, 0.28, 0)
      legGrp.add(legMesh, footCap, spoke)
      coatRackGroup.add(legGrp)
    }

    // Brass umbrella stretcher ring
    const stretcherRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.2, 0.012, 8, 28)),
      taxonomyTrimMat,
    )
    stretcherRing.rotation.x = Math.PI / 2
    stretcherRing.position.y = 0.28
    coatRackGroup.add(stretcherRing)

    // Turned vertical walnut pole (y = 0.20 .. 1.66)
    const poleProfile = [
      new THREE.Vector2(0.0, 0.2),
      new THREE.Vector2(0.068, 0.22),
      new THREE.Vector2(0.078, 0.3),
      new THREE.Vector2(0.062, 0.38),
      new THREE.Vector2(0.046, 0.48),
      new THREE.Vector2(0.04, 0.9),
      new THREE.Vector2(0.054, 0.94),
      new THREE.Vector2(0.04, 0.98),
      new THREE.Vector2(0.034, 1.4),
      new THREE.Vector2(0.048, 1.45),
      new THREE.Vector2(0.036, 1.56),
      new THREE.Vector2(0.052, 1.64),
      new THREE.Vector2(0.0, 1.67),
    ]
    const rackColumn = new THREE.Mesh(
      trackGeo(new THREE.LatheGeometry(poleProfile, 24)),
      walnutMat,
    )
    rackColumn.castShadow = true
    rackColumn.receiveShadow = true
    coatRackGroup.add(rackColumn)

    for (const [ry, rr] of [
      [0.36, 0.064],
      [0.94, 0.056],
      [1.43, 0.048],
    ] as const) {
      const collarRing = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(rr, 0.009, 8, 24)),
        taxonomyTrimMat,
      )
      collarRing.rotation.x = Math.PI / 2
      collarRing.position.y = ry
      coatRackGroup.add(collarRing)
    }

    // 4 curved S-shaped brass coat hooks around the upper crown
    for (let i = 0; i < 4; i++) {
      const hookGrp = new THREE.Group()
      hookGrp.rotation.y = (i * Math.PI) / 2
      const hookCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.036, 1.45, 0),
        new THREE.Vector3(0.11, 1.44, 0),
        new THREE.Vector3(0.17, 1.5, 0),
        new THREE.Vector3(0.21, 1.58, 0),
      ])
      const hookArm = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(hookCurve, 14, 0.011, 8, false)),
        taxonomyTrimMat,
      )
      hookArm.castShadow = true
      const hookTip = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.019, 10, 10)),
        taxonomyTrimMat,
      )
      hookTip.position.set(0.215, 1.59, 0)
      hookGrp.add(hookArm, hookTip)
      coatRackGroup.add(hookGrp)
    }

    // Top wooden finial knob
    const topKnob = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.048, 14, 12)),
      espressoMat,
    )
    topKnob.position.y = 1.67
    coatRackGroup.add(topKnob)

    // Sorting Hat perched atop the coat rack
    const sortingHatGroup = new THREE.Group()
    sortingHatGroup.position.set(0, 1.66, 0)
    sortingHatGroup.rotation.set(0.06, -0.55, -0.05)

    // Custom solid undulating droopy brim geometry
    const buildHatBrimGeometry = () => {
      const rInner = 0.155
      const rOuter = 0.345
      const segA = 48
      const segR = 8
      const positions: number[] = []
      const indices: number[] = []

      const evalBrim = (theta: number, rt: number, isTop: boolean) => {
        const r = rInner + (rOuter - rInner) * rt
        const wave =
          (Math.sin(theta * 3 + 0.4) * 0.022 + Math.cos(theta * 5 - 0.3) * 0.01) * rt
        const droop = -0.042 * Math.pow(rt, 1.55)
        const halfThick = (1 - rt * 0.45) * 0.008
        const y = wave + droop + (isTop ? halfThick : -halfThick)
        return [Math.cos(theta) * r, y, Math.sin(theta) * r] as const
      }

      // Top vertices (0 .. (segR+1)*(segA+1)-1) & Bottom vertices
      for (const isTop of [true, false]) {
        for (let ri = 0; ri <= segR; ri++) {
          const rt = ri / segR
          for (let ai = 0; ai <= segA; ai++) {
            const theta = (ai / segA) * Math.PI * 2
            const [x, y, z] = evalBrim(theta, rt, isTop)
            positions.push(x, y, z)
          }
        }
      }

      const stride = segA + 1
      const layerVerts = (segR + 1) * stride
      for (let ri = 0; ri < segR; ri++) {
        for (let ai = 0; ai < segA; ai++) {
          const a = ri * stride + ai
          const b = a + 1
          const c = a + stride
          const d = c + 1
          indices.push(a, c, b, b, c, d)

          const ba = layerVerts + a
          const bb = layerVerts + b
          const bc = layerVerts + c
          const bd = layerVerts + d
          indices.push(ba, bb, bc, bb, bd, bc)
        }
      }

      // Stitch outer rim edge
      const topOuterStart = segR * stride
      const botOuterStart = layerVerts + segR * stride
      for (let ai = 0; ai < segA; ai++) {
        const ta = topOuterStart + ai
        const tb = ta + 1
        const ba = botOuterStart + ai
        const bb = ba + 1
        indices.push(ta, ba, tb, tb, ba, bb)
      }

      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      geo.setIndex(indices)
      geo.computeVertexNormals()
      return geo
    }

    // Custom crooked, creased Sorting Hat crown geometry
    const buildHatCrownGeometry = () => {
      const rings = 18
      const segA = 32
      const positions: number[] = []
      const indices: number[] = []

      for (let ri = 0; ri <= rings; ri++) {
        const t = ri / rings
        const baseRadius = 0.165 * Math.pow(1 - t * 0.94, 1.15)
        // Crooked S-curve spine drooping gently to the right-back
        const cx = Math.sin(t * Math.PI * 1.15) * 0.045 + Math.pow(t, 2.2) * 0.075
        const cy = t * 0.56 - Math.pow(t, 3.0) * 0.06
        const cz = -Math.pow(t, 2.0) * 0.055

        for (let ai = 0; ai <= segA; ai++) {
          const theta = (ai / segA) * Math.PI * 2
          // Front face (+Z, theta near PI/2) gets subtle furrowed brow & mouth fold creases
          const frontWeight = Math.max(0, Math.sin(theta))
          const browPinch =
            Math.exp(-Math.pow((t - 0.38) / 0.09, 2)) * frontWeight * -0.022
          const mouthFold =
            Math.exp(-Math.pow((t - 0.21) / 0.07, 2)) * frontWeight * -0.026
          const wrinkle = Math.sin(theta * 4 + t * 5.0) * 0.006 * (1 - t * 0.5)
          const r = Math.max(0.006, baseRadius + browPinch + mouthFold + wrinkle)

          const x = cx + Math.cos(theta) * r
          const z = cz + Math.sin(theta) * r
          const y = cy + Math.sin(theta * 2) * 0.008 * t
          positions.push(x, y, z)
        }
      }

      const stride = segA + 1
      for (let ri = 0; ri < rings; ri++) {
        for (let ai = 0; ai < segA; ai++) {
          const a = ri * stride + ai
          const b = a + 1
          const c = a + stride
          const d = c + 1
          indices.push(a, b, c, b, d, c)
        }
      }

      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      geo.setIndex(indices)
      geo.computeVertexNormals()
      return geo
    }

    const hatBrim = new THREE.Mesh(trackGeo(buildHatBrimGeometry()), sortingHatMat)
    hatBrim.castShadow = true
    hatBrim.receiveShadow = true
    const hatCrown = new THREE.Mesh(trackGeo(buildHatCrownGeometry()), sortingHatMat)
    hatCrown.castShadow = true
    const hatBand = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.156, 0.168, 0.048, 28, 1, true)),
      sortingHatBandMat,
    )
    hatBand.position.set(0.005, 0.032, -0.002)
    const hatBuckle = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.048, 0.04, 0.016)),
      taxonomyTrimMat,
    )
    hatBuckle.position.set(0.005, 0.032, 0.162)

    sortingHatGroup.add(hatBrim, hatCrown, hatBand, hatBuckle)
    coatRackGroup.add(sortingHatGroup)
    scene.add(coatRackGroup)
    animatedProps.sortingHat = sortingHatGroup
    const taxonomyObj = registerSceneObject(coatRackGroup, {
      id: 'obj_station_taxonomy',
      titleZh: '藏書分類帽與木衣帽架',
      titleEn: 'Sorting Hat & Coat Rack',
      colorHex: '#5c3a21',
      weight: 'medium',
      material: 'wood',
      stationId: 'taxonomy',
    })

    // Landmark 2: 工作臺 ([-3.5, 3.2]) — Mini Robot perched atop cabinet table
    const wbX = -3.5
    const wbZ = 3.2
    const workbenchTableGroup = buildManorCabinetTable(wbX, wbZ, 1.45, 0.82, workbenchBrassMat, 0.78)
    registerSceneObject(workbenchTableGroup, {
      id: 'obj_workbench_table',
      titleZh: 'AI 工作臺桃花心木櫃桌',
      titleEn: 'Workbench Mahogany Cabinet',
      colorHex: '#6b3f1c',
      weight: 'heavy',
      material: 'wood',
    })
    const miniRobot = new THREE.Group()
    miniRobot.position.set(wbX, 0.78, wbZ)
    miniRobot.rotation.y = 0.58

    const robotPad = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.23, 0.016, 24)), workbenchBrassMat)
    robotPad.position.y = 0.008
    robotPad.receiveShadow = true
    miniRobot.add(robotPad)

    // Legs & feet
    const rFootGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.036, 0.12))
    const rLegGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.032, 0.1, 12))
    const rKneeGeo = trackGeo(new THREE.TorusGeometry(0.032, 0.009, 8, 16))
    for (const sx of [-1, 1] as const) {
      const foot = new THREE.Mesh(rFootGeo, robotJointMat)
      foot.position.set(sx * 0.058, 0.034, 0.01)
      foot.castShadow = true
      const leg = new THREE.Mesh(rLegGeo, robotBodyMat)
      leg.position.set(sx * 0.058, 0.1, 0)
      leg.castShadow = true
      const knee = new THREE.Mesh(rKneeGeo, workbenchBrassMat)
      knee.rotation.x = Math.PI / 2
      knee.position.set(sx * 0.058, 0.095, 0)
      miniRobot.add(foot, leg, knee)
    }

    // Torso & glowing core chest screen
    const rWaist = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.082, 0.075, 0.028, 16)), workbenchBrassMat)
    rWaist.position.y = 0.155
    const rTorso = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.2, 0.18, 0.14)), robotBodyMat)
    rTorso.position.y = 0.255
    rTorso.castShadow = true
    const rChestScreen = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.13, 0.095, 0.015)), robotVisorMat)
    rChestScreen.position.set(0, 0.255, 0.068)
    const rChestRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.028, 0.006, 8, 20)), workbenchBrassMat)
    rChestRing.position.set(0, 0.255, 0.077)
    const rChestCore = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.021, 0.021, 0.01, 16)), robotEyeMat)
    rChestCore.rotation.x = Math.PI / 2
    rChestCore.position.set(0, 0.255, 0.077)
    const rCollar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.055, 0.072, 0.026, 16)), workbenchBrassMat)
    rCollar.position.y = 0.355
    miniRobot.add(rWaist, rTorso, rChestScreen, rChestRing, rChestCore, rCollar)

    // Left relaxed arm
    const rShoulderGeo = trackGeo(new THREE.SphereGeometry(0.03, 12, 10))
    const rArmGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.13, 10))
    const rHandGeo = trackGeo(new THREE.TorusGeometry(0.024, 0.009, 8, 14, Math.PI * 1.45))

    const leftArmGroup = new THREE.Group()
    leftArmGroup.position.set(-0.125, 0.315, 0)
    const lShoulder = new THREE.Mesh(rShoulderGeo, workbenchBrassMat)
    const lUpper = new THREE.Mesh(rArmGeo, robotBodyMat)
    lUpper.position.y = -0.068
    lUpper.castShadow = true
    const lHand = new THREE.Mesh(rHandGeo, robotJointMat)
    lHand.position.set(0, -0.142, 0.008)
    lHand.rotation.y = Math.PI / 2
    lHand.rotation.z = -Math.PI * 0.25
    leftArmGroup.add(lShoulder, lUpper, lHand)
    miniRobot.add(leftArmGroup)

    // Right waving arm
    const robotRightArm = new THREE.Group()
    robotRightArm.position.set(0.125, 0.315, 0)
    const rShoulder = new THREE.Mesh(rShoulderGeo, workbenchBrassMat)
    const rUpper = new THREE.Mesh(rArmGeo, robotBodyMat)
    rUpper.position.y = -0.068
    rUpper.castShadow = true
    const rHand = new THREE.Mesh(rHandGeo, robotJointMat)
    rHand.position.set(0, -0.142, 0.008)
    rHand.rotation.y = Math.PI / 2
    rHand.rotation.z = -Math.PI * 0.25
    robotRightArm.add(rShoulder, rUpper, rHand)
    robotRightArm.rotation.z = 2.35
    robotRightArm.rotation.x = 0.22
    miniRobot.add(robotRightArm)

    // Head with visor, glowing cyan eyes, brass ear caps & antenna
    const robotHead = new THREE.Group()
    robotHead.position.set(0, 0.435, 0)
    const headBox = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.145, 0.155)), robotBodyMat)
    headBox.castShadow = true
    const visor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.095, 0.018)), robotVisorMat)
    visor.position.set(0, 0.004, 0.075)
    const eyeGeo = trackGeo(new THREE.SphereGeometry(0.02, 12, 12))
    for (const sx of [-1, 1] as const) {
      const eye = new THREE.Mesh(eyeGeo, robotEyeMat)
      eye.position.set(sx * 0.044, 0.012, 0.082)
      const ear = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.024, 14)), workbenchBrassMat)
      ear.rotation.z = Math.PI / 2
      ear.position.set(sx * 0.118, 0.004, 0)
      robotHead.add(eye, ear)
    }
    const smileBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.045, 0.009, 0.01)), robotEyeMat)
    smileBar.position.set(0, -0.026, 0.084)
    const antBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.022, 0.028, 0.018, 12)), workbenchBrassMat)
    antBase.position.y = 0.08
    const antStem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.006, 0.008, 0.065, 8)), workbenchBrassMat)
    antStem.position.y = 0.115
    const antTip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.02, 12, 12)), robotAntennaMat)
    antTip.position.y = 0.154
    robotHead.add(headBox, visor, smileBar, antBase, antStem, antTip)
    miniRobot.add(robotHead)

    scene.add(miniRobot)
    animatedProps.robot = { group: miniRobot, head: robotHead, rightArm: robotRightArm, baseY: 0.78 }
    const workbenchRobotObj = registerSceneObject(miniRobot, {
      id: 'obj_station_workbench',
      titleZh: '工作臺迷你機器人',
      titleEn: 'Workbench Mini Robot',
      colorHex: '#c59b48',
      weight: 'light',
      material: 'metal',
      stationId: 'workbench',
    })

    // Landmark 3: 品味羅盤 ([2.8, -12.6], Southeast of Taste Map) — Traditional Chinese Golden Feng Shui Luopan on display stand
    const compassX = 2.8
    const compassZ = -12.6
    const compassGroup = new THREE.Group()
    compassGroup.position.set(compassX, 0, compassZ)
    const compassTop = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.62, 0.62, 0.06, 24)), walnutMat)
    compassTop.position.set(0, 0.75, 0)
    compassTop.castShadow = true
    compassTop.receiveShadow = true
    const compassBand = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.64, 0.64, 0.025, 24)), compassRimMat)
    compassBand.position.set(0, 0.725, 0)
    const compassPedestal = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.09, 0.14, 0.64, 14)), espressoMat)
    compassPedestal.position.set(0, 0.4, 0)
    const compassBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.38, 0.09, 18)), espressoMat)
    compassBase.position.set(0, 0.045, 0)
    compassGroup.add(compassTop, compassBand, compassPedestal, compassBase)

    const luopanStand = new THREE.Group()
    luopanStand.position.set(0, 0.78, 0)
    luopanStand.rotation.y = -0.55

    // Walnut & brass angled easel cradle supporting the golden Luopan plate
    const cradleBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.46, 0.028, 0.34)), espressoMat)
    cradleBase.position.set(0, 0.014, 0)
    const cradleBackProp = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.18, 0.04)), espressoMat)
    cradleBackProp.position.set(0, 0.1, -0.11)
    cradleBackProp.rotation.x = -0.3
    const cradleFrontLip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.026, 0.032)), compassRimMat)
    cradleFrontLip.position.set(0, 0.036, 0.19)
    luopanStand.add(cradleBase, cradleBackProp, cradleFrontLip)

    const luopanPlateGroup = new THREE.Group()
    luopanPlateGroup.position.set(0, 0.18, 0)
    luopanPlateGroup.rotation.x = 0.38

    const luopanDisc = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.43, 0.445, 0.036, 48)),
      [compassRimMat, luopanTopMat, compassRimMat],
    )
    luopanDisc.castShadow = true
    luopanDisc.receiveShadow = true
    luopanPlateGroup.add(luopanDisc)

    const luopanOuterBezel = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.436, 0.015, 12, 48)),
      compassRimMat,
    )
    luopanOuterBezel.rotation.x = Math.PI / 2
    luopanOuterBezel.position.y = 0.015
    luopanPlateGroup.add(luopanOuterBezel)

    const heavenPoolBezel = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.132, 0.016, 14, 36)),
      compassRimMat,
    )
    heavenPoolBezel.rotation.x = Math.PI / 2
    heavenPoolBezel.position.y = 0.024
    luopanPlateGroup.add(heavenPoolBezel)

    const compassNeedle = new THREE.Group()
    compassNeedle.position.y = 0.028
    const needleSouthRed = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.011, 0.095, 4)),
      compassNeedleMat,
    )
    needleSouthRed.rotation.x = Math.PI / 2
    needleSouthRed.position.z = 0.048
    const needleNorthSilver = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(0.011, 0.095, 4)),
      luopanSilverMat,
    )
    needleNorthSilver.rotation.x = -Math.PI / 2
    needleNorthSilver.position.z = -0.048
    const needleCap = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 0.014, 16)),
      compassRimMat,
    )
    compassNeedle.add(needleSouthRed, needleNorthSilver, needleCap)
    luopanPlateGroup.add(compassNeedle)

    const heavenPoolGlass = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.128, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.3)),
      luopanGlassMat,
    )
    heavenPoolGlass.scale.set(1, 0.42, 1)
    heavenPoolGlass.position.y = -0.02
    luopanPlateGroup.add(heavenPoolGlass)

    luopanStand.add(luopanPlateGroup)
    compassGroup.add(luopanStand)
    scene.add(compassGroup)
    animatedProps.compassNeedle = compassNeedle
    const compassObj = registerSceneObject(compassGroup, {
      id: 'obj_station_compass',
      titleZh: '中式金雕品味羅盤',
      titleEn: 'Golden Taste Compass Stand',
      colorHex: '#c59b48',
      weight: 'medium',
      material: 'metal',
      stationId: 'compass',
    })

    // Landmark 4: 品味地圖 ([0, 1.62, -15.8]) — Gilded Celestial Globe on Baroque Sculpted Stand & Blue Enamel Pedestal
    const celestialMapStand = new THREE.Group()
    celestialMapStand.position.set(0, 0, -15.8)

    // Stepped Royal-Blue & Gold Plinth Base with 4 Lion-Claw Feet
    const plinthFootRim = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.68, 0.72, 0.05, 40)),
      mapGoldMat,
    )
    plinthFootRim.position.y = 0.055
    plinthFootRim.castShadow = true
    plinthFootRim.receiveShadow = true
    const plinthBlueDrum = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.64, 0.67, 0.14, 40)),
      mapBlueEnamelMat,
    )
    plinthBlueDrum.position.y = 0.15
    plinthBlueDrum.castShadow = true
    const plinthMidRim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.645, 0.022, 10, 44)),
      mapGoldMat,
    )
    plinthMidRim.rotation.x = Math.PI / 2
    plinthMidRim.position.y = 0.22
    const plinthUpperBlue = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.55, 0.61, 0.07, 36)),
      mapBlueEnamelMat,
    )
    plinthUpperBlue.position.y = 0.255
    const plinthTopBead = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.545, 0.02, 10, 40)),
      mapGoldMat,
    )
    plinthTopBead.rotation.x = Math.PI / 2
    plinthTopBead.position.y = 0.292
    const plinthGoldMound = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.52, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.42)),
      mapGoldMat,
    )
    plinthGoldMound.scale.set(1, 0.34, 1)
    plinthGoldMound.position.y = 0.285
    celestialMapStand.add(
      plinthFootRim,
      plinthBlueDrum,
      plinthMidRim,
      plinthUpperBlue,
      plinthTopBead,
      plinthGoldMound,
    )

    // Four sculpted gilded lion-mask / claw corner feet
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2
      const footGrp = new THREE.Group()
      footGrp.rotation.y = a
      const claw = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.068, 12, 10)), mapGoldMat)
      claw.scale.set(1.15, 0.72, 1.35)
      claw.position.set(0, 0.048, 0.72)
      const lionBoss = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.082, 12, 12)), mapGoldMat)
      lionBoss.scale.set(1.05, 1.12, 0.75)
      lionBoss.position.set(0, 0.145, 0.675)
      footGrp.add(claw, lionBoss)
      celestialMapStand.add(footGrp)
    }

    // Perimeter ornate twisted filigree ring on top of the mound
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const coil = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.095, 0.02, 8, 18)), mapGoldMat)
      coil.position.set(Math.sin(a) * 0.41, 0.355, Math.cos(a) * 0.41)
      coil.rotation.y = a
      coil.rotation.x = 0.42
      celestialMapStand.add(coil)
    }

    // Central intertwined twisted 3-strand golden trunk (y = 0.40 .. 1.18)
    for (let s = 0; s < 3; s++) {
      const phase = (s * Math.PI * 2) / 3
      const trunkPts: THREE.Vector3[] = []
      for (let k = 0; k <= 12; k++) {
        const t = k / 12
        const y = 0.4 + t * 0.78
        const r = 0.065 * (1 - 0.35 * Math.sin(t * Math.PI))
        const ang = phase + t * Math.PI * 2.2
        trunkPts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r))
      }
      const trunkMesh = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trunkPts), 24, 0.028, 8, false)),
        mapGoldMat,
      )
      trunkMesh.castShadow = true
      celestialMapStand.add(trunkMesh)
    }

    // Four lower sweeping baroque buttress arms + four grand upper cradling dragon-scroll arms
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4
      const armGrp = new THREE.Group()
      armGrp.rotation.y = a

      const lowerPts = [
        new THREE.Vector3(0.44, 0.41, 0),
        new THREE.Vector3(0.49, 0.56, 0.05),
        new THREE.Vector3(0.28, 0.68, 0.02),
        new THREE.Vector3(0.11, 0.92, 0),
      ]
      const lowerArm = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lowerPts), 20, 0.026, 8, false)),
        mapGoldMat,
      )
      lowerArm.castShadow = true

      const lowerBoss = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.042, 10, 8)), mapGoldMat)
      lowerBoss.position.set(0.46, 0.55, 0.04)

      const upperPts = [
        new THREE.Vector3(0.08, 1.0, 0),
        new THREE.Vector3(0.26, 1.15, 0.04),
        new THREE.Vector3(0.48, 1.38, -0.02),
        new THREE.Vector3(0.56, 1.72, 0),
      ]
      const upperArm = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(upperPts), 24, 0.028, 8, false)),
        mapGoldMat,
      )
      upperArm.castShadow = true

      const finialCurl = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.046, 0.018, 8, 16, Math.PI * 1.4)),
        mapGoldMat,
      )
      finialCurl.position.set(0.575, 1.745, 0)
      finialCurl.rotation.z = -0.35

      const spurCurl = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.052, 0.015, 8, 16, Math.PI * 1.2)),
        mapGoldMat,
      )
      spurCurl.position.set(0.39, 1.32, 0.02)
      spurCurl.rotation.z = 0.8

      armGrp.add(lowerArm, lowerBoss, upperArm, finialCurl, spurCurl)
      celestialMapStand.add(armGrp)
    }

    // Front & rear sculpted S-curve filigree dragon accents hugging the lower sphere
    for (const dir of [-1, 1] as const) {
      const dragonPts = [
        new THREE.Vector3(0, 1.08, dir * 0.1),
        new THREE.Vector3(dir * 0.14, 1.24, dir * 0.34),
        new THREE.Vector3(dir * -0.06, 1.46, dir * 0.47),
        new THREE.Vector3(dir * 0.04, 1.72, dir * 0.455),
      ]
      const dragonRib = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(dragonPts), 24, 0.022, 8, false)),
        mapGoldMat,
      )
      const dragonCrest = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.05, 0.014, 8, 14, Math.PI * 1.3)),
        mapGoldMat,
      )
      dragonCrest.position.set(dir * 0.05, 1.73, dir * 0.46)
      dragonCrest.rotation.y = Math.PI / 2
      celestialMapStand.add(dragonRib, dragonCrest)
    }

    // Celestial Globe & Royal-Blue Enamel Meridian Assembly (centered at y = 1.76m)
    const celestialGlobeAssembly = new THREE.Group()
    celestialGlobeAssembly.position.set(0, 1.76, 0)

    const meridianBlueRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.5, 0.03, 14, 64)),
      mapBlueEnamelMat,
    )
    const meridianOuterGold = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.528, 0.009, 8, 64)),
      mapGoldMat,
    )
    const meridianInnerGold = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.472, 0.009, 8, 64)),
      mapGoldMat,
    )
    meridianBlueRing.rotation.y = 0.25
    meridianOuterGold.rotation.y = 0.25
    meridianInnerGold.rotation.y = 0.25

    const horizonRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.555, 0.012, 10, 64)),
      mapGoldMat,
    )
    horizonRing.rotation.x = Math.PI / 2

    const equatorBar = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.007, 0.007, 1.12, 10)),
      mapGoldMat,
    )
    equatorBar.rotation.z = Math.PI / 2

    const globeAxisPivot = new THREE.Group()
    globeAxisPivot.rotation.z = 0.408 // ~23.4° axial tilt
    const celestialGlobe = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.435, 40, 32)),
      mapGlobeMat,
    )
    celestialGlobe.castShadow = true
    const poleRod = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.009, 0.009, 1.02, 10)),
      mapGoldMat,
    )
    globeAxisPivot.add(celestialGlobe, poleRod)

    celestialGlobeAssembly.add(
      meridianBlueRing,
      meridianOuterGold,
      meridianInnerGold,
      horizonRing,
      equatorBar,
      globeAxisPivot,
    )
    celestialMapStand.add(celestialGlobeAssembly)
    scene.add(celestialMapStand)

    animatedProps.celestialGlobe = celestialGlobe
    animatedProps.celestialGlobeAssembly = celestialGlobeAssembly
    const mapGlobeObj = registerSceneObject(celestialMapStand, {
      id: 'obj_station_map',
      titleZh: '巴洛克鍍金品味天球儀',
      titleEn: 'Baroque Celestial Globe',
      colorHex: '#d4af57',
      weight: 'heavy',
      material: 'metal',
      stationId: 'map',
    })

    // Landmark 5: 書桌 ([-3.6, -0.6], closer to entrance & away from ladder, top y = 0.78m)
    const deskX = -3.6
    const deskZ = -0.6
    const deskGroup = new THREE.Group()
    deskGroup.position.set(deskX, 0, deskZ)
    const deskTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.95, 0.055, 1.8)), walnutMat)
    deskTop.position.set(0, 0.755, 0)
    deskTop.castShadow = true
    deskTop.receiveShadow = true
    const deskBlotter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.64, 0.012, 0.96)), darkLeatherMat)
    deskBlotter.position.set(0.05, 0.786, 0)
    const deskTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.98, 0.024, 1.83)), deskTrimMat)
    deskTrim.position.set(0, 0.72, 0)
    deskGroup.add(deskTop, deskBlotter, deskTrim)

    for (const dz of [-0.56, 0.56]) {
      const ped = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.82, 0.74, 0.48)), espressoMat)
      ped.position.set(0, 0.37, dz)
      ped.castShadow = true
      ped.receiveShadow = true
      const dPull = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.035, 0.035, 0.12)), deskTrimMat)
      dPull.position.set(0.42, 0.48, dz)
      deskGroup.add(ped, dPull)
    }
    scene.add(deskGroup)
    const deskObj = registerSceneObject(deskGroup, {
      id: 'obj_station_desk',
      titleZh: '胡桃木古典閱讀書桌',
      titleEn: 'Walnut Reading Desk',
      colorHex: '#6b3f1c',
      weight: 'heavy',
      material: 'wood',
      stationId: 'desk',
      hp: 5,
    })

    const deskOpenBookGroup = new THREE.Group()
    deskOpenBookGroup.position.set(deskX + 0.05, 0.81, deskZ)
    const openBookLeft = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 0.025, 0.34)), deskPageMat)
    openBookLeft.position.set(0, 0, -0.14)
    openBookLeft.rotation.z = 0.08
    const openBookRight = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 0.025, 0.34)), deskPageMat)
    openBookRight.position.set(0, 0, 0.14)
    openBookRight.rotation.z = -0.08
    deskOpenBookGroup.add(openBookLeft, openBookRight)
    scene.add(deskOpenBookGroup)
    registerSceneObject(deskOpenBookGroup, {
      id: 'obj_desk_open_book',
      titleZh: '桌面上攤開的精裝筆記',
      titleEn: 'Open Reading Ledger',
      colorHex: '#f5ecd8',
      weight: 'light',
      material: 'fabric',
      hp: 2,
    })

    const inkwellGroup = new THREE.Group()
    inkwellGroup.position.set(deskX - 0.2, 0.82, deskZ + 0.36)
    const inkwell = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.045, 0.06, 0.08, 12)), deskTrimMat)
    inkwellGroup.add(inkwell)
    scene.add(inkwellGroup)
    registerSceneObject(inkwellGroup, {
      id: 'obj_desk_inkwell',
      titleZh: '黃銅墨水瓶',
      titleEn: 'Brass Inkwell',
      colorHex: '#c59b48',
      weight: 'light',
      material: 'glass',
      hp: 1,
    })

    const deskPhoneGroup = new THREE.Group()
    deskPhoneGroup.position.set(deskX - 0.2, 0.83, deskZ - 0.58)
    const phoneBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 0.1, 0.16)), ironBronzeMat)
    const phoneHandset = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 8)), ironBronzeMat)
    phoneHandset.rotation.x = Math.PI / 2
    phoneHandset.position.set(0, 0.07, 0)
    deskPhoneGroup.add(phoneBase, phoneHandset)
    scene.add(deskPhoneGroup)
    registerSceneObject(deskPhoneGroup, {
      id: 'obj_desk_phone',
      titleZh: '復古青銅電話機',
      titleEn: 'Vintage Bronze Telephone',
      colorHex: '#3e2d1e',
      weight: 'light',
      material: 'metal',
      hp: 2,
    })

    const deskLampGroup = new THREE.Group()
    deskLampGroup.position.set(deskX - 0.26, 0.78, deskZ + 0.66)
    const deskLampStem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.02, 0.042, 0.3, 10)), deskTrimMat)
    deskLampStem.position.set(0, 0.15, 0)
    const deskLampShade = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.085, 0.13, 0.15, 12)), lampShadeMat)
    deskLampShade.position.set(0, 0.31, 0)
    deskLampGroup.add(deskLampStem, deskLampShade)
    scene.add(deskLampGroup)
    registerSceneObject(deskLampGroup, {
      id: 'obj_desk_lamp',
      titleZh: '書桌黃銅閱讀檯燈',
      titleEn: 'Brass Desk Lamp',
      colorHex: '#f6d598',
      weight: 'light',
      material: 'glass',
      hp: 1,
    })

    const buildWoodChair = (cx: number, cz: number, rotY: number, leather = false, idx = 0) => {
      const ch = new THREE.Group()
      ch.position.set(cx, 0, cz)
      ch.rotation.y = rotY
      const cLegGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.018, 0.42, 8))
      for (const [lx, lz] of [
        [-0.2, -0.2],
        [0.2, -0.2],
        [-0.2, 0.2],
        [0.2, 0.2],
      ]) {
        const leg = new THREE.Mesh(cLegGeo, espressoMat)
        leg.position.set(lx, 0.21, lz)
        ch.add(leg)
      }
      const seatMat = leather ? darkLeatherMat : creamUpholsteryMat
      const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.48, 0.08, 0.48)), seatMat)
      seat.position.set(0, 0.44, 0)
      const back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.46, 0.48, 0.07)), leather ? darkLeatherMat : espressoMat)
      back.position.set(0, 0.7, -0.2)
      ch.add(seat, back)
      scene.add(ch)
      registerSceneObject(ch, {
        id: `obj_desk_chair_${idx}`,
        titleZh: leather ? '書桌皮質扶手椅' : `書桌木椅 #${idx}`,
        titleEn: leather ? 'Leather Reading Chair' : `Wooden Chair #${idx}`,
        colorHex: leather ? '#251710' : '#efe5d6',
        weight: 'medium',
        material: 'wood',
      })
    }
    buildWoodChair(deskX - 0.98, deskZ, Math.PI / 2, true, 0)
    buildWoodChair(deskX + 1.15, deskZ - 0.44, -Math.PI / 2 + 0.15, false, 1)
    buildWoodChair(deskX + 1.15, deskZ + 0.44, -Math.PI / 2 - 0.15, false, 2)

    // Landmark 6: 整理知識 透明擬真玻璃白板 ([3.5, 3.2], wood frame + realistic clear glass + handwritten "Notes" + 3 small sticky notes)
    const wbBoardGroup = new THREE.Group()
    wbBoardGroup.position.set(3.5, 0, 3.2)
    wbBoardGroup.rotation.y = -0.35

    const whiteboardFrameBrassMat = trackMat(brassMat.clone())
    const whiteboardGlassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#d8f0f2',
        transparent: true,
        opacity: 0.14,
        roughness: 0.04,
        metalness: 0.05,
        ior: 1.52,
        reflectivity: 0.9,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        envMapIntensity: 1.6,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    )
    const glassEdgeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#88c4c8',
        transparent: true,
        opacity: 0.42,
        roughness: 0.12,
        metalness: 0.1,
      }),
    )

    // Rolling floor easel feet & brass casters
    for (const sx of [-0.78, 0.78] as const) {
      const footBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.055, 0.66)), espressoMat)
      footBar.position.set(sx, 0.065, 0)
      footBar.castShadow = true
      footBar.receiveShadow = true
      const upright = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.065, 1.88, 0.065)), walnutMat)
      upright.position.set(sx, 1.0, 0)
      upright.castShadow = true
      const cap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.04, 12)), whiteboardFrameBrassMat)
      cap.position.set(sx, 1.96, 0)
      wbBoardGroup.add(footBar, upright, cap)

      for (const cz of [-0.26, 0.26] as const) {
        const caster = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.028, 12)), whiteboardFrameBrassMat)
        caster.rotation.z = Math.PI / 2
        caster.position.set(sx, 0.028, cz)
        wbBoardGroup.add(caster)
      }
    }

    // Horizontal top/bottom wood rails, brass trim & marker tray
    const topRail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.62, 0.055, 0.065)), walnutMat)
    topRail.position.set(0, 1.86, 0)
    topRail.castShadow = true
    const botRail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.62, 0.055, 0.065)), walnutMat)
    botRail.position.set(0, 0.78, 0)
    botRail.castShadow = true
    const botBrassTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.64, 0.02, 0.075)), whiteboardFrameBrassMat)
    botBrassTrim.position.set(0, 0.81, 0)
    const markerTray = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.86, 0.024, 0.11)), walnutMat)
    markerTray.position.set(0, 0.78, 0.075)
    const eraser = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.095, 0.028, 0.045)), espressoMat)
    eraser.position.set(0.28, 0.806, 0.085)
    wbBoardGroup.add(topRail, botRail, botBrassTrim, markerTray, eraser)

    const markerColors = ['#1e293b', '#9d174d', '#0369a1']
    markerColors.forEach((col, i) => {
      const mMat = trackMat(new THREE.MeshStandardMaterial({ color: col, roughness: 0.35, metalness: 0.1 }))
      const marker = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.009, 0.009, 0.12, 10)), mMat)
      marker.rotation.z = Math.PI / 2
      marker.position.set(-0.26 + i * 0.15, 0.802, 0.09)
      wbBoardGroup.add(marker)
    })

    // Realistic Clear Transparent Tempered Glass Pane + Subtle Green-Tint Edge Bevel
    const glassPanel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.48, 1.0, 0.016)), whiteboardGlassMat)
    glassPanel.position.set(0, 1.32, 0)
    wbBoardGroup.add(glassPanel)

    for (const [ex, ey, ew, eh] of [
      [0, 1.825, 1.49, 0.014],
      [0, 0.815, 1.49, 0.014],
      [-0.742, 1.32, 0.014, 1.02],
      [0.742, 1.32, 0.014, 1.02],
    ] as const) {
      const bevel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(ew, eh, 0.022)), glassEdgeMat)
      bevel.position.set(ex, ey, 0)
      wbBoardGroup.add(bevel)
    }

    // Handwritten "Notes" Texture on Transparent Plane
    const notesCanvas = document.createElement('canvas')
    notesCanvas.width = 1024
    notesCanvas.height = 680
    const nCtx = notesCanvas.getContext('2d')
    if (nCtx) {
      nCtx.clearRect(0, 0, notesCanvas.width, notesCanvas.height)
      nCtx.save()
      nCtx.shadowColor = 'rgba(28, 16, 10, 0.55)'
      nCtx.shadowBlur = 8
      nCtx.shadowOffsetY = 3
      nCtx.strokeStyle = 'rgba(255, 250, 238, 0.94)'
      nCtx.fillStyle = 'rgba(255, 250, 238, 0.94)'
      nCtx.font = 'italic 104px "Segoe Script", "Brush Script MT", "Apple Chancery", Georgia, serif'
      nCtx.fillText('Notes', 92, 175)

      // Handwritten underline swoop
      nCtx.lineWidth = 4.5
      nCtx.lineCap = 'round'
      nCtx.beginPath()
      nCtx.moveTo(88, 202)
      nCtx.quadraticCurveTo(235, 190, 392, 204)
      nCtx.stroke()

      // Minimal faint handwritten bullets below "Notes"
      nCtx.strokeStyle = 'rgba(255, 248, 232, 0.65)'
      nCtx.lineWidth = 3.2
      for (const [yLine, wLine] of [
        [278, 240],
        [326, 185],
        [374, 215],
      ] as const) {
        nCtx.beginPath()
        nCtx.moveTo(106, yLine)
        nCtx.quadraticCurveTo(106 + wLine * 0.5, yLine - 5, 106 + wLine, yLine + 2)
        nCtx.stroke()
      }
      nCtx.restore()
    }
    const whiteboardNotesTex = new THREE.CanvasTexture(notesCanvas)
    whiteboardNotesTex.colorSpace = THREE.SRGBColorSpace
    disposables.push(whiteboardNotesTex)
    const whiteboardNotesMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: whiteboardNotesTex,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    const notesPlane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.44, 0.96)), whiteboardNotesMat)
    notesPlane.position.set(0, 1.32, 0.011)
    wbBoardGroup.add(notesPlane)

    // Minimal Faint Horizontal-Lined Texture for Small Sticky Notes
    const stickyCanvas = document.createElement('canvas')
    stickyCanvas.width = 128
    stickyCanvas.height = 128
    const sCtx = stickyCanvas.getContext('2d')
    if (sCtx) {
      sCtx.fillStyle = '#ffffff'
      sCtx.fillRect(0, 0, 128, 128)
      sCtx.fillStyle = 'rgba(120, 95, 65, 0.22)'
      sCtx.fillRect(14, 34, 88, 4)
      sCtx.fillRect(14, 56, 72, 4)
      sCtx.fillRect(14, 78, 82, 4)
    }
    const stickyNoteTex = new THREE.CanvasTexture(stickyCanvas)
    stickyNoteTex.colorSpace = THREE.SRGBColorSpace
    disposables.push(stickyNoteTex)

    // Only 3 Small Realistic Sticky Notes Clustered Neatly on Upper-Right
    const wbCardsGroup = new THREE.Group()
    wbCardsGroup.position.set(0, 1.32, 0.012)
    const cardSpecs: Array<{ x: number; y: number; color: string; rot: number }> = [
      { x: 0.42, y: 0.28, color: '#fef08a', rot: -0.05 },
      { x: 0.56, y: 0.24, color: '#fecdd3', rot: 0.06 },
      { x: 0.47, y: 0.12, color: '#d9f99d', rot: -0.03 },
    ]
    const cardMats: THREE.MeshStandardMaterial[] = []
    for (const cs of cardSpecs) {
      const cm = trackMat(
        new THREE.MeshStandardMaterial({
          map: stickyNoteTex,
          color: cs.color,
          emissive: cs.color,
          emissiveIntensity: 0.08,
          transparent: true,
          opacity: 0.94,
          roughness: 0.65,
          metalness: 0.02,
        }),
      )
      cardMats.push(cm)
      const cMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.11, 0.003)), cm)
      cMesh.position.set(cs.x, cs.y, 0)
      cMesh.rotation.z = cs.rot
      wbCardsGroup.add(cMesh)
    }
    wbBoardGroup.add(wbCardsGroup)
    scene.add(wbBoardGroup)
    animatedProps.whiteboardCards = wbCardsGroup
    const organizeBoardObj = registerSceneObject(wbBoardGroup, {
      id: 'obj_station_organize',
      titleZh: '知識整理玻璃白板',
      titleEn: 'Glass Whiteboard Easel',
      colorHex: '#88c4c8',
      weight: 'heavy',
      material: 'glass',
      stationId: 'organize',
    })

    const stationToObjectMap = new Map<string, SceneObjectEntry>([
      ['taxonomy', taxonomyObj],
      ['workbench', workbenchRobotObj],
      ['compass', compassObj],
      ['map', mapGlobeObj],
      ['desk', deskObj],
      ['organize', organizeBoardObj],
    ])

    // Landmark 7: AI 圖書管理員角色 (Floating holographic companion gliding autonomously in 1F central hall)
    const librarianGroup = new THREE.Group()
    librarianGroup.position.set(0.4, 0, 1.8)
    librarianGroup.rotation.y = 0.25

    // Seamless pastel holographic rainbow texture (mint, pastel pink, lavender, pearl, peach, sky)
    const holoCanvas = document.createElement('canvas')
    holoCanvas.width = 512
    holoCanvas.height = 512
    const hCtx = holoCanvas.getContext('2d')
    if (hCtx) {
      const grad = hCtx.createLinearGradient(0, 0, 512, 512)
      grad.addColorStop(0.0, '#a7f3d0')
      grad.addColorStop(0.18, '#93c5fd')
      grad.addColorStop(0.35, '#d8b4fe')
      grad.addColorStop(0.52, '#f9a8d4')
      grad.addColorStop(0.68, '#fed7aa')
      grad.addColorStop(0.84, '#f8fafc')
      grad.addColorStop(1.0, '#a7f3d0')
      hCtx.fillStyle = grad
      hCtx.fillRect(0, 0, 512, 512)

      // Soft vertical & diagonal iridescent silk streaks
      const streakGrad = hCtx.createLinearGradient(0, 512, 512, 0)
      streakGrad.addColorStop(0.0, 'rgba(249, 168, 212, 0.28)')
      streakGrad.addColorStop(0.25, 'rgba(167, 243, 208, 0.26)')
      streakGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.34)')
      streakGrad.addColorStop(0.75, 'rgba(147, 197, 253, 0.28)')
      streakGrad.addColorStop(1.0, 'rgba(249, 168, 212, 0.28)')
      hCtx.fillStyle = streakGrad
      hCtx.fillRect(0, 0, 512, 512)
    }
    const librarianHoloTex = new THREE.CanvasTexture(holoCanvas)
    librarianHoloTex.colorSpace = THREE.SRGBColorSpace
    librarianHoloTex.wrapS = THREE.RepeatWrapping
    librarianHoloTex.wrapT = THREE.RepeatWrapping
    librarianHoloTex.repeat.set(1.2, 1.2)
    disposables.push(librarianHoloTex)

    const librarianHoloBodyMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: librarianHoloTex,
        color: '#ffffff',
        emissive: '#f5d0fe',
        emissiveIntensity: 0.16,
        iridescence: 1.0,
        iridescenceIOR: 1.38,
        iridescenceThicknessRange: [180, 560],
        metalness: 0.22,
        roughness: 0.16,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.45,
      }),
    )
    const librarianHoloTrimMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        map: librarianHoloTex,
        color: '#fff8fb',
        emissive: '#c4b5fd',
        emissiveIntensity: 0.2,
        iridescence: 1.0,
        iridescenceIOR: 1.45,
        iridescenceThicknessRange: [220, 620],
        metalness: 0.52,
        roughness: 0.15,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.6,
      }),
    )
    const librarianEyeDarkMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1c141d',
        roughness: 0.2,
        metalness: 0.1,
      }),
    )
    const librarianEyeWhiteMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.25,
        metalness: 0.02,
      }),
    )

    const librarianModelAnchor = new THREE.Group()
    librarianModelAnchor.position.y = 0.48
    librarianGroup.add(librarianModelAnchor)
    scene.add(librarianGroup)
    animatedProps.librarian = librarianModelAnchor

    const ensurePlanarUVs = (geometry: THREE.BufferGeometry) => {
      if (geometry.attributes.uv) return
      const posAttr = geometry.attributes.position
      if (!posAttr) return
      geometry.computeBoundingBox()
      const bb = geometry.boundingBox
      const spanX = Math.max(0.001, (bb?.max.x ?? 1) - (bb?.min.x ?? 0))
      const spanY = Math.max(0.001, (bb?.max.y ?? 1) - (bb?.min.y ?? 0))
      const spanZ = Math.max(0.001, (bb?.max.z ?? 1) - (bb?.min.z ?? 0))
      const uvs = new Float32Array(posAttr.count * 2)
      for (let i = 0; i < posAttr.count; i++) {
        const vx = (posAttr.getX(i) - (bb?.min.x ?? 0)) / spanX
        const vy = (posAttr.getY(i) - (bb?.min.y ?? 0)) / spanY
        const vz = (posAttr.getZ(i) - (bb?.min.z ?? 0)) / spanZ
        uvs[i * 2] = (vx + vz) * 0.5
        uvs[i * 2 + 1] = vy
      }
      geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    }

    let isSceneUnmounted = false
    const glbLoader = new GLTFLoader()
    glbLoader.load(
      '/models/librarian.glb',
      (gltf) => {
        if (isSceneUnmounted) return
        const model = gltf.scene
        const box = new THREE.Box3().setFromObject(model)
        const size = new THREE.Vector3()
        box.getSize(size)
        const scale = 0.76 / Math.max(size.y, 0.01)
        model.scale.setScalar(scale)

        const scaledBox = new THREE.Box3().setFromObject(model)
        const center = new THREE.Vector3()
        scaledBox.getCenter(center)
        model.position.x -= center.x
        model.position.z -= center.z
        model.position.y -= scaledBox.min.y

        const finalBox = new THREE.Box3().setFromObject(model)
        const bodyH = finalBox.max.y - finalBox.min.y

        model.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const m = child as THREE.Mesh
            m.castShadow = true
            m.receiveShadow = true
            ensurePlanarUVs(m.geometry)

            const n = (m.name || '').toLowerCase()
            const matName =
              (Array.isArray(m.material) ? m.material[0]?.name : m.material?.name) || ''
            if (
              n.includes('左眼') ||
              n.includes('右眼') ||
              n.includes('嘴') ||
              n.includes('nurbs') ||
              matName.includes('Ink')
            ) {
              m.material = librarianEyeDarkMat
            } else if (n.includes('眼白') || matName.includes('Eye')) {
              m.material = librarianEyeWhiteMat
            } else if (
              n.includes('眼鏡') ||
              n.includes('髮箍') ||
              matName.includes('Brass') ||
              matName.includes('Burgundy')
            ) {
              m.material = librarianHoloTrimMat
            } else {
              m.material = librarianHoloBodyMat
            }
          }
        })

        // Iridescent Holographic Bowtie + Charm on floating librarian
        const bowtieGrp = new THREE.Group()
        bowtieGrp.position.set(0, finalBox.min.y + bodyH * 0.28, finalBox.max.z - 0.015)
        const bowWingGeo = trackGeo(new THREE.ConeGeometry(0.042, 0.075, 4))
        const leftWing = new THREE.Mesh(bowWingGeo, librarianHoloTrimMat)
        leftWing.rotation.z = -Math.PI / 2
        leftWing.position.x = -0.042
        const rightWing = new THREE.Mesh(bowWingGeo, librarianHoloTrimMat)
        rightWing.rotation.z = Math.PI / 2
        rightWing.position.x = 0.042
        const bowKnot = new THREE.Mesh(
          trackGeo(new THREE.SphereGeometry(0.022, 10, 10)),
          librarianHoloTrimMat,
        )
        bowtieGrp.add(leftWing, rightWing, bowKnot)

        const charmChain = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.008, 0.008, 0.08, 6)),
          librarianHoloTrimMat,
        )
        charmChain.position.set(finalBox.max.x - 0.04, finalBox.min.y + bodyH * 0.36, -0.04)
        const charmLantern = new THREE.Mesh(
          trackGeo(new THREE.OctahedronGeometry(0.036, 0)),
          librarianHoloTrimMat,
        )
        charmLantern.position.set(finalBox.max.x - 0.04, finalBox.min.y + bodyH * 0.28, -0.04)
        librarianModelAnchor.add(model, bowtieGrp, charmChain, charmLantern)
      },
      undefined,
      () => {
        if (isSceneUnmounted) return
        const fallbackBody = new THREE.Mesh(
          trackGeo(new THREE.SphereGeometry(0.26, 20, 16)),
          librarianHoloBodyMat,
        )
        fallbackBody.position.y = 0.32
        librarianModelAnchor.add(fallbackBody)
      },
    )

    // Orbiting dizzy stars above Librarian when stunned or KO'd
    const dizzyStarsGroup = new THREE.Group()
    dizzyStarsGroup.position.set(0, 1.06, 0)
    const dizzyStarMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#f59e0b',
        emissiveIntensity: 0.95,
        roughness: 0.25,
        metalness: 0.35,
      }),
    )
    const dizzyStarGeo = trackGeo(new THREE.OctahedronGeometry(0.052, 0))
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2
      const star = new THREE.Mesh(dizzyStarGeo, dizzyStarMat)
      star.position.set(Math.cos(angle) * 0.28, Math.sin(angle * 2) * 0.03, Math.sin(angle) * 0.28)
      star.scale.set(1, 1.25, 0.55)
      dizzyStarsGroup.add(star)
    }
    dizzyStarsGroup.visible = false
    librarianModelAnchor.add(dizzyStarsGroup)

    // 1F Central Atrium Floating Stroll State for AI Librarian
    const LIBRARIAN_WAYPOINTS: Array<[number, number]> = [
      [0.4, 1.8],
      [-1.3, -2.2],
      [1.2, -6.4],
      [-0.9, -9.8],
      [1.4, -1.6],
      [-1.2, 4.4],
      [0.8, 6.2],
      [-0.5, 0.2],
    ]
    const librarianWander = {
      waypointIdx: 1,
      mode: 'walking' as 'walking' | 'pausing',
      pauseTimer: 0,
    }

    const librarianCombat = {
      vx: 0,
      vy: 0,
      vz: 0,
      hitFlash: 0,
      tiltX: 0,
      tiltZ: 0,
      spinVel: 0,
      combo: 0,
      comboResetTimer: 0,
      dizzyTimer: 0,
      koTimer: 0,
      fleeTimer: 0,
      bubbleTimer: 0,
      bubbleText: '',
      hitWord: '',
      hitId: 0,
      mood: 'hurt' as 'hurt' | 'dizzy' | 'fleeing' | 'ko' | 'recovered',
      lastSyncedX: -999,
      lastSyncedY: -999,
      lastSyncedHitId: 0,
      lastSyncedMood: '',
    }

    const hitGeo = new THREE.SphereGeometry(0.9, 12, 12)
    const taxonomyHitGeo = trackGeo(new THREE.CylinderGeometry(0.56, 0.56, 2.35, 12))
    const mapHitGeo = new THREE.SphereGeometry(1.15, 12, 12)
    const deskHitGeo = new THREE.BoxGeometry(2.2, 1.35, 1.9)
    const organizeHitGeo = trackGeo(new THREE.BoxGeometry(1.8, 2.1, 0.85))
    const librarianHitGeo = trackGeo(new THREE.CylinderGeometry(0.52, 0.52, 1.15, 12))
    const doorHitGeo = new THREE.BoxGeometry(4.4, 4.9, 0.85)
    const hitMat = new THREE.MeshBasicMaterial({ visible: false })
    let librarianHitMesh: THREE.Mesh | null = null
    let librarianStationDef: StationDef | null = null
    let deskHitMesh: THREE.Mesh | null = null
    for (const st of stationDefs) {
      const geo =
        st.id === 'map'
          ? mapHitGeo
          : st.id === 'taxonomy'
          ? taxonomyHitGeo
          : st.id === 'desk'
          ? deskHitGeo
          : st.id === 'organize'
          ? organizeHitGeo
          : st.id === 'librarian'
          ? librarianHitGeo
          : st.id === 'exit_door'
          ? doorHitGeo
          : hitGeo
      const hit = new THREE.Mesh(geo, hitMat)
      hit.position.set(...st.pos)
      hit.userData = { kind: 'station', station: st }
      scene.add(hit)
      stationHitMeshes.push(hit)
      if (st.id === 'librarian') {
        librarianHitMesh = hit
        librarianStationDef = st
      } else if (st.id === 'desk') {
        deskHitMesh = hit
      }
    }

    // 7. Gentle Warm Golden Dust Motes
    const moteCount = 130
    const motePositions = new Float32Array(moteCount * 3)
    for (let i = 0; i < moteCount; i++) {
      motePositions[i * 3] = (Math.random() - 0.5) * 14.0
      motePositions[i * 3 + 1] = 0.8 + Math.random() * 12.0
      motePositions[i * 3 + 2] = -21.5 + Math.random() * 32
    }
    const moteGeo = new THREE.BufferGeometry()
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3))
    const moteMat = new THREE.PointsMaterial({
      map: dustTex,
      color: '#ffdf9e',
      size: 0.1,
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const motes = new THREE.Points(moteGeo, moteMat)
    scene.add(motes)

    // --- FPS Walk, Hardware Pointer Lock Crosshair Look, 3-Story Ladder Climbing & Raycasting ---
    const keysHeld = new Set<string>()
    const mouseNdc = new THREE.Vector2(99, 99)
    const pointer = { x: 0, y: 0 }
    const raycaster = new THREE.Raycaster()
    const ZERO_NDC = new THREE.Vector2(0, 0)

    const playerPos = new THREE.Vector3(...initPreset.pos)
    const lookTarget = new THREE.Vector3(...initPreset.lookAt)
    const computeInitialAngles = (pos: [number, number, number], target: [number, number, number]) => {
      const dx = target[0] - pos[0]
      const dy = target[1] - pos[1]
      const dz = target[2] - pos[2]
      const horiz = Math.sqrt(dx * dx + dz * dz) || 1
      return {
        yaw: Math.atan2(-dx, -dz),
        pitch: Math.atan2(dy, horiz),
      }
    }
    let { yaw: camYaw, pitch: camPitch } = computeInitialAngles(initPreset.pos, initPreset.lookAt)
    let smoothYaw = camYaw
    let smoothPitch = camPitch
    let camFov = displaySettings.fov
    let lastMouseX = window.innerWidth / 2
    let lastMouseY = window.innerHeight / 2
    let rawCursorX = window.innerWidth / 2
    let rawCursorY = window.innerHeight / 2
    let hasLastMouse = false
    let cursorOverUi = false
    let lastObservedMode = targetModeRef.current
    let wasExploring = useSpatialStore.getState().exploreMode
    let floorLevel: FloorLevel = 1
    let climbCooldown = 0
    let lastPointerLockExitAt = 0
    let suppressNextMouseUp = false
    let mouseDownStartedInHall = false
    let managedHallCursor = false

    const climbAnim: ClimbAnimState = {
      active: false,
      fromFloor: 1,
      toFloor: 2,
      tier: 1,
      side: 'left',
      progress: 0,
      duration: 1.5,
      startPos: new THREE.Vector3(),
      startYaw: 0,
      startPitch: 0,
    }

    type HoveredRef =
      | { kind: 'left_book'; instanceId: number }
      | { kind: 'right_book'; instanceId: number }
      | { kind: 'prop_book'; entry: PropBookEntry }
      | { kind: 'thrown_book'; entry: ThrownBookEntry }
      | { kind: 'scene_object'; entry: SceneObjectEntry }
      | { kind: 'station'; mesh: THREE.Mesh }
      | { kind: 'shelf_bay'; side: 'left' | 'right'; bayIdx: number }
      | null

    let hoveredRef: HoveredRef = null
    const EYE_HEIGHT = 1.72
    let playerFeetY = 0
    let verticalVel = 0
    const JUMP_SPEED = 5.6
    const GRAVITY = 15.0
    let shiftHoldTimer = 0
    let nearLadderTarget: { side: 'left' | 'right'; tier: 1 | 2; direction: 'up' | 'down' } | null = null

    const getSupportFloorY = (x: number, z: number, feetY: number): number => {
      const in3FDeck = z >= -23.9 && z <= 11.25 && (Math.abs(x) >= 6.75 || z <= -21.75)
      if (in3FDeck && feetY >= 8.25) return 8.6
      const in2FDeck = z >= -23.9 && z <= 11.25 && (Math.abs(x) >= 5.35 || z <= -20.55)
      if (in2FDeck && feetY >= 3.95) return 4.3
      return 0.0
    }

    const tryAcquirePointerLock = () => {
      try {
        Promise.resolve(renderer.domElement.requestPointerLock?.()).catch(() => {})
      } catch {
        // Fallback relative delta remains active if browser declines Pointer Lock
      }
    }

    const startLadderClimb = (side: 'left' | 'right', tier: 1 | 2, direction: 'up' | 'down') => {
      if (climbAnim.active) return
      playerFeetY = floorLevel === 3 ? 8.6 : floorLevel === 2 ? 4.3 : 0
      verticalVel = 0
      shiftHoldTimer = 0
      useSpatialStore.getState().setNearLadderPrompt(null)
      climbAnim.active = true
      climbAnim.tier = tier
      climbAnim.side = side
      climbAnim.fromFloor = floorLevel
      climbAnim.toFloor =
        tier === 1
          ? direction === 'up'
            ? 2
            : 1
          : direction === 'up'
          ? 3
          : 2
      climbAnim.progress = 0
      climbAnim.startPos.copy(playerPos)
      climbAnim.startYaw = camYaw
      climbAnim.startPitch = camPitch
    }

    const isTypingFocused = () => {
      const el = document.activeElement
      if (!el) return false
      const tag = el.tagName.toLowerCase()
      return tag === 'input' || tag === 'textarea' || (el as HTMLElement).isContentEditable
    }

    const isInteractiveUiTarget = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false
      return Boolean(
        target.closest(
          'button, a, input, textarea, select, [role="button"], [data-spatial-hud="true"], [data-functional-ui="true"], header, nav',
        ),
      )
    }

    const isHallInteractive = (s = useSpatialStore.getState()) =>
      s.exploreMode &&
      targetModeRef.current !== 'auth' &&
      !s.tutorialOpen &&
      !s.inspectedCatalogItem &&
      !s.taxonomyOpen &&
      !s.librarianOpen &&
      !s.pendingBookDrop &&
      s.exitDoorStep === null

    const onRequestLookLock = () => {
      const state = useSpatialStore.getState()
      if (!state.exploreMode) return
      state.setMouseMode('look')
      lastMouseX = rawCursorX
      lastMouseY = rawCursorY
      hasLastMouse = true
      mouseNdc.set(0, 0)
      tryAcquirePointerLock()
    }

    const onPointerLockChange = () => {
      const locked = document.pointerLockElement === renderer.domElement
      useSpatialStore.getState().setPointerLocked(locked)
      if (!locked) {
        hasLastMouse = false
        if (useSpatialStore.getState().mouseMode === 'look') {
          lastPointerLockExitAt = performance.now()
          useSpatialStore.getState().setMouseMode('interact')
        }
      }
    }

    const bookSwing = {
      active: false,
      progress: 0,
      duration: 0.36,
      hitChecked: false,
    }
    const fistPunch = {
      active: false,
      side: 1 as 1 | -1,
      progress: 0,
      duration: 0.26,
      hitChecked: false,
    }
    let throwChargeActive = false
    let throwChargeStart = 0
    const camShake = { intensity: 0, pitchKick: 0, rollKick: 0 }

    const spawnImpactVfx = (pos: THREE.Vector3, colors: string[], count = 12, withRing = true) => {
      if (impactParticles.length > 96) return
      for (let i = 0; i < count; i++) {
        const c = colors[i % colors.length]
        const mat = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.95 })
        const mesh = new THREE.Mesh(impactShardGeo, mat)
        mesh.position.copy(pos)
        const angle = Math.random() * Math.PI * 2
        const elev = (Math.random() - 0.15) * 3.8
        const spd = 2.0 + Math.random() * 4.0
        const vel = new THREE.Vector3(Math.cos(angle) * spd, elev, Math.sin(angle) * spd)
        scene.add(mesh)
        impactParticles.push({ mesh, mat, vel, age: 0, maxAge: 0.38 + Math.random() * 0.18 })
      }
      if (withRing) {
        const ringMat = new THREE.MeshBasicMaterial({
          color: colors[0] ?? '#fbbf24',
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
        const ringMesh = new THREE.Mesh(impactRingGeo, ringMat)
        ringMesh.position.copy(pos)
        ringMesh.lookAt(camera.position)
        scene.add(ringMesh)
        impactParticles.push({
          mesh: ringMesh,
          mat: ringMat,
          vel: new THREE.Vector3(),
          age: 0,
          maxAge: 0.28,
          isRing: true,
        })
      }
    }

    const pickLibrarianQuip = (
      kind: 'punch' | 'brick_smash' | 'book_throw',
      combo: number,
      isKo: boolean,
    ) => {
      const isEn = useI18nStore.getState().locale === 'en'
      if (isKo) {
        return {
          text: isEn
            ? 'System rebooting... please treat library staff gently! 💫'
            : '系統當機重開機中…請勿把精裝書當板磚使！💫',
          hitWord: 'K.O.!!',
          mood: 'ko' as const,
        }
      }
      if (combo >= 4 && combo % 2 === 0) {
        return {
          text: isEn
            ? "Help! I'm just a research assistant, not a punching bag!"
            : '救命啊！我是圖書管理員不是沙包！',
          hitWord: isEn ? 'FLEE!' : '快逃!',
          mood: 'fleeing' as const,
        }
      }
      if (kind === 'brick_smash') {
        const lines = isEn
          ? [
              'Ow! That hits like a literal brick!',
              'Knowledge (and furniture) is heavy!!',
              'Hey! Stop smashing things into me!',
            ]
          : [
              '哎呀！這下砸得太沉了吧！',
              '知識就是力量…但不是這樣砸的啊！',
              '住手！別拿東西當板磚揮啊！',
            ]
        return {
          text: lines[combo % lines.length],
          hitWord: isEn ? 'BONK!' : '板磚暴擊!',
          mood: combo >= 3 ? ('dizzy' as const) : ('hurt' as const),
        }
      }
      if (kind === 'book_throw') {
        const lines = isEn
          ? [
              'Bullseye?! Who throws a peer-reviewed tome!',
              'Oof! Flying literature incoming!',
              'Catching knowledge the hard way!',
            ]
          : [
              '正中紅心？！誰這樣丟文獻的！',
              '嗚哇！這本書的動能超標了！',
              '接書接得好痛啊！',
            ]
        return {
          text: lines[combo % lines.length],
          hitWord: isEn ? 'THWACK!' : '正中紅心!',
          mood: combo >= 3 ? ('dizzy' as const) : ('hurt' as const),
        }
      }
      const lines = isEn
        ? [
            'Hey! Stop punching the hologram!',
            'Ow! My iridescent aura is flickering!',
            'Library rules: no brawling in the atrium!',
          ]
        : [
            '喂！別打我的全息投影啊！',
            '痛痛痛！幻彩塗層要掉了啦！',
            '館內禁止毆打管理員！',
          ]
      return {
        text: lines[combo % lines.length],
        hitWord: isEn ? 'POW!' : '啪!',
        mood: combo >= 3 ? ('dizzy' as const) : ('hurt' as const),
      }
    }

    const applyLibrarianHit = (
      kind: 'punch' | 'brick_smash' | 'book_throw',
      dir: THREE.Vector3,
      impactPos: THREE.Vector3,
      power = 0.6,
    ) => {
      playLibrarianHitSound(kind)
      const isReduced = reducedMotion || displaySettings.reduceMotion
      if (!isReduced) {
        camShake.intensity = Math.max(
          camShake.intensity,
          kind === 'brick_smash' ? 0.045 : kind === 'punch' ? 0.032 : 0.018,
        )
      }

      const vfxColors =
        kind === 'brick_smash'
          ? ['#fbbf24', '#f43f5e', '#c4b5fd']
          : kind === 'book_throw'
          ? ['#38bdf8', '#fbbf24', '#f9a8d4']
          : ['#f9a8d4', '#a7f3d0', '#fde047']
      spawnImpactVfx(impactPos, vfxColors, kind === 'brick_smash' ? 16 : 12, true)

      librarianCombat.combo += 1
      librarianCombat.comboResetTimer = 6.5
      librarianCombat.hitFlash = 1.0

      const kbStrength =
        kind === 'brick_smash' ? 6.4 : kind === 'book_throw' ? 4.4 + power * 4.2 : 3.8
      const horizDir = new THREE.Vector3(dir.x, 0, dir.z)
      if (horizDir.lengthSq() < 0.001) {
        horizDir.set(
          librarianGroup.position.x - camera.position.x,
          0,
          librarianGroup.position.z - camera.position.z,
        )
      }
      horizDir.normalize()
      librarianCombat.vx += horizDir.x * kbStrength
      librarianCombat.vz += horizDir.z * kbStrength
      librarianCombat.vy = Math.max(librarianCombat.vy, kind === 'brick_smash' ? 3.2 : 2.1)
      librarianCombat.tiltX += (Math.random() - 0.5) * 0.7 + 0.35
      librarianCombat.tiltZ += (Math.random() - 0.5) * 0.9
      librarianCombat.spinVel = (Math.random() > 0.5 ? 1 : -1) * (kind === 'brick_smash' ? 13 : 8.5)

      const triggerKo = librarianCombat.combo >= 10 && librarianCombat.koTimer <= 0
      if (triggerKo) {
        librarianCombat.koTimer = 3.5
        librarianCombat.dizzyTimer = 3.5
        playLibrarianDizzySound()
      } else {
        if (librarianCombat.combo >= 3) {
          librarianCombat.dizzyTimer = Math.max(librarianCombat.dizzyTimer, 3.2)
        }
        if (librarianCombat.combo >= 4) {
          librarianCombat.fleeTimer = Math.max(librarianCombat.fleeTimer, 4.2)
        }
      }

      const quip = pickLibrarianQuip(kind, librarianCombat.combo, triggerKo)
      librarianCombat.bubbleText = quip.text
      librarianCombat.hitWord = quip.hitWord
      librarianCombat.mood = quip.mood
      librarianCombat.bubbleTimer = triggerKo ? 3.5 : 2.5
      librarianCombat.hitId += 1
    }

    const zeroInstMatrix = new THREE.Matrix4().makeScale(0, 0, 0)

    const damageSceneObject = (
      entry: SceneObjectEntry,
      dmg: number,
      impactPos: THREE.Vector3,
      knockDir?: THREE.Vector3,
    ) => {
      if (entry.state === 'destroyed' || entry.state === 'held') return
      entry.hp -= dmg
      entry.shakeTimer = 0.25
      bumpChaos(entry.id)
      if (knockDir && (entry.state === 'thrown' || entry.state === 'settled')) {
        const push = entry.weight === 'heavy' ? 3.0 : entry.weight === 'medium' ? 5.2 : 7.5
        entry.vel.addScaledVector(knockDir, push)
        entry.vel.y = Math.max(entry.vel.y, 2.5)
        entry.state = 'thrown'
      }
      if (entry.hp <= 0) {
        entry.state = 'destroyed'
        entry.group.visible = false
        entry.hitMesh.visible = false
        if (entry.linkedLight) entry.linkedLight.intensity = 0
        playMaterialBreakSound(entry.material)
        spawnDebris(impactPos, entry.material, entry.debrisColors, entry.weight === 'heavy' ? 20 : 14)
        spawnImpactVfx(impactPos, entry.debrisColors, 12, true)
      } else {
        if (entry.material === 'glass') playGlassShatterSound()
        else if (entry.weight === 'heavy') playHeavySmashSound()
        else playBookBounceSound(0.95)
        spawnDebris(impactPos, entry.material, entry.debrisColors, 5)
        spawnImpactVfx(impactPos, entry.debrisColors, 8, false)
      }
    }

    const damageArch = (entry: DestructibleArchEntry, dmg: number, impactPos: THREE.Vector3) => {
      if (entry.destroyed) return
      entry.hp -= dmg
      entry.shakeTimer = 0.24
      bumpChaos(entry.id)
      if (entry.hp <= 0) {
        entry.destroyed = true
        for (const obj of entry.objects) obj.visible = false
        if (entry.linkedLight) entry.linkedLight.intensity = 0
        playMaterialBreakSound(entry.material)
        spawnDebris(impactPos, entry.material, entry.debrisColors, 22)
        spawnImpactVfx(impactPos, entry.debrisColors, 14, true)
      } else {
        if (entry.material === 'glass') playGlassShatterSound()
        else if (entry.material === 'stone') playStoneBreakSound()
        else playWoodBreakSound()
        spawnDebris(impactPos, entry.material, entry.debrisColors, 6)
        spawnImpactVfx(impactPos, entry.debrisColors, 7, false)
      }
    }

    const damageBookcaseBay = (side: 'left' | 'right', bayIdx: number, impactPos: THREE.Vector3) => {
      const bay = WING_SHELF_BAYS[bayIdx]
      if (!bay) return
      const floorIdx = bay.floor - 1
      const rowKey = `${side}:${floorIdx}:${bay.rowIdx}`
      if (brokenRowKeys.has(rowKey)) return
      brokenRowKeys.add(rowKey)
      bumpChaos(`row:${rowKey}`)

      const wingIdx = side === 'left' ? 0 : 1
      const rowGlobalIdx = wingIdx * 18 + floorIdx * 6 + bay.rowIdx
      for (const im of [rowPlinthInst, rowBackInst, rowCrownInst, rowGoldTrimInst, rowRiserInst]) {
        im.setMatrixAt(rowGlobalIdx, zeroInstMatrix)
        im.instanceMatrix.needsUpdate = true
      }
      for (let k = 0; k < 6; k++) {
        rowShelfInst.setMatrixAt(rowGlobalIdx * 6 + k, zeroInstMatrix)
        rowDividerInst.setMatrixAt(rowGlobalIdx * 6 + k, zeroInstMatrix)
      }
      rowShelfInst.instanceMatrix.needsUpdate = true
      rowDividerInst.instanceMatrix.needsUpdate = true
      for (let k = 0; k < 2; k++) {
        rowEndCapInst.setMatrixAt(rowGlobalIdx * 2 + k, zeroInstMatrix)
      }
      rowEndCapInst.instanceMatrix.needsUpdate = true

      playWoodBreakSound()
      spawnDebris(
        impactPos,
        'wood',
        ['#6b3f1c', '#3b1f0e', '#c59b48', '#8b1e24', '#1f4a38'],
        24,
      )
      spawnImpactVfx(impactPos, ['#fbbf24', '#8b1e24', '#6b3f1c'], 16, true)
      rebuildRealShelves()
    }

    const damageLantern = (lanternIdx: number, impactPos: THREE.Vector3) => {
      if (brokenLanternIndices.has(lanternIdx)) return
      brokenLanternIndices.add(lanternIdx)
      bumpChaos(`lantern:${lanternIdx}`)
      lanternStemInst.setMatrixAt(lanternIdx, zeroInstMatrix)
      lanternShadeInst.setMatrixAt(lanternIdx, zeroInstMatrix)
      lanternStemInst.instanceMatrix.needsUpdate = true
      lanternShadeInst.instanceMatrix.needsUpdate = true
      playGlassShatterSound()
      spawnDebris(impactPos, 'glass', ['#fde68a', '#f6d598', '#c59b48'], 10)
      spawnImpactVfx(impactPos, ['#fbbf24', '#fffbeb'], 10, true)
    }

    const getHeldWeaponMeta = () => {
      const held = useSpatialStore.getState().heldBook
      if (!held) return { dmg: 1, isHeavy: false, knockMult: 1 }
      if (held.kind === 'scene_object') {
        const w = held.weight
        return {
          dmg: w === 'heavy' ? 3 : w === 'medium' ? 2 : 1.5,
          isHeavy: w === 'heavy',
          knockMult: w === 'heavy' ? 1.55 : w === 'medium' ? 1.2 : 1.0,
        }
      }
      return { dmg: 1.5, isHeavy: false, knockMult: 1.0 }
    }

    const resolveMeleeHit = (kind: 'punch' | 'brick_smash') => {
      const weapon = getHeldWeaponMeta()
      const range = kind === 'brick_smash' ? (weapon.isHeavy ? 4.1 : 3.55) : 3.0
      const dmg = kind === 'brick_smash' ? weapon.dmg : 1
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize()
      const libCenter = new THREE.Vector3(
        librarianGroup.position.x,
        librarianGroup.position.y + 0.88,
        librarianGroup.position.z,
      )
      const toLib = libCenter.clone().sub(camera.position)
      const dist = toLib.length()
      if (dist <= range) {
        const align = dist < 0.01 ? 1 : forward.dot(toLib.clone().normalize())
        if (align > 0.6) {
          const hitPoint = camera.position.clone().addScaledVector(forward, Math.min(dist, range * 0.72))
          if (weapon.isHeavy) playHeavySmashSound()
          applyLibrarianHit(kind, forward, hitPoint, 0.8 * weapon.knockMult)
          return true
        }
      }

      const heldState = useSpatialStore.getState().heldBook
      const heldObjId = heldState?.kind === 'scene_object' ? heldState.objectId : null

      raycaster.set(camera.position, forward)
      raycaster.far = range
      const objTargets = sceneObjectHitMeshes.filter((m) => {
        const e = m.userData?.entry as SceneObjectEntry | undefined
        return m.visible && e && e.id !== heldObjId && e.state !== 'held' && e.state !== 'destroyed'
      })
      const objHits = raycaster.intersectObjects(objTargets, false)
      if (objHits.length > 0) {
        raycaster.far = Infinity
        const entry = objHits[0].object.userData.entry as SceneObjectEntry
        if (weapon.isHeavy) playHeavySmashSound()
        damageSceneObject(entry, dmg, objHits[0].point, forward)
        return true
      }

      const lanternHits = raycaster.intersectObject(lanternShadeInst, false)
      if (lanternHits.length > 0 && lanternHits[0].instanceId !== undefined && !brokenLanternIndices.has(lanternHits[0].instanceId)) {
        raycaster.far = Infinity
        damageLantern(lanternHits[0].instanceId, lanternHits[0].point)
        return true
      }

      const bayHits = raycaster.intersectObjects([leftBayHitInst, rightBayHitInst], false)
      if (bayHits.length > 0 && bayHits[0].instanceId !== undefined) {
        const side: 'left' | 'right' = bayHits[0].object === leftBayHitInst ? 'left' : 'right'
        const b = WING_SHELF_BAYS[bayHits[0].instanceId]
        if (b && !brokenRowKeys.has(`${side}:${b.floor - 1}:${b.rowIdx}`)) {
          raycaster.far = Infinity
          damageBookcaseBay(side, bayHits[0].instanceId, bayHits[0].point)
          return true
        }
      }

      const activeArchMeshes = archHitMeshes.filter((m) => {
        const e = m.userData?.archEntry as DestructibleArchEntry | undefined
        return m.visible && e && !e.destroyed
      })
      const archHits = raycaster.intersectObjects(activeArchMeshes, false)
      if (archHits.length > 0) {
        raycaster.far = Infinity
        const archEntry = archHits[0].object.userData.archEntry as DestructibleArchEntry
        if (weapon.isHeavy) playHeavySmashSound()
        damageArch(archEntry, dmg, archHits[0].point)
        if (archHits[0].face?.normal) {
          const n = archHits[0].face.normal.clone().transformDirection(archHits[0].object.matrixWorld)
          spawnCrackDecal(archHits[0].point, n)
        }
        return true
      }

      const floorHits = raycaster.intersectObject(floor, false)
      raycaster.far = Infinity
      if (floorHits.length > 0) {
        if (kind === 'brick_smash') {
          if (weapon.isHeavy) playHeavySmashSound()
          else playBookBounceSound(0.95)
          spawnImpactVfx(floorHits[0].point, ['#fbbf24', '#fffbeb'], 10, false)
          spawnCrackDecal(floorHits[0].point, new THREE.Vector3(0, 1, 0))
          bumpChaos(`crack:${crackDecals.length}`)
        } else {
          playPunchSound()
          spawnImpactVfx(floorHits[0].point, ['#f8fafc', '#fde68a'], 6, false)
        }
        return true
      }
      return false
    }

    const triggerBookBrickSmash = () => {
      if (bookSwing.active) return
      bookSwing.active = true
      bookSwing.progress = 0
      bookSwing.hitChecked = false
      playWhooshSound(true)
      if (!reducedMotion && !displaySettings.reduceMotion) {
        camShake.pitchKick = -0.025
      }
    }

    const triggerBareHandPunch = () => {
      if (fistPunch.active) return
      fistPunch.active = true
      fistPunch.side = fistPunch.side === 1 ? -1 : 1
      fistPunch.progress = 0
      fistPunch.hitChecked = false
      playWhooshSound(false)
    }

    const releaseThrownSceneObject = (entry: SceneObjectEntry, power: number) => {
      const clampedPower = Math.min(1, Math.max(0.12, power))
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize()
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).normalize()
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).normalize()

      const speedBase =
        entry.weight === 'light' ? 14 : entry.weight === 'medium' ? 11.5 : 9.2
      const speedSpan =
        entry.weight === 'light' ? 12 : entry.weight === 'medium' ? 9.5 : 7.8
      const speed = speedBase + clampedPower * speedSpan

      const spawnCenter = camera.position
        .clone()
        .addScaledVector(forward, 0.85)
        .addScaledVector(right, 0.25)
        .addScaledVector(up, -0.05)

      entry.state = 'thrown'
      entry.popScaleProgress = 0
      entry.hitCooldown = 0
      entry.group.visible = true
      entry.hitMesh.visible = true
      entry.group.quaternion.copy(camera.quaternion)
      const centerOffset = entry.localCenter.clone().multiplyScalar(entry.handScale).applyQuaternion(entry.group.quaternion)
      entry.group.position.copy(spawnCenter).sub(centerOffset)

      entry.vel.copy(forward).multiplyScalar(speed)
      entry.vel.y += 2.2 + clampedPower * 1.5
      const spinScale = entry.weight === 'heavy' ? 4.5 : entry.weight === 'medium' ? 7 : 10
      entry.angVel.set(
        (Math.random() * 0.6 + 0.5) * spinScale,
        (Math.random() - 0.5) * spinScale * 1.4,
        (Math.random() - 0.5) * spinScale,
      )
      bumpChaos(entry.id)

      playWhooshSound(true)
      if (!reducedMotion && !displaySettings.reduceMotion) {
        camShake.pitchKick = entry.weight === 'heavy' ? 0.036 : 0.022
      }
      const state = useSpatialStore.getState()
      state.setHeldBook(null)
      state.setThrowCharge(0)
    }

    const releaseThrownBook = (power: number) => {
      const state = useSpatialStore.getState()
      const held = state.heldBook
      if (!held) return
      if (held.kind === 'scene_object') {
        const entry = sceneObjects.find((o) => o.id === held.objectId)
        if (entry) {
          releaseThrownSceneObject(entry, power)
          return
        }
      }
      const clampedPower = Math.min(1, Math.max(0.1, power))

      // Prevent duplicate IDs in thrownBooks
      const heldId = getHeldBookId(held)
      for (let i = thrownBooks.length - 1; i >= 0; i--) {
        if (getHeldBookId(thrownBooks[i].book) === heldId) {
          disposeThrownEntry(thrownBooks[i])
          thrownBooks.splice(i, 1)
        }
      }
      while (thrownBooks.length >= 16) {
        const oldest = thrownBooks.shift()
        if (oldest) disposeThrownEntry(oldest)
      }

      const grp = new THREE.Group()
      const cMat = new THREE.MeshStandardMaterial({
        color: held.coverHex,
        roughness: 0.52,
        metalness: 0.08,
      })
      const pMat = new THREE.MeshStandardMaterial({
        color: '#f5ecd8',
        roughness: 0.85,
        metalness: 0.02,
      })
      const cover = new THREE.Mesh(thrownBookGeo, cMat)
      cover.castShadow = true
      const pages = new THREE.Mesh(thrownPagesGeo, pMat)
      pages.position.set(0.009, 0, 0)
      const hitMesh = new THREE.Mesh(thrownHitGeo, propHitMat)
      grp.add(cover, pages, hitMesh)

      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize()
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).normalize()
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).normalize()

      const spawnPos = camera.position
        .clone()
        .addScaledVector(forward, 0.52)
        .addScaledVector(right, 0.22)
        .addScaledVector(up, -0.1)
      grp.position.copy(spawnPos)
      grp.quaternion.copy(camera.quaternion)
      scene.add(grp)

      const speed = 13.5 + clampedPower * 12.5
      const vel = forward.clone().multiplyScalar(speed)
      vel.y += 2.2 + clampedPower * 1.4
      const angVel = new THREE.Vector3(
        9 + clampedPower * 9,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 10,
      )

      const entry: ThrownBookEntry = {
        book: held,
        group: grp,
        hitMesh,
        vel,
        angVel,
        settled: false,
        settledAge: 0,
        hitCooldown: 0,
        disposeMats: [cMat, pMat],
      }
      hitMesh.userData = { kind: 'thrown_book', entry }
      thrownBooks.push(entry)

      playWhooshSound(true)
      if (!reducedMotion && !displaySettings.reduceMotion) {
        camShake.pitchKick = 0.022
      }
      state.setHeldBook(null)
      state.setThrowCharge(0)
      syncPropBooksVisibility()
    }

    const cancelThrowCharge = () => {
      if (throwChargeActive) {
        throwChargeActive = false
        useSpatialStore.getState().setThrowCharge(0)
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const state = useSpatialStore.getState()
      if (isTypingFocused() || !isHallInteractive(state)) {
        return
      }

      if (e.code === 'Tab') {
        e.preventDefault()
        cancelThrowCharge()
        const nextMode = state.mouseMode === 'look' ? 'interact' : 'look'
        state.setMouseMode(nextMode)
        if (nextMode === 'look') {
          lastMouseX = rawCursorX
          lastMouseY = rawCursorY
          hasLastMouse = true
          mouseNdc.set(0, 0)
          tryAcquirePointerLock()
        } else {
          hasLastMouse = false
          if (document.pointerLockElement === renderer.domElement) {
            document.exitPointerLock?.()
          }
        }
        return
      }

      if (e.code === 'Escape' && state.exploreMode) {
        if (performance.now() - lastPointerLockExitAt < 150) return
        cancelThrowCharge()
        if (state.mouseMode === 'look' || document.pointerLockElement === renderer.domElement) {
          e.preventDefault()
          hasLastMouse = false
          state.setMouseMode('interact')
          if (document.pointerLockElement === renderer.domElement) {
            document.exitPointerLock?.()
          }
        }
        return
      }

      if (e.code === 'KeyF' && state.exploreMode) {
        e.preventDefault()
        if (state.heldBook) {
          triggerBookBrickSmash()
        } else {
          triggerBareHandPunch()
        }
        return
      }

      if (e.code === 'KeyG' && state.exploreMode && state.heldBook) {
        e.preventDefault()
        cancelThrowCharge()
        releaseThrownBook(0.6)
        return
      }

      if (e.code === 'KeyR' && state.exploreMode) {
        e.preventDefault()
        restoreAllScene()
        return
      }

      if (e.code === 'KeyE' && state.exploreMode) {
        e.preventDefault()
        const activeNdc = state.mouseMode === 'look' ? ZERO_NDC : mouseNdc
        if (state.heldBook) {
          if (state.heldBook.kind === 'prop_book' || state.heldBook.kind === 'scene_object') {
            state.setSaveToast(useI18nStore.getState().t('nav.propBookWeaponHint'))
            window.setTimeout(() => {
              if (useSpatialStore.getState().saveToast) useSpatialStore.getState().setSaveToast('')
            }, 2600)
          } else {
            void tryPlaceHeldBook(activeNdc)
          }
        } else {
          pickupHoveredBook(activeNdc)
        }
        return
      }

      if (e.code === 'KeyQ' && state.exploreMode && state.heldBook) {
        e.preventDefault()
        cancelThrowCharge()
        state.setHeldBook(null)
        state.setSaveToast(useI18nStore.getState().t('nav.bookReturnedOriginToast'))
        window.setTimeout(() => {
          if (useSpatialStore.getState().saveToast) useSpatialStore.getState().setSaveToast('')
        }, 2600)
        return
      }

      if (e.code === 'Space' && state.exploreMode) {
        e.preventDefault()
        const supportY = getSupportFloorY(playerPos.x, playerPos.z, playerFeetY)
        if (!climbAnim.active && Math.abs(playerFeetY - supportY) <= 0.12 && verticalVel <= 0.05) {
          verticalVel = JUMP_SPEED
        }
        return
      }

      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        if (state.exploreMode) {
          keysHeld.add(e.code)
        }
        return
      }

      if (
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyS', 'KeyA', 'KeyD'].includes(
          e.code,
        )
      ) {
        if (state.exploreMode) {
          e.preventDefault()
          keysHeld.add(e.code)
        }
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      keysHeld.delete(e.code)
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        shiftHoldTimer = 0
      }
    }

    const onWindowBlur = () => {
      keysHeld.clear()
      shiftHoldTimer = 0
      hasLastMouse = false
      mouseDownStartedInHall = false
      cancelThrowCharge()
    }

    const onMouseDown = (e: MouseEvent) => {
      const state = useSpatialStore.getState()
      if (!isHallInteractive(state) || isInteractiveUiTarget(e.target)) {
        mouseDownStartedInHall = false
        return
      }

      // If in look mode without hardware Pointer Lock yet, left-click silently upgrades to Pointer Lock without triggering objects
      if (
        e.button === 0 &&
        state.mouseMode === 'look' &&
        document.pointerLockElement !== renderer.domElement
      ) {
        mouseDownStartedInHall = false
        suppressNextMouseUp = true
        tryAcquirePointerLock()
        return
      }

      if (e.button === 2 && state.heldBook) {
        throwChargeActive = true
        throwChargeStart = performance.now()
      }

      if (e.button === 0 || e.button === 2) {
        mouseDownStartedInHall = true
      }
    }

    const onMouseMove = (e: MouseEvent) => {
      const state = useSpatialStore.getState()
      if (!isHallInteractive(state)) {
        cursorOverUi = true
        hasLastMouse = false
        pointer.x = 0
        pointer.y = 0
        mouseNdc.set(99, 99)
        return
      }

      const overUi = state.mouseMode !== 'look' && isInteractiveUiTarget(e.target)
      cursorOverUi = overUi
      rawCursorX = e.clientX
      rawCursorY = e.clientY
      pointer.x = (e.clientX / window.innerWidth - 0.5) * 2
      pointer.y = (e.clientY / window.innerHeight - 0.5) * 2

      if (state.mouseMode === 'look') {
        if (document.pointerLockElement === renderer.domElement) {
          camYaw -= e.movementX * 0.0024
          camPitch = Math.max(-1.42, Math.min(1.42, camPitch - e.movementY * 0.002))
        } else {
          if (hasLastMouse) {
            const dx = e.clientX - lastMouseX
            const dy = e.clientY - lastMouseY
            if (Math.abs(dx) < 160 && Math.abs(dy) < 160) {
              camYaw -= dx * 0.004
              camPitch = Math.max(-1.42, Math.min(1.42, camPitch - dy * 0.0032))
            }
          }
          lastMouseX = e.clientX
          lastMouseY = e.clientY
          hasLastMouse = true
        }
        mouseNdc.set(0, 0)
      } else if (overUi) {
        hasLastMouse = false
        mouseNdc.set(99, 99)
      } else {
        hasLastMouse = false
        mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1
        mouseNdc.y = -(e.clientY / window.innerHeight) * 2 + 1
      }
    }

    const onWheel = (e: WheelEvent) => {
      const state = useSpatialStore.getState()
      if (!isHallInteractive(state) || isInteractiveUiTarget(e.target)) {
        return
      }
      camFov = Math.max(30, Math.min(64, camFov + e.deltaY * 0.025))
    }

    const releaseLookCursor = () => {
      if (document.pointerLockElement === renderer.domElement) {
        document.exitPointerLock?.()
      }
      if (useSpatialStore.getState().mouseMode === 'look') {
        useSpatialStore.getState().setMouseMode('interact')
      }
    }

    const raycastBooks = (ndc: THREE.Vector2) => {
      const targets: THREE.InstancedMesh[] = []
      if (leftBooksHandle) targets.push(leftBooksHandle.mesh)
      if (rightBooksHandle) targets.push(rightBooksHandle.mesh)
      if (targets.length === 0) return null

      raycaster.setFromCamera(ndc, camera)
      const hits = raycaster.intersectObjects(targets, false)
      for (const hit of hits) {
        if (hit.instanceId === undefined) continue
        if (leftBooksHandle && hit.object === leftBooksHandle.mesh) {
          const spec = leftBooksHandle.specs[hit.instanceId]
          if (spec) {
            return {
              side: 'left' as const,
              instanceId: hit.instanceId,
              spec,
              pos: leftBooksHandle.basePositions[hit.instanceId],
            }
          }
        }
        if (rightBooksHandle && hit.object === rightBooksHandle.mesh) {
          const spec = rightBooksHandle.specs[hit.instanceId]
          if (spec) {
            return {
              side: 'right' as const,
              instanceId: hit.instanceId,
              spec,
              pos: rightBooksHandle.basePositions[hit.instanceId],
            }
          }
        }
      }
      return null
    }

    const raycastShelfBay = (ndc: THREE.Vector2) => {
      raycaster.setFromCamera(ndc, camera)
      const hits = raycaster.intersectObjects([leftBayHitInst, rightBayHitInst], false)
      for (const hit of hits) {
        if (hit.instanceId === undefined) continue
        const bay = WING_SHELF_BAYS[hit.instanceId]
        if (!bay) continue
        const side: 'left' | 'right' = hit.object === leftBayHitInst ? 'left' : 'right'
        return { side, bay }
      }
      return null
    }

    const raycastLooseBooks = (ndc: THREE.Vector2) => {
      const targets: THREE.Object3D[] = [
        ...propBookMeshes.filter((m) => m.visible),
        ...thrownBooks.map((tb) => tb.hitMesh),
      ]
      if (targets.length === 0) return null
      raycaster.setFromCamera(ndc, camera)
      const hits = raycaster.intersectObjects(targets, false)
      for (const hit of hits) {
        const ud = hit.object.userData as
          | { kind: 'prop_book'; entry: PropBookEntry }
          | { kind: 'thrown_book'; entry: ThrownBookEntry }
          | undefined
        if (!ud) continue
        if (ud.kind === 'prop_book') {
          return {
            kind: 'prop_book' as const,
            entry: ud.entry,
            pos: ud.entry.group.position,
          }
        }
        if (ud.kind === 'thrown_book') {
          return {
            kind: 'thrown_book' as const,
            entry: ud.entry,
            pos: ud.entry.group.position,
          }
        }
      }
      return null
    }

    const raycastSceneObject = (ndc: THREE.Vector2) => {
      const targets = sceneObjectHitMeshes.filter((m) => {
        const e = m.userData?.entry as SceneObjectEntry | undefined
        return m.visible && e && e.state !== 'held' && e.state !== 'destroyed'
      })
      if (targets.length === 0) return null
      raycaster.setFromCamera(ndc, camera)
      const hits = raycaster.intersectObjects(targets, false)
      for (const hit of hits) {
        const e = hit.object.userData?.entry as SceneObjectEntry | undefined
        if (e && hit.distance <= 14) {
          return { entry: e, point: hit.point }
        }
      }
      return null
    }

    const pickupSceneObject = (entry: SceneObjectEntry) => {
      const state = useSpatialStore.getState()
      const isEn = useI18nStore.getState().locale === 'en'
      entry.state = 'held'
      entry.vel.set(0, 0, 0)
      entry.angVel.set(0, 0, 0)
      entry.popScaleProgress = 1
      entry.hitMesh.visible = false
      bumpChaos(entry.id)
      state.setHeldBook({
        kind: 'scene_object',
        objectId: entry.id,
        title: isEn ? entry.titleEn : entry.titleZh,
        coverHex: entry.colorHex,
        weight: entry.weight,
      })
      playPickupSound()
      return true
    }

    const restoreAllScene = () => {
      cancelThrowCharge()
      const state = useSpatialStore.getState()
      if (state.heldBook) state.setHeldBook(null)
      state.setThrowCharge(0)

      for (const tb of thrownBooks) disposeThrownEntry(tb)
      thrownBooks.length = 0

      for (const dc of debrisChunks) {
        scene.remove(dc.mesh)
        dc.mat.dispose()
      }
      debrisChunks.length = 0

      for (const decal of crackDecals) {
        scene.remove(decal)
      }
      crackDecals.length = 0

      for (const ip of impactParticles) {
        scene.remove(ip.mesh)
        ip.mat.dispose()
      }
      impactParticles.length = 0

      for (const obj of sceneObjects) {
        obj.state = 'idle'
        obj.hp = obj.maxHp
        obj.vel.set(0, 0, 0)
        obj.angVel.set(0, 0, 0)
        obj.shakeTimer = 0
        obj.hitCooldown = 0
        obj.popScaleProgress = 1
        obj.group.position.copy(obj.origPos)
        obj.group.quaternion.copy(obj.origQuat)
        obj.group.scale.copy(obj.origScale)
        obj.group.visible = true
        obj.hitMesh.visible = true
        if (obj.linkedLight && obj.origLightIntensity !== undefined) {
          obj.linkedLight.intensity = obj.origLightIntensity
        }
      }

      for (const arch of destructibleArch) {
        arch.destroyed = false
        arch.hp = arch.maxHp
        arch.shakeTimer = 0
        arch.objects.forEach((o, idx) => {
          o.visible = true
          if (arch.origPositions[idx]) o.position.copy(arch.origPositions[idx])
        })
        if (arch.linkedLight && arch.origLightIntensity !== undefined) {
          arch.linkedLight.intensity = arch.origLightIntensity
        }
      }

      for (const b of instancedBackups) {
        ;(b.mesh.instanceMatrix.array as Float32Array).set(b.origMatrices)
        b.mesh.instanceMatrix.needsUpdate = true
      }
      brokenRowKeys.clear()
      brokenLanternIndices.clear()
      chaosSet.clear()
      state.setChaosCount(0)

      librarianGroup.position.set(0.4, 0, 1.8)
      librarianCombat.vx = 0
      librarianCombat.vy = 0
      librarianCombat.vz = 0
      librarianCombat.hitFlash = 0
      librarianCombat.tiltX = 0
      librarianCombat.tiltZ = 0
      librarianCombat.spinVel = 0
      librarianCombat.combo = 0
      librarianCombat.comboResetTimer = 0
      librarianCombat.dizzyTimer = 0
      librarianCombat.koTimer = 0
      librarianCombat.fleeTimer = 0
      librarianModelAnchor.rotation.set(0, 0, 0)
      const isEn = useI18nStore.getState().locale === 'en'
      librarianCombat.bubbleText = isEn
        ? 'Everything magically restored! ✨'
        : '全館物件與建築已一鍵魔法復原！✨'
      librarianCombat.hitWord = isEn ? 'RESTORED!' : '復原完成!'
      librarianCombat.mood = 'recovered'
      librarianCombat.bubbleTimer = 2.6
      librarianCombat.hitId += 1

      rebuildRealShelves()
      syncPropBooksVisibility()
      playRestoreAllSound()
      state.setSaveToast(useI18nStore.getState().t('nav.restoredAllToast'))
      window.setTimeout(() => {
        if (useSpatialStore.getState().saveToast) useSpatialStore.getState().setSaveToast('')
      }, 3000)
    }

    const pickupHoveredBook = (ndc: THREE.Vector2) => {
      const state = useSpatialStore.getState()
      const looseHit = raycastLooseBooks(ndc)
      if (looseHit) {
        if (looseHit.kind === 'prop_book') {
          const e = looseHit.entry
          state.setHeldBook({
            kind: 'prop_book',
            propId: e.id,
            title: getPropBookTitle(e),
            coverHex: e.coverHex,
          })
          playPickupSound()
          return true
        }
        const tb = looseHit.entry
        const idx = thrownBooks.indexOf(tb)
        if (idx !== -1) thrownBooks.splice(idx, 1)
        const grabbedBook = tb.book
        disposeThrownEntry(tb)
        state.setHeldBook(grabbedBook)
        playPickupSound()
        syncPropBooksVisibility()
        return true
      }

      const hit = raycastBooks(ndc)
      if (hit) {
        if (hit.side === 'left') {
          const meta = hit.spec.meta as LeftBookMeta
          state.setHeldBook({
            kind: 'user_book',
            paper: meta.paper,
            sourceCategoryId: meta.categoryId,
            sourceCategoryName: meta.categoryName,
            coverHex: meta.coverHex,
          })
        } else {
          const meta = hit.spec.meta as RightBookMeta
          state.setHeldBook({
            kind: 'catalog_book',
            item: meta.item,
            coverHex: meta.coverHex,
          })
        }
        playPickupSound()
        return true
      }

      const objHit = raycastSceneObject(ndc)
      if (objHit) {
        return pickupSceneObject(objHit.entry)
      }

      // Allow picking up a station via its station hitbox if not blocked
      raycaster.setFromCamera(ndc, camera)
      const stHits = raycaster.intersectObjects(stationHitMeshes, false)
      for (const h of stHits) {
        const st = h.object.userData.station as StationDef
        const obj = stationToObjectMap.get(st.id)
        if (obj && obj.state !== 'held' && obj.state !== 'destroyed') {
          return pickupSceneObject(obj)
        }
      }
      return false
    }

    const tryPlaceHeldBook = async (ndc: THREE.Vector2) => {
      const state = useSpatialStore.getState()
      const held = state.heldBook
      if (!held || held.kind === 'prop_book' || held.kind === 'scene_object') return false
      const { t } = useI18nStore.getState()

      if (deskHitMesh) {
        raycaster.setFromCamera(ndc, camera)
        const deskHits = raycaster.intersectObject(deskHitMesh, false)
        if (deskHits.length > 0) {
          if (held.kind === 'user_book') {
            await state.addDeskBook(held.paper.id)
            state.setHeldBook(null)
            state.setSaveToast(t('nav.placedOnDeskToast', { title: held.paper.title }))
            window.setTimeout(() => {
              if (useSpatialStore.getState().saveToast) useSpatialStore.getState().setSaveToast('')
            }, 3500)
            return true
          }
          if (held.item.saved_paper_id) {
            await state.addDeskBook(held.item.saved_paper_id)
            state.setHeldBook(null)
            state.setSaveToast(
              t('nav.placedOnDeskToast', { title: held.item.catalog_paper.title }),
            )
            window.setTimeout(() => {
              if (useSpatialStore.getState().saveToast) useSpatialStore.getState().setSaveToast('')
            }, 3500)
            return true
          }
          releaseLookCursor()
          state.setPendingBookDrop({ target: 'desk', book: held })
          return true
        }
      }

      const bayHit = raycastShelfBay(ndc)
      if (!bayHit) return false
      if (bayHit.side === 'left') {
        const ownerCat =
          leftBayOwnerMap.get(bayHit.bay.index) ?? state.shelfTaxonomy.categories[0]
        if (!ownerCat) return false
        if (held.kind === 'user_book' && held.sourceCategoryId === ownerCat.id) {
          state.setHeldBook(null)
          state.setSaveToast(t('nav.bookReturnedOriginToast'))
          window.setTimeout(() => {
            if (useSpatialStore.getState().saveToast) useSpatialStore.getState().setSaveToast('')
          }, 2600)
          return true
        }
        releaseLookCursor()
        state.setPendingBookDrop({
          target: 'left_shelf',
          targetCategoryId: ownerCat.id,
          targetCategoryName: ownerCat.name,
          targetCategoryStages: ownerCat.stages,
          bayCode: bayHit.bay.code,
          book: held,
        })
        return true
      }

      if (held.kind === 'catalog_book') {
        state.setHeldBook(null)
        state.setSaveToast(t('nav.bookReturnedOriginToast'))
        window.setTimeout(() => {
          if (useSpatialStore.getState().saveToast) useSpatialStore.getState().setSaveToast('')
        }, 2600)
        return true
      }
      releaseLookCursor()
      state.setPendingBookDrop({
        target: 'right_shelf',
        bayCode: bayHit.bay.code,
        book: held,
      })
      return true
    }

    const onContextMenu = (e: MouseEvent) => {
      const state = useSpatialStore.getState()
      if (isHallInteractive(state) && !isInteractiveUiTarget(e.target)) {
        e.preventDefault()
      }
    }

    const onMouseUp = (e: MouseEvent) => {
      const startedInHall = mouseDownStartedInHall
      mouseDownStartedInHall = false
      const state = useSpatialStore.getState()

      if (e.button === 2 && throwChargeActive) {
        const heldNow = state.heldBook
        const chargeSec = (performance.now() - throwChargeStart) / 1000
        cancelThrowCharge()
        if (startedInHall && isHallInteractive(state) && heldNow && !suppressNextMouseUp) {
          releaseThrownBook(Math.min(1, chargeSec / 0.85))
        }
        suppressNextMouseUp = false
        return
      }

      if (
        (e.button !== 0 && e.button !== 2) ||
        !startedInHall ||
        !isHallInteractive(state) ||
        isInteractiveUiTarget(e.target)
      ) {
        suppressNextMouseUp = false
        return
      }
      if (suppressNextMouseUp) {
        suppressNextMouseUp = false
        return
      }

      const activeNdc = state.exploreMode && state.mouseMode === 'look' ? ZERO_NDC : mouseNdc

      if (e.button === 2) {
        if (state.heldBook) {
          releaseThrownBook(0.55)
        } else {
          const picked = pickupHoveredBook(activeNdc)
          if (!picked) {
            if (librarianHitMesh) {
              raycaster.setFromCamera(activeNdc, camera)
              const libHits = raycaster.intersectObject(librarianHitMesh, false)
              if (libHits.length > 0 && libHits[0].distance <= 4.2) {
                triggerBareHandPunch()
              }
            }
          }
        }
        return
      }

      if (state.heldBook) {
        // Aiming directly at Librarian while holding a book/object -> smash like a brick!
        if (librarianHitMesh) {
          raycaster.setFromCamera(activeNdc, camera)
          if (raycaster.intersectObject(librarianHitMesh, false).length > 0) {
            triggerBookBrickSmash()
            return
          }
        }
        if (state.heldBook.kind !== 'prop_book' && state.heldBook.kind !== 'scene_object') {
          void tryPlaceHeldBook(activeNdc).then((placed) => {
            if (!placed) {
              triggerBookBrickSmash()
            }
          })
          return
        }
        triggerBookBrickSmash()
        return
      }

      const looseHit = raycastLooseBooks(activeNdc)
      if (looseHit) {
        pickupHoveredBook(activeNdc)
        return
      }

      const bookHit = raycastBooks(activeNdc)
      if (bookHit) {
        if (bookHit.side === 'left') {
          const meta = bookHit.spec.meta as LeftBookMeta
          releaseLookCursor()
          state.setExploreMode(false)
          onOpenPaperRef.current?.(meta.paper.id)
          return
        }
        const meta = bookHit.spec.meta as RightBookMeta
        releaseLookCursor()
        onInspectCatalogRef.current?.(meta.item)
        return
      }

      // Check intact interactive stations BEFORE generic non-station scene objects
      const directObjHit = raycastSceneObject(activeNdc)
      if (directObjHit && !directObjHit.entry.stationId) {
        pickupSceneObject(directObjHit.entry)
        return
      }

      raycaster.setFromCamera(activeNdc, camera)
      const stHits = raycaster.intersectObjects(stationHitMeshes, false)
      const validStHit = stHits.find((h) => {
        const st = h.object.userData.station as StationDef
        const linkedObj = stationToObjectMap.get(st.id)
        if (linkedObj && linkedObj.state !== 'idle') return false
        return st.id !== 'exit_door' || playerPos.distanceTo(h.object.position) <= 6.5
      })
      if (validStHit) {
        const st = validStHit.object.userData.station as StationDef
        if (st.route === '__TAXONOMY__') {
          releaseLookCursor()
          onOpenTaxonomyRef.current?.()
          return
        }
        if (st.route === '__LIBRARIAN__') {
          releaseLookCursor()
          onOpenLibrarianRef.current?.()
          return
        }
        if (st.route === '__EXIT_DOOR__') {
          releaseLookCursor()
          onOpenExitDoorRef.current?.()
          return
        }
        const targetRoute = st.route === '__LATEST_PAPER__' ? '/library' : st.route
        releaseLookCursor()
        state.setExploreMode(false)
        onSelectStationRef.current?.(targetRoute)
        return
      }

      if (directObjHit) {
        pickupSceneObject(directObjHit.entry)
        return
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mousemove', onMouseMove, { passive: true })
    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('spatial:request-look-lock', onRequestLookLock)
    window.addEventListener('spatial:restore-all', restoreAllScene)
    document.addEventListener('pointerlockchange', onPointerLockChange)

    const handleResize = () => {
      if (!container) return
      const w = container.clientWidth || window.innerWidth
      const h = container.clientHeight || window.innerHeight
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
      composer.setSize(w, h)
    }
    window.addEventListener('resize', handleResize)

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    const projVec = new THREE.Vector3()
    const targetPosVec = new THREE.Vector3()
    const targetLookVec = new THREE.Vector3()
    const scaleTargetVec = new THREE.Vector3()
    const climbEntryVec = new THREE.Vector3()
    const climbRailStartVec = new THREE.Vector3()
    const climbRailEndVec = new THREE.Vector3()
    const climbExitVec = new THREE.Vector3()
    const heldOffsetVec = new THREE.Vector3()
    const heldEuler = new THREE.Euler(0.28, -0.42, 0.14)
    const heldTiltQuat = new THREE.Quaternion().setFromEuler(heldEuler)
    const animEuler = new THREE.Euler()
    const animQuat = new THREE.Quaternion()
    const fistOffsetVec = new THREE.Vector3()
    let rafId = 0
    const clock = new THREE.Clock()

    const animate = () => {
      rafId = window.requestAnimationFrame(animate)
      const dt = Math.min(0.05, clock.getDelta())
      const elapsed = clock.elapsedTime

      const state = useSpatialStore.getState()
      const exploring = state.exploreMode
      const isMotionReduced = reducedMotion || displaySettings.reduceMotion

      fireplaceFlameMat.uniforms.uTime.value = isMotionReduced ? 0 : elapsed

      if (!isMotionReduced) {
        fireplaceLight.intensity =
          2.25 +
          Math.sin(elapsed * 7.3) * 0.22 +
          Math.sin(elapsed * 13.7 + 1.1) * 0.14 +
          Math.cos(elapsed * 4.2) * 0.12

        const spArr = sparkGeo.attributes.position.array as Float32Array
        for (let i = 0; i < sparkCount; i++) {
          spArr[i * 3 + 1] += dt * (0.4 + (i % 4) * 0.12)
          spArr[i * 3] += Math.sin(elapsed * 3.5 + i) * dt * 0.07
          if (spArr[i * 3 + 1] > 1.2) {
            spArr[i * 3] = (Math.random() - 0.5) * 0.85
            spArr[i * 3 + 1] = 0.18
            spArr[i * 3 + 2] = -23.46 + (Math.random() - 0.5) * 0.16
          }
        }
        sparkGeo.attributes.position.needsUpdate = true
      }

      if (lastObservedMode !== targetModeRef.current) {
        lastObservedMode = targetModeRef.current
        const p = CAMERA_PRESETS[targetModeRef.current]
        const ang = computeInitialAngles(p.pos, p.lookAt)
        camYaw = ang.yaw
        camPitch = ang.pitch
        smoothYaw = camYaw
        smoothPitch = camPitch
        camFov = displaySettings.fov
        playerPos.set(...p.pos)
        playerFeetY = Math.max(0, p.pos[1] - EYE_HEIGHT)
        climbAnim.active = false
        verticalVel = 0
      }

      if (wasExploring !== exploring) {
        wasExploring = exploring
        if (exploring) {
          playerPos.copy(camera.position)
          smoothYaw = camYaw
          smoothPitch = camPitch
          camFov = displaySettings.fov
          if (playerPos.y < 4.3) floorLevel = 1
          else if (playerPos.y < 8.6) floorLevel = 2
          else floorLevel = 3
          playerFeetY = floorLevel === 3 ? 8.6 : floorLevel === 2 ? 4.3 : 0
          verticalVel = 0
        } else {
          keysHeld.clear()
          floorLevel = 1
          climbAnim.active = false
          playerFeetY = 0
          verticalVel = 0
          shiftHoldTimer = 0
          nearLadderTarget = null
          cancelThrowCharge()
          if (state.nearLadderPrompt !== null) state.setNearLadderPrompt(null)
          if (state.pointerLocked) state.setPointerLocked(false)
          if (state.librarianReaction !== null) state.setLibrarianReaction(null)
          camFov = displaySettings.fov
          hasLastMouse = false
          if (document.pointerLockElement === renderer.domElement) {
            document.exitPointerLock?.()
          }
        }
      }

      const hallInteractive = isHallInteractive(state)
      if (!hallInteractive) {
        keysHeld.clear()
        mouseDownStartedInHall = false
        cancelThrowCharge()
        pointer.x = 0
        pointer.y = 0
      }

      if (climbCooldown > 0) climbCooldown -= dt
      nearLadderTarget = null

      if (exploring) {
        let isSprinting = false
        if (climbAnim.active) {
          // Physical Step-by-Step Dual-Tier Animated Ladder Climbing (1<->2 at z=-4.9 & 2<->3 at z=+0.5)
          const sign = climbAnim.side === 'left' ? -1 : 1
          const goingUp = climbAnim.toFloor > climbAnim.fromFloor
          const ladderZ = climbAnim.tier === 1 ? -4.9 : 0.5
          const lowX = climbAnim.tier === 1 ? 3.88 : 5.56
          const highX = climbAnim.tier === 1 ? 5.45 : 6.8
          const lowY = climbAnim.tier === 1 ? 1.72 : 6.02
          const highY = climbAnim.tier === 1 ? 6.02 : 10.32
          const exitLowX = climbAnim.tier === 1 ? 3.65 : 5.45
          const exitHighX = climbAnim.tier === 1 ? 5.95 : 7.45

          climbAnim.progress = Math.min(1, climbAnim.progress + dt / climbAnim.duration)
          const p = climbAnim.progress
          const ladderFaceYaw = sign === -1 ? Math.PI / 2 : -Math.PI / 2

          if (goingUp) {
            climbEntryVec.set(sign * lowX, lowY, ladderZ)
            climbRailStartVec.set(sign * lowX, lowY, ladderZ)
            climbRailEndVec.set(sign * highX, highY - 0.1, ladderZ)
            climbExitVec.set(sign * exitHighX, highY, ladderZ)
          } else {
            climbEntryVec.set(sign * (exitHighX - 0.1), highY, ladderZ)
            climbRailStartVec.set(sign * highX, highY - 0.1, ladderZ)
            climbRailEndVec.set(sign * lowX, lowY, ladderZ)
            climbExitVec.set(sign * exitLowX, lowY, ladderZ)
          }

          if (p < 0.16) {
            const k = p / 0.16
            const smoothK = k * k * (3 - 2 * k)
            playerPos.lerpVectors(climbAnim.startPos, climbEntryVec, smoothK)
            const dYaw = normalizeAngleDelta(climbAnim.startYaw, ladderFaceYaw)
            camYaw = climbAnim.startYaw + dYaw * smoothK
            const targetPitch = goingUp ? 0.32 : -0.35
            camPitch = climbAnim.startPitch + (targetPitch - climbAnim.startPitch) * smoothK
          } else if (p < 0.86) {
            const k = (p - 0.16) / 0.7
            playerPos.lerpVectors(climbRailStartVec, climbRailEndVec, k)
            const rungWave = Math.sin(k * Math.PI * 7)
            playerPos.y += Math.abs(rungWave) * 0.068
            playerPos.z += rungWave * 0.028
            camYaw = ladderFaceYaw
            camPitch = goingUp ? 0.32 : -0.35
          } else {
            const k = (p - 0.86) / 0.14
            const smoothK = k * k * (3 - 2 * k)
            playerPos.lerpVectors(climbRailEndVec, climbExitVec, smoothK)
            const basePitch = goingUp ? 0.32 : -0.35
            camPitch = basePitch * (1 - smoothK)
          }

          if (p >= 1) {
            climbAnim.active = false
            climbCooldown = 0.95
            floorLevel = climbAnim.toFloor
            playerFeetY = floorLevel === 3 ? 8.6 : floorLevel === 2 ? 4.3 : 0
            verticalVel = 0
            playerPos.set(
              sign * (goingUp ? exitHighX : exitLowX),
              goingUp ? highY : lowY,
              ladderZ,
            )
            camPitch = 0
          }
        } else {
          // Dual-tier ladder proximity detection (1F<->2F at z=-4.9, 2F<->3F at z=+0.5)
          if (floorLevel === 1 && Math.abs(playerPos.z - -4.9) < 1.25 && Math.abs(playerPos.x) > 3.4) {
            nearLadderTarget = {
              side: playerPos.x < 0 ? 'left' : 'right',
              tier: 1,
              direction: 'up',
            }
          } else if (floorLevel === 2) {
            if (Math.abs(playerPos.z - -4.9) < 1.25 && Math.abs(playerPos.x) > 4.6) {
              nearLadderTarget = {
                side: playerPos.x < 0 ? 'left' : 'right',
                tier: 1,
                direction: 'down',
              }
            } else if (Math.abs(playerPos.z - 0.5) < 1.25 && Math.abs(playerPos.x) > 4.6) {
              nearLadderTarget = {
                side: playerPos.x < 0 ? 'left' : 'right',
                tier: 2,
                direction: 'up',
              }
            }
          } else if (floorLevel === 3 && Math.abs(playerPos.z - 0.5) < 1.25 && Math.abs(playerPos.x) > 5.8) {
            nearLadderTarget = {
              side: playerPos.x < 0 ? 'left' : 'right',
              tier: 2,
              direction: 'down',
            }
          }

          const nextPrompt = nearLadderTarget ? nearLadderTarget.direction : null
          if (state.nearLadderPrompt !== nextPrompt) {
            state.setNearLadderPrompt(nextPrompt)
          }

          const holdingShift = keysHeld.has('ShiftLeft') || keysHeld.has('ShiftRight')
          const isMovingKey =
            keysHeld.has('ArrowUp') ||
            keysHeld.has('KeyW') ||
            keysHeld.has('ArrowDown') ||
            keysHeld.has('KeyS') ||
            keysHeld.has('ArrowLeft') ||
            keysHeld.has('KeyA') ||
            keysHeld.has('ArrowRight') ||
            keysHeld.has('KeyD')
          isSprinting = holdingShift && !nearLadderTarget && isMovingKey

          if (nearLadderTarget && climbCooldown <= 0 && holdingShift) {
            shiftHoldTimer += dt
            if (shiftHoldTimer >= 0.18) {
              startLadderClimb(
                nearLadderTarget.side,
                nearLadderTarget.tier,
                nearLadderTarget.direction,
              )
            }
          } else {
            shiftHoldTimer = 0
          }

          // Manual WASD / Arrow Key Walking (Hold Shift to Sprint when away from ladders)
          const prevX = playerPos.x
          const speed = (isSprinting ? 9.8 : 5.4) * dt
          const forwardX = -Math.sin(camYaw)
          const forwardZ = -Math.cos(camYaw)
          const rightX = Math.cos(camYaw)
          const rightZ = -Math.sin(camYaw)

          if (keysHeld.has('ArrowUp') || keysHeld.has('KeyW')) {
            playerPos.x += forwardX * speed
            playerPos.z += forwardZ * speed
          }
          if (keysHeld.has('ArrowDown') || keysHeld.has('KeyS')) {
            playerPos.x -= forwardX * speed
            playerPos.z -= forwardZ * speed
          }
          if (keysHeld.has('ArrowLeft') || keysHeld.has('KeyA')) {
            playerPos.x -= rightX * speed
            playerPos.z -= rightZ * speed
          }
          if (keysHeld.has('ArrowRight') || keysHeld.has('KeyD')) {
            playerPos.x += rightX * speed
            playerPos.z += rightZ * speed
          }

          // Vertical Jump & Free-Fall Gravity Physics (supports vaulting over 2F/3F railings)
          const preMoveSupportY = getSupportFloorY(playerPos.x, playerPos.z, playerFeetY)
          if (verticalVel !== 0 || playerFeetY > preMoveSupportY + 0.01) {
            playerFeetY += verticalVel * dt
            verticalVel -= GRAVITY * dt
          }

          const deckY = floorLevel === 3 ? 8.6 : floorLevel === 2 ? 4.3 : 0
          const isOverVoid =
            floorLevel === 2
              ? (Math.abs(playerPos.x) < 5.35 && playerPos.z > -20.55) || playerPos.z > 11.25
              : floorLevel === 3
              ? (Math.abs(playerPos.x) < 6.75 && playerPos.z > -21.75) || playerPos.z > 11.25
              : false
          const isVaultingOrAirborne =
            isOverVoid || playerFeetY > deckY + 0.16 || verticalVel > 0.2

          // Bounds clamping: solid railings while grounded on 2F/3F, bypassed when jumping over railings!
          if (!climbAnim.active) {
            const minZClamp = floorLevel === 1 ? -21.4 : floorLevel === 2 ? -22.8 : -23.1
            const maxZClamp =
              floorLevel === 1 || playerFeetY < 3.6
                ? 21.3
                : floorLevel > 1 && !isVaultingOrAirborne
                ? 10.9
                : 13.8
            playerPos.z = Math.max(minZClamp, Math.min(maxZClamp, playerPos.z))

            if (floorLevel === 1 || playerFeetY < 3.6) {
              if (playerPos.z > 13.8) {
                if (Math.abs(prevX) > 3.95) {
                  playerPos.z = 13.8
                } else {
                  playerPos.x = Math.max(-3.95, Math.min(3.95, playerPos.x))
                }
              } else {
                const insideWingZ = playerPos.z >= -20.55 && playerPos.z <= 10.95
                const maxAbsX = insideWingZ ? 23.15 : 9.05
                playerPos.x = Math.max(-maxAbsX, Math.min(maxAbsX, playerPos.x))
              }
            } else if (floorLevel === 2) {
              const insideWingZ = playerPos.z >= -20.55 && playerPos.z <= 10.95
              const maxAbsX = insideWingZ ? 23.15 : 9.05
              playerPos.x = Math.max(-maxAbsX, Math.min(maxAbsX, playerPos.x))
              if (!isVaultingOrAirborne && Math.abs(playerPos.x) < 5.65 && playerPos.z > -20.35) {
                const distToRear = playerPos.z - -20.35
                const distToSide = 5.65 - Math.abs(playerPos.x)
                if (distToRear <= distToSide) {
                  playerPos.z = -20.35
                } else {
                  playerPos.x = Math.sign(playerPos.x || prevX || -1) * 5.65
                }
              }
            } else {
              const insideWingZ = playerPos.z >= -20.55 && playerPos.z <= 10.95
              const maxAbsX = insideWingZ ? 23.15 : 9.05
              playerPos.x = Math.max(-maxAbsX, Math.min(maxAbsX, playerPos.x))
              if (!isVaultingOrAirborne && Math.abs(playerPos.x) < 7.05 && playerPos.z > -21.55) {
                const distToRear = playerPos.z - -21.55
                const distToSide = 7.05 - Math.abs(playerPos.x)
                if (distToRear <= distToSide) {
                  playerPos.z = -21.55
                } else {
                  playerPos.x = Math.sign(playerPos.x || prevX || -1) * 7.05
                }
              }
            }

            // Smooth AABB sliding collision against the 12 double-sided bookcase rows per floor
            const absX = Math.abs(playerPos.x)
            if (absX > 9.38 && absX < 22.42) {
              const sideSign = playerPos.x < 0 ? -1 : 1
              for (const rowZ of STACK_ROW_ZS) {
                const zMin = rowZ - 0.82
                const zMax = rowZ + 0.82
                if (playerPos.z > zMin && playerPos.z < zMax) {
                  const penLeft = absX - 9.38
                  const penRight = 22.42 - absX
                  const penBottom = playerPos.z - zMin
                  const penTop = zMax - playerPos.z
                  const minXPen = Math.min(penLeft, penRight)
                  const minZPen = Math.min(penBottom, penTop)
                  if (minXPen < minZPen) {
                    playerPos.x = sideSign * (penLeft < penRight ? 9.38 : 22.42)
                  } else {
                    playerPos.z = penBottom < penTop ? zMin : zMax
                  }
                }
              }
            }

            // Recompute landing support after horizontal motion so jumping past a balcony edge lands smoothly below
            const supportY = getSupportFloorY(playerPos.x, playerPos.z, playerFeetY)
            if (playerFeetY <= supportY && verticalVel <= 0) {
              playerFeetY = supportY
              verticalVel = 0
              floorLevel = supportY >= 8.5 ? 3 : supportY >= 4.2 ? 2 : 1
            } else if (playerFeetY < 4.0) {
              floorLevel = 1
            } else if (playerFeetY < 8.3 && floorLevel === 3) {
              floorLevel = 2
            }
            playerPos.y = playerFeetY + EYE_HEIGHT
          }
        }

        const rotAlpha = climbAnim.active ? 0.35 : 0.42
        smoothYaw += (camYaw - smoothYaw) * rotAlpha
        smoothPitch += (camPitch - smoothPitch) * rotAlpha
        camera.position.lerp(playerPos, climbAnim.active ? 0.48 : 0.28)

        if (!isMotionReduced && (camShake.intensity > 0.001 || Math.abs(camShake.pitchKick) > 0.0005)) {
          camera.position.x += (Math.random() - 0.5) * camShake.intensity
          camera.position.y += (Math.random() - 0.5) * camShake.intensity * 0.7
          camera.rotation.set(
            smoothPitch + camShake.pitchKick,
            smoothYaw,
            (Math.random() - 0.5) * camShake.intensity * 0.35,
          )
          camShake.intensity = Math.max(0, camShake.intensity - dt * 0.24)
          camShake.pitchKick *= Math.exp(-dt * 12)
        } else {
          camera.rotation.set(smoothPitch, smoothYaw, 0)
        }

        const dirX = -Math.sin(smoothYaw) * Math.cos(smoothPitch)
        const dirY = Math.sin(smoothPitch)
        const dirZ = -Math.cos(smoothYaw) * Math.cos(smoothPitch)
        lookTarget.set(
          camera.position.x + dirX * 10,
          camera.position.y + dirY * 10,
          camera.position.z + dirZ * 10,
        )

        const desiredFov =
          isSprinting && !isMotionReduced ? Math.min(72, camFov + 4.5) : camFov
        if (Math.abs(camera.fov - desiredFov) > 0.05) {
          camera.fov += (desiredFov - camera.fov) * 0.14
          camera.updateProjectionMatrix()
        }
      } else {
        const preset = CAMERA_PRESETS[targetModeRef.current]
        const px = isMotionReduced ? 0 : pointer.x * 0.35
        const py = isMotionReduced ? 0 : -pointer.y * 0.16

        targetPosVec.set(preset.pos[0] + px * 0.45, preset.pos[1] + py * 0.22, preset.pos[2])
        targetLookVec.set(preset.lookAt[0] + px * 1.25, preset.lookAt[1] + py * 0.85, preset.lookAt[2])

        const lerpAlpha = isMotionReduced ? 1 : 0.055
        camera.position.lerp(targetPosVec, lerpAlpha)
        lookTarget.lerp(targetLookVec, lerpAlpha)
        camera.lookAt(lookTarget)
        if (Math.abs(camera.fov - displaySettings.fov) > 0.05) {
          camera.fov += (displaySettings.fov - camera.fov) * 0.12
          camera.updateProjectionMatrix()
        }
      }

      if (!isMotionReduced) {
        if (animatedProps.celestialGlobe && mapGlobeObj.state === 'idle') {
          animatedProps.celestialGlobe.rotation.y = elapsed * 0.24
        }
        if (animatedProps.compassNeedle && compassObj.state === 'idle') {
          animatedProps.compassNeedle.rotation.y =
            Math.sin(elapsed * 1.15) * 0.28 + Math.sin(elapsed * 2.5) * 0.08
        }
        if (animatedProps.robot && workbenchRobotObj.state === 'idle') {
          animatedProps.robot.group.position.y =
            animatedProps.robot.baseY + Math.sin(elapsed * 2.0) * 0.004
          animatedProps.robot.head.rotation.y = Math.sin(elapsed * 1.05) * 0.24
          animatedProps.robot.rightArm.rotation.z = 2.35 + Math.sin(elapsed * 2.1) * 0.14
        }
        motes.rotation.y = Math.sin(elapsed * 0.08) * 0.04
        motes.position.y = Math.sin(elapsed * 0.35) * 0.08
      }

      // Update throw charge HUD & first-person held book / scene object / brick-smash / bare-handed punch animations
      let chargePower = 0
      if (throwChargeActive && exploring && state.heldBook && hallInteractive) {
        chargePower = Math.min(1, (performance.now() - throwChargeStart) / 850)
        const quantized = Math.round(chargePower * 50) / 50
        if (Math.abs(state.throwCharge - quantized) >= 0.02) {
          state.setThrowCharge(quantized)
        }
      } else if (state.throwCharge !== 0) {
        state.setThrowCharge(0)
      }

      if (exploring && state.heldBook && hallInteractive) {
        const heldObjEntry =
          state.heldBook.kind === 'scene_object'
            ? sceneObjects.find((o) => o.id === (state.heldBook as { objectId: string }).objectId)
            : undefined
        if (heldObjEntry) {
          heldBookGroup.visible = false
        } else {
          heldBookGroup.visible = true
          heldCoverMat.color.set(state.heldBook.coverHex)
        }
        const bob = isMotionReduced ? 0 : Math.sin(elapsed * 4.2) * 0.008

        let ox = heldObjEntry ? 0.34 : 0.3
        let oy = heldObjEntry ? -0.24 + bob : -0.22 + bob
        let oz = heldObjEntry ? -0.68 : -0.56
        let targetQuat = heldTiltQuat

        if (bookSwing.active) {
          bookSwing.progress = Math.min(1, bookSwing.progress + dt / bookSwing.duration)
          const p = bookSwing.progress
          if (p >= 0.36 && !bookSwing.hitChecked) {
            bookSwing.hitChecked = true
            resolveMeleeHit('brick_smash')
          }

          let rx = 0.28
          let ry = -0.42
          let rz = 0.14
          if (p < 0.24) {
            const k = p / 0.24
            const sk = k * k * (3 - 2 * k)
            ox = 0.3 + 0.08 * sk
            oy = -0.22 + 0.34 * sk
            oz = -0.56 + 0.12 * sk
            rx = 0.28 + 1.05 * sk
            ry = -0.42 + 0.25 * sk
            rz = 0.14 - 0.55 * sk
          } else if (p < 0.52) {
            const k = (p - 0.24) / 0.28
            const sk = k * k
            ox = 0.38 - 0.34 * sk
            oy = 0.12 - 0.32 * sk
            oz = -0.44 - 0.28 * sk
            rx = 1.33 - 2.15 * sk
            ry = -0.17 - 0.65 * sk
            rz = -0.41 + 0.85 * sk
          } else {
            const k = (p - 0.52) / 0.48
            const sk = 1 - (1 - k) * (1 - k)
            ox = 0.04 + 0.26 * sk
            oy = -0.2 - 0.02 * sk
            oz = -0.72 + 0.16 * sk
            rx = -0.82 + 1.1 * sk
            ry = -0.82 + 0.4 * sk
            rz = 0.44 - 0.3 * sk
          }

          animEuler.set(rx, ry, rz)
          animQuat.setFromEuler(animEuler)
          targetQuat = animQuat

          if (p >= 1) {
            bookSwing.active = false
          }
        } else if (throwChargeActive) {
          const jitter = isMotionReduced ? 0 : Math.sin(elapsed * 52) * 0.004 * chargePower
          ox = 0.3 + chargePower * 0.09 + jitter
          oy = -0.22 + chargePower * 0.15
          oz = -0.56 + chargePower * 0.16
          animEuler.set(
            0.28 + chargePower * 0.55,
            -0.42 - chargePower * 0.25,
            0.14 - chargePower * 0.35,
          )
          animQuat.setFromEuler(animEuler)
          targetQuat = animQuat
        }

        if (heldObjEntry) {
          heldObjEntry.group.visible = true
          heldObjEntry.group.scale.copy(heldObjEntry.origScale).multiplyScalar(heldObjEntry.handScale)
          heldOffsetVec.set(ox, oy, oz - (heldObjEntry.weight === 'heavy' ? 0.12 : 0)).applyQuaternion(camera.quaternion)
          const handWorldPos = camera.position.clone().add(heldOffsetVec)
          const handWorldQuat = camera.quaternion.clone().multiply(targetQuat)
          const centerOffset = heldObjEntry.localCenter
            .clone()
            .multiplyScalar(heldObjEntry.handScale)
            .applyQuaternion(handWorldQuat)
          heldObjEntry.group.position.copy(handWorldPos).sub(centerOffset)
          heldObjEntry.group.quaternion.copy(handWorldQuat)
        } else {
          heldOffsetVec.set(ox, oy, oz).applyQuaternion(camera.quaternion)
          heldBookGroup.position.copy(camera.position).add(heldOffsetVec)
          heldBookGroup.quaternion.copy(camera.quaternion).multiply(targetQuat)
        }
      } else {
        heldBookGroup.visible = false
        bookSwing.active = false
      }

      if (exploring && !state.heldBook && fistPunch.active && hallInteractive) {
        fistGroup.visible = true
        fistPunch.progress = Math.min(1, fistPunch.progress + dt / fistPunch.duration)
        const p = fistPunch.progress
        if (p >= 0.35 && !fistPunch.hitChecked) {
          fistPunch.hitChecked = true
          resolveMeleeHit('punch')
        }
        const thrust = Math.sin(p * Math.PI)
        const side = fistPunch.side
        fistOffsetVec
          .set(side * (0.24 - thrust * 0.16), -0.22 + thrust * 0.14, -0.28 - thrust * 0.42)
          .applyQuaternion(camera.quaternion)
        fistGroup.position.copy(camera.position).add(fistOffsetVec)
        animEuler.set(thrust * 0.15, side * -thrust * 0.28, side * 0.22)
        animQuat.setFromEuler(animEuler)
        fistGroup.quaternion.copy(camera.quaternion).multiply(animQuat)
        if (p >= 1) {
          fistPunch.active = false
        }
      } else {
        fistGroup.visible = false
        fistPunch.active = false
      }

      // Physics update for thrown flying / bouncing books
      for (let i = thrownBooks.length - 1; i >= 0; i--) {
        const tb = thrownBooks[i]
        if (tb.hitCooldown > 0) tb.hitCooldown -= dt

        if (!tb.settled) {
          tb.vel.y -= 18.5 * dt
          tb.group.position.addScaledVector(tb.vel, dt)
          tb.group.rotation.x += tb.angVel.x * dt
          tb.group.rotation.y += tb.angVel.y * dt
          tb.group.rotation.z += tb.angVel.z * dt

          const pos = tb.group.position
          const floorY = getSupportFloorY(pos.x, pos.z, pos.y + 0.15) + 0.032
          if (pos.y <= floorY) {
            pos.y = floorY
            if (Math.abs(tb.vel.y) > 1.8) {
              playBookBounceSound(Math.min(1, Math.abs(tb.vel.y) / 10))
            }
            tb.vel.y = -tb.vel.y * 0.42
            tb.vel.x *= 0.68
            tb.vel.z *= 0.68
            tb.angVel.multiplyScalar(0.55)
            if (Math.abs(tb.vel.y) < 0.75 && Math.hypot(tb.vel.x, tb.vel.z) < 0.65) {
              tb.settled = true
              tb.vel.set(0, 0, 0)
              tb.angVel.set(0, 0, 0)
              tb.group.rotation.set(Math.PI / 2, tb.group.rotation.y, 0)
            }
          }

          // Hall walls bounce
          if (Math.abs(pos.x) > 23.1) {
            pos.x = Math.sign(pos.x) * 23.1
            tb.vel.x = -tb.vel.x * 0.45
            playBookBounceSound(0.55)
            spawnImpactVfx(pos, ['#fbbf24', '#fffbeb'], 6, false)
          }
          if (pos.z < -22.2) {
            pos.z = -22.2
            tb.vel.z = -tb.vel.z * 0.45
            playBookBounceSound(0.55)
            spawnImpactVfx(pos, ['#fbbf24', '#fffbeb'], 6, false)
          } else if (pos.z > 21.0) {
            pos.z = 21.0
            tb.vel.z = -tb.vel.z * 0.45
            playBookBounceSound(0.55)
          }

          // Bookcase rows AABB bounce
          const absBX = Math.abs(pos.x)
          if (absBX > 9.45 && absBX < 22.35 && pos.y < 12.2) {
            for (const rowZ of STACK_ROW_ZS) {
              const zMin = rowZ - 0.76
              const zMax = rowZ + 0.76
              if (pos.z > zMin && pos.z < zMax) {
                if (Math.abs(pos.z - zMin) < Math.abs(pos.z - zMax)) {
                  pos.z = zMin
                } else {
                  pos.z = zMax
                }
                tb.vel.z = -tb.vel.z * 0.45
                playBookBounceSound(0.5)
                spawnImpactVfx(pos, ['#fde68a', '#f59e0b'], 6, false)
                break
              }
            }
          }

          // Direct hit check against the AI Librarian
          const spd = tb.vel.length()
          if (spd > 2.2 && tb.hitCooldown <= 0) {
            const dx = pos.x - librarianGroup.position.x
            const dy = pos.y - (librarianGroup.position.y + 0.88)
            const dz = pos.z - librarianGroup.position.z
            if (dx * dx + dy * dy + dz * dz < 0.72 * 0.72) {
              const impactDir = tb.vel.clone().normalize()
              const powerEst = Math.min(1, spd / 22)
              applyLibrarianHit('book_throw', impactDir, pos.clone(), powerEst)
              tb.vel.x = -tb.vel.x * 0.35 + (Math.random() - 0.5) * 2.2
              tb.vel.z = -tb.vel.z * 0.35 + (Math.random() - 0.5) * 2.2
              tb.vel.y = Math.max(2.0, Math.abs(tb.vel.y) * 0.45)
              tb.hitCooldown = 0.35
            } else if (spd > 3.5) {
              const projDir = tb.vel.clone().normalize()
              raycaster.set(pos, projDir)
              raycaster.far = Math.max(0.75, spd * dt * 2.4)
              let hitWorld = false

              const objTargets = sceneObjectHitMeshes.filter((m) => {
                const e = m.userData?.entry as SceneObjectEntry | undefined
                return m.visible && e && e.state !== 'held' && e.state !== 'destroyed'
              })
              const objHits = raycaster.intersectObjects(objTargets, false)
              if (objHits.length > 0) {
                const entry = objHits[0].object.userData.entry as SceneObjectEntry
                damageSceneObject(entry, 1.5, objHits[0].point, projDir)
                hitWorld = true
              } else {
                const lanternHits = raycaster.intersectObject(lanternShadeInst, false)
                if (
                  lanternHits.length > 0 &&
                  lanternHits[0].instanceId !== undefined &&
                  !brokenLanternIndices.has(lanternHits[0].instanceId)
                ) {
                  damageLantern(lanternHits[0].instanceId, lanternHits[0].point)
                  hitWorld = true
                } else {
                  const bayHits = raycaster.intersectObjects([leftBayHitInst, rightBayHitInst], false)
                  if (bayHits.length > 0 && bayHits[0].instanceId !== undefined) {
                    const side: 'left' | 'right' = bayHits[0].object === leftBayHitInst ? 'left' : 'right'
                    const b = WING_SHELF_BAYS[bayHits[0].instanceId]
                    if (b && !brokenRowKeys.has(`${side}:${b.floor - 1}:${b.rowIdx}`)) {
                      damageBookcaseBay(side, bayHits[0].instanceId, bayHits[0].point)
                      hitWorld = true
                    }
                  }
                  if (!hitWorld) {
                    const activeArchMeshes = archHitMeshes.filter((m) => {
                      const e = m.userData?.archEntry as DestructibleArchEntry | undefined
                      return m.visible && e && !e.destroyed
                    })
                    const archHits = raycaster.intersectObjects(activeArchMeshes, false)
                    if (archHits.length > 0) {
                      const archEntry = archHits[0].object.userData.archEntry as DestructibleArchEntry
                      damageArch(archEntry, 1.25, archHits[0].point)
                      if (archHits[0].face?.normal) {
                        const n = archHits[0].face.normal
                          .clone()
                          .transformDirection(archHits[0].object.matrixWorld)
                        spawnCrackDecal(archHits[0].point, n)
                      }
                      hitWorld = true
                    }
                  }
                }
              }
              raycaster.far = Infinity
              if (hitWorld) {
                tb.vel.x = -tb.vel.x * 0.35 + (Math.random() - 0.5) * 1.8
                tb.vel.z = -tb.vel.z * 0.35 + (Math.random() - 0.5) * 1.8
                tb.vel.y = Math.max(1.5, Math.abs(tb.vel.y) * 0.4)
                tb.hitCooldown = 0.25
              }
            }
          }
        } else {
          tb.settledAge += dt
          if (tb.settledAge > 25) {
            const wasRealShelfBook = tb.book.kind !== 'prop_book'
            disposeThrownEntry(tb)
            thrownBooks.splice(i, 1)
            syncPropBooksVisibility()
            if (wasRealShelfBook) {
              rebuildRealShelves()
            }
          }
        }
      }

      // Physics update for thrown scene objects (full-size bounce, Librarian slam, object/arch destruction)
      for (const obj of sceneObjects) {
        if (obj.hitCooldown > 0) obj.hitCooldown -= dt
        if (obj.shakeTimer > 0) {
          obj.shakeTimer = Math.max(0, obj.shakeTimer - dt)
          if (obj.state === 'idle') {
            if (obj.shakeTimer > 0) {
              obj.group.position.set(
                obj.origPos.x + (Math.random() - 0.5) * 0.045,
                obj.origPos.y,
                obj.origPos.z + (Math.random() - 0.5) * 0.045,
              )
            } else {
              obj.group.position.copy(obj.origPos)
            }
          }
        }

        if (obj.state === 'thrown') {
          if (obj.popScaleProgress < 1) {
            obj.popScaleProgress = Math.min(1, obj.popScaleProgress + dt / 0.14)
            const k = 1 - Math.pow(1 - obj.popScaleProgress, 3)
            const sc = obj.handScale + (1 - obj.handScale) * k
            obj.group.scale.copy(obj.origScale).multiplyScalar(sc)
          }

          obj.vel.y -= 18.0 * dt
          obj.group.position.addScaledVector(obj.vel, dt)
          obj.group.rotation.x += obj.angVel.x * dt
          obj.group.rotation.y += obj.angVel.y * dt
          obj.group.rotation.z += obj.angVel.z * dt

          const centerWorld = obj.localCenter
            .clone()
            .applyQuaternion(obj.group.quaternion)
            .add(obj.group.position)
          const floorY =
            getSupportFloorY(centerWorld.x, centerWorld.z, centerWorld.y + 0.25) +
            Math.max(0.08, obj.radius * 0.38)
          if (centerWorld.y <= floorY) {
            obj.group.position.y += floorY - centerWorld.y
            if (Math.abs(obj.vel.y) > 2.0) {
              if (obj.weight === 'heavy') playHeavySmashSound()
              else playBookBounceSound(Math.min(1, Math.abs(obj.vel.y) / 10))
            }
            obj.vel.y = -obj.vel.y * 0.38
            obj.vel.x *= 0.64
            obj.vel.z *= 0.64
            obj.angVel.multiplyScalar(0.5)
            if (Math.abs(obj.vel.y) < 0.85 && Math.hypot(obj.vel.x, obj.vel.z) < 0.75) {
              obj.state = 'settled'
              obj.vel.set(0, 0, 0)
              obj.angVel.set(0, 0, 0)
              obj.group.scale.copy(obj.origScale)
            }
          }

          // Hall walls bounce + crack decals
          if (Math.abs(centerWorld.x) > 22.8) {
            const signX = Math.sign(centerWorld.x)
            obj.group.position.x -= centerWorld.x - signX * 22.8
            obj.vel.x = -obj.vel.x * 0.45
            spawnDebris(centerWorld, obj.material, obj.debrisColors, 6)
            spawnCrackDecal(
              new THREE.Vector3(signX * 23.5, Math.max(0.6, centerWorld.y), centerWorld.z),
              new THREE.Vector3(-signX, 0, 0),
            )
            playBookBounceSound(0.75)
          }
          if (centerWorld.z < -22.2) {
            obj.group.position.z += -22.2 - centerWorld.z
            obj.vel.z = -obj.vel.z * 0.45
            spawnDebris(centerWorld, obj.material, obj.debrisColors, 6)
            spawnCrackDecal(
              new THREE.Vector3(centerWorld.x, Math.max(0.6, centerWorld.y), -23.7),
              new THREE.Vector3(0, 0, 1),
            )
            playBookBounceSound(0.75)
          } else if (centerWorld.z > 21.4) {
            obj.group.position.z -= centerWorld.z - 21.4
            obj.vel.z = -obj.vel.z * 0.45
          }

          const spd = obj.vel.length()
          if (spd > 2.4 && obj.hitCooldown <= 0) {
            // Check Librarian collision
            const lx = centerWorld.x - librarianGroup.position.x
            const ly = centerWorld.y - (librarianGroup.position.y + 0.88)
            const lz = centerWorld.z - librarianGroup.position.z
            const hitR = 0.6 + obj.radius * 0.65
            if (lx * lx + ly * ly + lz * lz < hitR * hitR) {
              const impactDir = obj.vel.clone().normalize()
              const powerEst = Math.min(
                1.4,
                (spd / 16) * (obj.weight === 'heavy' ? 1.45 : obj.weight === 'medium' ? 1.15 : 0.95),
              )
              applyLibrarianHit(
                obj.weight === 'heavy' ? 'brick_smash' : 'book_throw',
                impactDir,
                centerWorld.clone(),
                powerEst,
              )
              obj.vel.multiplyScalar(-0.32)
              obj.vel.y = Math.max(2.0, Math.abs(obj.vel.y) * 0.45)
              obj.hitCooldown = 0.35
            } else {
              // Chain-reaction hit against other scene objects
              let hitOther = false
              for (const other of sceneObjects) {
                if (other === obj || other.state === 'held' || other.state === 'destroyed') continue
                const otherCenter = other.localCenter
                  .clone()
                  .applyQuaternion(other.group.quaternion)
                  .add(other.group.position)
                const combR = obj.radius + other.radius * 0.75
                if (centerWorld.distanceToSquared(otherCenter) < combR * combR) {
                  const dir = obj.vel.clone().normalize()
                  const hitDmg = obj.weight === 'heavy' ? 2.5 : obj.weight === 'medium' ? 1.6 : 1
                  damageSceneObject(other, hitDmg, centerWorld.clone(), dir)
                  damageSceneObject(obj, 0.8, centerWorld.clone())
                  obj.vel.multiplyScalar(-0.35)
                  obj.hitCooldown = 0.3
                  hitOther = true
                  break
                }
              }

              if (!hitOther && spd > 3.5) {
                const projDir = obj.vel.clone().normalize()
                raycaster.set(centerWorld, projDir)
                raycaster.far = Math.max(0.85, obj.radius + spd * dt * 2.4)
                let hitWorld = false

                const lanternHits = raycaster.intersectObject(lanternShadeInst, false)
                if (
                  lanternHits.length > 0 &&
                  lanternHits[0].instanceId !== undefined &&
                  !brokenLanternIndices.has(lanternHits[0].instanceId)
                ) {
                  damageLantern(lanternHits[0].instanceId, lanternHits[0].point)
                  hitWorld = true
                } else {
                  const bayHits = raycaster.intersectObjects([leftBayHitInst, rightBayHitInst], false)
                  if (bayHits.length > 0 && bayHits[0].instanceId !== undefined) {
                    const side: 'left' | 'right' = bayHits[0].object === leftBayHitInst ? 'left' : 'right'
                    const b = WING_SHELF_BAYS[bayHits[0].instanceId]
                    if (b && !brokenRowKeys.has(`${side}:${b.floor - 1}:${b.rowIdx}`)) {
                      damageBookcaseBay(side, bayHits[0].instanceId, bayHits[0].point)
                      hitWorld = true
                    }
                  }
                  if (!hitWorld) {
                    const activeArchMeshes = archHitMeshes.filter((m) => {
                      const e = m.userData?.archEntry as DestructibleArchEntry | undefined
                      return m.visible && e && !e.destroyed
                    })
                    const archHits = raycaster.intersectObjects(activeArchMeshes, false)
                    if (archHits.length > 0) {
                      const archEntry = archHits[0].object.userData.archEntry as DestructibleArchEntry
                      const hitDmg = obj.weight === 'heavy' ? 2.5 : obj.weight === 'medium' ? 1.7 : 1.1
                      if (obj.weight === 'heavy') playHeavySmashSound()
                      damageArch(archEntry, hitDmg, archHits[0].point)
                      if (archHits[0].face?.normal) {
                        const n = archHits[0].face.normal
                          .clone()
                          .transformDirection(archHits[0].object.matrixWorld)
                        spawnCrackDecal(archHits[0].point, n)
                      }
                      hitWorld = true
                    }
                  }
                }
                raycaster.far = Infinity
                if (hitWorld) {
                  obj.vel.multiplyScalar(-0.35)
                  obj.vel.y = Math.max(1.5, Math.abs(obj.vel.y) * 0.4)
                  obj.hitCooldown = 0.25
                }
              }
            }
          }
        }
      }

      // Shake feedback for damaged architecture
      for (const arch of destructibleArch) {
        if (arch.shakeTimer > 0 && !arch.destroyed) {
          arch.shakeTimer = Math.max(0, arch.shakeTimer - dt)
          arch.objects.forEach((o, idx) => {
            const orig = arch.origPositions[idx]
            if (!orig) return
            if (arch.shakeTimer > 0) {
              o.position.set(
                orig.x + (Math.random() - 0.5) * 0.05,
                orig.y + (Math.random() - 0.5) * 0.03,
                orig.z + (Math.random() - 0.5) * 0.05,
              )
            } else {
              o.position.copy(orig)
            }
          })
        }
      }

      // Physics update for 3D debris chunks
      for (const dc of debrisChunks) {
        if (dc.settled) continue
        dc.vel.y -= 19.0 * dt
        dc.mesh.position.addScaledVector(dc.vel, dt)
        dc.mesh.rotation.x += dc.angVel.x * dt
        dc.mesh.rotation.y += dc.angVel.y * dt
        dc.mesh.rotation.z += dc.angVel.z * dt
        const fy = getSupportFloorY(dc.mesh.position.x, dc.mesh.position.z, dc.mesh.position.y + 0.15) + 0.04
        if (dc.mesh.position.y <= fy) {
          dc.mesh.position.y = fy
          dc.vel.y = -dc.vel.y * 0.34
          dc.vel.x *= 0.65
          dc.vel.z *= 0.65
          dc.angVel.multiplyScalar(0.55)
          if (Math.abs(dc.vel.y) < 0.6 && Math.hypot(dc.vel.x, dc.vel.z) < 0.55) {
            dc.settled = true
          }
        }
      }

      // Update 3D impact sparks & rings
      for (let i = impactParticles.length - 1; i >= 0; i--) {
        const ip = impactParticles[i]
        ip.age += dt
        if (ip.age >= ip.maxAge) {
          scene.remove(ip.mesh)
          ip.mat.dispose()
          impactParticles.splice(i, 1)
          continue
        }
        const k = ip.age / ip.maxAge
        if (ip.isRing) {
          const s = 1 + k * 3.8
          ip.mesh.scale.set(s, s, s)
          ip.mesh.lookAt(camera.position)
          ip.mat.opacity = 0.85 * (1 - k)
        } else {
          ip.vel.y -= 9.8 * dt
          ip.mesh.position.addScaledVector(ip.vel, dt)
          ip.mesh.rotation.x += dt * 10
          ip.mesh.rotation.y += dt * 12
          const s = Math.max(0.05, 1 - k)
          ip.mesh.scale.set(s, s, s)
          ip.mat.opacity = 0.95 * (1 - k)
        }
      }

      // Raycasting is ONLY active inside interactive 3D Hall Roam mode (completely dormant when any UI page or modal is active)
      const isLookMode = hallInteractive && state.mouseMode === 'look'
      const activeNdc = isLookMode ? ZERO_NDC : mouseNdc
      const canRaycast = hallInteractive && !cursorOverUi && Math.abs(activeNdc.x) <= 1

      let nextHovered: HoveredRef = null
      shelfDropHighlight.visible = false
      if (canRaycast) {
        if (state.heldBook) {
          let matchedHeldTarget = false
          if (librarianHitMesh) {
            raycaster.setFromCamera(activeNdc, camera)
            const libHits = raycaster.intersectObject(librarianHitMesh, false)
            if (libHits.length > 0 && libHits[0].distance <= 12) {
              matchedHeldTarget = true
              nextHovered = { kind: 'station', mesh: librarianHitMesh }
              const st = librarianHitMesh.userData.station as StationDef
              projVec.set(st.pos[0], st.pos[1] + st.labelOffsetY, st.pos[2])
              projVec.project(camera)
              if (projVec.z < 1) {
                const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth
                const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight
                state.setHoveredTarget({
                  kind: 'station',
                  route: st.route,
                  titleKey: st.titleKey,
                  subtitleKey: st.subtitleKey,
                  x: sx,
                  y: sy,
                })
              }
            }
          }
          if (!matchedHeldTarget && state.heldBook.kind !== 'prop_book' && state.heldBook.kind !== 'scene_object') {
            if (deskHitMesh) {
              raycaster.setFromCamera(activeNdc, camera)
              const deskHits = raycaster.intersectObject(deskHitMesh, false)
              if (deskHits.length > 0) {
                matchedHeldTarget = true
                nextHovered = { kind: 'station', mesh: deskHitMesh }
                const st = deskHitMesh.userData.station as StationDef
                projVec.set(st.pos[0], st.pos[1] + st.labelOffsetY, st.pos[2])
                projVec.project(camera)
                if (projVec.z < 1) {
                  const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth
                  const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight
                  state.setHoveredTarget({
                    kind: 'station',
                    route: st.route,
                    titleKey: st.titleKey,
                    subtitleKey: st.subtitleKey,
                    x: sx,
                    y: sy,
                  })
                }
              }
            }
            if (!matchedHeldTarget) {
              const bayHit = raycastShelfBay(activeNdc)
              if (bayHit) {
                nextHovered = { kind: 'shelf_bay', side: bayHit.side, bayIdx: bayHit.bay.index }
                const sideSign = bayHit.side === 'left' ? -1 : 1
                shelfDropHighlight.visible = true
                shelfDropHighlight.position.set(
                  sideSign * bayHit.bay.distX,
                  bayHit.bay.floorY + 1.4,
                  bayHit.bay.zRow + bayHit.bay.faceSign * 0.22,
                )
                projVec.set(
                  sideSign * bayHit.bay.distX,
                  bayHit.bay.floorY + 2.4,
                  bayHit.bay.zRow + bayHit.bay.faceSign * 0.22,
                )
                projVec.project(camera)
                if (projVec.z < 1) {
                  const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth
                  const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight
                  const ownerCat =
                    bayHit.side === 'left'
                      ? leftBayOwnerMap.get(bayHit.bay.index) ?? state.shelfTaxonomy.categories[0]
                      : undefined
                  state.setHoveredTarget({
                    kind: 'shelf_drop',
                    side: bayHit.side,
                    bayCode: bayHit.bay.code,
                    categoryId: ownerCat?.id,
                    categoryName: ownerCat?.name,
                    x: sx,
                    y: sy,
                  })
                }
              }
            }
          }
        } else {
          const looseHit = raycastLooseBooks(activeNdc)
          if (looseHit) {
            nextHovered =
              looseHit.kind === 'prop_book'
                ? { kind: 'prop_book', entry: looseHit.entry }
                : { kind: 'thrown_book', entry: looseHit.entry }
            projVec.copy(looseHit.pos)
            projVec.y += 0.28
            projVec.project(camera)
            if (projVec.z < 1) {
              const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth
              const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight
              state.setHoveredTarget({
                kind: 'loose_book',
                title:
                  looseHit.kind === 'prop_book'
                    ? getPropBookTitle(looseHit.entry)
                    : getHeldBookTitle(looseHit.entry.book),
                source: looseHit.kind === 'prop_book' ? 'prop' : 'thrown',
                x: sx,
                y: sy,
              })
            }
          } else {
            const bookHit = raycastBooks(activeNdc)
            if (bookHit) {
              nextHovered = {
                kind: bookHit.side === 'left' ? 'left_book' : 'right_book',
                instanceId: bookHit.instanceId,
              }
              projVec.copy(bookHit.pos)
              projVec.y += 0.35
              projVec.project(camera)
              if (projVec.z < 1) {
                const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth
                const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight
                if (bookHit.side === 'left') {
                  const meta = bookHit.spec.meta as LeftBookMeta
                  state.setHoveredTarget({
                    kind: 'user_book',
                    paper: meta.paper,
                    section: meta.section,
                    categoryName: meta.categoryName,
                    x: sx,
                    y: sy,
                  })
                } else {
                  const meta = bookHit.spec.meta as RightBookMeta
                  state.setHoveredTarget({
                    kind: 'catalog_book',
                    item: meta.item,
                    x: sx,
                    y: sy,
                  })
                }
              }
            } else {
              const directObj = raycastSceneObject(activeNdc)
              raycaster.setFromCamera(activeNdc, camera)
              const stHits = raycaster.intersectObjects(stationHitMeshes, false)
              const validStHit = stHits.find((h) => {
                const st = h.object.userData.station as StationDef
                const linkedObj = stationToObjectMap.get(st.id)
                if (linkedObj && linkedObj.state !== 'idle') return false
                return st.id !== 'exit_door' || playerPos.distanceTo(h.object.position) <= 6.5
              })

              if (validStHit && (!directObj || directObj.entry.stationId)) {
                const mesh = validStHit.object as THREE.Mesh
                nextHovered = { kind: 'station', mesh }
                const st = mesh.userData.station as StationDef
                projVec.set(st.pos[0], st.pos[1] + st.labelOffsetY, st.pos[2])
                projVec.project(camera)
                if (projVec.z < 1) {
                  const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth
                  const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight
                  state.setHoveredTarget({
                    kind: 'station',
                    route: st.route,
                    titleKey: st.titleKey,
                    subtitleKey: st.subtitleKey,
                    x: sx,
                    y: sy,
                  })
                }
              } else if (directObj) {
                const e = directObj.entry
                nextHovered = { kind: 'scene_object', entry: e }
                const centerW = e.localCenter.clone().applyQuaternion(e.group.quaternion).add(e.group.position)
                projVec.copy(centerW)
                projVec.y += Math.min(1.1, e.radius * 0.9)
                projVec.project(camera)
                if (projVec.z < 1) {
                  const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth
                  const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight
                  const isEn = useI18nStore.getState().locale === 'en'
                  state.setHoveredTarget({
                    kind: 'scene_object',
                    title: isEn ? e.titleEn : e.titleZh,
                    weight: e.weight,
                    hp: e.hp,
                    maxHp: e.maxHp,
                    x: sx,
                    y: sy,
                  })
                }
              }
            }
          }
        }
      }

      if (!nextHovered && state.hoveredTarget !== null) {
        state.setHoveredTarget(null)
      }
      hoveredRef = nextHovered
      if (isLookMode) {
        managedHallCursor = true
        document.documentElement.style.cursor = 'none'
        document.body.style.cursor = 'none'
        renderer.domElement.style.cursor = 'none'
      } else if (hallInteractive) {
        managedHallCursor = true
        document.documentElement.style.cursor = ''
        document.body.style.cursor = nextHovered ? 'pointer' : ''
        renderer.domElement.style.cursor = nextHovered ? 'pointer' : ''
      } else if (managedHallCursor) {
        managedHallCursor = false
        document.documentElement.style.cursor = ''
        document.body.style.cursor = ''
        renderer.domElement.style.cursor = ''
      }

      if (
        hoveredRef &&
        ((hoveredRef.kind === 'left_book' &&
          (!leftBooksHandle || hoveredRef.instanceId >= leftBooksHandle.specs.length)) ||
          (hoveredRef.kind === 'right_book' &&
            (!rightBooksHandle || hoveredRef.instanceId >= rightBooksHandle.specs.length)))
      ) {
        hoveredRef = null
      }
      leftBooksHandle?.updateHover(
        hoveredRef?.kind === 'left_book' ? hoveredRef.instanceId : null,
        'z',
        0.08,
      )
      rightBooksHandle?.updateHover(
        hoveredRef?.kind === 'right_book' ? hoveredRef.instanceId : null,
        'z',
        0.08,
      )

      const hotLadderKey = nearLadderTarget
        ? `${nearLadderTarget.tier}_${nearLadderTarget.side}`
        : null
      for (const lKey of ['1_left', '1_right', '2_left', '2_right'] as const) {
        const isHot = hotLadderKey === lKey
        const lm = ladderMatByTierSide[lKey]
        lm.wood.emissive.set(isHot ? '#b88228' : '#000000')
        lm.wood.emissiveIntensity = isHot ? 0.3 : 0
        lm.rung.emissive.set(isHot ? '#e0b84c' : '#000000')
        lm.rung.emissiveIntensity = isHot ? 0.4 : 0
      }

      const hotStationId =
        hoveredRef?.kind === 'station'
          ? (hoveredRef.mesh.userData.station as StationDef).id
          : null

      // 品味地圖 (Celestial Globe & Baroque Stand)
      const mapHot = hotStationId === 'map'
      const pulse = Math.sin(elapsed * 2.4) * 0.08
      mapGoldMat.emissiveIntensity = (mapHot ? 0.58 : 0.18) + pulse * 0.45
      mapGlobeMat.emissiveIntensity = (mapHot ? 0.65 : 0.22) + pulse * 0.45
      mapBlueEnamelMat.emissiveIntensity = mapHot ? 0.52 : 0.18
      if (animatedProps.celestialGlobeAssembly && mapGlobeObj.state === 'idle') {
        const globeScale = mapHot ? 1.06 : 1.0
        scaleTargetVec.set(globeScale, globeScale, globeScale)
        animatedProps.celestialGlobeAssembly.scale.lerp(scaleTargetVec, 0.14)
      }
      if (mapHot && animatedProps.celestialGlobe && mapGlobeObj.state === 'idle') {
        animatedProps.celestialGlobe.rotation.y += 0.022
      }

      // 藏書分類臺（木衣帽架＋分類帽）
      const taxHot = hotStationId === 'taxonomy'
      taxonomyTrimMat.emissive.set(taxHot ? '#d49a32' : '#000000')
      taxonomyTrimMat.emissiveIntensity = taxHot ? 0.55 : 0
      sortingHatMat.emissive.set(taxHot ? '#8c5628' : '#000000')
      sortingHatMat.emissiveIntensity = taxHot ? 0.35 : 0
      sortingHatBandMat.emissive.set(taxHot ? '#8c2d38' : '#000000')
      sortingHatBandMat.emissiveIntensity = taxHot ? 0.35 : 0
      if (animatedProps.sortingHat && taxonomyObj.state === 'idle') {
        const targetZ = taxHot ? -0.05 + Math.sin(elapsed * 5.0) * 0.08 : -0.05
        const targetX = taxHot ? 0.06 + Math.cos(elapsed * 3.8) * 0.05 : 0.06
        animatedProps.sortingHat.rotation.z += (targetZ - animatedProps.sortingHat.rotation.z) * 0.16
        animatedProps.sortingHat.rotation.x += (targetX - animatedProps.sortingHat.rotation.x) * 0.16
      }

      // 品味羅盤 (Traditional Golden Luopan)
      const compassHot = hotStationId === 'compass'
      compassRimMat.emissive.set(compassHot ? '#d49a32' : '#000000')
      compassRimMat.emissiveIntensity = compassHot ? 0.52 : 0
      luopanTopMat.emissiveIntensity = compassHot ? 0.36 : 0.12
      compassNeedleMat.emissive.set(compassHot ? '#ef4444' : '#7f1d1d')
      compassNeedleMat.emissiveIntensity = compassHot ? 0.65 : 0.22
      if (compassHot && compassObj.state === 'idle') compassNeedle.rotation.y += 0.065

      // 工作臺 (Mini Robot)
      const wbHot = hotStationId === 'workbench'
      workbenchBrassMat.emissive.set(wbHot ? '#d49a32' : '#000000')
      workbenchBrassMat.emissiveIntensity = wbHot ? 0.58 : 0
      robotEyeMat.emissiveIntensity = wbHot ? 1.85 : 0.95
      robotAntennaMat.emissiveIntensity = wbHot ? 1.65 : 0.85
      if (wbHot && animatedProps.robot && workbenchRobotObj.state === 'idle') {
        animatedProps.robot.rightArm.rotation.z = 2.45 + Math.sin(elapsed * 8.5) * 0.25
        animatedProps.robot.head.rotation.z = Math.sin(elapsed * 4.2) * 0.12
      } else if (animatedProps.robot && workbenchRobotObj.state === 'idle') {
        animatedProps.robot.head.rotation.z *= 0.85
      }

      // 書桌
      const deskHot = hotStationId === 'desk'
      deskTrimMat.emissive.set(deskHot ? '#d49a32' : '#000000')
      deskTrimMat.emissiveIntensity = deskHot ? 0.55 : 0
      deskPageMat.emissive.set(deskHot ? '#f5e4be' : '#000000')
      deskPageMat.emissiveIntensity = deskHot ? 0.25 : 0

      // 整理知識（透明擬真玻璃白板）
      const orgHot = hotStationId === 'organize'
      whiteboardFrameBrassMat.emissive.set(orgHot ? '#d49a32' : '#000000')
      whiteboardFrameBrassMat.emissiveIntensity = orgHot ? 0.55 : 0
      whiteboardNotesMat.opacity = orgHot ? 1.0 : 0.92
      for (const cm of cardMats) {
        cm.emissiveIntensity = orgHot ? 0.28 : 0.08
      }
      if (animatedProps.whiteboardCards && organizeBoardObj.state === 'idle') {
        const targetZ = orgHot ? 0.024 : 0.012
        animatedProps.whiteboardCards.position.z +=
          (targetZ - animatedProps.whiteboardCards.position.z) * 0.18
      }

      // AI 圖書管理員（1F 中庭懸浮幻彩漫步、停步打招呼、挨打反應、暈眩／逃跑／重開機）
      const libHot = hotStationId === 'librarian'
      if (librarianCombat.hitFlash > 0) {
        librarianCombat.hitFlash = Math.max(0, librarianCombat.hitFlash - dt * 4.2)
      }
      if (librarianCombat.comboResetTimer > 0) {
        librarianCombat.comboResetTimer -= dt
        if (librarianCombat.comboResetTimer <= 0) {
          librarianCombat.combo = 0
        }
      }
      if (librarianCombat.dizzyTimer > 0) {
        librarianCombat.dizzyTimer = Math.max(0, librarianCombat.dizzyTimer - dt)
      }
      if (librarianCombat.fleeTimer > 0) {
        librarianCombat.fleeTimer = Math.max(0, librarianCombat.fleeTimer - dt)
      }
      if (librarianCombat.bubbleTimer > 0) {
        librarianCombat.bubbleTimer = Math.max(0, librarianCombat.bubbleTimer - dt)
      }
      if (librarianCombat.koTimer > 0) {
        librarianCombat.koTimer = Math.max(0, librarianCombat.koTimer - dt)
        if (librarianCombat.koTimer <= 0) {
          librarianCombat.combo = 0
          const isEn = useI18nStore.getState().locale === 'en'
          librarianCombat.bubbleText = isEn
            ? 'System rebooted! Please handle books gently! ✨'
            : '系統重開機完成！請溫柔對待館內藏書與管理員！✨'
          librarianCombat.hitWord = isEn ? 'REBOOT!' : '重開機!'
          librarianCombat.mood = 'recovered'
          librarianCombat.bubbleTimer = 2.5
          librarianCombat.hitId += 1
        }
      }

      if (librarianCombat.hitFlash > 0.02) {
        librarianHoloBodyMat.emissive.set('#fb7185')
        librarianHoloBodyMat.emissiveIntensity = 0.22 + librarianCombat.hitFlash * 1.4
        librarianHoloTrimMat.emissive.set('#f43f5e')
        librarianHoloTrimMat.emissiveIntensity = 0.28 + librarianCombat.hitFlash * 1.6
      } else {
        librarianHoloBodyMat.emissive.set('#f5d0fe')
        librarianHoloBodyMat.emissiveIntensity = libHot ? 0.38 : 0.16
        librarianHoloTrimMat.emissive.set('#c4b5fd')
        librarianHoloTrimMat.emissiveIntensity = libHot ? 0.44 : 0.2
      }

      // Apply knockback & vertical bounce physics to Librarian
      if (
        Math.abs(librarianCombat.vx) > 0.02 ||
        Math.abs(librarianCombat.vz) > 0.02 ||
        librarianCombat.vy !== 0 ||
        librarianGroup.position.y > 0.001
      ) {
        librarianGroup.position.x += librarianCombat.vx * dt
        librarianGroup.position.z += librarianCombat.vz * dt
        librarianCombat.vx *= Math.exp(-dt * 4.5)
        librarianCombat.vz *= Math.exp(-dt * 4.5)

        if (librarianGroup.position.x > 4.4) {
          librarianGroup.position.x = 4.4
          librarianCombat.vx = -Math.abs(librarianCombat.vx) * 0.6
        } else if (librarianGroup.position.x < -4.4) {
          librarianGroup.position.x = -4.4
          librarianCombat.vx = Math.abs(librarianCombat.vx) * 0.6
        }
        if (librarianGroup.position.z > 9.5) {
          librarianGroup.position.z = 9.5
          librarianCombat.vz = -Math.abs(librarianCombat.vz) * 0.6
        } else if (librarianGroup.position.z < -18.5) {
          librarianGroup.position.z = -18.5
          librarianCombat.vz = Math.abs(librarianCombat.vz) * 0.6
        }

        librarianCombat.vy -= 14.0 * dt
        librarianGroup.position.y += librarianCombat.vy * dt
        if (librarianGroup.position.y <= 0) {
          librarianGroup.position.y = 0
          librarianCombat.vy = librarianCombat.vy < -2.4 ? -librarianCombat.vy * 0.3 : 0
        }
      }

      librarianCombat.tiltX *= Math.exp(-dt * 5.2)
      librarianCombat.tiltZ *= Math.exp(-dt * 5.2)
      librarianCombat.spinVel *= Math.exp(-dt * 4.2)

      const isDizzyOrKo = librarianCombat.dizzyTimer > 0 || librarianCombat.koTimer > 0
      dizzyStarsGroup.visible = isDizzyOrKo
      if (isDizzyOrKo) {
        dizzyStarsGroup.rotation.y += dt * 4.8
      }

      const distToVisitor = Math.hypot(
        camera.position.x - librarianGroup.position.x,
        camera.position.z - librarianGroup.position.z,
      )
      const shouldGreet =
        librarianCombat.koTimer <= 0 &&
        librarianCombat.fleeTimer <= 0 &&
        (libHot ||
          state.librarianOpen ||
          (exploring && floorLevel === 1 && distToVisitor < 2.35))

      if (!isMotionReduced) {
        librarianHoloTex.offset.x =
          (elapsed * 0.055 + (librarianCombat.hitFlash > 0.1 ? Math.sin(elapsed * 60) * 0.18 : 0)) % 1
        librarianHoloTex.offset.y = Math.sin(elapsed * 0.35) * 0.08
        const baseFloatY = 0.48 + Math.sin(elapsed * 2.2) * 0.055

        if (librarianCombat.koTimer > 0) {
          librarianGroup.rotation.y += librarianCombat.spinVel * dt
          librarianModelAnchor.rotation.x += (0.25 - librarianModelAnchor.rotation.x) * 0.16
          librarianModelAnchor.rotation.z += (1.18 - librarianModelAnchor.rotation.z) * 0.16
          librarianModelAnchor.position.y += (0.2 - librarianModelAnchor.position.y) * 0.16
        } else if (librarianCombat.fleeTimer > 0) {
          let fx = librarianGroup.position.x - camera.position.x
          let fz = librarianGroup.position.z - camera.position.z
          const fDist = Math.hypot(fx, fz) || 1
          fx /= fDist
          fz /= fDist
          if (Math.abs(librarianGroup.position.x) > 3.8) fx = -Math.sign(librarianGroup.position.x)
          if (librarianGroup.position.z > 8.6 || librarianGroup.position.z < -17.5) {
            fz = librarianGroup.position.z > 8.6 ? -1 : 1
          }
          const fleeYaw = Math.atan2(fx, fz)
          const dYaw = normalizeAngleDelta(librarianGroup.rotation.y, fleeYaw)
          librarianGroup.rotation.y += dYaw * Math.min(1, dt * 8) + librarianCombat.spinVel * dt
          librarianGroup.position.x = Math.max(-4.4, Math.min(4.4, librarianGroup.position.x + fx * 3.1 * dt))
          librarianGroup.position.z = Math.max(-18.5, Math.min(9.5, librarianGroup.position.z + fz * 3.1 * dt))
          librarianModelAnchor.rotation.x = 0.24 + librarianCombat.tiltX
          librarianModelAnchor.rotation.z = Math.sin(elapsed * 16) * 0.16 + librarianCombat.tiltZ
          librarianModelAnchor.position.y += (baseFloatY + Math.abs(Math.sin(elapsed * 12)) * 0.08 - librarianModelAnchor.position.y) * 0.25
        } else if (shouldGreet) {
          const faceYaw = Math.atan2(
            camera.position.x - librarianGroup.position.x,
            camera.position.z - librarianGroup.position.z,
          )
          const dYaw = normalizeAngleDelta(librarianGroup.rotation.y, faceYaw)
          librarianGroup.rotation.y += dYaw * 0.1 + librarianCombat.spinVel * dt
          librarianModelAnchor.rotation.x += (librarianCombat.tiltX - librarianModelAnchor.rotation.x) * 0.18
          librarianModelAnchor.rotation.z += (librarianCombat.tiltZ - librarianModelAnchor.rotation.z) * 0.18
          const hop = libHot ? Math.abs(Math.sin(elapsed * 5.0)) * 0.045 : 0
          librarianModelAnchor.position.y += (baseFloatY + hop - librarianModelAnchor.position.y) * 0.16
        } else if (librarianWander.mode === 'pausing') {
          librarianWander.pauseTimer -= dt
          librarianGroup.rotation.y += librarianCombat.spinVel * dt
          librarianModelAnchor.rotation.x += (librarianCombat.tiltX - librarianModelAnchor.rotation.x) * 0.14
          librarianModelAnchor.rotation.z += (librarianCombat.tiltZ - librarianModelAnchor.rotation.z) * 0.14
          librarianModelAnchor.position.y += (baseFloatY - librarianModelAnchor.position.y) * 0.14
          librarianModelAnchor.rotation.y = Math.sin(elapsed * 1.1) * 0.24
          if (librarianWander.pauseTimer <= 0) {
            librarianWander.mode = 'walking'
            librarianWander.waypointIdx =
              (librarianWander.waypointIdx + 1) % LIBRARIAN_WAYPOINTS.length
          }
        } else {
          const [wx, wz] = LIBRARIAN_WAYPOINTS[librarianWander.waypointIdx]
          const dx = wx - librarianGroup.position.x
          const dz = wz - librarianGroup.position.z
          const dist = Math.hypot(dx, dz)
          if (dist < 0.18) {
            librarianWander.mode = 'pausing'
            librarianWander.pauseTimer = 2.6 + ((librarianWander.waypointIdx * 7) % 3) * 0.7
          } else {
            const targetYaw = Math.atan2(dx, dz)
            const dYaw = normalizeAngleDelta(librarianGroup.rotation.y, targetYaw)
            librarianGroup.rotation.y += dYaw * Math.min(1, dt * 4.5) + librarianCombat.spinVel * dt
            const step = Math.min(dist, 0.86 * dt)
            librarianGroup.position.x += (dx / dist) * step
            librarianGroup.position.z += (dz / dist) * step

            librarianModelAnchor.rotation.y *= 0.85
            librarianModelAnchor.rotation.x += (0.1 + librarianCombat.tiltX - librarianModelAnchor.rotation.x) * 0.12
            librarianModelAnchor.rotation.z = Math.sin(elapsed * 1.9) * 0.045 + librarianCombat.tiltZ
            librarianModelAnchor.position.y += (baseFloatY - librarianModelAnchor.position.y) * 0.16
          }
        }
      }

      if (librarianHitMesh && librarianStationDef) {
        librarianHitMesh.position.set(
          librarianGroup.position.x,
          librarianGroup.position.y + 0.88,
          librarianGroup.position.z,
        )
        librarianStationDef.pos = [
          librarianGroup.position.x,
          librarianGroup.position.y + 0.88,
          librarianGroup.position.z,
        ]
      }

      // Sync Librarian comic reaction speech bubble to HUD
      if (exploring && librarianCombat.bubbleTimer > 0) {
        projVec.set(
          librarianGroup.position.x,
          librarianGroup.position.y + 1.62,
          librarianGroup.position.z,
        )
        projVec.project(camera)
        if (projVec.z < 1) {
          const sx = Math.round(((projVec.x * 0.5 + 0.5) * window.innerWidth) / 2) * 2
          const sy = Math.round(((-projVec.y * 0.5 + 0.5) * window.innerHeight) / 2) * 2
          if (
            Math.abs(sx - librarianCombat.lastSyncedX) >= 2 ||
            Math.abs(sy - librarianCombat.lastSyncedY) >= 2 ||
            librarianCombat.hitId !== librarianCombat.lastSyncedHitId ||
            librarianCombat.mood !== librarianCombat.lastSyncedMood
          ) {
            librarianCombat.lastSyncedX = sx
            librarianCombat.lastSyncedY = sy
            librarianCombat.lastSyncedHitId = librarianCombat.hitId
            librarianCombat.lastSyncedMood = librarianCombat.mood
            state.setLibrarianReaction({
              text: librarianCombat.bubbleText,
              hitWord: librarianCombat.hitWord,
              hitId: librarianCombat.hitId,
              combo: librarianCombat.combo,
              mood: librarianCombat.mood,
              screenX: sx,
              screenY: sy,
            })
          }
        }
      } else if (state.librarianReaction !== null) {
        librarianCombat.lastSyncedX = -999
        state.setLibrarianReaction(null)
      }

      // 圖書館大門
      const doorHot = hotStationId === 'exit_door'
      doorBrassMat.emissive.set(doorHot ? '#e0b044' : '#000000')
      doorBrassMat.emissiveIntensity = doorHot ? 0.65 : 0

      if (activeQuality.postprocessing) {
        composer.render(dt)
      } else {
        renderer.render(scene, camera)
      }
    }
    animate()

    return () => {
      isSceneUnmounted = true
      document.documentElement.style.cursor = ''
      document.body.style.cursor = ''
      renderer.domElement.style.cursor = ''
      window.cancelAnimationFrame(rafId)
      unsubSpatial()
      unsubDisplay()
      unsubI18n()
      for (const tb of thrownBooks) disposeThrownEntry(tb)
      thrownBooks.length = 0
      for (const ip of impactParticles) {
        scene.remove(ip.mesh)
        ip.mat.dispose()
      }
      impactParticles.length = 0
      for (const dc of debrisChunks) {
        scene.remove(dc.mesh)
        dc.mat.dispose()
      }
      debrisChunks.length = 0
      for (const decal of crackDecals) {
        scene.remove(decal)
      }
      crackDecals.length = 0
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('spatial:request-look-lock', onRequestLookLock)
      window.removeEventListener('spatial:restore-all', restoreAllScene)
      document.removeEventListener('pointerlockchange', onPointerLockChange)
      window.removeEventListener('resize', handleResize)
      useSpatialStore.getState().setHoveredTarget(null)
      useSpatialStore.getState().setNearLadderPrompt(null)
      useSpatialStore.getState().setPointerLocked(false)
      useSpatialStore.getState().setThrowCharge(0)
      useSpatialStore.getState().setLibrarianReaction(null)
      useSpatialStore.getState().setChaosCount(0)

      for (const d of shelfDisposables) d.dispose()
      for (const d of deskBookDisposables) d.dispose()
      for (const d of disposables) d.dispose()
      leftBooksHandle?.dispose()
      rightBooksHandle?.dispose()
      leftBayHitInst.dispose()
      rightBayHitInst.dispose()

      walnutPBR.dispose()
      espressoPBR.dispose()
      marquetryPBR.dispose()
      brassPBR.dispose()
      floorPBR.dispose()
      friezePBR.dispose()
      upholsteryPBR.dispose()
      slatePBR.dispose()

      aubussonRugTex.dispose()
      floralPillowTex.dispose()
      balusterPanelTex.dispose()
      moonWindowTex.dispose()
      calligraphyScrollTex.dispose()
      landscapeScrollTex.dispose()
      glassDomeSkyTex.dispose()
      dustTex.dispose()
      fireplaceFlameMat.dispose()
      envRT.dispose()
      floorReflector.dispose()
      composer.dispose()

      floorGeo.dispose()

      polishedFloorMat.dispose()
      walnutMat.dispose()
      marquetryMat.dispose()
      brassMat.dispose()
      crystalMat.dispose()
      hitGeo.dispose()
      mapHitGeo.dispose()
      deskHitGeo.dispose()
      doorHitGeo.dispose()
      hitMat.dispose()
      for (const lKey of ['1_left', '1_right', '2_left', '2_right'] as const) {
        ladderMatByTierSide[lKey].wood.dispose()
        ladderMatByTierSide[lKey].rung.dispose()
      }
      taxonomyTrimMat.dispose()
      deskPageMat.dispose()
      deskTrimMat.dispose()
      doorBrassMat.dispose()
      librarianModelAnchor.traverse((obj) => {
        const mesh = obj as THREE.Mesh
        if (mesh.geometry) mesh.geometry.dispose()
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
          for (const m of mats) m?.dispose()
        }
      })
      moteGeo.dispose()
      moteMat.dispose()

      renderer.dispose()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
  }, [])

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      <div ref={containerRef} className="h-full w-full" />
      <div
        className={`absolute inset-0 transition-all duration-500 ${
          calmOverlay
            ? 'bg-gradient-to-b from-[#faf4e8]/80 via-[#f5ece0]/74 to-[#efe3d2]/82 backdrop-blur-[2px]'
            : 'bg-transparent'
        }`}
      />
    </div>
  )
}
