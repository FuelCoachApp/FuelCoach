// 차로 정보 — OpenStreetMap(OSM) 데이터
//   turn:lanes 태그 (예: left|through;right = [좌회전][직진+우회전]) 가 있으면 그대로 그려요 (정확)
//   없고 차로 수(lanes)만 있으면 티맵처럼 칸마다 화살표를 채워요 — 도는 쪽 끝 차로(법규상 늘 맞는 차로)에 회전, 나머지 직진
// 차로 수는 국토교통부 표준노드링크(공식, 릴리스에 zip 을 올려 두면 같이 들어가요)를 먼저, 없으면 오픈스트리트맵
// 데이터는 전국 차로 타일(public/data/lanes — GitHub Actions 가 전국 OSM 으로 만들고 빌드 때 받아요, data/build_osm_lanes.py)에서
//   지금 위치 · 다음 교차로 근처 칸만 받아 써요. 타일이 없을 때만 교차로마다 OSM 서버(overpass-api.de)에 물어봐요
//   (무료 서버라 자주 거절 — 502 · 406). 2026-12 천안 시내: 도로 1,194개 중 화살표(turn:lanes)가 있는 건 10개뿐 → 대부분 '추정' 그림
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
  const SL = s.has('slight_left') || s.has('merge_to_left')
  const SR = s.has('slight_right') || s.has('merge_to_right')
  if (s.size === 0) return 'none' // 표시 없는 차로: 화살표를 짐작해서 그리지 않아요
  const T = s.has('through')
  if (T && (L || SL)) return 'up-left'
  if (T && (R || SR)) return 'up-right'
  if (L) return 'left'
  if (R) return 'right'
  if (s.has('reverse')) return 'uturn'
  if (SL) return 'bear-left'
  if (SR) return 'bear-right'
  return 'up'
}

