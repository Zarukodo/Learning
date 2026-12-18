import { useDisplaySettingsStore } from '../stores/displaySettingsStore'
import { useSpatialStore } from '../stores/spatialStore'

export function DisplayComfortOverlay() {
  const gamma = useDisplaySettingsStore((s) => s.gamma)
  const brightness = useDisplaySettingsStore((s) => s.brightness)
  const contrast = useDisplaySettingsStore((s) => s.contrast)
  const warmth = useDisplaySettingsStore((s) => s.warmth)
  const saturation = useDisplaySettingsStore((s) => s.saturation)
  const exploreMode = useSpatialStore((s) => s.exploreMode)

  // In UI mode, split gamma correction between WebGL (0.45) and UI overlay (0.55)
  // so flat UI surfaces also visibly respond to the gamma slider without touching
  // CSS `filter` on <html>/<body>/#root (which breaks position: fixed).
  const effBrightness =
    !exploreMode && Math.abs(gamma - 1) > 0.005
      ? brightness * Math.pow(gamma, 0.55)
      : brightness
  const effContrast =
    !exploreMode && Math.abs(gamma - 1) > 0.005
      ? contrast * Math.pow(gamma, -0.15)
      : contrast

  const needsColorLayer =
    Math.abs(effBrightness - 1) > 0.005 ||
    Math.abs(effContrast - 1) > 0.005 ||
    Math.abs(saturation - 1) > 0.005

  const needsWarmthLayer = warmth > 0.005

  if (!needsColorLayer && !needsWarmthLayer) {
    return null
  }

  const filterExpr = [
    Math.abs(effBrightness - 1) > 0.005 ? `brightness(${effBrightness.toFixed(3)})` : '',
    Math.abs(effContrast - 1) > 0.005 ? `contrast(${effContrast.toFixed(3)})` : '',
    Math.abs(saturation - 1) > 0.005 ? `saturate(${saturation.toFixed(3)})` : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <>
      {needsColorLayer && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[88]"
          style={{
            backdropFilter: filterExpr,
            WebkitBackdropFilter: filterExpr,
          }}
        />
      )}
      {needsWarmthLayer && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[89]"
          style={{
            backgroundColor: `rgba(255, 178, 82, ${(warmth * 0.32).toFixed(3)})`,
            mixBlendMode: 'multiply',
          }}
        />
      )}
    </>
  )
}
