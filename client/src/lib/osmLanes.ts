// 차로 정보 — OpenStreetMap(OSM) 데이터
//   turn:lanes 태그 (예: left|through;right = [좌회전][직진+우회전]) 가 있으면 그대로 그려요 (정확)
//   없고 차로 수(lanes)만 있으면 '맨 왼쪽 차로(좌회전 · 유턴) / 맨 오른쪽 차로(우회전 · 출구)'로 그려요 (추정 — 법규상 늘 맞는 차로)
// 데이터는 천안 시내를 미리 받아 앱에 넣어 둔 파일(public/data/osm-lanes.json, data/build_osm_lanes.py)을 먼저 쓰고,
//   그 범위 밖에서만 OSM 서버(overpass-api.de)에 물어봐요 — 무료 서버라 자주 거절(502 · 406)해서 차로 그림이 안 나오던 것
// 2026-12 천안 시내: 도로 1,194개 중 화살표(turn:lanes)가 있는 건 10개뿐 → 대부분 '추정' 그림이에요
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
  if (s.size === 0) return 'none' // 표시 없는 차로: 화살표를 짐작해서 그리지 않아요
  const T = s.has('through')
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
  // 데이터에 그 방향 화살표가 있는 차로만 (비슷한 방향으로 넘겨짚지 않아요)
  switch (turn) {
    case 'left':
      return pick(['left', 'sharp_left'])
    case 'right':
      return pick(['right', 'sharp_right'])
    case 'uturn':
      return pick(['reverse'])
    case 'bear-left':
      return pick(['slight_left', 'merge_to_left'])
    case 'bear-right':
      return pick(['slight_right', 'merge_to_right'])
    case 'straight':
      return pick(['through'])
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
    count: lanes.length,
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

type Dir = 'fw' | 'bw'
const isOneway = (t: Record<string, string>) => t.oneway === 'yes' || t.oneway === '1' || t.highway === 'motorway' || t.junction === 'roundabout'
const int = (v?: string) => {
  const n = parseInt(v ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

/** 이 방향의 차로 화살표 태그 */
function turnTagOf(t: Record<string, string>, dir: Dir) {
  if (dir === 'fw') return t['turn:lanes:forward'] ?? (isOneway(t) ? t['turn:lanes'] : undefined)
  return t['turn:lanes:backward'] ?? (t.oneway === '-1' ? t['turn:lanes'] : undefined)
}

/** 이 방향의 차로 수 — 양방향 도로에 방향별 수가 없으면 전체의 반 (홀수면 어느 쪽이 많은지 몰라서 null) */
export function laneCountOf(t: Record<string, string>, dir: Dir) {
  if (isOneway(t) || t.oneway === '-1') return int(t.lanes)
  const own = int(dir === 'fw' ? t['lanes:forward'] : t['lanes:backward'])
  if (own) return own
  const total = int(t.lanes)
  return total && total % 2 === 0 ? total / 2 : null
}

/**
 * 경로 위 점 p 에서 진행 방향 heading 으로 달리는 도로 고르기 — p 에서 maxD m 안, 방향 40° 안으로 나란한 도로 중 가장 가까운 것
 * @param endNear 주면 그 도로가 이 점(교차로) 35m 안에서 끝나야 해요 (차로 화살표는 교차로 앞에서 끊긴 도로에 달아요)
 */
function pickWay(ways: OsmWay[], p: LngLat, heading: number, maxD: number, endNear?: LngLat) {
  let best: { d: number; way: OsmWay; dir: Dir } | null = null
  for (const w of ways) {
    const g = (w.geometry ?? []).map((n) => [n.lon, n.lat] as LngLat)
    const tags = w.tags ?? {}
    if (g.length < 2) continue
    for (let i = 0; i + 1 < g.length; i++) {
      const d = distToSeg(p, g[i], g[i + 1])
      if (d > maxD) continue
      const b = bearingDeg(g[i], g[i + 1])
      let dir: Dir
      if (angleDiff(b, heading) < 40 && tags.oneway !== '-1') dir = 'fw'
      else if (angleDiff(b, heading + 180) < 40 && tags.oneway !== 'yes' && tags.oneway !== '1' && !isOneway(tags)) dir = 'bw'
      else continue
      if (endNear && distanceM(dir === 'fw' ? g[g.length - 1] : g[0], endNear) > 35) continue
      if (!best || d < best.d) best = { d, way: w, dir }
    }
  }
  return best
}

/**
 * 교차로로 들어가는 도로의 차로 화살표 태그 (예전 이름 그대로 — 테스트 · 다른 곳에서 써요)
 * 교차로 25m 앞 경로 위 점에서 12m 안, 진행 방향과 40° 안으로 나란한 도로 — 교차로 근처(35m 안)에서 끝나야 해요.
 */
export function pickIncomingTag(ways: OsmWay[], before: LngLat, heading: number, junction: LngLat): string | null {
  const hit = pickWayWithTag(ways, before, heading, junction)
  return hit ? turnTagOf(hit.way.tags ?? {}, hit.dir) ?? null : null
}
function pickWayWithTag(ways: OsmWay[], before: LngLat, heading: number, junction: LngLat) {
  return pickWay(ways.filter((w) => w.tags && (w.tags['turn:lanes'] || w.tags['turn:lanes:forward'] || w.tags['turn:lanes:backward'])), before, heading, 12, junction)
}

/** 차로 수만 알 때: 법규상 늘 맞는 차로 — 좌회전 · 유턴 · 왼쪽 방향은 맨 왼쪽(1차로), 우회전 · 출구는 맨 오른쪽 */
export function estimatedLaneHint(count: number, turn: GuideOnPath['turn']): LaneHint | null {
  if (count < 2 || count > 10) return null
  const left = turn === 'left' || turn === 'uturn' || turn === 'bear-left'
  const right = turn === 'right' || turn === 'bear-right'
  if (!left && !right) return null
  const idx = left ? 0 : count - 1
  const arrow: LaneArrow = turn === 'uturn' ? 'uturn' : turn === 'bear-left' ? 'bear-left' : turn === 'bear-right' ? 'bear-right' : turn === 'left' ? 'left' : 'right'
  const where = left ? '맨 왼쪽 차로' : '맨 오른쪽 차로'
  return {
    side: left ? 'left' : 'right',
    lanes: Array.from({ length: count }, (_, i) => (i === idx ? arrow : 'none')),
    active: [idx],
    text: where,
    voice: `${where}로 이동하세요.`,
    estimated: true,
    count,
  }
}

/* ---------- 앱에 넣어 둔 천안 차로 데이터 ---------- */
type LocalData = { area: [number, number, number, number]; ways: OsmWay[]; grid: Map<string, OsmWay[]> }
const CELL = 0.004 // 약 400m 칸으로 나눠 가까운 도로만 봐요
const cellKey = (x: number, y: number) => `${Math.floor(x / CELL)}:${Math.floor(y / CELL)}`
let localJob: Promise<LocalData | null> | null = null
let localData: LocalData | null = null

/** 앱에 넣어 둔 차로 데이터 (한 번만 받아요). 없으면 null */
export function loadLocalLanes(): Promise<LocalData | null> {
  localJob ??= (async () => {
    try {
      const res = await fetch('/data/osm-lanes.json')
      if (!res.ok) return null
      const raw = (await res.json()) as { area: [number, number, number, number]; ways: { id: number; t: Record<string, string>; g: number[] }[] }
      const grid = new Map<string, OsmWay[]>()
      const ways: OsmWay[] = raw.ways.map((w) => {
        const geometry = []
        for (let i = 0; i + 1 < w.g.length; i += 2) geometry.push({ lon: w.g[i], lat: w.g[i + 1] })
        const way = { id: w.id, tags: w.t, geometry }
        const keys = new Set(geometry.map((n) => cellKey(n.lon, n.lat)))
        keys.forEach((k) => grid.set(k, [...(grid.get(k) ?? []), way]))
        return way
      })
      localData = { area: raw.area, ways, grid }
      return localData
    } catch {
      localJob = null // 다음에 다시
      return null
    }
  })()
  return localJob
}

const inArea = (d: LocalData, p: LngLat) => p[0] >= d.area[0] && p[0] <= d.area[2] && p[1] >= d.area[1] && p[1] <= d.area[3]
function localWaysNear(d: LocalData, p: LngLat) {
  const cx = Math.floor(p[0] / CELL)
  const cy = Math.floor(p[1] / CELL)
  const out = new Set<OsmWay>()
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) (d.grid.get(`${cx + dx}:${cy + dy}`) ?? []).forEach((w) => out.add(w))
  return [...out]
}

/** 지금 달리는 도로의 이 방향 차로 수 (앱에 넣어 둔 데이터 범위 안에서만, 모르면 null) — 회전 안내가 없을 때도 차로 수를 계속 보여 줘요 */
export function currentRoadLanes(pos: LngLat, heading: number | null): { count: number; name?: string } | null {
  if (!localData || heading === null || !inArea(localData, pos)) return null
  const hit = pickWay(localWaysNear(localData, pos), pos, heading, 15)
  if (!hit) return null
  const count = laneCountOf(hit.way.tags ?? {}, hit.dir)
  return count ? { count, name: hit.way.tags?.name } : null
}

/* ---------- 교차로 차로 안내 ---------- */
const cache = new Map<string, Promise<LaneHint | null>>()

async function waysAround(junction: LngLat): Promise<OsmWay[]> {
  const local = await loadLocalLanes()
  if (local && inArea(local, junction)) return localWaysNear(local, junction)
  // 범위 밖: OSM 서버에 물어봐요 (차로 화살표 · 차로 수가 있는 도로)
  const q = `[out:json][timeout:8];way(around:80,${junction[1]},${junction[0]})[highway][~"^(lanes|turn:lanes)"~"."];out tags geom;`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 9000)
  try {
    const res = await fetch(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: q }), signal: ctrl.signal })
    if (!res.ok) throw new Error(String(res.status))
    return ((await res.json()) as { elements?: OsmWay[] }).elements ?? []
  } finally {
    clearTimeout(timer)
  }
}

