// 3D 진입로 그림 — 고속도로 출구 · 입구 · 분기점 · 갈림길 앞에서 갈림 모양을 운전자 눈높이 원근 그림으로
//   장면(길 모양 · 차로 수 · 표지판 글자)은 lib/junctionView.ts 가 경로선 · 차로 데이터로 만들어요
//   그림은 장면이 바뀔 때 한 번만 그리고, 남은 거리 막대만 움직여요 (주행 중 부담 없게)
import { useEffect, useRef } from 'react'
import { formatDistance } from '../../lib/geo'
import { LANE_W, type JunctionScene, type XY } from '../../lib/junctionView'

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
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const w = wrap.current
    const c = canvas.current
    if (!w || !c) return
    let lastW = 0
    const draw = () => {
      const W = Math.round(w.clientWidth)
      if (!W || W === lastW) return
      lastW = W
      const H = Math.round(W * 0.56)
      const dpr = Math.min(3, window.devicePixelRatio || 1)
      c.width = W * dpr
      c.height = H * dpr
      c.style.height = `${H}px`
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawJunction(ctx, W, H, scene, lineColor ?? null, getComputedStyle(c).fontFamily || 'sans-serif')
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(w)
    return () => ro.disconnect()
  }, [scene, lineColor])
  const left = Math.max(0, distM)
  const frac = Math.max(0, Math.min(1, left / Math.max(1, showM)))
  const where = scene.side === 'right' ? '오른쪽' : '왼쪽'
  return (
    <div className="junction-view" ref={wrap} role="img" aria-label={`${where}으로 ${scene.label}${scene.sign ? ` ${scene.sign}` : ''} ${formatDistance(left)}`}>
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

// 카메라: 갈림 지점 65m 앞, 높이 11m 에서 12° 내려다봐요 (상용 내비 진입로 그림처럼 조금 위에서)
//   → 지평선은 그림 위 27%, 갈림 지점은 가운데쯤, 화살표 시작(갈림 40m 앞)은 그림 아래쪽
//   (낮고 수평으로 보면 갈라지는 구간이 지평선 밑 얇은 띠에 몰려 화살표가 찌그러져요)
const CAM_BACK = 65
const CAM_H = 11
const PITCH = (12 * Math.PI) / 180
const ARROW = '#c4f04e'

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

/** 선을 y(앞) 범위로 자르기 (다가오는 길) */
function yRange(pts: XY[], y0: number, y1: number) {
  return pts.filter((p) => p[1] >= y0 && p[1] <= y1)
}

export function drawJunction(ctx: CanvasRenderingContext2D, W: number, H: number, sc: JunctionScene, lineColor: string | null, font: string) {
  const s = sc.side === 'right' ? 1 : -1
  const { main, go, other } = sc.lanes
  const exitLike = sc.kind !== 'fork'
  // 카메라는 갈 차로 쪽에서 봐요 (출구: 본선과 감속차로 경계 · 갈림길: 두 갈래 경계)
  //   가운데서 보면 오른쪽 차로를 곧게 따라가는 화살표가 원근 때문에 왼쪽(소실점)으로 기울어 보여요
  const camX = exitLike ? s * (main * LANE_W / 2 + go * LANE_W * 0.3) : s * (main * LANE_W / 2 - go * LANE_W)
  const f = W * 0.9
  const cx = W / 2
  const cy = H * 0.27 + f * Math.tan(PITCH) // 지평선을 그림 위 27% 에
  const cosP = Math.cos(PITCH)
  const sinP = Math.sin(PITCH)
  const horizon = cy - f * Math.tan(PITCH)

  const proj = (x: number, y: number, z = 0): P3 | null => {
    const X = x - camX
    const Y = y + CAM_BACK
    const Z = z - CAM_H
    const depth = Y * cosP - Z * sinP
    if (depth < 2) return null
    const up = Y * sinP + Z * cosP
    return [cx + (f * X) / depth, cy - (f * up) / depth, depth]
  }

  /* 하늘 · 산 · 땅 */
  const sky = ctx.createLinearGradient(0, 0, 0, horizon)
  sky.addColorStop(0, '#0d1a2e')
  sky.addColorStop(0.65, '#23406a')
  sky.addColorStop(1, '#4b6f9b')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, horizon + 1)
  const hills = (amp: number, phase: number, color: string) => {
    ctx.beginPath()
    ctx.moveTo(0, horizon + 1)
    for (let x = 0; x <= W + 4; x += 4) {
      const t = x / W
      const h = amp * (0.55 + 0.3 * Math.sin(t * 7 + phase) + 0.18 * Math.sin(t * 17 + phase * 2) + 0.08 * Math.sin(t * 41 + phase))
      ctx.lineTo(x, horizon - h)
    }
    ctx.lineTo(W, horizon + 1)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  hills(H * 0.13, 1.3, '#22385a')
  hills(H * 0.08, 4.1, '#1a2c45')
  const ground = ctx.createLinearGradient(0, horizon, 0, H)
  ground.addColorStop(0, '#3a5045')
  ground.addColorStop(1, '#26382c')
  ctx.fillStyle = ground
  ctx.fillRect(0, horizon, W, H - horizon)

  /* 길 모양 */
  const approach = yRange(sc.approach, -CAM_BACK - 60, 0)
  const goC = sc.go
  const otherC = sc.other
  const mainW = main * LANE_W
  const goW = go * LANE_W
  const otherW = other * LANE_W
  // 출구 · 분기점: 갈 차로(감속차로)가 갈림 지점 110m 앞부터 본선 옆에 생겨요 (60m 동안 넓어지며)
  const TAPER_FROM = -110
  const taper = (y: number) => Math.max(0, Math.min(1, (y - TAPER_FROM) / 60))

  const polygon = (left: XY[], right: XY[], fill: string) => {
    const L = left.map((p) => proj(p[0], p[1])).filter(Boolean) as P3[]
    const R = right.map((p) => proj(p[0], p[1])).filter(Boolean) as P3[]
    if (L.length < 2 || R.length < 2) return
    ctx.beginPath()
    L.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])))
    for (let i = R.length - 1; i >= 0; i--) ctx.lineTo(R[i][0], R[i][1])
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
  }
  const ribbon = (c: XY[], l: number | ((i: number) => number), r: number | ((i: number) => number), fill: string) =>
    polygon(offset(c, l), offset(c, r), fill)

  // 갓길(조금 넓게, 어둡게) → 아스팔트
  const mainL = -mainW / 2
  const mainR = mainW / 2
  const laneOut = (i: number) => s * (mainW / 2 + goW * taper(approach[i][1])) // 감속차로 바깥 가장자리
  for (const [pad, color] of [
    [1.6, '#2b3036'],
    [0, '#3c424b'],
  ] as const) {
    ribbon(otherC, -otherW / 2 - pad, otherW / 2 + pad, color)
    ribbon(goC, -goW / 2 - pad, goW / 2 + pad, color)
    if (exitLike) {
      ribbon(
        approach,
        (i) => Math.min(mainL, s < 0 ? laneOut(i) : mainL) - pad,
        (i) => Math.max(mainR, s > 0 ? laneOut(i) : mainR) + pad,
        color,
      )
    } else ribbon(approach, mainL - pad, mainR + pad, color)
  }

  /* 갈림 구역 (빗금) */
  const goInner = offset(goC, -s * (goW / 2))
  const otherInner = offset(otherC, s * (otherW / 2))
  const goreEnd = goInner.findIndex((p, i) => Math.abs(p[0] - (otherInner[i]?.[0] ?? p[0])) > 22)
  const gn = goreEnd < 0 ? Math.min(goInner.length, otherInner.length, 30) : Math.max(3, goreEnd)
  const gA = goInner.slice(0, gn)
  const gB = otherInner.filter((p) => p[1] <= (gA[gA.length - 1]?.[1] ?? 0))
  polygon(gA, gB, '#4a515b')
  ctx.strokeStyle = 'rgba(255,255,255,0.8)'
  for (let i = 2; i < gA.length - 1; i += 2) {
    const a = gA[i]
    const bIdx = Math.min(gB.length - 1, Math.max(0, i - 2))
    const b = gB[bIdx]
    if (!b) continue
    const pa = proj(a[0], a[1])
    const pb = proj(b[0], b[1])
    if (!pa || !pb) continue
    ctx.lineWidth = Math.max(0.6, Math.min(3, (f * 0.3) / ((pa[2] + pb[2]) / 2)))
    ctx.beginPath()
    ctx.moveTo(pa[0], pa[1])
    ctx.lineTo(pb[0], pb[1])
    ctx.stroke()
  }

  /* 차선 */
  const line = (pts: XY[], widthM: number, color: string, dash?: [number, number], z = 0) => {
    ctx.strokeStyle = color
    ctx.lineCap = 'butt'
    let along = 0
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]
      const b = pts[i]
      const segL = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (dash) {
        // 점선: 칠한 길이 · 빈 길이 (m)
        const per = dash[0] + dash[1]
        let t = 0
        while (t < segL) {
          const ph = (along + t) % per
          const on = ph < dash[0]
          const step = Math.min(segL - t, on ? dash[0] - ph : per - ph)
          if (on) {
            const p0 = proj(a[0] + ((b[0] - a[0]) * t) / segL, a[1] + ((b[1] - a[1]) * t) / segL, z)
            const p1 = proj(a[0] + ((b[0] - a[0]) * (t + step)) / segL, a[1] + ((b[1] - a[1]) * (t + step)) / segL, z)
            if (p0 && p1) {
              ctx.lineWidth = Math.max(0.5, Math.min(4, (f * widthM) / p0[2]))
              ctx.beginPath()
              ctx.moveTo(p0[0], p0[1])
              ctx.lineTo(p1[0], p1[1])
              ctx.stroke()
            }
          }
          t += Math.max(step, 0.01)
        }
      } else {
        const p0 = proj(a[0], a[1], z)
        const p1 = proj(b[0], b[1], z)
        if (p0 && p1) {
          ctx.lineWidth = Math.max(0.5, Math.min(4, (f * widthM) / p0[2]))
          ctx.beginPath()
          ctx.moveTo(p0[0], p0[1])
          ctx.lineTo(p1[0], p1[1])
          ctx.stroke()
        }
      }
      along += segL
    }
  }
  const WHITE = 'rgba(255,255,255,0.92)'
  const DASH: [number, number] = exitLike ? [8, 12] : [5, 8]
  // 다가오는 길: 바깥 실선 + 차로 점선
  if (exitLike) {
    line(offset(approach, -s * (mainW / 2)), 0.18, WHITE)
    line(offset(approach, laneOut), 0.18, WHITE)
    for (let k = 1; k < main; k++) line(offset(approach, -mainW / 2 + k * LANE_W), 0.14, WHITE, DASH)
    // 본선과 감속차로 사이: 굵은 점선
    line(offset(approach.filter((p) => p[1] > TAPER_FROM + 20), s * (mainW / 2)), 0.3, WHITE, [4, 4])
  } else {
    line(offset(approach, -mainW / 2), 0.18, WHITE)
    line(offset(approach, mainW / 2), 0.18, WHITE)
    for (let k = 1; k < main; k++) line(offset(approach, -mainW / 2 + k * LANE_W), 0.14, WHITE, DASH)
  }
  // 갈 길 · 안 가는 길
  for (const [c, n, w] of [
    [goC, go, goW],
    [otherC, other, otherW],
  ] as const) {
    line(offset(c, -w / 2), 0.18, WHITE)
    line(offset(c, w / 2), 0.18, WHITE)
    for (let k = 1; k < n; k++) line(offset(c, -w / 2 + k * LANE_W), 0.14, WHITE, DASH)
  }

  /* 노면 색깔 유도선 (분홍 · 초록 …) */
  if (lineColor) {
    const laneX = exitLike ? s * (mainW / 2 + goW / 2) : s * (mainW / 2 - goW / 2)
    const before = offset(
      approach.filter((p) => p[1] >= (exitLike ? TAPER_FROM + 30 : -90)),
      laneX,
    )
    const g = cut(goC, 0, 200)
    const path = [...before, ...g]
    ctx.globalAlpha = 0.95
    line(path, 0.35, lineColor)
    ctx.globalAlpha = 1
  }

  /* 가드레일 (높이 0.8m) — 바깥 가장자리 */
  const rail = (pts: XY[]) => {
    line(pts, 0.12, 'rgba(190,200,212,0.55)', undefined, 0.8)
    pts.forEach((p, i) => {
      if (i % 2) return
      const a = proj(p[0], p[1], 0)
      const b = proj(p[0], p[1], 0.8)
      if (!a || !b || a[2] > 90) return
      ctx.strokeStyle = 'rgba(160,170,182,0.5)'
      ctx.lineWidth = Math.max(0.5, Math.min(2, (f * 0.1) / a[2]))
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
    })
  }
  rail(offset(approach, -s * (mainW / 2 + 2)))
  rail(offset(otherC, -s * (otherW / 2 + 2)))
  rail(offset(goC, s * (goW / 2 + 2)))

  /* 먼 곳 안개 */
  const fog = ctx.createLinearGradient(0, horizon, 0, horizon + H * 0.22)
  fog.addColorStop(0, 'rgba(75,111,155,0.55)')
  fog.addColorStop(1, 'rgba(75,111,155,0)')
  ctx.fillStyle = fog
  ctx.fillRect(0, horizon, W, H * 0.22)

  /* 갈 길 화살표 — 상용 내비처럼: 매끈한 곡선 · 굵기는 조금만 줄고 · 큰 화살촉 · 흰 테두리 · 아래 두께(입체) */
  {
    // 출구 · 분기점: 열리는 감속차로 가운데(노면 유도선 위)를 따라가요. 갈림길: 갈 쪽 차로 가운데
    const startY = -40
    const laneAt = (y: number) => (exitLike ? s * (mainW / 2 + (goW * Math.max(0.35, taper(y))) / 2) : s * (mainW / 2 - goW / 2))
    const lead = approach.filter((p) => p[1] >= startY && p[1] < 0).map((p) => [p[0] + laneAt(p[1]), p[1]] as XY)
    const world = [...lead, ...cut(goC, 4, 60)]
    const raw = world.map((p) => proj(p[0], p[1], 0.3)).filter(Boolean).map((p) => [p![0], p![1]] as [number, number])
    const pts = smooth(resample(raw, 3), 6)
    if (pts.length >= 8) {
      // 길이 · 굵기 (가까운 쪽 24px → 먼 쪽 13px, 고르게 줄어요)
      const cum = [0]
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
      const total = cum[cum.length - 1]
      const scale = Math.min(1, W / 360)
      const wNear = 24 * scale
      const wFar = 13 * scale
      const width = (i: number) => wNear + (wFar - wNear) * (cum[i] / total)
      // 화살촉: 끝에서 HL 만큼 뒤가 촉 밑동
      const HL = Math.min(total * 0.35, Math.max(22, wFar * 2.1))
      let bi = pts.length - 1
      while (bi > 1 && total - cum[bi] < HL) bi--
      const base = pts[bi]
      const end = pts[pts.length - 1]
      const L = Math.hypot(end[0] - base[0], end[1] - base[1]) || 1
      const ux = (end[0] - base[0]) / L
      const uy = (end[1] - base[1]) / L
      const tip: [number, number] = [base[0] + ux * HL, base[1] + uy * HL]
      const HW = Math.max(wFar * 1.25, 15 * scale)
      const left: [number, number][] = []
      const right: [number, number][] = []
      for (let i = 0; i <= bi; i++) {
        const a = pts[Math.max(0, i - 2)]
        const b = pts[Math.min(bi, i + 2)]
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        const nx = -(b[1] - a[1]) / l
        const ny = (b[0] - a[0]) / l
        const w = width(i) / 2
        left.push([pts[i][0] + nx * w, pts[i][1] + ny * w])
        right.push([pts[i][0] - nx * w, pts[i][1] - ny * w])
      }
      const outline: [number, number][] = [
        ...left,
        [base[0] - uy * HW, base[1] + ux * HW],
        tip,
        [base[0] + uy * HW, base[1] - ux * HW],
        ...right.slice().reverse(),
      ]
      const trace = (dx: number, dy: number) => {
        ctx.beginPath()
        outline.forEach((p, i) => (i ? ctx.lineTo(p[0] + dx, p[1] + dy) : ctx.moveTo(p[0] + dx, p[1] + dy)))
        ctx.closePath()
      }
      ctx.lineJoin = 'round'
      // 바닥 그림자
      ctx.save()
      ctx.shadowColor = 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = 10
      ctx.shadowOffsetY = 6
      trace(0, 5)
      ctx.fillStyle = 'rgba(0,0,0,0.25)'
      ctx.fill()
      ctx.restore()
      // 두께 (아래로 4px, 어두운 연두)
      trace(0, 4)
      ctx.fillStyle = '#6f8f1c'
      ctx.fill()
      // 윗면: 연두 그라데이션 + 흰 테두리
      trace(0, 0)
      const grad = ctx.createLinearGradient(0, pts[0][1], 0, tip[1])
      grad.addColorStop(0, '#b6e43a')
      grad.addColorStop(1, '#dcff72')
      ctx.fillStyle = grad
      ctx.fill()
      ctx.lineWidth = 2.2
      ctx.strokeStyle = 'rgba(255,255,255,0.95)'
      ctx.stroke()
    }
  }

  /* 표지판 (도로공사 안내 표지 모양: 초록 판 · 흰 글자) */
  const board = (x: number, title: string, sub: string | null, arrow: 'up' | 'right' | 'left', on: boolean) => {
    const maxW = W * 0.44
    let tSize = Math.round(W * 0.046)
    const sSize = Math.round(W * 0.032)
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
    const bh = subText ? tSize + sSize + 16 : tSize + 14
    const bx = x === 1 ? W - bw - 10 - 14 : x === -1 ? 10 : (W - bw) / 2
    const by = 10
    ctx.globalAlpha = on ? 1 : 0.72
    ctx.fillStyle = '#0f6b3a'
    roundRect(ctx, bx, by, bw, bh, 5)
    ctx.fill()
    ctx.lineWidth = on ? 2 : 1.2
    ctx.strokeStyle = on ? ARROW : 'rgba(255,255,255,0.85)'
    ctx.stroke()
    ctx.fillStyle = '#fff'
    ctx.textBaseline = 'top'
    ctx.font = `800 ${tSize}px ${font}`
    ctx.fillText(title, bx + 30, by + 7)
    if (subText) {
      ctx.font = `600 ${sSize}px ${font}`
      ctx.fillStyle = 'rgba(255,255,255,0.88)'
      ctx.fillText(subText, bx + 30, by + 9 + tSize)
    }
    // 화살표 그림
    const ax = bx + 15
    const ay = by + bh / 2
    ctx.save()
    ctx.translate(ax, ay)
    ctx.rotate(arrow === 'up' ? 0 : arrow === 'right' ? Math.PI / 4 : -Math.PI / 4)
    ctx.fillStyle = on ? ARROW : '#fff'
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
  board(s, sc.label, sc.sign, s > 0 ? 'right' : 'left', true)
  if (sc.otherSign) board(-s, sc.otherSign, sc.kind === 'exit' || sc.kind === 'jc' ? '본선' : null, 'up', false)

  /* 아래쪽 살짝 어둡게 (글자 · 막대가 잘 보이게) */
  const shade = ctx.createLinearGradient(0, H * 0.75, 0, H)
  shade.addColorStop(0, 'rgba(0,0,0,0)')
  shade.addColorStop(1, 'rgba(0,0,0,0.35)')
  ctx.fillStyle = shade
  ctx.fillRect(0, H * 0.75, W, H * 0.25)
}

/** 화면 위 선을 step(px) 간격으로 다시 찍기 */
function resample(pts: [number, number][], step: number): [number, number][] {
  if (pts.length < 2) return pts
  const out: [number, number][] = [pts[0]]
  let carry = 0
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]
    const [bx, by] = pts[i]
    const L = Math.hypot(bx - ax, by - ay)
    let t = step - carry
    while (t <= L) {
      out.push([ax + ((bx - ax) * t) / L, ay + ((by - ay) * t) / L])
      t += step
    }
    carry = L - (t - step)
  }
  out.push(pts[pts.length - 1])
  return out
}

/** 꺾인 점을 부드럽게 (양 끝은 그대로) */
function smooth(pts: [number, number][], passes: number): [number, number][] {
  let cur = pts
  for (let k = 0; k < passes; k++) {
    cur = cur.map((p, i) =>
      i === 0 || i === cur.length - 1 ? p : [(cur[i - 1][0] + 2 * p[0] + cur[i + 1][0]) / 4, (cur[i - 1][1] + 2 * p[1] + cur[i + 1][1]) / 4],
    )
  }
  return cur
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
