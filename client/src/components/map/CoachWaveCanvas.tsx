// 경로선 · 외곽선 · 장식을 지도 위 투명 캔버스에 한 번에 그려요
//   0) 주행 경로선(drawRoute): 바깥 외곽선(12px) + 정체 색 안쪽 선(8px)을 둥근 모서리(round)로 매끄럽게
//   1) 코칭 구간 물결: 테마색 구간 위로 조금 더 밝은 띠가 흘러가요 (lib/coachWave 계산)
//   2) 지나온 길 회색: 내 차 뒤쪽 경로를 회색(테두리 + 안쪽 선)으로
//   3) 진행 방향 화살표: 경로선 위에 흰 '^' 를 화면에서 일정 간격(약 70px)으로 — 티맵처럼 어느 쪽으로 가는지 보여요
//   project(좌표) → 화면 위치: 지도가 움직이거나 돌거나 눕혀져도 매 프레임 새로 계산해서 경로선에 딱 붙어 있어요.
import { useEffect, useRef, type CSSProperties } from 'react'
import { darken, lighten, slicePath, waveBands, waveSection } from '../../lib/coachWave'
import { cumulative, projectOnPath, type LngLat } from '../../lib/geo'

type Pt = { x: number; y: number }
export type HomogeneousPt = { u: number; v: number; w: number }

/** 방향 화살표 후보를 경로를 따라 이 간격(m)마다 고정해 두고, 화면에서 대략 이만큼(px) 간격이 되도록 2^k 개마다 하나씩 그려요 */
const ARROW_STEP_M = 20
const ARROW_GAP_PX = 70
/** 카메라·출발/도착·코칭 표시물 중심에서 이 반경(px) 안쪽에는 화살표를 그리지 않아요 */
const ARROW_AVOID_PX = 26
/** 3D 기울임 지평선 근처(카메라 뒤) 클리핑 하한 */
const W_MIN = 0.05
/** 화면 바깥 여유 클리핑 범위(px) — 12px 선 끝이 화면 경계에서 잘리지 않게 */
const CLIP_PAD = 80

/** 2D 선분을 화면 영역 [minX, maxX] × [minY, maxY] 으로 잘라요 (Liang-Barsky) */
function clipSegment2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): [Pt, Pt] | null {
  const dx = bx - ax
  const dy = by - ay
  let t0 = 0
  let t1 = 1
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }
  if (!clip(-dx, ax - minX) || !clip(dx, maxX - ax) || !clip(-dy, ay - minY) || !clip(dy, maxY - ay)) return null
  return [
    { x: ax + t0 * dx, y: ay + t0 * dy },
    { x: ax + t1 * dx, y: ay + t1 * dy },
  ]
}

