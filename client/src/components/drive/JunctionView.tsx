// 3D 진입로 그림 — 고속도로 출구 · 입구 · 분기점 · 갈림길 앞에서 갈림 모양을 운전자 눈높이 원근 그림으로
//   장면(길 모양 · 차로 수 · 표지판 글자)은 lib/junctionView.ts 가 경로선 · 차로 데이터로 만들어요
//   그림은 장면이 바뀔 때 한 번만 그리고, 남은 거리 막대만 움직여요 (주행 중 부담 없게)
//   모양: 상용 내비 진입로 그림처럼 — 낮은 눈높이에서 갈림 지점 가까이를 넓게, 도로 위에 칠한 파란 화살표가
//   화면 아래 끝에서 차로를 따라 진입로로, 낮 하늘 · 가로수 · 건물 · 중앙분리대 · 가드레일 · 가로등 · 충격흡수대
//   (다른 회사 그림을 가져온 게 아니라 이 장면 데이터로 직접 그려요)
import { useEffect, useRef } from 'react'
import { formatDistance } from '../../lib/geo'
import { LANE_W, type JunctionScene, type XY } from '../../lib/junctionView'
import { darken, lighten } from '../../lib/coachWave'
import { themeStore } from '../../lib/theme'
import { routeColor } from '../map/MapView'

type Props = {
  scene: JunctionScene
  /** 갈림 지점까지 남은 거리 (m) */
  distM: number
  /** 그림을 보여 주기 시작한 거리 (남은 거리 막대 기준) */
  showM: number
  /** 노면 색깔 유도선 색 (한국도로공사 데이터에 있는 출구만) */
  lineColor?: string | null
}

export function JunctionView({ scene, distM, showM, lineColor }: Props) {
  // 화살표 색 = 테마 강조색 (지도 경로선과 같은 색) — 테마를 바꾸면 바로 다시 그려요
  const theme = themeStore.useValue()
  const themeKey = `${theme.mode}|${theme.base}|${theme.accent}`
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const w = wrap.current
    const c = canvas.current
    if (!w || !c) return
    let lastW = 0
    // 테마 CSS 변수(--mint)가 바뀐 다음에 읽어요
    const accent = routeColor()
    const draw = () => {
      const W = Math.round(w.clientWidth)
      if (!W || W === lastW) return
      lastW = W
      // 화면 오른쪽 작은 그림(폭 330 미만)은 위아래로 조금 길게(5:4), 넓으면 2:1
      const H = Math.round(W * (W < 330 ? 0.8 : 0.5))
      const dpr = Math.min(3, window.devicePixelRatio || 1)
      c.width = W * dpr
      c.height = H * dpr
      c.style.height = `${H}px`
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawJunction(ctx, W, H, scene, lineColor ?? null, getComputedStyle(c).fontFamily || 'sans-serif', accent)
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(w)
    return () => ro.disconnect()
  }, [scene, lineColor, themeKey])
  const left = Math.max(0, distM)
  const frac = Math.max(0, Math.min(1, left / Math.max(1, showM)))
  const where = scene.side === 'right' ? '오른쪽' : '왼쪽'
  // 남은 거리 · 막대는 갈 쪽 반대편에 (화살표를 안 가리게)
  return (
    <div className={`junction-view junction-view--go-${scene.side}`} ref={wrap} role="img" aria-label={`${where}으로 ${scene.label}${scene.sign ? ` ${scene.sign}` : ''} ${formatDistance(left)}`}>
      <canvas ref={canvas} />
      <div className="junction-view__bar" aria-hidden="true">
        <i style={{ height: `${frac * 100}%` }} />
      </div>
      <span className="junction-view__dist" aria-hidden="true">
        {formatDistance(left)}
      </span>
    </div>
  )
}

/* ---------------- 그리기 ---------------- */

// 카메라: 갈림 지점 30m 앞, 높이 5m (운전석 조금 위), 갈 쪽 맨 바깥 차로에서 — 갈림 지점이 그림 가운데, 지평선은 위 30%
//   (더 가깝고 넓은 화각이면 옆 차로 차선 · 노면 화살표가 눕다시피 비스듬해져요)
const CAM_BACK = 30
const CAM_H = 5
const PITCH = (2 * Math.PI) / 180
const HORIZON = 0.3

type P3 = [number, number, number] // 화면 x, y, 깊이

/** 선의 오른쪽 방향 (x 오른쪽, y 앞) */
function normals(pts: XY[]): XY[] {
  return pts.map((_, i) => {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const L = Math.hypot(dx, dy) || 1
    return [dy / L, -dx / L]
  })
}

/** 중심선을 오른쪽으로 d(m) 옮긴 선 (d 는 점마다 다를 수 있어요) */
function offset(pts: XY[], d: number | ((i: number) => number)): XY[] {
  const n = normals(pts)
  return pts.map((p, i) => {
    const k = typeof d === 'number' ? d : d(i)
    return [p[0] + n[i][0] * k, p[1] + n[i][1] * k]
  })
}

/** 선을 거리(m)로 자르기 */
function cut(pts: XY[], fromM: number, toM: number): XY[] {
  const out: XY[] = []
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    if (s >= fromM && s <= toM) out.push(pts[i])
  }
  return out
}

/** 선을 step 간격으로 다시 찍기 */
function resample<T extends [number, number]>(pts: T[], step: number): T[] {
  if (pts.length < 2) return pts
  const out: T[] = [pts[0]]
  let carry = 0
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]
    const [bx, by] = pts[i]
    const L = Math.hypot(bx - ax, by - ay)
    if (L < 1e-6) continue
    let t = step - carry
    while (t <= L) {
      out.push([ax + ((bx - ax) * t) / L, ay + ((by - ay) * t) / L] as T)
      t += step
    }
    carry = L - (t - step)
  }
  out.push(pts[pts.length - 1])
  return out
}