/** 이 안내(도는 방향)로 갈 수 있는 차로 번호들 (0 = 가장 왼쪽 = 1차로) */
export function activeLanes(lanes: string[][], turn: GuideOnPath['turn']): number[] {
  const pick = (want: string[]) => lanes.flatMap((l, i) => (l.some((t) => want.includes(t)) ? [i] : []))
  // 데이터에 그 방향 화살표가 있는 차로만 (비슷한 방향으로 넘겨짚지 않아요)
  switch (turn) {
    case 'left': {
      const exact = pick(['left', 'sharp_left'])
      return exact.length ? exact : pick(['slight_left'])
    }
    case 'right': {
      const exact = pick(['right', 'sharp_right'])
      return exact.length ? exact : pick(['slight_right'])
    }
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

/** [경도, 위도] 에서 bearing(도) 방향으로 m 만큼 이동한 좌표 */
function moveBy([x, y]: LngLat, bearing: number, m: number): LngLat {
  const r = (bearing * Math.PI) / 180
  return [x + (Math.sin(r) * m) / (Math.cos((y * Math.PI) / 180) * 111320), y + (Math.cos(r) * m) / 110540]
}

/** 이 방향의 차로 화살표 태그 */
function turnTagOf(t: Record<string, string>, dir: Dir) {
  if (dir === 'fw') {
    if (t['turn:lanes:forward']) return t['turn:lanes:forward']
    if (isOneway(t)) return t['turn:lanes']
    // 분리도로에 oneway 태그가 누락된 채 turn:lanes 만 적힌 경우: 차로 수가 일치할 때만 채택
    if (t['turn:lanes'] && !t['turn:lanes:backward']) {
      const cnt = laneCountOf(t, dir)
      if (!cnt || parseTurnLanes(t['turn:lanes']).length === cnt) return t['turn:lanes']
    }
    return undefined
  }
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
function pickWay(ways: OsmWay[], p: LngLat, heading: number, maxD: number, endNear?: LngLat, maxAngle = 40) {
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
      if (angleDiff(b, heading) < maxAngle && tags.oneway !== '-1') dir = 'fw'
      else if (angleDiff(b, heading + 180) < maxAngle && tags.oneway !== 'yes' && tags.oneway !== '1' && !isOneway(tags)) dir = 'bw'
      else continue
      if (endNear && distanceM(dir === 'fw' ? g[g.length - 1] : g[0], endNear) > 35) continue
      if (!best || d < best.d) best = { d, way: w, dir }
    }
  }
  return best
}

/** 제한속도 태그 → km/h ('60', '60 km/h' · 'KR:urban' 같은 글은 모름) */
export function maxspeedOf(tags: Record<string, string> | undefined) {
  const m = /^\s*(\d{2,3})\s*(km\/h|kmh)?\s*$/.exec(tags?.maxspeed ?? '')
  const v = m ? Number(m[1]) : NaN
  return v >= 20 && v <= 130 ? v : null
}

/** 국토교통부 표준노드링크(공식 차로 수, 한 방향 링크)에서 온 길 — data/build_osm_lanes.py --nodelink */
const isOfficial = (w: OsmWay) => w.tags?.src === 'moct'
const hasTurnTag = (w: OsmWay) => !!(w.tags && (w.tags['turn:lanes'] || w.tags['turn:lanes:forward'] || w.tags['turn:lanes:backward']))

/**
 * 차로 수를 볼 길: 표준노드링크(공식, 2차로 이상만 들어 있어요)가 12m 안에 있으면 그것, 없으면 오픈스트리트맵(15m)
 *   표준노드링크는 방향마다 그 차도 위에 따로 그려져 있어서 경로선과 가까워요. 12m 로 좁게 봐서 옆 측도(1차로라 데이터에 없음)에서
 *   본선 차로 수를 잘못 집지 않게 해요
 */
function pickRoad(ways: OsmWay[], p: LngLat, heading: number, wideOfficialM = 0) {
  const official = ways.filter(isOfficial)
  return (
    pickWay(official, p, heading, 12) ??
    pickWay(ways.filter((w) => !isOfficial(w)), p, heading, 15) ??
    // 경로선(카카오)이 공식 링크와 12m 넘게 떨어져 그려진 큰길: 거의 나란한(20° 안) 공식 링크를 조금 더 멀리까지 (부르는 쪽이 옆길이 아닐 때만 켜요)
    (wideOfficialM > 12 ? pickWay(official, p, heading, wideOfficialM, undefined, 20) : null)
  )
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
  const tagged = ways.filter(hasTurnTag)
  // 1) 교차로 직전에서 끝나는 도로 (가장 정확)  2) 교차로에서 분리되지 않고 통과하는 도로
  return pickWay(tagged, before, heading, 18, junction) ?? pickWay(tagged, before, heading, 18)
}

/**
 * 차로 수만 알 때 (화살표 데이터가 없는 길 — 전국 98%): 티맵처럼 칸마다 화살표를 채워요
 *   도는 쪽 끝 차로(좌회전 · 유턴 맨 왼쪽, 우회전 · 출구 맨 오른쪽 — 법규상 늘 맞는 차로)에 회전 화살표를 칠하고, 나머지는 직진 ↑
 *   교차로 너머로 직진 도로가 이어지고 별도 회전 포켓 차로가 없으면 1차로 직진+좌회전(up-left) / 끝 차로 직진+우회전(up-right)으로 표시해요
 */
export function estimatedLaneHint(
  count: number,
  turn: GuideOnPath['turn'],
  opts?: { sharedThrough?: boolean },
): LaneHint | null {
  if (count < 1 || count > 10) return null
  const left = turn === 'left' || turn === 'uturn' || turn === 'bear-left'
  const right = turn === 'right' || turn === 'bear-right'
  if (!left && !right) return null
  const idx = left ? 0 : count - 1
  const shared = !!opts?.sharedThrough && (turn === 'left' || turn === 'right')
  const arrow: LaneArrow =
    turn === 'uturn'
      ? 'uturn'
      : turn === 'bear-left'
        ? 'bear-left'
        : turn === 'bear-right'
          ? 'bear-right'
          : turn === 'left'
            ? shared
              ? 'up-left'
              : 'left'
            : shared
              ? 'up-right'
              : 'right'
  const where = left ? '맨 왼쪽 차로' : '맨 오른쪽 차로'
  return {
    side: left ? 'left' : 'right',
    lanes: Array.from({ length: count }, (_, i) => (i === idx ? arrow : 'up')),
    active: [idx],
    // 1차로 길은 고를 차로가 없어서 글자 · 음성 없이 회전 화살표만 켜요
    text: count > 1 ? `${idx + 1}차로로` : '',
    voice: count > 1 ? `${where}로 이동하세요.` : '',
    estimated: true,
    sharedThrough: shared,
    count,
  }
}

/** 이미 알고 있는 차로 화살표 배열로 회전 방향에 맞는 LaneHint 만들기 (현재 도로 OSM turn:lanes 재활용) */
export function laneHintFromArrows(arrows: readonly LaneArrow[], turn: GuideOnPath['turn']): LaneHint | null {
  if (arrows.length < 2 || arrows.length > 10) return null
  const match = (l: LaneArrow) => {
    switch (turn) {
      case 'left':
        return l === 'left' || l === 'up-left'
      case 'right':
        return l === 'right' || l === 'up-right'
      case 'uturn':
        return l === 'uturn'
      case 'bear-left':
        return l === 'bear-left' || l === 'up-left' || l === 'left'
      case 'bear-right':
        return l === 'bear-right' || l === 'up-right' || l === 'right'
      default:
        return false
    }
  }
  const active = arrows.flatMap((l, i) => (match(l) ? [i] : []))
  if (!active.length || active.length === arrows.length) return null
  const nums = active.map((i) => i + 1).join(', ')
  const mid = active.reduce((s, i) => s + i, 0) / active.length
  return {
    side: mid < (arrows.length - 1) / 2 ? 'left' : 'right',
    lanes: [...arrows],
    active,
    text: `${nums}차로로`,
    voice: `${nums}차로로 이동하세요.`,
    count: arrows.length,
  }
}

/* ---------- 차로 타일 (전국, public/data/lanes) ----------
   전국을 0.1° 칸으로 나눈 파일 — 지금 위치 · 다음 교차로 근처 칸만 받아요 (data/build_osm_lanes.py, scripts/laneData.mjs) */
const TILE_PER_DEG = 10 // data/build_osm_lanes.py 와 같아야 해요
const BASE = '/data/lanes'
const MAX_TILES = 24 // 기억해 둘 칸 수 (먼 길을 가도 메모리가 계속 늘지 않게)
const CELL = 0.004 // 칸 안에서 다시 약 400m 칸으로 나눠 가까운 도로만 봐요
const cellKey = (x: number, y: number) => `${Math.floor(x / CELL)}:${Math.floor(y / CELL)}`
export const tileKeyOf = (p: LngLat) => `${Math.floor(p[1] * TILE_PER_DEG)}_${Math.floor(p[0] * TILE_PER_DEG)}`

type Tile = { grid: Map<string, OsmWay[]>; used: number }
let indexJob: Promise<Set<string> | null> | null = null
let tileIndex: Set<string> | null | undefined // undefined: 아직, null: 목록 없음 (예전 방식)
const tiles = new Map<string, Tile>()
let officialSeq = 0 // 표준노드링크 링크마다 붙이는 번호 (칸 경계에 걸쳐 두 칸에 있으면 두 번 들어가도 결과는 같아요)
const tileJobs = new Map<string, Promise<Tile | null>>()

// 칸을 새로 받으면 화면에 알려요 (주행 화면이 지금 도로 차로 수를 다시 찾게)
let dataVersion = 0
const listeners = new Set<() => void>()
export function subscribeLaneData(fn: () => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}
export const laneDataVersion = () => dataVersion

/** 차로 타일 목록 (한 번만 받아요). 목록이 없으면(빌드 때 못 받음) null → 교차로마다 OSM 서버에 물어봐요 */
export function loadLaneIndex(): Promise<Set<string> | null> {
  indexJob ??= (async () => {
    try {
      const res = await fetch(`${BASE}/index.json`)
      // 파일이 없으면 Vercel 이 index.html 을 200 으로 줘요 → JSON 이 아니면 없는 것
      const json = res.ok ? ((await res.json()) as { tiles?: string[] }) : null
      tileIndex = json?.tiles?.length ? new Set(json.tiles) : null
    } catch {
      tileIndex = null
    }
    dataVersion++
    listeners.forEach((fn) => fn())
    return tileIndex
  })()
  return indexJob
}

function loadTile(key: string): Promise<Tile | null> {
  const have = tiles.get(key)
  if (have) {
    have.used = Date.now()
    return Promise.resolve(have)
  }
  if (!tileIndex?.has(key)) return Promise.resolve(null) // 이 칸엔 차로 정보가 없어요
  const running = tileJobs.get(key)
  if (running) return running
  const job = (async () => {
    try {
      const res = await fetch(`${BASE}/${key}.json`)
      if (!res.ok) return null
      const raw = (await res.json()) as { ways: { id: number; t: Record<string, string>; g: number[] }[]; m?: number[][]; ms?: number[] }
      const grid = new Map<string, OsmWay[]>()
      const add = (way: OsmWay) =>
        new Set((way.geometry ?? []).map((n) => cellKey(n.lon, n.lat))).forEach((k) => {
          const list = grid.get(k)
          if (list) list.push(way)
          else grid.set(k, [way])
        })
      for (const w of raw.ways) {
        const geometry = []
        for (let i = 0; i + 1 < w.g.length; i += 2) geometry.push({ lon: w.g[i], lat: w.g[i + 1] })
        add({ id: w.id, tags: w.t, geometry })
      }
      // 국토교통부 표준노드링크: [차로수, x0, y0, dx1, dy1, ...] (1e-5도 정수, 앞 점과의 차이) — 한 방향 링크
      for (const [mi, a] of (raw.m ?? []).entries()) {
        let x = a[1]
        let y = a[2]
        const geometry = [{ lon: x / 1e5, lat: y / 1e5 }]
        for (let i = 3; i + 1 < a.length; i += 2) {
          x += a[i]
          y += a[i + 1]
          geometry.push({ lon: x / 1e5, lat: y / 1e5 })
        }
        const spd = raw.ms?.[mi] ?? 0 // 제한속도 (0 = 모름)
        add({ id: -++officialSeq, tags: { highway: 'road', oneway: 'yes', lanes: String(a[0]), src: 'moct', ...(spd ? { maxspeed: String(spd) } : {}) }, geometry })
      }
      const tile = { grid, used: Date.now() }
      tiles.set(key, tile)
      // 오래 안 쓴 칸부터 잊어요
      if (tiles.size > MAX_TILES) {
        const old = [...tiles.entries()].sort((a, b) => a[1].used - b[1].used)[0]
        if (old) tiles.delete(old[0])
      }
      dataVersion++
      listeners.forEach((fn) => fn())
      return tile
    } catch {
      return null // 네트워크 실패: 다음에 다시
    } finally {
      tileJobs.delete(key)
    }
  })()
  tileJobs.set(key, job)
  return job
}

/** p 에서 약 450m 안이 걸치는 칸들 (칸 경계 근처면 옆 칸까지) */
function tileKeysNear(p: LngLat) {
  const dLat = 0.0045
  const dLon = 0.0045 / Math.cos((p[1] * Math.PI) / 180)
  const keys = new Set<string>()
  for (const ax of [-dLon, 0, dLon]) for (const ay of [-dLat, 0, dLat]) keys.add(tileKeyOf([p[0] + ax, p[1] + ay]))
  return [...keys]
}

/** 받아 둔 칸에서 p 근처(약 400m) 도로들 — 칸 경계를 넘는 길은 한 번만 */
function localWaysNear(p: LngLat) {
  const cx = Math.floor(p[0] / CELL)
  const cy = Math.floor(p[1] / CELL)
  const seen = new Set<number>()
  const out: OsmWay[] = []
  for (const key of tileKeysNear(p)) {
    const tile = tiles.get(key)
    if (!tile) continue
    tile.used = Date.now()
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const w of tile.grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
          if (seen.has(w.id)) continue
          seen.add(w.id)
          out.push(w)
        }
  }
  return out
}

