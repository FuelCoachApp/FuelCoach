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

/** 띠 하나를 이만큼 잘게 나눠 색을 조금씩 바꿔서 그라데이션처럼 보여요 (선은 그라데이션을 못 칠해서요) */
export const WAVE_SLICES = 10

/** 띠 안 i번째 조각(0 = 꼬리, 끝 = 머리)의 밝기 0~1: 꼬리는 구간 색에 스며들고, 머리 쪽으로 밝아지다 맨 앞은 살짝 부드럽게 */
export function sliceGlow(i: number, n = WAVE_SLICES) {
  const t = (i + 0.5) / n
  const ease = (x: number) => x * x * (3 - 2 * x) // 부드럽게 (smoothstep)
  return t < 0.8 ? ease(t / 0.8) : 1 - ease((t - 0.8) / 0.2) * 0.45
}

/** 지금 시각에 그릴 밝은 띠들 (구간 안의 [시작m, 끝m]) — 반 박자씩 어긋난 두 개 */
export function waveBands(length: number, nowMs: number): ([number, number] | null)[] {
  const band = Math.max(25, Math.min(90, length * 0.35))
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

/** 색을 검은색 쪽으로 섞어서 어둡게 (#rrggbb) — 경로선 테두리 */
export function darken(hex: string, amount: number) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return '#1C6E66'
  const n = parseInt(m[1], 16)
  const mix = (c: number) => Math.round(c * (1 - amount))
  return `#${((mix((n >> 16) & 255) << 16) | (mix((n >> 8) & 255) << 8) | mix(n & 255)).toString(16).padStart(6, '0')}`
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
  const sectionColor = baseColor
  const base = secs.map((s) => make(s.path, sectionColor, 1, 3))
  // 띠 2개 × 조각 WAVE_SLICES 개. 조각마다 밝기가 달라서 흐르는 그라데이션처럼 보여요
  const sliceColors = Array.from({ length: WAVE_SLICES }, (_, k) => lighten(baseColor, 0.42 * sliceGlow(k)))
  const bands: (L | null)[][][] = secs.map(() => [0, 1].map(() => Array<L | null>(WAVE_SLICES).fill(null)))
  let raf = 0
  let last = 0
  let slow = false // 선 모양만 바꾸는 기능이 없는 지도면 지우고 새로 그려야 해서 덜 자주 그려요
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick)
    if (now - last < (slow ? WAVE_FRAME_MS * 2 : WAVE_FRAME_MS)) return
    last = now
    secs.forEach((s, i) => {
      waveBands(s.length, now).forEach((w, j) => {
        for (let k = 0; k < WAVE_SLICES; k++) {
          const from = w ? w[0] + ((w[1] - w[0]) * k) / WAVE_SLICES : 0
          const to = w ? w[0] + ((w[1] - w[0]) * (k + 1)) / WAVE_SLICES + 0.8 : 0 // 조각 사이 틈이 안 보이게 살짝 겹쳐요
          const pts = w ? slicePath(s.path, s.cum, from, Math.min(to, w[1])) : []
          const line = bands[i][j][k]
          if (pts.length < 2) {
            if (line) remove(line)
            bands[i][j][k] = null
            continue
          }
          if (line && move(line, pts)) continue
          if (line) {
            slow = true
            remove(line)
          }
          bands[i][j][k] = make(pts, sliceColors[k], 1, 4)
        }
      })
    })
  }
  // 움직임 줄이기를 켠 기기에서는 밝은 구간만 칠하고 물결은 안 돌려요
  if (!reduce) raf = requestAnimationFrame(tick)
  return () => {
    cancelAnimationFrame(raf)
    base.forEach(remove)
    bands.flat(2).forEach((l) => l && remove(l))
  }
}
