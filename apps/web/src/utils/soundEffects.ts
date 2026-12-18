import { useDisplaySettingsStore } from '../stores/displaySettingsStore'

let audioCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  try {
    if (!useDisplaySettingsStore.getState().soundEffectsEnabled) return null
    if (typeof window === 'undefined') return null
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    if (!audioCtx) {
      audioCtx = new Ctor()
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {})
    }
    return audioCtx
  } catch {
    return null
  }
}

function createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec))
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < sampleCount; i++) {
    data[i] = Math.random() * 2 - 1
  }
  return buffer
}

export function playPickupSound(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(340, now)
    osc.frequency.exponentialRampToValueAtTime(560, now + 0.065)
    gain.gain.setValueAtTime(0.08, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.08)
  } catch {
    // Ignore audio errors
  }
}

export function playWhooshSound(heavy = false): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    const dur = heavy ? 0.2 : 0.14

    const src = ctx.createBufferSource()
    src.buffer = createNoiseBuffer(ctx, dur)
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = heavy ? 1.8 : 2.4
    filter.frequency.setValueAtTime(heavy ? 650 : 950, now)
    filter.frequency.exponentialRampToValueAtTime(heavy ? 210 : 340, now + dur)

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(heavy ? 0.16 : 0.11, now + 0.03)
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur)

    src.connect(filter)
    filter.connect(gain)
    gain.connect(ctx.destination)
    src.start(now)
    src.stop(now + dur + 0.01)
  } catch {
    // Ignore audio errors
  }
}

export function playBrickSmashSound(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    // Low-end hardcover brick thump
    const osc = ctx.createOscillator()
    const oscGain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(125, now)
    osc.frequency.exponentialRampToValueAtTime(40, now + 0.16)
    oscGain.gain.setValueAtTime(0.28, now)
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
    osc.connect(oscGain)
    oscGain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.19)

    // Crisp leather-slap transient
    const noise = ctx.createBufferSource()
    noise.buffer = createNoiseBuffer(ctx, 0.09)
    const hp = ctx.createBiquadFilter()
    hp.type = 'bandpass'
    hp.frequency.setValueAtTime(1500, now)
    hp.Q.value = 1.1
    const nGain = ctx.createGain()
    nGain.gain.setValueAtTime(0.2, now)
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085)
    noise.connect(hp)
    hp.connect(nGain)
    nGain.connect(ctx.destination)
    noise.start(now)
    noise.stop(now + 0.095)
  } catch {
    // Ignore audio errors
  }
}

export function playPunchSound(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(155, now)
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.11)
    gain.gain.setValueAtTime(0.22, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.13)
  } catch {
    // Ignore audio errors
  }
}

export function playBookBounceSound(intensity = 0.6): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    const vol = Math.min(0.2, Math.max(0.03, intensity * 0.16))

    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(140 + Math.random() * 35, now)
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.085)
    gain.gain.setValueAtTime(vol, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.1)
  } catch {
    // Ignore audio errors
  }
}

export function playLibrarianHitSound(kind: 'punch' | 'brick_smash' | 'book_throw'): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    if (kind === 'brick_smash') {
      playBrickSmashSound()
    } else if (kind === 'punch') {
      playPunchSound()
    } else {
      playBookBounceSound(0.95)
    }

    // Comedic holographic synth boing + shimmer wobble
    const osc = ctx.createOscillator()
    const lfo = ctx.createOscillator()
    const lfoGain = ctx.createGain()
    const gain = ctx.createGain()

    osc.type = 'sine'
    const baseFreq = kind === 'brick_smash' ? 440 : kind === 'book_throw' ? 520 : 480
    osc.frequency.setValueAtTime(baseFreq, now)
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.45, now + 0.08)
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.72, now + 0.25)

    lfo.type = 'sine'
    lfo.frequency.value = 26
    lfoGain.gain.value = 24
    lfo.connect(lfoGain)
    lfoGain.connect(osc.frequency)

    gain.gain.setValueAtTime(0.11, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26)

    osc.connect(gain)
    gain.connect(ctx.destination)
    lfo.start(now)
    osc.start(now)
    lfo.stop(now + 0.27)
    osc.stop(now + 0.27)
  } catch {
    // Ignore audio errors
  }
}

export function playLibrarianDizzySound(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    const notes = [660, 520, 410, 310]
    notes.forEach((freq, idx) => {
      const t0 = now + idx * 0.11
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, t0)
      osc.frequency.exponentialRampToValueAtTime(freq * 0.85, t0 + 0.1)
      gain.gain.setValueAtTime(0.09, t0)
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.11)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(t0)
      osc.stop(t0 + 0.12)
    })
  } catch {
    // Ignore audio errors
  }
}

export function playGlassShatterSound(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    const noise = ctx.createBufferSource()
    noise.buffer = createNoiseBuffer(ctx, 0.24)
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.setValueAtTime(2400, now)
    const nGain = ctx.createGain()
    nGain.gain.setValueAtTime(0.22, now)
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24)
    noise.connect(hp)
    hp.connect(nGain)
    nGain.connect(ctx.destination)
    noise.start(now)
    noise.stop(now + 0.25)

    for (let i = 0; i < 4; i++) {
      const t0 = now + i * 0.032
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(1900 + Math.random() * 1800, t0)
      g.gain.setValueAtTime(0.07, t0)
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.09)
      osc.connect(g)
      g.connect(ctx.destination)
      osc.start(t0)
      osc.stop(t0 + 0.1)
    }
  } catch {
    // Ignore audio errors
  }
}

export function playWoodBreakSound(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    const oGain = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(160, now)
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.16)
    oGain.gain.setValueAtTime(0.24, now)
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17)
    osc.connect(oGain)
    oGain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.18)

    const noise = ctx.createBufferSource()
    noise.buffer = createNoiseBuffer(ctx, 0.16)
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.setValueAtTime(920, now)
    bp.Q.value = 1.4
    const nGain = ctx.createGain()
    nGain.gain.setValueAtTime(0.22, now)
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16)
    noise.connect(bp)
    bp.connect(nGain)
    nGain.connect(ctx.destination)
    noise.start(now)
    noise.stop(now + 0.17)
  } catch {
    // Ignore audio errors
  }
}

export function playStoneBreakSound(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    const oGain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(96, now)
    osc.frequency.exponentialRampToValueAtTime(30, now + 0.28)
    oGain.gain.setValueAtTime(0.32, now)
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.29)
    osc.connect(oGain)
    oGain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.3)

    const noise = ctx.createBufferSource()
    noise.buffer = createNoiseBuffer(ctx, 0.28)
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(620, now)
    const nGain = ctx.createGain()
    nGain.gain.setValueAtTime(0.24, now)
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28)
    noise.connect(lp)
    lp.connect(nGain)
    nGain.connect(ctx.destination)
    noise.start(now)
    noise.stop(now + 0.29)
  } catch {
    // Ignore audio errors
  }
}

export function playHeavySmashSound(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(105, now)
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.24)
    gain.gain.setValueAtTime(0.34, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.26)
  } catch {
    // Ignore audio errors
  }
}

export function playRestoreAllSound(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5]
    notes.forEach((freq, idx) => {
      const t0 = now + idx * 0.065
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(freq, t0)
      gain.gain.setValueAtTime(0.09, t0)
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(t0)
      osc.stop(t0 + 0.3)
    })
  } catch {
    // Ignore audio errors
  }
}