/** 지리 좌표 폴리라인 → 3D 지평선 + 2D 화면 영역으로 정확히 자른 화면 서브폴리라인 목록 */
function projectPolyline(
  pts: LngLat[],
  vw: number,
  vh: number,
  project2D: (p: LngLat) => Pt | null,
  projectH?: ((p: LngLat) => HomogeneousPt | null) | null,
): Pt[][] {
  if (pts.length < 2) return []
  const minX = -CLIP_PAD
  const minY = -CLIP_PAD
  const maxX = vw + CLIP_PAD
  const maxY = vh + CLIP_PAD
  const out: Pt[][] = []
  let cur: Pt[] | null = null
  const pushSeg = (ax: number, ay: number, bx: number, by: number) => {
    const clipped = clipSegment2D(ax, ay, bx, by, minX, minY, maxX, maxY)
    if (!clipped) {
      cur = null
      return
    }
    const [p0, p1] = clipped
    if (cur) {
      const last = cur[cur.length - 1]
      if (Math.abs(last.x - p0.x) < 0.75 && Math.abs(last.y - p0.y) < 0.75) {
        if (Math.hypot(p1.x - last.x, p1.y - last.y) >= 0.25) cur.push(p1)
        return
      }
    }
    if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 0.25) return
    cur = [p0, p1]
    out.push(cur)
  }

  if (projectH) {
    let prev = projectH(pts[0])
    for (let i = 1; i < pts.length; i++) {
      const next = projectH(pts[i])
      if (prev && next) {
        let u1 = prev.u
        let v1 = prev.v
        let w1 = prev.w
        let u2 = next.u
        let v2 = next.v
        let w2 = next.w
        if (w1 >= W_MIN || w2 >= W_MIN) {
          if (w1 < W_MIN) {
            const t = (W_MIN - w1) / (w2 - w1)
            u1 += t * (u2 - u1)
            v1 += t * (v2 - v1)
            w1 = W_MIN
          } else if (w2 < W_MIN) {
            const t = (W_MIN - w1) / (w2 - w1)
            u2 = u1 + t * (u2 - u1)
            v2 = v1 + t * (v2 - v1)
            w2 = W_MIN
          }
          const ax = u1 / w1
          const ay = v1 / w1
          const bx = u2 / w2
          const by = v2 / w2
          if (Number.isFinite(ax) && Number.isFinite(ay) && Number.isFinite(bx) && Number.isFinite(by)) {
            pushSeg(ax, ay, bx, by)
          } else {
            cur = null
          }
        } else {
          cur = null
        }
      } else {
        cur = null
      }
      prev = next
    }
    return out
  }

  let prev = project2D(pts[0])
  for (let i = 1; i < pts.length; i++) {
    const next = project2D(pts[i])
    if (prev && next && Number.isFinite(prev.x) && Number.isFinite(prev.y) && Number.isFinite(next.x) && Number.isFinite(next.y)) {
      pushSeg(prev.x, prev.y, next.x, next.y)
    } else {
      cur = null
    }
    prev = next
  }
  return out
}

/** 같은 색으로 이어지는 구간 묶음 */
function buildColorRuns(pts: LngLat[], segColors: string[] | null | undefined, startSegIdx: number, baseColor: string) {
  if (pts.length < 2) return [] as { pts: LngLat[]; color: string }[]
  if (!segColors?.length) return [{ pts, color: baseColor }]
  const runs: { pts: LngLat[]; color: string }[] = []
  let runStart = 0
  let curColor = segColors[startSegIdx] ?? baseColor
  for (let i = 1; i < pts.length - 1; i++) {
    const c = segColors[startSegIdx + i] ?? baseColor
    if (c !== curColor) {
      runs.push({ pts: pts.slice(runStart, i + 1), color: curColor })
      runStart = i
      curColor = c
    }
  }
  runs.push({ pts: pts.slice(runStart), color: curColor })
  return runs
}

/** 경로를 지나온 구간(0..atM)과 남은 구간(atM..끝)으로 나눠요 */
function splitRouteAt(path: LngLat[], cum: number[], segColors: string[] | null | undefined, atM: number, baseColor: string) {
  const n = path.length
  const total = cum[n - 1] ?? 0
  const m = Math.max(0, Math.min(total, atM))
  if (m <= 5) {
    return {
      traveled: [] as LngLat[],
      remaining: path,
      remRuns: buildColorRuns(path, segColors, 0, baseColor),
    }
  }
  if (m >= total - 0.5) {
    return {
      traveled: path,
      remaining: [] as LngLat[],
      remRuns: [] as { pts: LngLat[]; color: string }[],
    }
  }
  let k = 0
  while (k + 1 < n - 1 && cum[k + 1] < m) k++
  const segLen = cum[k + 1] - cum[k]
  const t = segLen > 0 ? Math.max(0, Math.min(1, (m - cum[k]) / segLen)) : 0
  const cut: LngLat = [
    path[k][0] + (path[k + 1][0] - path[k][0]) * t,
    path[k][1] + (path[k + 1][1] - path[k][1]) * t,
  ]
  const traveled = path.slice(0, k + 1)
  traveled.push(cut)
  const remaining = [cut, ...path.slice(k + 1)]
  const remRuns = buildColorRuns(remaining, segColors, k, baseColor)
  return { traveled, remaining, remRuns }
}

