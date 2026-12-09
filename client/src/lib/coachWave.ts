// 코칭 구간 물결: 코칭 구간(가속 페달에서 발을 떼면 좋은 곳 ~ 코칭 지점)의 경로선을 경로색보다 밝게 칠하고,
// 그 위로 더 밝은 띠 두 개가 진행 방향으로 스르륵 흘러가요. 티맵 · 카카오 주행 지도가 같이 써요.
import { cumulative, type LngLat } from './geo'

/** 띠 한 개가 구간 끝까지 흘러가는 시간 */
export const WAVE_PERIOD_MS = 1400
/** 다시 그리는 간격 (약 15번/초 — 부드럽고 폰에 무리 없게) */
export const WAVE_FRAME_MS = 66

/** 경로 path 에서 fromM ~ toM 사이만 잘라요 (출발지에서 경로를 따라간 거리, m) */
export function slicePath(path: LngLat[], cum: number[], fromM: number, toM: number): LngLat[] {
  const total = cum[cum.length - 1] ?? 0
  const a = Math.max(0, Math.min(total, fromM))
  const b = Math.max(0, Math.min(total, toM))
  if (b - a < 0.5 || path.length < 2) return []
  const at = (m: number): LngLat => {
    let i = 0
    while (i + 1 < cum.length - 1 && cum[i + 1] < m) i++
    const seg = cum[i + 1] - cum[i] || 1
    const t = Math.max(0, Math.min(1, (m - cum[i]) / seg))
    const p0 = path[i]
    const p1 = path[i + 1] ?? p0
    return [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]
  }
  const out: LngLat[] = [at(a)]
  for (let i = 0; i < path.length; i++) if (cum[i] > a && cum[i] < b) out.push(path[i])
  out.push(at(b))
  return out
}

export type WaveSection = { path: LngLat[]; cum: number[]; length: number }

export function waveSection(path: LngLat[]): WaveSection {
  const cum = cumulative(path)
  return { path, cum, length: cum[cum.length - 1] ?? 0 }
}

/** 지금 시각에 그릴 밝은 띠들 (구간 안의 [시작m, 끝m]) — 반 박자씩 어긋난 두 개 */
export function waveBands(length: number, nowMs: number): ([number, number] | null)[] {
  const band = Math.max(15, Math.min(50, length * 0.18))
  return [0, 0.5].map((shift) => {
    const head = (((nowMs / WAVE_PERIOD_MS + shift) % 1) * (length + band))
    const from = Math.max(0, head - band)
    const to = Math.min(length, head)
    return to - from > 1 ? [from, to] : null
  })
}

/** 경로색을 흰색 쪽으로 섞어서 밝게 (#rrggbb) */
export function lighten(hex: string, amount: number) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return '#BFEFE8'
  const n = parseInt(m[1], 16)
  const mix = (c: number) => Math.round(c + (255 - c) * amount)
  const r = mix((n >> 16) & 255)
  const g = mix((n >> 8) & 255)
  const b = mix(n & 255)
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
}

/**
 * 지도 종류와 상관없이 물결을 돌려요.
 *   make(path, color, opacity, zIndex) → 선 객체,  move(line, path) → 선 모양 바꾸기 (못 하면 false: 지우고 새로 만들어요),  remove(line)
 * 돌려주는 함수를 부르면 멈추고 다 지워요.
 */
export function runCoachWave<L>(
  sections: LngLat[][],
  baseColor: string,
  make: (path: LngLat[], color: string, opacity: number, zIndex: number) => L,
  move: (line: L, path: LngLat[]) => boolean,
  remove: (line: L) => void,
): () => void {
  const secs = sections.filter((p) => p.length >= 2).map(waveSection).filter((s) => s.length > 5)
  if (!secs.length) return () => {}
  const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const base = secs.map((s) => make(s.path, lighten(baseColor, 0.5), 1, 3))
  const bands: (L | null)[][] = secs.map(() => [null, null])
  let raf = 0
  let last = 0
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick)
    if (now - last < WAVE_FRAME_MS) return
    last = now
    secs.forEach((s, i) => {
      waveBands(s.length, now).forEach((w, j) => {
        const pts = w ? slicePath(s.path, s.cum, w[0], w[1]) : []
        const line = bands[i][j]
        if (pts.length < 2) {
          if (line) remove(line)
          bands[i][j] = null
          return
        }
        if (line && move(line, pts)) return
        if (line) remove(line)
        bands[i][j] = make(pts, lighten(baseColor, 0.85), 0.95, 4)
      })
    })
  }
  // 움직임 줄이기를 켠 기기에서는 밝은 구간만 칠하고 물결은 안 돌려요
  if (!reduce) raf = requestAnimationFrame(tick)
  return () => {
    cancelAnimationFrame(raf)
    base.forEach(remove)
    bands.flat().forEach((l) => l && remove(l))
  }
}