/** 꺾인 점을 부드럽게 (양 끝은 그대로) */
function smooth<T extends [number, number]>(pts: T[], passes: number): T[] {
  let cur = pts
  for (let k = 0; k < passes; k++) {
    cur = cur.map((p, i) =>
      i === 0 || i === cur.length - 1 ? p : ([(cur[i - 1][0] + 2 * p[0] + cur[i + 1][0]) / 4, (cur[i - 1][1] + 2 * p[1] + cur[i + 1][1]) / 4] as T),
    )
  }
  return cur
}

/** 장면마다 같은 그림이 나오게 하는 난수 */
function rng(seed: string) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
    return (h >>> 0) / 4294967296
  }
}

export function drawJunction(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  sc: JunctionScene,
  lineColor: string | null,
  font: string,
  accent = '#2cc7b4',
) {
  const s = sc.side === 'right' ? 1 : -1
  const { main, go, other } = sc.lanes
  // 출구 · 입구 · 분기점: 본선 옆에 감속차로가 붙어요. 갈림길 · 지하차도 · 고가차로: 한 길이 둘로 나뉘어요
  const exitLike = sc.kind === 'exit' || sc.kind === 'entry' || sc.kind === 'jc'
  const rand = rng(sc.key)
  const mainW = main * LANE_W
  const goW = go * LANE_W
  const otherW = other * LANE_W
  // 카메라 옆 위치: 출구는 본선과 감속차로 경계 쪽 · 갈림길은 두 갈래 경계 (갈 쪽이 오른쪽 · 왼쪽으로 잘 보이게)
  // 지하차도 · 고가차로: 갈 차로 가운데에서 (지하차도는 내려가는 길 안이 보이게, 고가는 올라가는 길 윗면이 보이게 높이)
  const grade = sc.grade
  const camX = grade ? s * (mainW / 2 - goW / 2) : exitLike ? s * (mainW / 2 - LANE_W / 2) : s * (mainW / 2 - goW)
  //   지하차도 · 고가는 갈림 지점에 더 가깝게(20m) · 높이(지하차도 9m · 고가 12m) · 더 내려다보게 — 내려가는 길 안쪽 · 올라가는 길 윗면이 잘 보여요
  const camH = grade?.into === 'over' ? 12 : grade ? 9 : CAM_H
  const camBack = grade ? 20 : CAM_BACK
  const pitch = grade ? (9 * Math.PI) / 180 : PITCH
  const f = W * 0.85
  const opposite = sc.highway && exitLike // 고속도로: 중앙분리대 너머 반대 방향 차로
  const MEDIAN = 3.2 // 본선 가장자리 ~ 반대 방향 차로 가장자리
  const oppX = -s * (mainW / 2 + MEDIAN + mainW / 2) // 반대 방향 차로 가운데
  const cx = W / 2
  const horizon = H * HORIZON
  const cy = horizon + f * Math.tan(pitch)
  const cosP = Math.cos(pitch)
  const sinP = Math.sin(pitch)
  const proj = (x: number, y: number, z = 0): P3 | null => {
    const X = x - camX
    const Y = y + camBack
    const Z = z - camH
    const depth = Y * cosP - Z * sinP
    if (depth < 1.2) return null
    const up = Y * sinP + Z * cosP
    return [cx + (f * X) / depth, cy - (f * up) / depth, depth]
  }
  const fill = (pts: (P3 | null)[], color: string | CanvasGradient) => {
    const P = pts.filter(Boolean) as P3[]
    if (P.length < 3) return
    ctx.beginPath()
    P.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])))
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  /** 높이 (m): 숫자 하나 또는 앞 거리(y)에 따라 — 지하차도 · 고가차로로 내려가고 올라가는 길 */
  type ZF = number | ((y: number) => number)
  const zOf = (z: ZF, y: number) => (typeof z === 'number' ? z : z(y))
  /** 길 위 띠 (왼쪽 선 · 오른쪽 선 사이) */
  const band = (left: XY[], right: XY[], color: string | CanvasGradient, z: ZF = 0) => {
    const n = Math.min(left.length, right.length)
    for (let i = 1; i < n; i++) {
      // 조각마다 그려야 카메라 뒤로 넘어가는 점이 있어도 모양이 안 깨져요
      const P = (p: XY) => proj(p[0], p[1], zOf(z, p[1]))
      const q = [P(left[i - 1]), P(left[i]), P(right[i]), P(right[i - 1])]
      if (q.some((p) => !p)) continue
      fill(q, color)
    }
  }
  const ribbon = (c: XY[], l: number | ((i: number) => number), r: number | ((i: number) => number), color: string | CanvasGradient, z: ZF = 0) =>
    band(offset(c, l), offset(c, r), color, z)

  // 지하차도 · 고가차로: 갈림 지점 4m 뒤부터 70m 동안 7m 내려가거나 올라가요 (부드럽게)
  //   경로가 그 안으로 들어가면 갈 길이, 옆길로 가면 안 가는 길이 내려가고 올라가요
  //   (실제보다 짧고 가파르게 — 그림에서 한눈에 보이게)
  const RAMP0 = 4
  const RAMP_L = 70
  const PORTAL = RAMP0 + RAMP_L + 8 // 지하차도 입구 (그 위로 가로지르는 길)
  const DEPTH = grade?.into === 'under' ? -7 : 7
  const rampZ = (y: number) => (y <= RAMP0 ? 0 : (DEPTH * (1 - Math.cos(Math.PI * Math.min(1, (y - RAMP0) / RAMP_L)))) / 2)
  const zGo: ZF = grade?.route ? rampZ : 0
  const zOther: ZF = grade && !grade.route ? rampZ : 0

  /* ---------- 하늘 · 구름 ---------- */
  const sky = ctx.createLinearGradient(0, 0, 0, horizon)
  sky.addColorStop(0, '#5fa8e6')
  sky.addColorStop(0.7, '#a9d3f2')
  sky.addColorStop(1, '#e3f1f8')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, horizon + 1)
  ctx.fillStyle = 'rgba(255,255,255,0.55)'
  for (let i = 0; i < 5; i++) {
    const x = rand() * W
    const y = horizon * (0.25 + rand() * 0.45)
    const r = W * (0.03 + rand() * 0.04)
    ctx.beginPath()
    ctx.ellipse(x, y, r * 2.2, r * 0.55, 0, 0, Math.PI * 2)
    ctx.ellipse(x + r, y - r * 0.25, r * 1.3, r * 0.5, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  /* ---------- 먼 건물 · 숲 (지평선) ---------- */
  for (let x = -10; x < W; ) {
    const bw = W * (0.025 + rand() * 0.05)
    const bh = H * (0.03 + rand() * 0.11)
    const tone = 185 + Math.floor(rand() * 30)
    ctx.fillStyle = `rgb(${tone - 18},${tone - 8},${tone + 4})`
    ctx.fillRect(x, horizon - bh, bw, bh + 1)
    ctx.fillStyle = 'rgba(255,255,255,0.35)'
    for (let wy = horizon - bh + 3; wy < horizon - 2; wy += 4) ctx.fillRect(x + 2, wy, bw - 4, 1)
    x += bw + rand() * W * 0.03
  }
  ctx.fillStyle = '#7fa36f'
  ctx.beginPath()
  ctx.moveTo(0, horizon + 1)
  for (let x = 0; x <= W + 6; x += 6) ctx.lineTo(x, horizon - 2 - rand() * H * 0.03)
  ctx.lineTo(W, horizon + 1)
  ctx.closePath()
  ctx.fill()

  /* ---------- 땅 (풀) ---------- */
  const ground = ctx.createLinearGradient(0, horizon, 0, H)
  ground.addColorStop(0, '#8fb07a')
  ground.addColorStop(0.35, '#6c9a55')
  ground.addColorStop(1, '#4d7a3a')
  ctx.fillStyle = ground
  ctx.fillRect(0, horizon, W, H - horizon)

  /* ---------- 길 모양 ---------- */
  const approach = resample(sc.approach.filter((p) => p[1] >= -camBack - 10 && p[1] <= 0), 2)
  const goC = resample(sc.go, 2)
  const otherC = resample(sc.other, 2)
  const TAPER_FROM = -110
  const taper = (y: number) => Math.max(0, Math.min(1, (y - TAPER_FROM) / 60))
  const laneOut = (i: number) => s * (mainW / 2 + goW * taper(approach[i][1]))
  const appL = (i: number) => (s < 0 && exitLike ? laneOut(i) : -mainW / 2)
  const appR = (i: number) => (s > 0 && exitLike ? laneOut(i) : mainW / 2)

  // 갓길 (밝은 회색) → 아스팔트 (가까울수록 진하게)
  const asphalt = ctx.createLinearGradient(0, horizon, 0, H)
  asphalt.addColorStop(0, '#8a9098')
  asphalt.addColorStop(0.25, '#6a7078')
  asphalt.addColorStop(1, '#4f545b')
  const shoulder = '#a3a8ad'
  const oppC: XY[] = opposite ? [...approach.map((p) => [p[0] + oppX, p[1]] as XY), ...otherC.filter((p) => p[1] > 0).map((p) => [oppX, p[1]] as XY)] : []
  // 지하차도 쪽 길은 입구까지만 (그 뒤는 굴 안)
  const tunnelCut = (c: XY[], ramp: boolean) => (grade?.into === 'under' && ramp ? c.filter((p) => p[1] <= PORTAL + 1) : c)
  const goRd = tunnelCut(goC, !!grade?.route)
  const otherRd = tunnelCut(otherC, !!grade && !grade.route)
  // 지하차도 위를 가로지르는 길 · 고가 밑을 지나는 길 (땅 높이)
  if (grade) {
    const cross: XY[] = [
      [-90, PORTAL],
      [90, PORTAL],
    ]
    band(cross, cross.map((p) => [p[0], p[1] + 16] as XY), shoulder)
    band(
      cross.map((p) => [p[0], p[1] + 1] as XY),
      cross.map((p) => [p[0], p[1] + 15] as XY),
      asphalt,
    )
  }
  // 고가차로는 올라가는 길이 땅 위 길(옆길)을 가려야 해서 나중에 그려요
  const rampLast = grade?.into === 'over'
  const goFirst = rampLast && !grade.route
  const roadsOf = (c: XY[], w: number, edge: number, z: ZF) => {
    ribbon(c, -w / 2 - edge, w / 2 + edge, shoulder, z)
    ribbon(c, -w / 2, w / 2, asphalt, z)
  }
  if (opposite) ribbon(oppC, -mainW / 2 - 1.6, mainW / 2 + 1.6, shoulder)
  if (opposite) ribbon(oppC, -mainW / 2, mainW / 2, asphalt)
  if (goFirst) roadsOf(goRd, goW, 1.4, zGo)
  roadsOf(otherRd, otherW, 1.6, zOther)
  if (!goFirst) roadsOf(goRd, goW, 1.4, zGo)
  ribbon(approach, (i) => appL(i) - 1.6, (i) => appR(i) + 1.6, shoulder)
  ribbon(approach, appL, appR, asphalt)

  /* ---------- 갈림 구역: 빗금 ---------- */
  const goInner = offset(goC, -s * (goW / 2))
  const otherInner = offset(otherC, s * (otherW / 2))
  const goreY = (p: XY) => p[1]
  const gN = goInner.findIndex((p) => {
    const o = otherInner.reduce((b, q) => (Math.abs(q[1] - p[1]) < Math.abs(b[1] - p[1]) ? q : b), otherInner[0])
    return Math.abs(p[0] - o[0]) > 16
  })
  const gA0 = goInner.slice(0, gN < 0 ? 40 : Math.max(4, gN))
  // 지하차도 · 고가차로: 갈림 구역 빗금은 내려가기 · 올라가기 시작 전까지만 (그 뒤는 옹벽 · 난간)
  const gA = grade ? gA0.filter((p) => p[1] <= RAMP0 + 4) : gA0
  const gEnd = goreY(gA[gA.length - 1])
  const gB = otherInner.filter((p) => p[1] >= 0 && p[1] <= gEnd)
  const goreAt = (y: number): [XY, XY] | null => {
    const a = gA.reduce((b, q) => (Math.abs(q[1] - y) < Math.abs(b[1] - y) ? q : b), gA[0])
    const o = gB.reduce((b, q) => (Math.abs(q[1] - y) < Math.abs(b[1] - y) ? q : b), gB[0] ?? a)
    return a && o ? [a, o] : null
  }
  if (gA.length > 2 && gB.length > 2) {
    fill([...gA.map((p) => proj(p[0], p[1])), ...gB.slice().reverse().map((p) => proj(p[0], p[1]))], '#7b8087')
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'
    for (let y = 4; y < gEnd; y += 6) {
      const g1 = goreAt(y)
      const g2 = goreAt(y + 4)
      if (!g1 || !g2) continue
      const a = proj(g1[1][0], g1[1][1])
      const b = proj(g2[0][0], g2[0][1])
      if (!a || !b) continue
      ctx.lineWidth = Math.max(0.5, Math.min(3, (f * 0.2) / a[2]))
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
    }
  }

  /* ---------- 차선 ---------- */
  const line = (pts: XY[], widthM: number, color: string, dash?: [number, number], z: ZF = 0) => {
    const p2 = resample(pts, 1)
    const n = normals(p2)
    let along = 0
    for (let i = 1; i < p2.length; i++) {
      const segL = Math.hypot(p2[i][0] - p2[i - 1][0], p2[i][1] - p2[i - 1][1])
      const mid = along + segL / 2
      along += segL
      if (dash && mid % (dash[0] + dash[1]) > dash[0]) continue
      const h = widthM / 2
      const z0 = zOf(z, p2[i - 1][1]) + 0.01
      const z1 = zOf(z, p2[i][1]) + 0.01
      fill(
        [
          proj(p2[i - 1][0] - n[i - 1][0] * h, p2[i - 1][1] - n[i - 1][1] * h, z0),
          proj(p2[i][0] - n[i][0] * h, p2[i][1] - n[i][1] * h, z1),
          proj(p2[i][0] + n[i][0] * h, p2[i][1] + n[i][1] * h, z1),
          proj(p2[i - 1][0] + n[i - 1][0] * h, p2[i - 1][1] + n[i - 1][1] * h, z0),
        ],
        color,
      )
    }
  }
  const WHITE = 'rgba(255,255,255,0.95)'
  const DASH: [number, number] = exitLike ? [8, 12] : [5, 7]
  if (exitLike) {
    line(offset(approach, -s * (mainW / 2)), 0.2, WHITE)
    line(offset(approach, laneOut), 0.2, WHITE)
    for (let k = 1; k < main; k++) line(offset(approach, -mainW / 2 + k * LANE_W), 0.15, WHITE, DASH)
    line(offset(approach, s * (mainW / 2)), 0.3, WHITE, [3, 3]) // 본선 ↔ 감속차로: 굵은 점선
  } else {
    line(offset(approach, -mainW / 2), 0.2, WHITE)
    line(offset(approach, mainW / 2), 0.2, WHITE)
    for (let k = 1; k < main; k++) line(offset(approach, -mainW / 2 + k * LANE_W), 0.15, WHITE, DASH)
  }
  if (opposite) {
    line(offset(oppC, -mainW / 2), 0.2, WHITE)
    line(offset(oppC, mainW / 2), 0.2, WHITE)
    for (let k = 1; k < main; k++) line(offset(oppC, -mainW / 2 + k * LANE_W), 0.15, WHITE, DASH)
  }
  // 계속 가는 길은 이음선을 감추려고 갈림 12m 앞부터 바닥을 겹쳐 그렸어요 — 차선은 갈림 지점부터만
  for (const [c, n, w, z] of [
    [goRd, go, goW, zGo],
    [otherRd.filter((p) => p[1] >= 0), other, otherW, zOther],
  ] as const) {
    line(offset(c, -w / 2), 0.2, WHITE, undefined, z)
    line(offset(c, w / 2), 0.2, WHITE, undefined, z)
    for (let k = 1; k < n; k++) line(offset(c, -w / 2 + k * LANE_W), 0.15, WHITE, DASH, z)
  }

  /* ---------- 노면 화살표 (차로별: 데이터에 있으면 그대로 · 없으면 본선 직진) ---------- */
  // 다가오는 길 위 back m 앞 자리의 방향 (길이 굽어 있어도 차선과 나란히 그려야 해요)
  const frameAt = (back: number) => {
    let acc = 0
    for (let i = approach.length - 1; i > 0; i--) {
      const q = approach[i]
      const p = approach[i - 1]
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
      if (acc + L >= back || i === 1) {
        const t = Math.min(1, (back - acc) / L)
        const tx = (q[0] - p[0]) / L
        const ty = (q[1] - p[1]) / L
        return { o: [q[0] - tx * L * t, q[1] - ty * L * t] as XY, tx, ty }
      }
      acc += L
    }
    return { o: [0, -back] as XY, tx: 0, ty: 1 }
  }
  // 차로 가운데(u, 오른쪽 m)에서 길 방향으로 len m 짜리 화살표 (turnDeg: 0 직진 · ± 비스듬히 · ±70 좌우회전)
  const paintArrow = (u: number, back: number, len: number, turnDeg: number) => {
    const { o, tx, ty } = frameAt(back)
    const W2 = (uu: number, vv: number): XY => [o[0] + ty * uu + tx * vv, o[1] - tx * uu + ty * vv]
    const P = (uu: number, vv: number) => {
      const w = W2(uu, vv)
      return proj(w[0], w[1], 0.01)
    }
    const bendV = len * (turnDeg ? 0.55 : 0.72)
    const a = (turnDeg * Math.PI) / 180
    const rest = len - bendV
    const eu = u + Math.sin(a) * rest
    const ev = bendV + Math.cos(a) * rest
    const color = 'rgba(255,255,255,0.9)'
    line([W2(u, 0), W2(u, bendV)], 0.3, color)
    const hl = 1.6
    const su = Math.sin(a)
    const sv = Math.cos(a)
    const bu = eu - su * hl
    const bv = ev - sv * hl
    if (turnDeg) line([W2(u, bendV), W2(bu, bv)], 0.3, color)
    fill([P(bu - sv * 0.7, bv + su * 0.7), P(eu, ev), P(bu + sv * 0.7, bv - su * 0.7)], color)
  }
  const turnOf = (a: string) =>
    a === 'right' ? 70 : a === 'left' ? -70 : a === 'bear-right' || a === 'up-right' ? 32 : a === 'bear-left' || a === 'up-left' ? -32 : 0
  for (let k = 0; k < main; k++) {
    const x = -mainW / 2 + LANE_W * (k + 0.5)
    if (!exitLike && s * x > mainW / 2 - goW) continue // 갈림길: 갈 차로에는 파란 화살표가 있어요
    const arrow = sc.approachArrows?.[k]
    paintArrow(x, 11, 6, arrow ? turnOf(arrow) : 0)
  }

  /* ---------- 노면 색깔 유도선 ---------- */
  const laneAt = (y: number) => (exitLike ? s * (mainW / 2 + (goW * Math.max(0.35, taper(y))) / 2) : s * (mainW / 2 - goW / 2))
  if (lineColor) {
    const before = offset(approach, (i) => laneAt(approach[i][1]))
    line([...before, ...cut(goC, 0, 200)], 0.45, lineColor)
  }

  /* ---------- 파란 화살표: 길 위에 떠 있는 입체 화살표 (그림자 → 두께 → 윗면) ----------
     윗면은 차로 가운데 길 바로 위(z 0)에 그리고, 두께 · 그림자를 아래로 내려 떠 있어 보이게 해요
     (윗면을 1m 띄우면 원근 때문에 오른쪽 차로에서는 바깥으로 밀려 보여요) */
  {
    // 지하차도 · 고가는 카메라가 가까워서, 카메라 바로 앞(8m 안) 부분은 빼요 (화면 아래에서 옆으로 휘어 보여요)
    const appIn = approach.filter((p) => p[1] < 0 && (!grade || p[1] > -camBack + 8))
    const lead = offset(appIn, (i) => laneAt(appIn[i][1])) // 차로 가운데: 길 방향에 수직으로
    const center = smooth(resample([...lead, ...cut(goC, 2, grade ? 55 : 30)], 1), 4)
    if (center.length > 10) {
      // 몸통 폭: 출구 · 분기점 1.6m (차로의 절반쯤)
      //   갈림길 · 입구는 화살표가 카메라 바로 앞을 지나가서 아래쪽이 넓게 보여요 → 1.2m 로 좁게
      const nearCam = sc.kind === 'fork' || sc.kind === 'entry' || !!grade
      const HALF = nearCam ? 0.6 : 0.8
      const HEAD_L = 7.5
      const HEAD_W = nearCam ? 1.6 : 2.0
      let acc = 0
      let bi = center.length - 1
      while (bi > 1 && acc < HEAD_L) {
        acc += Math.hypot(center[bi][0] - center[bi - 1][0], center[bi][1] - center[bi - 1][1])
        bi--
      }
      const shaft = center.slice(0, bi + 1)
      const base = center[bi]
      const end = center[center.length - 1]
      const L = Math.hypot(end[0] - base[0], end[1] - base[1]) || 1
      const ux = (end[0] - base[0]) / L
      const uy = (end[1] - base[1]) / L
      const tip: XY = [base[0] + ux * HEAD_L, base[1] + uy * HEAD_L]
      const hL: XY = [base[0] - uy * HEAD_W, base[1] + ux * HEAD_W]
      const hR: XY = [base[0] + uy * HEAD_W, base[1] - ux * HEAD_W]
      // 높이: 갈 길이 내려가거나 올라가면 그 길 위로 (다가오는 길은 땅 높이)
      const zg = (p: XY) => (p[1] > 0 ? zOf(zGo, p[1]) : 0)
      const outlineAt = (z: number) => {
        const P = [
          ...offset(shaft, -HALF).map((p) => proj(p[0], p[1], zg(p) + z)),
          proj(hL[0], hL[1], zg(hL) + z),
          proj(tip[0], tip[1], zg(tip) + z),
          proj(hR[0], hR[1], zg(hR) + z),
          ...offset(shaft, HALF)
            .reverse()
            .map((p) => proj(p[0], p[1], zg(p) + z)),
        ].filter(Boolean) as P3[]
        ctx.beginPath()
        P.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])))
        ctx.closePath()
      }
      ctx.save()
      ctx.filter = 'blur(2px)'
      outlineAt(-0.8)
      ctx.fillStyle = 'rgba(0,0,0,0.22)'
      ctx.fill()
      ctx.restore()
      outlineAt(-0.35)
      ctx.fillStyle = darken(accent, 0.5) // 옆면(두께)
      ctx.fill()
      // 윗면: 가까운 쪽은 테마색 그대로, 먼 쪽은 조금 밝게
      const top = ctx.createLinearGradient(0, H, 0, horizon)
      top.addColorStop(0, darken(accent, 0.06))
      top.addColorStop(1, lighten(accent, 0.25))
      outlineAt(0.03)
      ctx.fillStyle = top
      ctx.fill()
      ctx.lineJoin = 'round'
      ctx.lineWidth = 1.2
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'
      ctx.stroke()
    }
  }

  /* ---------- 중앙분리대 · 가드레일 · 가로등 · 충격흡수대 ---------- */
  const wall = (pts: XY[], h0: number, h1: number, face: string, top: string) => {
    const p2 = resample(pts, 2)
    for (let i = 1; i < p2.length; i++) {
      fill([proj(p2[i - 1][0], p2[i - 1][1], h0), proj(p2[i][0], p2[i][1], h0), proj(p2[i][0], p2[i][1], h1), proj(p2[i - 1][0], p2[i - 1][1], h1)], face)
    }
    ctx.strokeStyle = top
    ctx.beginPath()
    let started = false
    for (const p of p2) {
      const q = proj(p[0], p[1], h1)
      if (!q) continue
      if (started) ctx.lineTo(q[0], q[1])
      else ctx.moveTo(q[0], q[1])
      started = true
    }
    ctx.lineWidth = 1
    ctx.stroke()
  }
  /* ---------- 지하차도 · 고가차로: 입구 · 옹벽 · 난간 ---------- */
  if (grade) {
    const rampC = grade.route ? goC : otherC
    const rampW = grade.route ? goW : otherW
    const under = grade.into === 'under'
    const yEnd = under ? PORTAL : 300
    const edge = (side: -1 | 1) => offset(rampC, side * (rampW / 2 + 0.7)).filter((p) => p[1] >= RAMP0 - 2 && p[1] <= yEnd)
    // 세로 벽 (pts 를 따라 zLow ~ zHigh) — nx: 벽이 보는 쪽 (+1 오른쪽). 카메라 반대쪽을 보는 면은 안 그려요. 먼 것부터
    const face = (pts: XY[], zLow: (y: number) => number, zHigh: (y: number) => number, nx: number, color: string) => {
      const p2 = resample(pts, 2)
      for (let i = p2.length - 1; i > 0; i--) {
        const a = p2[i - 1]
        const b = p2[i]
        if ((camX - (a[0] + b[0]) / 2) * nx <= 0) continue
        fill([proj(a[0], a[1], zLow(a[1])), proj(b[0], b[1], zLow(b[1])), proj(b[0], b[1], zHigh(b[1])), proj(a[0], a[1], zHigh(a[1]))], color)
      }
    }
    const cap = (pts: XY[], zf: (y: number) => number) => {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'
      ctx.lineWidth = 1
      ctx.beginPath()
      let on = false
      for (const p of resample(pts, 2)) {
        const q = proj(p[0], p[1], zf(p[1]))
        if (!q) continue
        if (on) ctx.lineTo(q[0], q[1])
        else ctx.moveTo(q[0], q[1])
        on = true
      }
      ctx.stroke()
    }
    if (under) {
      // 입구: 어두운 굴 + 위 콘크리트 벽 (그 위로 가로지르는 길)
      const c = rampC.reduce((b, q) => (Math.abs(q[1] - PORTAL) < Math.abs(b[1] - PORTAL) ? q : b), rampC[0])
      const xL = c[0] - rampW / 2 - 0.7
      const xR = c[0] + rampW / 2 + 0.7
      const zf = rampZ(PORTAL)
      const ceil = zf + 4.8
      const dark = ctx.createLinearGradient(0, horizon, 0, H)
      dark.addColorStop(0, '#0e1114')
      dark.addColorStop(1, '#2a3036')
      fill([proj(xL, PORTAL, zf), proj(xR, PORTAL, zf), proj(xR, PORTAL, ceil), proj(xL, PORTAL, ceil)], dark)
      // 굴 안 불빛 (양옆 위)
      for (let k = 0; k < 4; k++) {
        const yy = PORTAL + 6 + k * 9
        for (const xx of [xL + 0.4, xR - 0.4]) {
          const q = proj(xx, yy, ceil - 0.6)
          if (!q) continue
          ctx.fillStyle = 'rgba(255,214,140,0.85)'
          ctx.fillRect(q[0] - 1.5, q[1] - 0.6, 3, 1.2)
        }
      }
      fill([proj(xL - 1.5, PORTAL, ceil), proj(xR + 1.5, PORTAL, ceil), proj(xR + 1.5, PORTAL, 1.1), proj(xL - 1.5, PORTAL, 1.1)], '#c4c9ce')
      cap(
        [
          [xL - 1.5, PORTAL],
          [xR + 1.5, PORTAL],
        ],
        () => 1.1,
      )
      // 옹벽: 굴 쪽 안쪽 면(바닥 ~ 땅 위 0.9m) + 땅 위 난간 바깥 면
      for (const side of [-1, 1] as const) {
        const pts = edge(side)
        face(pts, () => 0, () => 0.9, side, '#d3d7db')
        face(pts, rampZ, () => 0.9, -side, '#b4b9be')
        cap(pts, () => 0.9)
      }
    } else {
      // 고가차로: 옆면(땅 ~ 길) + 난간(길 위 1m)
      for (const side of [-1, 1] as const) {
        const pts = edge(side)
        face(pts, () => 0, (y) => rampZ(y) + 1, side, '#c9cdd2')
        face(pts, rampZ, (y) => rampZ(y) + 1, -side, '#e2e5e8')
        cap(pts, (y) => rampZ(y) + 1)
      }
    }
  }

  // 반대쪽(갈 쪽이 아닌 쪽) 바깥: 콘크리트 중앙분리대 (지하차도 · 고가로 내려가고 올라가는 길 옆은 위에서 옹벽 · 난간으로 그렸어요)
  const rampOther = !!grade && !grade.route
  const rampGo = !!grade && grade.route
  const medianPts = [...offset(approach, -s * (mainW / 2 + 1.7)), ...offset(otherC, -s * (otherW / 2 + 1.7)).filter((p) => p[1] > 0 && (!rampOther || p[1] <= RAMP0))]
  wall(medianPts, 0, 0.9, '#c7cbcf', '#eef0f2')
  // 갈 쪽 바깥: 가드레일 (기둥 + 띠)
  const railPts = [
    ...offset(approach, (i) => appR(i) * (s > 0 ? 1 : 0) + appL(i) * (s < 0 ? 1 : 0) + s * 1.5),
    ...offset(goC, s * (goW / 2 + 1.5)).filter((p, i) => i > 0 && (!rampGo || p[1] <= RAMP0)),
  ]
  {
    const p2 = resample(railPts, 4)
    for (const p of p2) {
      const a = proj(p[0], p[1], 0)
      const b = proj(p[0], p[1], 0.75)
      if (!a || !b) continue
      ctx.strokeStyle = '#8c949b'
      ctx.lineWidth = Math.max(0.6, Math.min(3, (f * 0.12) / a[2]))
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
    }
    wall(railPts, 0.45, 0.75, '#dfe3e6', '#ffffff')
  }
  // 가로등 (중앙분리대 위, 35m 마다)
  for (let y = 8; y < 260; y += 35) {
    const near = medianPts.reduce((b, q) => (Math.abs(q[1] - y) < Math.abs(b[1] - y) ? q : b), medianPts[0])
    const a = proj(near[0], near[1], 0.9)
    const top = proj(near[0], near[1], 10)
    const arm = proj(near[0] + s * 2.2, near[1], 9.6)
    if (!a || !top || !arm) continue
    ctx.strokeStyle = '#9aa1a8'
    ctx.lineWidth = Math.max(0.6, Math.min(3, (f * 0.18) / a[2]))
    ctx.beginPath()
    ctx.moveTo(a[0], a[1])
    ctx.lineTo(top[0], top[1])
    ctx.lineTo(arm[0], arm[1])
    ctx.stroke()
    ctx.fillStyle = '#f4f6f8'
    ctx.fillRect(arm[0] - 2, arm[1] - 1, 4, 2)
  }
  // 충격흡수대 (갈림 구역 끝, 노랑 · 검정 줄무늬) + 갈림 구역 가장자리 시선유도봉
  if (gA.length > 2 && gB.length > 2) {
    const ny = Math.min(gEnd, 14)
    const g = goreAt(ny)
    if (g) {
      const mx = (g[0][0] + g[1][0]) / 2
      const a = proj(mx - 0.75, ny, 0)
      const b = proj(mx + 0.75, ny, 1.1)
      if (a && b) {
        const x0 = Math.min(a[0], b[0])
        const w = Math.abs(b[0] - a[0])
        const y0 = b[1]
        const h = a[1] - b[1]
        ctx.fillStyle = '#f5c518'
        ctx.fillRect(x0, y0, w, h)
        ctx.save()
        ctx.beginPath()
        ctx.rect(x0, y0, w, h)
        ctx.clip()
        ctx.fillStyle = '#222'
        for (let k = -2; k < 6; k++) {
          const px = x0 + (k * w) / 3
          ctx.beginPath()
          ctx.moveTo(px, y0)
          ctx.lineTo(px + w / 6, y0)
          ctx.lineTo(px + w / 6 + (s * w) / 4, y0 + h / 2)
          ctx.lineTo(px + w / 6, y0 + h)
          ctx.lineTo(px, y0 + h)
          ctx.lineTo(px + (s * w) / 4, y0 + h / 2)
          ctx.closePath()
          ctx.fill()
        }
        ctx.restore()
      }
    }
    for (let y = 18; y < Math.min(gEnd, 70); y += 8) {
      const g2 = goreAt(y)
      if (!g2) continue
      for (const p of g2) {
        const a = proj(p[0], p[1], 0)
        const b = proj(p[0], p[1], 0.9)
        if (!a || !b) continue
        ctx.strokeStyle = '#f08a00'
        ctx.lineWidth = Math.max(0.8, Math.min(3, (f * 0.15) / a[2]))
        ctx.beginPath()
        ctx.moveTo(a[0], a[1])
        ctx.lineTo(b[0], b[1])
        ctx.stroke()
      }
    }
  }

  /* ---------- 가로수 (길에서 떨어진 곳, 먼 것부터) ---------- */
  const roads: [XY[], number][] = [
    [approach, mainW / 2 + goW + 4],
    [otherC, otherW / 2 + 5],
    [goC, goW / 2 + 5],
    ...(opposite ? ([[oppC, mainW / 2 + 5]] as [XY[], number][]) : []),
  ]
  const deckC = grade?.into === 'over' ? (grade.route ? goC : otherC) : null
  const offRoad = (x: number, y: number) =>
    roads.every(([c, hw]) => c.every((p) => Math.abs(p[1] - y) > 6 || Math.abs(p[0] - x) > hw)) &&
    // 고가 뒤(위로 올라간 길 너머) 나무는 길 위로 그려져서 빼요
    !(deckC && y > RAMP0 && deckC.some((p) => Math.abs(p[1] - y) < 8 && Math.abs(p[0] - x) < 25)) &&
    !(grade && Math.abs(y - PORTAL - 8) < 12)
  const trees: { x: number; y: number; r: number; tone: number }[] = []
  for (let i = 0; i < 90; i++) {
    const y = -8 + rand() * 260
    const sideT = rand() < 0.5 ? -1 : 1
    let x: number
    if (sideT === s && y > 0) {
      // 갈 쪽: 진입로 바깥
      const g = goC.reduce((b, q) => (Math.abs(q[1] - y) < Math.abs(b[1] - y) ? q : b), goC[0])
      x = g[0] + s * (goW / 2 + 7 + rand() * 40)
    } else if (sideT === -s && opposite) {
      x = -s * (mainW + MEDIAN + 7 + rand() * 40) // 반대 방향 차로 너머
    } else x = sideT * (mainW / 2 + goW + 8 + rand() * 40)
    if (!offRoad(x, y)) continue
    trees.push({ x, y, r: 2 + rand() * 1.8, tone: rand() })
  }
  trees.sort((a, b) => b.y - a.y)
  for (const t of trees) {
    const base = proj(t.x, t.y, 0)
    const c = proj(t.x, t.y, 2.2 + t.r)
    if (!base || !c) continue
    const r = (f * t.r) / c[2]
    if (r < 0.8) continue
    ctx.strokeStyle = '#6b4f35'
    ctx.lineWidth = Math.max(0.6, r * 0.18)
    ctx.beginPath()
    ctx.moveTo(base[0], base[1])
    ctx.lineTo(c[0], c[1])
    ctx.stroke()
    const g = Math.round(95 + t.tone * 40)
    ctx.fillStyle = `rgb(${Math.round(g * 0.42)},${g},${Math.round(g * 0.38)})`
    ctx.beginPath()
    ctx.arc(c[0], c[1], r, 0, Math.PI * 2)
    ctx.arc(c[0] - r * 0.55, c[1] + r * 0.25, r * 0.75, 0, Math.PI * 2)
    ctx.arc(c[0] + r * 0.55, c[1] + r * 0.2, r * 0.7, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,0.12)'
    ctx.beginPath()
    ctx.arc(c[0] - r * 0.25, c[1] - r * 0.3, r * 0.45, 0, Math.PI * 2)
    ctx.fill()
  }

  /* ---------- 먼 곳 아지랑이 ---------- */
  const haze = ctx.createLinearGradient(0, horizon - H * 0.05, 0, horizon + H * 0.16)
  haze.addColorStop(0, 'rgba(227,241,248,0.0)')
  haze.addColorStop(0.3, 'rgba(227,241,248,0.45)')
  haze.addColorStop(1, 'rgba(227,241,248,0)')
  ctx.fillStyle = haze
  ctx.fillRect(0, horizon - H * 0.05, W, H * 0.21)

  /* ---------- 위 안내 표지 (초록 판 · 흰 글자, 갈 쪽은 흰 테두리 굵게) ---------- */
  // 작은 그림(화면 오른쪽)에서는 갈 쪽 표지 하나만, 글자는 읽히게 크게
  const compact = W < 330
  const board = (x: -1 | 1, title: string, sub: string | null, arrow: 'up' | 'right' | 'left', on: boolean) => {
    const maxW = compact ? W - 40 : W * 0.42
    let tSize = compact ? Math.max(13, Math.round(W * 0.064)) : Math.round(W * 0.043)
    const sSize = compact ? Math.max(10, Math.round(W * 0.046)) : Math.round(W * 0.03)
    ctx.font = `800 ${tSize}px ${font}`
    while (ctx.measureText(title).width > maxW - 34 && tSize > 10) {
      tSize -= 1
      ctx.font = `800 ${tSize}px ${font}`
    }
    const tW = ctx.measureText(title).width
    ctx.font = `600 ${sSize}px ${font}`
    let subText = sub ?? ''
    while (subText && ctx.measureText(subText).width > maxW - 34) subText = subText.slice(0, -2) + '…'
    const sW = subText ? ctx.measureText(subText).width : 0
    const bw = Math.min(maxW, Math.max(tW, sW) + 40)
    const bh = subText ? tSize + sSize + 14 : tSize + 12
    const bx = x === 1 ? W - bw - (compact ? 20 : 24) : compact ? 8 : 10
    const by = 8
    ctx.globalAlpha = on ? 1 : 0.85
    ctx.fillStyle = 'rgba(0,0,0,0.25)'
    roundRect(ctx, bx + 1, by + 2, bw, bh, 4)
    ctx.fill()
    ctx.fillStyle = '#0b6a3a'
    roundRect(ctx, bx, by, bw, bh, 4)
    ctx.fill()
    ctx.lineWidth = on ? 2 : 1
    ctx.strokeStyle = '#ffffff'
    roundRect(ctx, bx + 2, by + 2, bw - 4, bh - 4, 3)
    ctx.stroke()
    ctx.fillStyle = '#fff'
    ctx.textBaseline = 'top'
    ctx.font = `800 ${tSize}px ${font}`
    ctx.fillText(title, bx + 30, by + 6)
    if (subText) {
      ctx.font = `600 ${sSize}px ${font}`
      ctx.fillStyle = 'rgba(255,255,255,0.9)'
      ctx.fillText(subText, bx + 30, by + 8 + tSize)
    }
    ctx.save()
    ctx.translate(bx + 15, by + bh / 2)
    ctx.rotate(arrow === 'up' ? 0 : arrow === 'right' ? Math.PI / 4 : -Math.PI / 4)
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.moveTo(0, -9)
    ctx.lineTo(6, -2)
    ctx.lineTo(2.2, -2)
    ctx.lineTo(2.2, 8)
    ctx.lineTo(-2.2, 8)
    ctx.lineTo(-2.2, -2)
    ctx.lineTo(-6, -2)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
    ctx.globalAlpha = 1
  }
  board(s, sc.label, sc.sign, grade?.route ? 'up' : s > 0 ? 'right' : 'left', true)
  if (sc.otherSign && !compact) board(-s as -1 | 1, sc.otherSign, sc.kind === 'exit' || sc.kind === 'jc' ? '본선' : null, 'up', false)

  /* ---------- 아래쪽 살짝 어둡게 (거리 글자가 잘 보이게) ---------- */
  const shade = ctx.createLinearGradient(0, H * 0.78, 0, H)
  shade.addColorStop(0, 'rgba(0,0,0,0)')
  shade.addColorStop(1, 'rgba(0,0,0,0.28)')
  ctx.fillStyle = shade
  ctx.fillRect(0, H * 0.78, W, H * 0.22)
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