export function CoachWaveCanvas({
  sections,
  routePath,
  drawRoute = false,
  segColors,
  casingColor,
  project,
  projectH,
  color,
  traveledM,
  carAt,
  carPos,
  avoidPoints,
  style,
}: {
  sections: LngLat[][] | null | undefined
  /** 진행 방향 화살표·주행선을 그릴 경로 전체 (없으면 화살표 없음) */
  routePath?: LngLat[] | null
  /** true 면 바깥 외곽선(12px)과 정체 색 안쪽 선(8px)까지 이 캔버스에서 한 번에 그려요 (티맵 주행선 외곽선 깨짐 방지) */
  drawRoute?: boolean
  /** 경로 구간별 정체 색 (path 점 i → i+1) */
  segColors?: string[] | null
  /** 경로 바깥 외곽선 색 (없으면 color 를 어둡게) */
  casingColor?: string
  /** 좌표 → 이 캔버스 안 화면 위치 (못 구하면 null) */
  project: (p: LngLat) => Pt | null
  /** 좌표 → 3D 호모그래피 동차좌표 (있으면 45° 기울인 지평선 경계도 끊김 없이 잘라요) */
  projectH?: ((p: LngLat) => HomogeneousPt | null) | null
  /** 경로선 색 (#rrggbb) */
  color: string
  /** 지나온 거리(m): 경로선 앞부분을 회색으로 덮어요 (티맵처럼) */
  traveledM?: number | null
  /** 화면에 고정된 내 차 자리 (캔버스 안 비율, 따라가기 중일 때) — 회색을 매 프레임 이 자리에서 딱 끊어요 */
  carAt?: { fx: number; fy: number } | null
  /** 따라가기 중 내 차 실제 위치 (프레임마다) — 있으면 carAt 대신 이 위치를 화면에 옮겨서 써요 */
  carPos?: (() => LngLat | null) | null
  /** 카메라·출발/도착 등 지도 위 아이콘 좌표 — 이 근처에서는 진행 방향 화살표를 건너뛰어요 */
  avoidPoints?: LngLat[] | null
  style?: CSSProperties
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const projectRef = useRef(project)
  projectRef.current = project
  const projectHRef = useRef(projectH)
  projectHRef.current = projectH
  const segColorsRef = useRef(segColors)
  segColorsRef.current = segColors
  const casingColorRef = useRef(casingColor)
  casingColorRef.current = casingColor
  const levelRef = useRef(0)
  const traveledRef = useRef(traveledM ?? 0)
  traveledRef.current = traveledM ?? 0
  const carAtRef = useRef(carAt)
  carAtRef.current = carAt
  const carPosRef = useRef(carPos)
  carPosRef.current = carPos // 화살표 간격 단계 (2^level 개마다 하나)
  const avoidRef = useRef<LngLat[]>(avoidPoints ?? [])
  avoidRef.current = avoidPoints ?? []
  const key = (sections ?? []).map((p) => `${p[0]?.join(',')}>${p[p.length - 1]?.join(',')}`).join('|')
  const routeKey = routePath && routePath.length > 1 ? `${routePath.length}:${routePath[0].join(',')}:${routePath[routePath.length - 1].join(',')}` : ''

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const routeCum = routePath && routePath.length > 1 ? cumulative(routePath) : []
    const secs = (sections ?? [])
      .filter((p) => p.length >= 2)
      .map(waveSection)
      .filter((s) => s.length > 5)
      .map((s) => {
        const startAlong = routePath && routeCum.length > 1 ? (projectOnPath(routePath, routeCum, s.path[0])?.alongM ?? 0) : 0
        return { ...s, startAlong, endAlong: startAlong + s.length }
      })
    // 방향 화살표 후보: 경로를 따라 ARROW_STEP_M 마다 (좌표 + 바로 앞 좌표로 방향)
    const marks: [LngLat, LngLat][] = []
    const markAt: number[] = []
    if (routePath && routePath.length > 1) {
      const cum = routeCum
      const total = cum[cum.length - 1]
      for (let m = ARROW_STEP_M; m < total - 5; m += ARROW_STEP_M) {
        const seg = slicePath(routePath, cum, m, m + 3)
        if (seg.length >= 2) {
          marks.push([seg[0], seg[seg.length - 1]])
          markAt.push(m)
        }
      }
    }
    const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (!secs.length && !marks.length && !(routePath && routePath.length > 1)) {
      clear()
      return
    }
    const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
    const sectionColor = color // 구간은 테마색 그대로 (경로선과 같은 색), 그 위로 조금 더 밝은 테마색이 흘러가요
    const glow = lighten(color, 0.42)
    const head = lighten(color, 0.22)
    const strokeSubpaths = (subpaths: Pt[][]) => {
      if (!subpaths.length) return
      ctx.beginPath()
      for (const pts of subpaths) {
        if (pts.length < 2) continue
        ctx.moveTo(pts[0].x, pts[0].y)
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
      }
      ctx.stroke()
    }
    const drawCapDot = (p: LngLat, r: number, fill: string, vw: number, vh: number) => {
      const s = projectRef.current(p)
      if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y) || s.x < -20 || s.y < -20 || s.x > vw + 20 || s.y > vh + 20) return
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    let raf = 0
    const draw = (now: number) => {
      let travNow = traveledRef.current
      raf = requestAnimationFrame(draw)
      const dpr = Math.min(3, window.devicePixelRatio || 1)
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (w <= 0 || h <= 0) return
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round' // 경로선 외곽선·안쪽 선·코칭 물결 모두 둥근 모서리로 깨짐 없이 통일

      // 0) 지나온 거리 계산 — 따라가기 중에는 매 프레임 화면의 내 차 자리에서 가장 가까운 경로 지점을 찾아 거기서 끊어요
      let tm = traveledRef.current
      const carLL = carPosRef.current?.() ?? null
      const carScr = carLL ? projectRef.current(carLL) : null
      const car = carScr ? { fx: carScr.x / w, fy: carScr.y / h } : carAtRef.current
      if (car && routePath && routeCum.length > 1 && tm > 0) {
        const cx = car.fx * w
        const cy = car.fy * h
        let lo = 0
        // 지도(카메라)가 받은 위치보다 늦게 따라와서 화면의 내 차는 받은 위치보다 뒤에 있어요 — 뒤쪽을 넓게 찾아요
        while (lo + 1 < routeCum.length && routeCum[lo + 1] < tm - 1500) lo++
        let best = Infinity
        let bestAlong = tm
        let prev = projectRef.current(routePath[lo])
        for (let i = lo; i + 1 < routePath.length && routeCum[i] < tm + 30; i++) {
          const next = projectRef.current(routePath[i + 1])
          if (prev && next) {
            const dx = next.x - prev.x
            const dy = next.y - prev.y
            const L = dx * dx + dy * dy
            const t = L ? Math.max(0, Math.min(1, ((cx - prev.x) * dx + (cy - prev.y) * dy) / L)) : 0
            const d = Math.hypot(prev.x + t * dx - cx, prev.y + t * dy - cy)
            if (d < best) {
              best = d
              bestAlong = routeCum[i] + t * (routeCum[i + 1] - routeCum[i])
            }
          }
          prev = next
        }
        // 화면의 내 차 자리에서 찾은 곳으로 자르고, 못 찾으면(지도가 아직 덜 따라옴) 회색을 그리지 않아요 — 앞질러 가지 않게
        tm = best < 60 ? Math.min(bestAlong, tm) : 0
      }
      // 내 차 그림 바로 뒤에서 끝나게: 화면에서 약 14px(차 그림 반쯤)만큼 뒤로 물려요
      if (routePath && routeCum.length > 1 && tm > 5) {
        const at = (m: number) => {
          const seg = slicePath(routePath, routeCum, Math.max(0, m - 0.5), m)
          return seg.length ? projectRef.current(seg[seg.length - 1]) : null
        }
        const a = at(tm)
        const b = at(Math.max(0, tm - 20))
        if (a && b) {
          const px = Math.hypot(a.x - b.x, a.y - b.y)
          if (px > 0.5) tm = Math.max(0, tm - (14 * 20) / px)
        }
      }
      travNow = tm

      const proj = (pts: LngLat[]) => projectPolyline(pts, w, h, projectRef.current, projectHRef.current)

      // 1) 주행 경로선 전체를 이 캔버스에서 그릴 때(티맵): 외곽선(12px) → 안쪽 선(8px)을 한 번에 그려 외곽선 깨짐/어긋남 원천 차단
      if (drawRoute && routePath && routeCum.length > 1) {
        const { traveled, remaining, remRuns } = splitRouteAt(routePath, routeCum, segColorsRef.current, travNow, color)
        const casing = casingColorRef.current ?? darken(color, 0.38)
        const travSubs = traveled.length >= 2 ? proj(traveled) : []
        const remSubs = remaining.length >= 2 ? proj(remaining) : []

        // 1-a) 지나온 길 회색 (외곽선 + 안쪽 선) — U턴/고리에서 다가올 경로보다 아래에 깔리도록 먼저 그려요
        //      round 끝을 두어 내 차 뒤 꺾임 지점에서도 외곽선 모서리가 파이지 않게 해요
        if (travSubs.length) {
          ctx.lineCap = 'round'
          ctx.lineWidth = 12
          ctx.strokeStyle = '#6E767E'
          strokeSubpaths(travSubs)
          ctx.lineWidth = 8
          ctx.strokeStyle = '#A7AEB5'
          strokeSubpaths(travSubs)
        }

        // 1-b) 남은 경로 바깥 외곽선 (경로 전체를 연속 한 줄로 — 정체 색 경계나 꺾임에서도 외곽선이 깨지지 않아요)
        if (remSubs.length) {
          ctx.lineCap = travSubs.length ? 'butt' : 'round'
          ctx.lineWidth = 12
          ctx.strokeStyle = casing
          strokeSubpaths(remSubs)
          if (travSubs.length) drawCapDot(routePath[routePath.length - 1], 6, casing, w, h)
        }

        // 1-c) 남은 경로 안쪽 선 (구간별 정체 색, 둥근 연결로 색 경계 이음새 없이)
        ctx.lineCap = 'round'
        ctx.lineWidth = 8
        for (const run of remRuns) {
          const subs = proj(run.pts)
          if (!subs.length) continue
          ctx.strokeStyle = run.color
          strokeSubpaths(subs)
        }
      }

      // 2) 코칭 구간 물결 (지나온 뒤쪽은 제외하고 남은 구간만)
      ctx.lineCap = 'round'
      ctx.lineWidth = 8
      for (const s of secs) {
        if (drawRoute && travNow > 5 && s.endAlong <= travNow) continue
        const clipStart = drawRoute && travNow > 5 ? Math.max(0, travNow - s.startAlong) : 0
        const visPath = clipStart > 0 ? slicePath(s.path, s.cum, clipStart, s.length) : s.path
        const subs = proj(visPath)
        if (!subs.length) continue
        // 구간 전체: 테마색 (움직임 줄이기를 켠 기기는 흐르는 띠 대신 구간만 조금 밝게)
        ctx.strokeStyle = reduce ? lighten(color, 0.2) : sectionColor
        strokeSubpaths(subs)
        if (reduce) continue
        // 조금 더 밝은 테마색 띠: 꼬리는 테마색에 스며들고 머리 쪽으로 밝아지다 맨 앞은 살짝 부드럽게
        for (const band of waveBands(s.length, now)) {
          if (!band) continue
          const b0 = Math.max(band[0], clipStart)
          if (b0 >= band[1] - 0.5) continue
          const bSubs = proj(slicePath(s.path, s.cum, b0, band[1]))
          for (const bp of bSubs) {
            if (bp.length < 2) continue
            const a = bp[0]
            const b = bp[bp.length - 1]
            const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y)
            g.addColorStop(0, sectionColor)
            g.addColorStop(0.8, glow)
            g.addColorStop(1, head)
            ctx.strokeStyle = g
            strokeSubpaths([bp])
          }
        }
      }

      // 카카오 폴백 지도(!drawRoute)는 지도 SVG 경로선 위에 지나온 회색 길을 덮어 그려요
      if (!drawRoute && routePath && routeCum.length && travNow > 5) {
        const done = slicePath(routePath, routeCum, 0, travNow)
        const sp = proj(done)
        if (sp.length) {
          ctx.lineCap = 'butt'
          ctx.lineWidth = 12
          ctx.strokeStyle = '#6E767E'
          strokeSubpaths(sp)
          ctx.lineWidth = 8
          ctx.strokeStyle = '#A7AEB5'
          strokeSubpaths(sp)
          ctx.lineCap = 'round'
        }
      }

      // 3) 진행 방향 화살표 (흰 '^'): 경로 위 고정 지점(20m 간격 후보)에만 그려요.
      //    확대·축소해도 화살표가 경로를 따라 미끄러지지 않고 그 자리에 붙어 있어요 — 간격만 2배씩 촘촘/듬성해지고,
      //    크기는 경로선 굵기에 맞춘 고정 크기라 바뀌지 않아요.
      if (marks.length) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)'
        const scr = marks.map(([p]) => projectRef.current(p))
        // 화면 전체에 한 가지 간격(2^level 개마다)만 써요. 화살표마다 따로 정하면 지도를 움직일 때
        // 화면 위아래(눕힌 지도)로 오가면서 나타났다 사라졌다 움찔거려요.
        // 화면 안 후보끼리 간격의 중간값으로 정하고, 경계에서 왔다 갔다 하지 않게 여유(히스테리시스)를 둬요
        const gaps: number[] = []
        for (let i = 0; i + 1 < scr.length; i++) {
          const a = scr[i]
          const b = scr[i + 1]
          if (!a || !b || a.x < 0 || a.y < 0 || a.x > w || a.y > h) continue
          const d = Math.hypot(b.x - a.x, b.y - a.y)
          if (Number.isFinite(d) && d > 0) gaps.push(d)
        }
        if (gaps.length) {
          gaps.sort((x, y) => x - y)
          const mid = gaps[gaps.length >> 1]
          let L = levelRef.current
          while (L < 12 && mid * 2 ** L < ARROW_GAP_PX * 0.7) L++
          while (L > 0 && mid * 2 ** (L - 1) > ARROW_GAP_PX * 1.3) L--
          levelRef.current = L
        }
        const every = 2 ** levelRef.current
        // 카메라·출발/도착·내 차 아이콘 근처에서는 화살표를 건너뛰어요 (아이콘 위에 겹치지 않게)
        const avoidScr: Pt[] = []
        for (const p of avoidRef.current) {
          const s = projectRef.current(p)
          if (s && Number.isFinite(s.x) && Number.isFinite(s.y) && s.x >= -40 && s.y >= -40 && s.x <= w + 40 && s.y <= h + 40) {
            avoidScr.push(s)
          }
        }
        if (car) avoidScr.push({ x: car.fx * w, y: car.fy * h })
        const avoidSq = ARROW_AVOID_PX * ARROW_AVOID_PX
        for (let i = 0; i < marks.length; i++) {
          if ((i + 1) % every !== 0 || markAt[i] < travNow) continue
          const a = scr[i]
          if (!a || !Number.isFinite(a.x) || a.x < -20 || a.y < -20 || a.x > w + 20 || a.y > h + 20) continue
          let blocked = false
          for (let j = 0; j < avoidScr.length; j++) {
            const dx = a.x - avoidScr[j].x
            const dy = a.y - avoidScr[j].y
            if (dx * dx + dy * dy < avoidSq) {
              blocked = true
              break
            }
          }
          if (blocked) continue
          const b = projectRef.current(marks[i][1])
          if (!b) continue
          const ang = Math.atan2(b.y - a.y, b.x - a.x)
          if (!Number.isFinite(ang) || Math.hypot(b.x - a.x, b.y - a.y) < 0.01) continue
          ctx.save()
          ctx.translate(a.x, a.y)
          ctx.rotate(ang)
          // 진행 방향(+x)을 가리키는 납작한 화살촉 — 경로선(8px) 안에 쏙 들어가는 고정 크기
          ctx.beginPath()
          ctx.moveTo(4, 0)
          ctx.lineTo(-3, -3.6)
          ctx.lineTo(-1.5, 0)
          ctx.lineTo(-3, 3.6)
          ctx.closePath()
          ctx.fill()
          ctx.restore()
        }
      }
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      clear()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, routeKey, color, drawRoute])

  return <canvas ref={ref} className="map__wave" style={style} aria-hidden="true" />
}
