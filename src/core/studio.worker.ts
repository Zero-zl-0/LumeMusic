// Render a deterministic 48-bar arrangement. Synthesized locally, with no audio downloads.
self.onmessage = (event: MessageEvent<{ index: number; seconds: number; bpm: number }>) => {
  const { index, seconds, bpm } = event.data
  const rate = 22050,
    n = rate * seconds,
    beat = (rate * 60) / bpm
  const mix = new Float32Array(n)
  let seed = index + 23
  const rand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 4294967296
  }
  const key = [50, 53, 48, 45, 51, 55, 47, 48, 50, 46][index]
  const progressions = [
    [0, -3, 5, -5],
    [5, 7, -3, 0],
    [-3, 5, 0, 7],
    [0, 4, 5, 7],
    [2, 7, 0, -3],
  ]
  const progression = progressions[index % 5]
  const waves = new Map<string, Float32Array>()
  function voice(at: number, pitch: number, vol: number, kind: number) {
    const id = pitch + '-' + kind
    let wave = waves.get(id)
    if (!wave) {
      const length = Math.floor(rate * [3.6, 1.7, 4.4, 1.1][kind])
      wave = new Float32Array(length)
      const hz = 440 * 2 ** ((pitch - 69) / 12)
      for (let i = 0; i < length; i++) {
        const t = i / rate,
          phase = 6.283185 * hz * t
        const env =
          (1 - Math.exp(-t * (kind === 2 ? 3 : 110))) *
          Math.exp(-t * [1.5, 2.6, 0.6, 4][kind]) *
          Math.min(1, (length - i) / 3000)
        const tone = Math.sin(phase + 0.55 * Math.sin(phase * 2) * Math.exp(-t * 6))
        wave[i] =
          env *
          (tone +
            0.18 * Math.sin(phase * 2.002) +
            (kind === 2 ? 0.6 * Math.sin(phase * 1.004) : 0.1 * Math.sin(phase * 3)))
      }
      waves.set(id, wave)
    }
    const start = Math.floor(at * beat)
    for (let i = 0; i < wave.length && start + i < n; i++) mix[start + i] += vol * wave[i]
  }
  function drum(at: number, type: number) {
    const start = Math.floor(at * beat),
      len = type === 0 ? 8500 : 3800
    let prev = 0
    for (let i = 0; i < len && start + i < n; i++) {
      const t = i / rate,
        noise = rand() - 0.5
      mix[start + i] +=
        type === 0
          ? 0.25 * Math.sin(310 * t + 19 * (1 - Math.exp(-45 * t))) * Math.exp(-13 * t)
          : (noise - prev * 0.85) * Math.exp(-t * (type === 1 ? 25 : 63)) * (type === 1 ? 0.12 : 0.046)
      prev = noise
    }
  }
  const quiet = [0, 3, 5, 7, 9].includes(index)
  const pattern = Array.from({ length: 16 }, () => Math.floor(rand() * 4))
  for (let bar = 0; bar < 48; bar++) {
    const root = progression[bar % 4],
      minor = [2, 4, -3].includes(root),
      at = bar * 4
    const chord = [0, minor ? 3 : 4, 7, root === 7 ? 10 : minor ? 10 : 11, 14]
    const part = Math.floor(bar / 8)
    chord
      .slice(0, 4)
      .forEach((interval, j) => voice(at + j * 0.035, key + root + interval, 0.08, j % 2 === 0 ? 0 : 2))
    voice(at, key + root - 12, 0.19, 1)
    if (bar > 3 && bar < 44) voice(at + 2.52, key + root - 5, 0.1, 1)
    const rhythm = quiet ? [0, 1.5, 2, 3.5] : [0.5, 1, 1.56, 2.5, 3.54]
    rhythm.forEach((step, i) => {
      if (rand() < 0.2 && i > 0) return
      const degree = pattern[(bar % 4) * 4 + i] ?? 1
      voice(
        at + step,
        key + root + chord[degree] + (part === 2 || part === 4 || i % 3 === 0 ? 12 : 0),
        0.1 + rand() * 0.04,
        index === 6 ? 3 : 0,
      )
    })
    if (!quiet && bar >= 4 && bar < 44 && part !== 3) {
      drum(at, 0)
      drum(at + 2.52, 0)
      drum(at + 1, 1)
      drum(at + 3, 1)
      for (let j = 0; j < 8; j++) drum(at + j / 2 + (j % 2 ? 0.055 : 0), 2)
    }
  }
  const out = new ArrayBuffer(44 + 2 * n),
    view = new DataView(out)
  const tag = (pos: number, v: string) => {
    for (let i = 0; i < v.length; i++) view.setUint8(i + pos, v.charCodeAt(i))
  }
  tag(0, 'RIFF')
  view.setUint32(4, n * 2 + 36, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, n * 2, true)
  const delay = Math.floor(beat * 0.75)
  for (let i = 0; i < n; i++) {
    if (i > delay) mix[i] += 0.19 * mix[i - delay]
    view.setInt16(44 + i * 2, Math.tanh(mix[i] * 1.35) * 30000 * Math.min(1, (n - i) / (rate * 4)), true)
  }
  self.postMessage(out, { transfer: [out] })
}
export {}
