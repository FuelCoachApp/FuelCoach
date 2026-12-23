// 좌표 계산 도우미 — 좌표는 서버·지도와 똑같이 [경도, 위도] 순서예요.
export type LngLat = [number, number]

const R = 6371008.8 // 지구 반지름(m)
const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI

/** 두 점 사이 거리(m) */
export function distanceM(a: LngLat, b: LngLat) {
  const dLat = rad(b[1] - a[1])
  const dLng = rad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** a에서 b를 바라보는 방향(도). 0 = 북쪽, 90 = 동쪽 */
export function bearingDeg(a: LngLat, b: LngLat) {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]))
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]))
  return (deg(Math.atan2(y, x)) + 360) % 360
}

/** 두 방향의 차이(0~180도) */
export function angleDiff(a: number, b: number) {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

/** 경로 각 점까지 출발지에서 따라온 거리(m) */
export function cumulative(path: LngLat[]) {
  const cum = [0]
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + distanceM(path[i - 1], path[i]))
  return cum
}

export type Projection = {
  /** 출발지에서 경로를 따라온 거리(m) */
  alongM: number
  /** 경로선에서 떨어진 거리(m) */
  offsetM: number
  /** 가장 가까운 구간의 시작 점 번호 */
  index: number
  point: LngLat
}

/** 점 p를 경로선 위로 옮겼을 때의 위치 (가장 가까운 곳) */
export function projectOnPath(
  path: LngLat[],
  cum: number[],
  p: LngLat,
  /** 직전 자리 근처(뒤 back m ~ 앞 ahead m)에서만 찾기 — U턴처럼 경로가 겹치는 곳에서 반대편 줄로 튀지 않게.
   *  그 안에서 maxOffsetM 안으로 못 찾으면(경로를 벗어났거나 크게 건너뜀) 경로 전체에서 다시 찾아요 */
  near?: { alongM: number; back?: number; ahead?: number; maxOffsetM?: number },
): Projection | null {
  if (path.length < 2) return null
  if (near) {
    const lo = near.alongM - (near.back ?? 60)
    const hi = near.alongM + (near.ahead ?? 400)
    const hit = projectWindow(path, cum, p, lo, hi, near.alongM)
    if (hit && hit.offsetM <= (near.maxOffsetM ?? 60)) return hit
  }
  return projectWindow(path, cum, p, -Infinity, Infinity)
}

/** 구간 [lo, hi] 안에서 가장 가까운 점. pref 가 있으면 거의 같은 거리(3m 안)인 점이 여럿일 때
 *  (가는 줄 · 오는 줄이 같은 길을 지날 때) pref 에서 앞쪽으로 가장 가까운 점을 골라요 (뒤쪽은 3배 멀게 쳐서) */
function projectWindow(path: LngLat[], cum: number[], p: LngLat, lo: number, hi: number, pref?: number): Projection | null {
  const all: Projection[] = []
  const one = projectWindowAll(path, cum, p, lo, hi, all)
  if (!one || pref === undefined) return one
  const close = all.filter((c) => c.offsetM <= one.offsetM + 3)
  const cost = (c: Projection) => (c.alongM >= pref ? c.alongM - pref : (pref - c.alongM) * 3)
  return close.reduce((b, c) => (cost(c) < cost(b) ? c : b), close[0])
}

function projectWindowAll(path: LngLat[], cum: number[], p: LngLat, lo: number, hi: number, out: Projection[]): Projection | null {
  // 점 p 근처를 평면으로 펴서 계산해요 (몇 km 안에서는 충분히 정확해요)
  const kx = Math.cos(rad(p[1])) * rad(1) * R
  const ky = rad(1) * R
  let best: Projection | null = null
  for (let i = 0; i + 1 < path.length; i++) {
    if (cum[i + 1] < lo || cum[i] > hi) continue
    const ax = (path[i][0] - p[0]) * kx
    const ay = (path[i][1] - p[1]) * ky
    const bx = (path[i + 1][0] - p[0]) * kx
    const by = (path[i + 1][1] - p[1]) * ky
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2))
    const qx = ax + t * dx
    const qy = ay + t * dy
    const d = Math.hypot(qx, qy)
    const cand: Projection = {
      alongM: cum[i] + t * (cum[i + 1] - cum[i]),
      offsetM: d,
      index: i,
      point: [p[0] + qx / kx, p[1] + qy / ky],
    }
    out.push(cand)
    if (!best || d < best.offsetM) best = cand
  }
  return best
}

/** 경로를 따라 alongM 만큼 간 곳의 좌표와 그때 진행 방향 */
export function pointAlong(path: LngLat[], cum: number[], alongM: number): { point: LngLat; heading: number } {
  const total = cum[cum.length - 1] ?? 0
  const a = Math.max(0, Math.min(total, alongM))
  let i = 0
  while (i + 1 < cum.length - 1 && cum[i + 1] < a) i++
  const seg = cum[i + 1] - cum[i] || 1
  const t = (a - cum[i]) / seg
  const p0 = path[i]
  const p1 = path[i + 1] ?? path[i]
  return {
    point: [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t],
    heading: bearingDeg(p0, p1),
  }
}

/** 화면에 보여 줄 거리: 950m, 1.2km */
export function formatDistance(m: number) {
  if (m < 1000) return `${Math.max(0, Math.round(m / 10) * 10)}m`
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)}km`
}

/** 1m 단위 거리 표시 (단속카메라 남은 거리 등): 999m 이하 1m 단위, 1km 이상 소수 1자리 */
export function formatDistanceExact(m: number) {
  if (m < 1000) return `${Math.max(0, Math.round(m))}m`
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)}km`
}

/** 남은 시간 → 시간 · 분 (분 단위 반올림). 예) 1시간 37분 → { h: 1, m: 37 }, 7분 → { h: 0, m: 7 } */
export function splitDuration(seconds: number) {
  const min = Math.max(0, Math.round(seconds / 60))
  return { h: Math.floor(min / 60), m: min % 60 }
}

/** 몇 초 뒤 도착 시각: 오후 2:14 */
export function formatArrival(secondsFromNow: number, now = new Date()) {
  const t = new Date(now.getTime() + secondsFromNow * 1000)
  const h = t.getHours()
  const m = String(t.getMinutes()).padStart(2, '0')
  return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${m}`
}

/**
 * 화살표를 CSS 로 돌릴 각도를 '이어지게' — 직전 각도에서 가까운 쪽(±180° 안)으로만 더해요.
 * CSS 는 350° → 10° 를 거꾸로 340° 돌려서, 좌·우회전 때 내 차 화살표가 한 바퀴 돌았어요
 */
export function continuousDeg(prev: number | null | undefined, next: number) {
  if (prev === null || prev === undefined || !Number.isFinite(prev)) return next
  const d = ((((next - prev) % 360) + 540) % 360) - 180
  return prev + d
}