/** 이 안내 지점의 차로 안내 — 화살표 데이터가 있으면 정확하게, 차로 수만 있으면 추정. 한 번 받은 건 기억해요 */
export function fetchOsmLanes(guide: GuideOnPath, path: LngLat[], cum: number[]): Promise<LaneHint | null> {
  const key = `${guide.alongM.toFixed(0)}:${guide.turn}:${path.length}`
  const hit = cache.get(key)
  if (hit) return hit
  const job = (async () => {
    if (guide.alongM < 30) return null
    const junction = pointAlong(path, cum, guide.alongM).point
    const { point: before, heading } = pointAlong(path, cum, guide.alongM - 25)
    try {
      const ways = await waysAround(junction)
      // 1) 화살표 데이터 (교차로 앞에서 끝나는 들어오는 도로)
      const tagged = pickWayWithTag(ways, before, heading, junction)
      const tag = tagged ? turnTagOf(tagged.way.tags ?? {}, tagged.dir) : undefined
      if (tag) {
        const exact = osmLaneHint(tag, guide.turn)
        if (exact) return exact
      }
      // 2) 차로 수만: 교차로 25m 앞에서 달리는 도로의 이 방향 차로 수
      const road = pickWay(ways, before, heading, 15)
      const count = road ? laneCountOf(road.way.tags ?? {}, road.dir) : null
      return count ? estimatedLaneHint(count, guide.turn) : null
    } catch {
      cache.delete(key) // 네트워크 실패는 다음에 다시
      return null
    }
  })()
  cache.set(key, job)
  return job
}
