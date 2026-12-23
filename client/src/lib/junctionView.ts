// 3D 진입로 그림 (고속도로 출구 · 입구 · 분기점 · 갈림길 앞에서 보여 주는 갈림 모양 그림)
//
// 상용 내비의 실사 진입로 그림은 회사가 직접 그린 그림이라 못 써요. 대신 우리가 가진 데이터로 그려요:
//   - 갈 길 모양: 카카오 경로선 (갈림 지점 뒤 260m) — 루프 램프처럼 크게 도는 곳은 그대로, 본선과 나란히 가다 갈라지는
//     곳은 그림에서 잘 보이게 갈라지는 폭을 조금 키워요
//   - 차로 수: 국토교통부 표준노드링크 / 오픈스트리트맵 차로 데이터 (lib/osmLanes, 없으면 고속도로 3 · 시내 2 · 램프 1)
//   - 어느 쪽으로 갈라지는지: 카카오 안내 종류(오른쪽 출구 …) + 경로선이 꺾이는 쪽
//   - 표지판 글자: 안내 이름(천안IC) · 방면(천안, 아산) · 본선 도로 이름(경부고속도로)
// 그리기는 components/drive/JunctionView.tsx (캔버스 원근 그림)
import { angleDiff, bearingDeg, pointAlong, type LngLat } from './geo'
import type { GuideOnPath, LaneArrow } from './guidance'

export type JunctionKind = 'exit' | 'entry' | 'jc' | 'fork' | 'underpass' | 'overpass'

/** 갈림 지점 기준 좌표 (m): x 오른쪽 +, y 앞 + */
export type XY = [number, number]

export type JunctionScene = {
  key: string
  kind: JunctionKind
  side: 'left' | 'right'
  /** 갈 쪽 표지판 큰 글자 (천안IC · 천안JC · 오른쪽 방향) */
  label: string
  /** 갈 쪽 표지판 작은 글자 (천안, 아산 방면) */
  sign: string | null
  /** 안 가는 쪽 표지판 (본선 도로 이름) */
  otherSign: string | null
  lanes: { main: number; go: number; other: number; /** 갈 길 차로 수를 데이터에서 찾았는지 (못 찾으면 짐작값) */ goKnown?: boolean }
  /** 고속도로(중앙분리대 너머 반대 방향 차로를 그려요) */
  highway: boolean
  /** 다가오는 길 차로별 노면 화살표 (왼쪽부터, 데이터에 있을 때만) */
  approachArrows: readonly LaneArrow[] | null
  /** 갈림 지점 앞 길 중심선 (y < 0) */
  approach: XY[]
  /** 갈 길 중심선 (갈림 지점부터) */
  go: XY[]
  /** 안 가는 길 중심선 (갈림 지점부터) */
  other: XY[]
  /** 지하차도 · 고가차로 (카카오 안내 14 · 15 · 16 · 17): into 어느 쪽인지 · route 경로가 그 안으로 들어가는지(14 · 15) 옆길로 가는지(16 · 17) */
  grade?: { into: 'under' | 'over'; route: boolean }
}

/** 차로 찾기: 그 자리 · 방향의 이 방향 차로 수 (+ 오픈스트리트맵 차로별 노면 화살표가 있으면) — 모르면 null */
export type LanesAt = (pos: LngLat, heading: number) => { count: number; arrows?: readonly LaneArrow[] } | null

/** 이 안내에서 진입로 그림을 보여 주는지 — 고속도로 출구 · 입구 · 분기점, 왼쪽 · 오른쪽 방향, 왼쪽 · 오른쪽 직진, 고가 · 지하차도 옆길 */
export function junctionKind(g: Pick<GuideOnPath, 'glyph' | 'type' | 'name' | 'guidance'>): JunctionKind | null {
  const gl = g.glyph
  // 지하차도 · 고가차로 진입(15 · 14)과 그 옆길(17 · 16)
  if (gl.k === 'underpass') return 'underpass'
  if (gl.k === 'overpass') return 'overpass'
  if (gl.k === 'side' && gl.via) return gl.via === 'underpass' ? 'underpass' : 'overpass'
  if (gl.k === 'branch') {
    if (gl.label === 'JC') return 'jc'
    return gl.io === 'in' ? 'entry' : 'exit'
  }
  if (gl.k === 'keep' || gl.k === 'side') return 'fork'
  if (g.type === 5 || g.type === 6) return 'fork'
  return null
}