/**
 * 지금 달리는 도로의 이 방향 차로 수 (모르면 null) — 회전 안내가 없을 때도 차로 수를 계속 보여 줘요.
 * 근처 칸을 아직 안 받았으면 받기 시작하고 null (다 받으면 subscribeLaneData 로 알려요)
 */
/**
 * 지금 달리는 도로의 이 방향 차로 (어느 길이든 늘)
 *   - 표준노드링크(공식, 2차로 이상) → 오픈스트리트맵 순서로 차로 수, 오픈스트리트맵 화살표가 있으면 그 화살표
 *   - 근처에 2차로 이상 데이터가 없으면 1차로 (assumed) — 표준노드링크엔 2차로 이상 길이 전국 다 들어 있어서,
 *     없으면 1차로 길(용량 때문에 1차로 링크는 안 넣었어요)이거나 공식 도로망에 없는 작은 길이에요
 *   - 근처 칸을 아직 안 받았으면 받기 시작하고 null (다 받으면 subscribeLaneData 로 알려요)
 */
export function currentRoadLanes(
  pos: LngLat,
  heading: number | null,
  /** 공식 링크를 12m 넘어 이만큼까지도 찾아요 (고가 · 지하차도 옆길처럼 본선 옆 측도를 달릴 때는 주지 마세요) */
  opts: { wideOfficialM?: number } = {},
): { count: number; name?: string; arrows?: LaneArrow[]; assumed?: boolean; speedLimit?: number | null; matchM?: number; src?: 'moct' | 'osm' } | null {
  if (heading === null) return null
  if (tileIndex === undefined) {
    void loadLaneIndex() // 다 받으면 subscribeLaneData 로 알려요
    return null
  }
  if (!tileIndex) return null
  const keys = tileKeysNear(pos).filter((k) => tileIndex!.has(k))
  const missing = keys.filter((k) => !tiles.has(k))
  missing.forEach((k) => void loadTile(k))
  if (missing.includes(tileKeyOf(pos))) return null
  const ways = localWaysNear(pos)
  // 차로 수: 표준노드링크(공식) → 오픈스트리트맵
  const road = pickRoad(ways, pos, heading, opts.wideOfficialM ?? 0)
  // 화살표: 이 길에 오픈스트리트맵 차로 화살표 데이터가 있으면 (번영로처럼)
  const marked = pickWay(ways.filter(hasTurnTag), pos, heading, 18)
  const tag = marked ? turnTagOf(marked.way.tags ?? {}, marked.dir) : undefined
  const arrows = tag ? parseTurnLanes(tag).map(laneArrow) : undefined
  const roadCount = road && laneCountOf(road.way.tags ?? {}, road.dir)
  const count = (arrows && arrows.length >= 2 ? arrows.length : null) || roadCount
  // 제한속도: 실제로 매칭된 현재 도로(road)가 있을 때만 표시해요.
  // 도로 매칭이 없는 구간(골목·주차장·비표시 구간)에서 옆 큰길 제한속도를 잘못 가져오지 않도록 !road 면 null.
  // road 에 제한속도가 비어 있으면 같은 위치(8m 안)의 겹친 도로 태그만 보완해요.
  const speedLimit = road
    ? maxspeedOf(road.way.tags) ??
      maxspeedOf(pickWay(ways.filter((w) => maxspeedOf(w.tags) !== null), pos, heading, 8)?.way.tags)
    : null
  // matchM · src: 찾은 길이 경로선에서 몇 m 떨어졌는지 · 어느 데이터인지 (모의 주행 화면 아래 확인용)
  const match = road ? { matchM: Math.round(road.d), src: isOfficial(road.way) ? ('moct' as const) : ('osm' as const) } : {}
  if (!count) return { count: 1, assumed: true, speedLimit, ...match }
  return { count, name: road?.way.tags?.name ?? marked?.way.tags?.name, arrows: arrows && arrows.length >= 2 ? arrows : undefined, speedLimit, ...match }
}

