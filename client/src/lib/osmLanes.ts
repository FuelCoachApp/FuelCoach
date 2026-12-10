// 실제 차로 정보 — OpenStreetMap 의 turn:lanes 태그 (예: left|through;right = [좌회전][직진+우회전])
// 카카오 · 티맵 웹 길찾기는 차로 정보를 주지 않아서, 다음 교차로로 들어가는 도로의 OSM 태그를 주행 중에 받아 와요.
// 태그가 없거나 어느 도로인지 애매하면 null → 화면은 예전처럼 방향 화살표 + '오른쪽 차로로'만 보여 줘요 (틀린 그림은 안 그려요).
import { angleDiff, bearingDeg, distanceM, pointAlong, type LngLat } from './geo'
import type { GuideOnPath, LaneArrow, LaneHint } from './guidance'

const OVERPASS = 'https://overpass-api.de/api/interpreter'

type OsmWay = { id: number; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }

/** 'left|through;right' → [['left'], ['through','right']] */
export function parseTurnLanes(tag: string): string[][] {
  return tag.split('|').map((l) =>
    l
      .split(';')
      .map((t) => t.trim())
      .filter((t) => t && t !== 'none'),
  )
}

/** 차로 하나의 그림 (앱에 있는 화살표 중 가장 가까운 것) */
export function laneArrow(tokens: string[]): LaneArrow {
  const s = new Set(tokens)
  const L = s.has('left') || s.has('sharp_left')
  const R = s.has('right') || s.has('sharp_right')
  const T = s.has('through') || s.size === 0
  if (T && L) return 'up-left'
  if (T && R) return 'up-right'
  if (L) return 'left'
  if (R) return 'right'
  if (s.has('reverse')) return 'uturn'
  if (s.has('slight_left') || s.has('merge_to_left')) return 'bear-left'
  if (s.has('slight_right') || s.has('merge_to_right')) return 'bear-right'
  return 'up'
}

/** 이 안내(도는 방향)로 갈 수 있는 차로 번호들 (0 = 가장 왼쪽 = 1차로) */
export function activeLanes(lanes: string[][], turn: GuideOnPath['turn']): number[] {
  const pick = (want: string[]) => lanes.flatMap((l, i) => (l.some((t) => want.includes(t)) ? [i] : []))
  const first = (...tries: string[][]) => {
    for (const w of tries) {
      const r = pick(w)
      if (r.length) return r
    }
    return []
  }
  switch (turn) {
    case 'left':
      return first(['left', 'sharp_left'], ['slight_left'])
    case 'right':
      return first(['right', 'sharp_right'], ['slight_right'])
    case 'uturn': {
      const r = pick(['reverse'])
      if (r.length) return r
      // 유턴 표시가 없으면 가장 왼쪽 좌회전 차로에서 (우리나라 유턴은 보통 1차로)
      const l = pick(['left', 'sharp_left'])
      return l.length ? [l[0]] : []
    }
    case 'bear-left':
      return first(['slight_left', 'merge_to_left'], ['left'])
    case 'bear-right':
      return first(['slight_right', 'merge_to_right'], ['right'])
    case 'straight':
      return lanes.flatMap((l, i) => (l.length === 0 || l.includes('through') ? [i] : []))
    default:
      return []
  }
}

/** 받은 차로 정보로 화면 · 음성 안내 만들기 (가야 할 차로를 못 찾으면 null) */
export function osmLaneHint(tag: string, turn: GuideOnPath['turn']): LaneHint | null {
  const lanes = parseTurnLanes(tag)
  if (lanes.length < 2 || lanes.length > 10) return null
  const active = activeLanes(lanes, turn)
  if (!active.length || active.length === lanes.length) return null // 모든 차로가 되면 차로 안내가 필요 없어요
  const nums = active.map((i) => i + 1).join(', ')
  const mid = active.reduce((s, i) => s + i, 0) / active.length
  return {
    side: mid < (lanes.length - 1) / 2 ? 'left' : 'right',
    lanes: lanes.map(laneArrow),
    active,
    text: `${nums}차로로`,
    voice: `${nums}차로로 이동하세요.`,
  }
}