/** 진입로 그림을 몇 m 앞부터 보여 주나 (고속도로 쪽 700m · 시내 갈림길 350m) */
export function junctionShowM(kind: JunctionKind) {
  return kind === 'fork' || kind === 'underpass' || kind === 'overpass' ? 350 : 700
}

/** 지하차도 · 고가차로 장면인지 (갈림길처럼 한 길이 둘로 나뉘는데 한쪽이 내려가거나 올라가요) */
export const isGradeKind = (k: JunctionKind | null | undefined): k is 'underpass' | 'overpass' => k === 'underpass' || k === 'overpass'

const STEP = 6
/** 차로 폭 (m) */
export const LANE_W = 3.5

/** 경로 위 a → b 구간을 갈림 지점 기준 좌표로 (rot: 앞 방향 방위) */
function localPath(path: LngLat[], cum: number[], fromM: number, toM: number, origin: LngLat, rot: number): XY[] {
  const out: XY[] = []
  const total = cum[cum.length - 1] ?? 0
  const kx = 111320 * Math.cos((origin[1] * Math.PI) / 180)
  const ky = 110540
  const r = (rot * Math.PI) / 180
  const cos = Math.cos(r)
  const sin = Math.sin(r)
  const end = Math.min(total, toM)
  const ms: number[] = []
  for (let m = Math.max(0, fromM); m < end - 0.5; m += STEP) ms.push(m)
  ms.push(end) // 끝 점(갈림 지점)을 꼭 넣어요 — 안 넣으면 다가오는 길과 갈 길 사이에 틈이 생겨요
  for (const m of ms) {
    const p = pointAlong(path, cum, m).point
    const e = (p[0] - origin[0]) * kx // 동쪽
    const n = (p[1] - origin[1]) * ky // 북쪽
    // 앞 방향(rot)을 y 로: x = 오른쪽
    out.push([e * cos - n * sin, e * sin + n * cos])
  }
  return out
}

/**
 * 진입로 그림 장면 만들기
 * @param roadName 갈림 지점 앞 도로 이름 (안 가는 쪽 표지판 · 고속도로인지)
 */
