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
import type { GuideOnPath } from './guidance'

export type JunctionKind = 'exit' | 'entry' | 'jc' | 'fork'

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
  lanes: { main: number; go: number; other: number }
  /** 갈림 지점 앞 길 중심선 (y < 0) */
  approach: XY[]
  /** 갈 길 중심선 (갈림 지점부터) */
  go: XY[]
  /** 안 가는 길 중심선 (갈림 지점부터) */
  other: XY[]
}

/** 차로 수 찾기: 그 자리 · 방향의 이 방향 차로 수 (모르면 null) */
export type LanesAt = (pos: LngLat, heading: number) => number | null

/** 이 안내에서 진입로 그림을 보여 주는지 — 고속도로 출구 · 입구 · 분기점, 왼쪽 · 오른쪽 방향, 왼쪽 · 오른쪽 직진, 고가 · 지하차도 옆길 */
export function junctionKind(g: Pick<GuideOnPath, 'glyph' | 'type' | 'name' | 'guidance'>): JunctionKind | null {
  const gl = g.glyph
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
  return kind === 'fork' ? 350 : 700
}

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
  const side: 'left' | 'right' = sideless && geoSide ? geoSide : glyphSide
  const s = side === 'right' ? 1 : -1

  // 차로 수
  const highway = /고속도로|고속국도|도시고속|고속화|순환/.test(roadName) || kind !== 'fork'
  const at = (m: number) => {
    const a = pointAlong(path, cum, Math.max(0, Math.min(total, m)))
    return lanesAt(a.point, a.heading)
  }
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)))
  const main = clamp(at(B - 150) ?? (highway ? 3 : 2), 1, 6)
  // 갈 길 차로 수: 진입로는 처음에 본선과 나란히 가서 본선 차로 수가 잡히기 쉬워요 → 램프는 1~2, 갈림길은 본선보다 적게
  let go = at(B + 150)
  if (go === null || go > main) go = kind === 'fork' ? Math.max(1, Math.floor(main / 2)) : 1
  go = kind === 'fork' ? clamp(go, 1, Math.max(1, main - 1)) : clamp(go, 1, 2)
  const other = kind === 'fork' ? Math.max(1, main - go) : main
  const lanes = { main, go, other }

  // 길 모양 (차로 폭 3.5m)
  //   출구 · 입구 · 분기점: 본선(가운데) 옆에 갈 차로(감속차로)가 붙어 오다가 갈라져요
  //   갈림길: 한 길(main = other + go)이 둘로 나뉘어요
  // 갈 길: 갈라지는 폭이 너무 작으면(본선과 나란히) 그림에서 보이게 조금 벌려요 (실제로 더 벌어지면 실제 모양 그대로)
  const base = kind === 'fork' ? ((main - go) * LANE_W) / 2 : ((main + go) * LANE_W) / 2
  let sAlong = 0
  const goPts: XY[] = goReal.map((p, i) => {
    if (i > 0) sAlong += Math.hypot(p[0] - goReal[i - 1][0], p[1] - goReal[i - 1][1])
    // 그림에서는 갈라지는 각도를 실제보다 크게 (상용 내비 진입로 그림처럼 한눈에 보이게)
    const want = base + 0.2 * sAlong + 0.0012 * sAlong * sAlong
    return [s * Math.max(s * p[0], want), p[1]]
  })
  // 안 가는 길: 갈림 지점 앞 방향 그대로 (갈림길이면 반대쪽으로 조금 벌어져요)
  const otherPts: XY[] = []
  const ox = kind === 'fork' ? -s * ((go * LANE_W) / 2) : 0
  // 갈림 지점 12m 앞부터 (다가오는 길과 겹쳐 그려야 이음선이 안 보여요)
  for (let d = -12; d <= 320; d += STEP) {
    const k = Math.max(0, d)
    const spread = kind === 'fork' ? -s * (0.05 * k + 0.0004 * k * k) : 0
    otherPts.push([ox * Math.min(1, Math.max(0, (d + 12) / 12)) + spread, d])
  }

  const label =
    kind === 'fork' ? (g.name?.trim() && !/^(출발|목적지)/.test(g.name) ? g.name.trim() : g.word) : g.name?.trim() || (kind === 'jc' ? '분기점' : kind === 'entry' ? '입구' : '출구')
  return {
    key: `${B.toFixed(0)}:${g.type}:${path.length}`,
    kind,
    side,
    label,
    sign: g.direction ? `${g.direction} 방면` : null,
    otherSign: roadName || null,
    lanes,
    approach,
    go: goPts,
    other: otherPts,
  }
}

/** 갈림 지점을 지나고 나서도 잠깐(갈 길로 들어설 때까지) 보여 줄지 */
export function junctionStillUseful(distM: number) {
  return distM > -15
}

export { angleDiff }