/** 미터 단위 평면 좌표 (기준점 o 근처) */
const toXY = (o: LngLat, p: LngLat) => [(p[0] - o[0]) * Math.cos((o[1] * Math.PI) / 180) * 111320, (p[1] - o[1]) * 110540]

function distToSeg(p: LngLat, a: LngLat, b: LngLat) {
  const [bx, by] = toXY(a, b)
  const [px, py] = toXY(a, p)
  const L = bx * bx + by * by
  const t = L ? Math.max(0, Math.min(1, (px * bx + py * by) / L)) : 0
  return Math.hypot(px - t * bx, py - t * by)
}

/**
 * 교차로로 들어가는 도로를 고르고 그 차로 태그를 돌려줘요.
 * 교차로 25m 앞 경로 위 점에서 12m 안, 진행 방향과 40° 안으로 나란한 도로 —
 * 그 도로가 교차로 근처(35m 안)에서 끝나야 해요 (OSM 은 차로 태그를 단 도로를 교차로 앞에서 끊어요).
 */
export function pickIncomingTag(ways: OsmWay[], before: LngLat, heading: number, junction: LngLat): string | null {
  let best: { d: number; tag: string } | null = null
  for (const w of ways) {
    const g = (w.geometry ?? []).map((n) => [n.lon, n.lat] as LngLat)
    const tags = w.tags ?? {}
    if (g.length < 2) continue
    for (let i = 0; i + 1 < g.length; i++) {
      const d = distToSeg(before, g[i], g[i + 1])
      if (d > 12) continue
      const b = bearingDeg(g[i], g[i + 1])
      const oneway = tags.oneway === 'yes' || tags.oneway === '1' || tags.highway === 'motorway' || tags.junction === 'roundabout'
      let tag: string | undefined
      let end: LngLat
      if (angleDiff(b, heading) < 40) {
        tag = tags['turn:lanes:forward'] ?? (oneway ? tags['turn:lanes'] : undefined)
        end = g[g.length - 1]
      } else if (angleDiff(b, heading + 180) < 40 && tags.oneway !== 'yes') {
        tag = tags['turn:lanes:backward'] ?? (tags.oneway === '-1' ? tags['turn:lanes'] : undefined)
        end = g[0]
      } else continue
      if (!tag || distanceM(end, junction) > 35) continue
      if (!best || d < best.d) best = { d, tag }
    }
  }
  return best?.tag ?? null
}

const cache = new Map<string, Promise<LaneHint | null>>()

/** 이 안내 지점의 실제 차로 안내 (OSM). 한 번 받은 건 기억해요 */
export function fetchOsmLanes(guide: GuideOnPath, path: LngLat[], cum: number[]): Promise<LaneHint | null> {
  const key = `${guide.alongM.toFixed(0)}:${guide.turn}:${path.length}`
  const hit = cache.get(key)
  if (hit) return hit
  const job = (async () => {
    if (guide.alongM < 30) return null
    const junction = pointAlong(path, cum, guide.alongM).point
    const { point: before, heading } = pointAlong(path, cum, guide.alongM - 25)
    const q = `[out:json][timeout:8];way(around:60,${junction[1]},${junction[0]})[highway][~"^turn:lanes(:forward|:backward)?$"~"."];out tags geom;`
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 9000)
    try {
      const res = await fetch(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: q }), signal: ctrl.signal })
      if (!res.ok) throw new Error(String(res.status))
      const json = (await res.json()) as { elements?: OsmWay[] }
      const tag = pickIncomingTag(json.elements ?? [], before, heading, junction)
      return tag ? osmLaneHint(tag, guide.turn) : null
    } catch {
      cache.delete(key) // 네트워크 실패는 다음에 다시
      return null
    } finally {
      clearTimeout(timer)
    }
  })()
  cache.set(key, job)
  return job
}