export function junctionScene(
  g: GuideOnPath,
  path: LngLat[],
  cum: number[],
  lanesAt: LanesAt,
  roadName: string,
): JunctionScene | null {
  const kind = junctionKind(g)
  if (!kind || path.length < 2) return null
  const B = g.alongM
  const total = cum[cum.length - 1] ?? 0
  if (B < 30 || total - B < 40) return null
  const origin = pointAlong(path, cum, B).point
  // 앞 방향: 갈림 지점 앞 120m → 갈림 지점 (지점 바로 앞에서 꺾이기 시작하는 것까지 따라가지 않게 조금 앞에서 끊어요)
  const back = pointAlong(path, cum, Math.max(0, B - 120)).point
  const near = pointAlong(path, cum, Math.max(0, B - 15)).point
  const rot = bearingDeg(back, near)

  const approach = localPath(path, cum, B - 170, B, origin, rot)
  const goReal = localPath(path, cum, B, B + 260, origin, rot)
  if (goReal.length < 4) return null

  // 어느 쪽으로 갈라지나: 경로선이 갈림 지점 뒤 40~150m 에서 6° 넘게 꺾이면 그쪽, 아니면 안내 종류
  const after = pointAlong(path, cum, Math.min(total, B + 150)).point
  const mid = pointAlong(path, cum, Math.min(total, B + 40)).point
  const turnDeg = ((bearingDeg(mid, after) - rot + 540) % 360) - 180
  const lat = goReal[Math.min(goReal.length - 1, 20)][0]
  const glyphSide =
    g.glyph.k === 'branch' || g.glyph.k === 'keep' || g.glyph.k === 'side' ? g.glyph.side : g.type === 5 ? 'left' : 'right'
  const geoSide = Math.abs(turnDeg) >= 6 ? (turnDeg > 0 ? 'right' : 'left') : Math.abs(lat) >= 4 ? (lat > 0 ? 'right' : 'left') : null
  // 안내에 방향이 적힌 종류(왼쪽 · 오른쪽 출구, 왼쪽 · 오른쪽 방향)는 안내를 믿고, 방향 없는 출구 · 입구(7 · 10 · 42 · 45)만 경로선으로
  const sideless = [7, 10, 42, 45].includes(g.type)
  // 지하차도 · 고가차로: 안쪽(왼쪽) 차로가 내려가거나 올라가고 바깥쪽(오른쪽) 차로가 옆길이에요
  //   경로가 그 안으로 들어가면(14 · 15) 갈 쪽은 왼쪽, 옆길로 가면(16 · 17) 오른쪽
  const grade = isGradeKind(kind) ? { into: kind === 'underpass' ? ('under' as const) : ('over' as const), route: g.glyph.k !== 'side' } : undefined
  const forkLike = kind === 'fork' || !!grade
  const side: 'left' | 'right' = grade ? (grade.route ? 'left' : 'right') : sideless && geoSide ? geoSide : glyphSide
  const s = side === 'right' ? 1 : -1

  // 차로 수 (lib/osmLanes 데이터 — 표준노드링크 · 오픈스트리트맵)
  const highway = /고속도로|고속국도|도시고속|고속화|순환/.test(roadName) || kind === 'exit' || kind === 'jc'
  const kx = 111320 * Math.cos((origin[1] * Math.PI) / 180)
  const shift = (p: LngLat, hdg: number, side: number, fwd = 0): LngLat => {
    const h = (hdg * Math.PI) / 180
    const e = Math.sin(h) * fwd + Math.cos(h) * side
    const n = Math.cos(h) * fwd - Math.sin(h) * side
    return [p[0] + e / kx, p[1] + n / 110540]
  }
  // 경로선 위 m 지점(옆으로 lat m 옮겨서)의 차로
  const at = (m: number, lat = 0) => {
    const a = pointAlong(path, cum, Math.max(0, Math.min(total, m)))
    return lanesAt(lat ? shift(a.point, a.heading, lat) : a.point, a.heading)
  }
  const maxOf = (...xs: (number | null | undefined)[]) => {
    const v = xs.filter((x): x is number => typeof x === 'number' && x > 0)
    return v.length ? Math.max(...v) : null
  }
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)))
  // 다가오는 길: 갈림 지점 앞은 감속차로 · 램프 링크가 본선과 겹쳐 지나가서(몇 m 차이) 그게 잡히기 쉬워요
  //   → 경로선 자리 + 갈 쪽 반대로 5m 옮긴 자리(본선 쪽)에서 찾아 큰 값
  const appLanes = at(B - 150)
  const appIn = at(B - 150, -s * 5)
  const main = clamp(maxOf(appLanes?.count, appIn?.count) ?? (highway ? 3 : 2), 1, 6)
  // 갈 길: 본선에서 15m 넘게 떨어진 곳에서 찾아야 해요 (처음엔 본선과 나란히 가서 본선 차로 수가 잡혀요)
  let go: number | null = null
  for (const d of [120, 180, 250, 350, 450]) {
    if (B + d > total) break
    const q = pointAlong(path, cum, B + d).point
    const e = (q[0] - origin[0]) * kx
    const n = (q[1] - origin[1]) * 110540
    const r = (rot * Math.PI) / 180
    if (Math.abs(e * Math.cos(r) - n * Math.sin(r)) > 15) {
      go = at(B + d)?.count ?? null
      if (go !== null) break
    }
  }
  // 지하차도 · 고가차로는 두 길이 나란히 가서 옆으로 15m 안 벌어져요 → 경로선 100m 앞(들어간 길 위)의 차로 수
  if (grade && go === null) {
    const v = at(B + 100)?.count ?? null
    if (v !== null && v < main) go = v
  }
  const goKnown = go !== null && go <= main
  if (go === null || go > main)
    go = grade ? (grade.route ? Math.max(1, main - 1) : 1) : kind === 'fork' ? Math.max(1, Math.floor(main / 2)) : 1
  go = forkLike ? clamp(go, 1, Math.max(1, main - 1)) : clamp(go, 1, 2)
  // 계속 가는 길: 갈림 지점에서 앞으로 곧게 간 자리들의 차로 수 (출구 뒤 본선 차로가 줄어드는 곳도 있어요)
  //   여기도 램프 링크가 겹쳐 있어서 본선 쪽으로 옮겨 찾고 큰 값 · 본선과 1개 넘게 차이 나면 못 믿어요
  const ahead = (fwd: number) => lanesAt(shift(origin, rot, -s * 4, fwd), rot)?.count
  const otherLook = maxOf(ahead(150), ahead(250), ahead(350))
  const other =
    forkLike ? Math.max(1, main - go) : otherLook !== null && Math.abs(otherLook - main) <= 1 ? clamp(otherLook, 1, 6) : main
  const lanes = { main, go, other, goKnown }
  const arrowSrc = [appLanes, appIn].find((l) => l?.arrows && l.arrows.length === main)
  const approachArrows = arrowSrc?.arrows ?? null

  // 길 모양 (차로 폭 3.5m)
  //   출구 · 입구 · 분기점: 본선(가운데) 옆에 갈 차로(감속차로)가 붙어 오다가 갈라져요
  //   갈림길: 한 길(main = other + go)이 둘로 나뉘어요
  // 갈 길: 경로선 실제 모양 그대로 (갈림 지점에서 본선 옆 차로 자리 + 경로선이 벌어지는 만큼)
  //   갈림 구역이 생기게 아주 조금(100m 에 4m)만 벌려요
  const base = forkLike ? ((main - go) * LANE_W) / 2 : ((main + go) * LANE_W) / 2
  let sAlong = 0
  const goPts: XY[] = goReal.map((p, i) => {
    if (i > 0) sAlong += Math.hypot(p[0] - goReal[i - 1][0], p[1] - goReal[i - 1][1])
    return [s * (base + Math.max(0.04 * sAlong, s * p[0])), p[1]]
  })
  // 안 가는 길: 갈림 지점 앞 방향 그대로 곧게 (갈림길이면 반대쪽으로 아주 조금)
  const otherPts: XY[] = []
  const ox = forkLike ? -s * ((go * LANE_W) / 2) : 0
  // 갈림 지점 12m 앞부터 (다가오는 길과 겹쳐 그려야 이음선이 안 보여요)
  for (let d = -12; d <= 320; d += STEP) {
    const k = Math.max(0, d)
    const spread = forkLike ? -s * 0.04 * k : 0
    otherPts.push([ox * Math.min(1, Math.max(0, (d + 12) / 12)) + spread, d])
  }

  const named = g.name?.trim() && !/^(출발|목적지)/.test(g.name) ? g.name.trim() : ''
  const label = grade
    ? named || (grade.into === 'under' ? (grade.route ? '지하차도' : '지하차도 옆길') : grade.route ? '고가차로' : '고가차로 옆길')
    : kind === 'fork'
      ? named || g.word
      : g.name?.trim() || (kind === 'jc' ? '분기점' : kind === 'entry' ? '입구' : '출구')
  return {
    key: `${B.toFixed(0)}:${g.type}:${path.length}`,
    kind,
    side,
    label,
    sign: g.direction ? `${g.direction} 방면` : null,
    otherSign: roadName || null,
    lanes,
    highway,
    approachArrows,
    approach,
    go: goPts,
    other: otherPts,
    ...(grade ? { grade } : {}),
  }
}

/** 갈림 지점을 지나고 나서도 잠깐(갈 길로 들어설 때까지) 보여 줄지 */
export function junctionStillUseful(distM: number) {
  return distM > -15
}

export { angleDiff }