/* ---------- 교차로 차로 안내 ---------- */
const cache = new Map<string, Promise<LaneHint | null>>()

async function waysAround(junction: LngLat): Promise<OsmWay[]> {
  const index = await loadLaneIndex()
  if (index) {
    await Promise.all(tileKeysNear(junction).map(loadTile))
    return localWaysNear(junction)
  }
  // 차로 타일이 없을 때(빌드 때 못 받음)만: OSM 서버에 물어봐요 (차로 화살표 · 차로 수가 있는 도로)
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
      // 1) 화살표 데이터 (교차로 25m · 12m · 45m 앞 들어오는 도로)
      for (const back of [25, 12, 45]) {
        if (guide.alongM - back < 0) continue
        const at = back === 25 ? { point: before, heading } : pointAlong(path, cum, guide.alongM - back)
        const tagged = pickWayWithTag(ways, at.point, at.heading, junction)
        const tag = tagged ? turnTagOf(tagged.way.tags ?? {}, tagged.dir) : undefined
        if (tag) {
          const exact = osmLaneHint(tag, guide.turn)
          if (exact) return exact
        }
      }
      // 2) 차로 수만: 교차로 25m 앞에서 달리는 도로의 이 방향 차로 수 (표준노드링크 → 오픈스트리트맵)
      //   25m 앞에서 못 찾으면 50 · 80m 앞에서도 찾아요 (공식 링크는 꺾인 길도 직선 두 점이라 교차로 근처에서 12m 넘게 벗어나기도 해요)
      let found: number | null = null
      for (const back of [25, 50, 80]) {
        if (guide.alongM - back < 0) break
        const at = back === 25 ? { point: before, heading } : pointAlong(path, cum, guide.alongM - back)
        const road = pickRoad(ways, at.point, at.heading)
        found = road ? laneCountOf(road.way.tags ?? {}, road.dir) : null
        if (found) break
      }
      // 근처에 2차로 이상 데이터가 없으면 1차로 길 (차로 타일이 있을 때만 — currentRoadLanes 와 같은 이유)
      const count = found ?? (tileIndex ? 1 : null)
      if (!count) return null
      // 교차로 너머 직진 도로가 이어지고 별도 좌/우회전 포켓(차로 확장)이 없으면 직진+좌회전(up-left) · 직진+우회전(up-right)으로 표시해요
      let prevCount: number | null = null
      for (const back of [80, 120]) {
        if (guide.alongM - back < 0) break
        const at = pointAlong(path, cum, guide.alongM - back)
        const r = pickRoad(ways, at.point, at.heading)
        prevCount = r ? laneCountOf(r.way.tags ?? {}, r.dir) : null
        if (prevCount) break
      }
      const afterPt = moveBy(junction, heading, 35)
      const afterRoad = pickRoad(ways, afterPt, heading)
      const afterCount = afterRoad ? laneCountOf(afterRoad.way.tags ?? {}, afterRoad.dir) : null
      const hasStraightAhead = !!(afterRoad || pickWay(ways, afterPt, heading, 20))
      const hasPocket = (prevCount !== null && count > prevCount) || (afterCount !== null && count > afterCount)
      const sharedThrough =
        hasStraightAhead &&
        !hasPocket &&
        ((guide.turn === 'left' && count <= 3) || guide.turn === 'right')
      return estimatedLaneHint(count, guide.turn, { sharedThrough })
    } catch {
      cache.delete(key) // 네트워크 실패는 다음에 다시
      return null
    }
  })()
  cache.set(key, job)
  return job
}
