// 경로선 위 장식을 지도 위 투명 캔버스에 직접 그려요 (지도 선(Polyline)으로는 못 하는 것들)
//   1) 코칭 구간 물결: 테마색 구간 위로 조금 더 밝은 띠가 흘러가요 (lib/coachWave 계산)
//   2) 진행 방향 화살표: 경로선 위에 흰 '^' 를 화면에서 일정 간격(약 70px)으로 — 티맵처럼 어느 쪽으로 가는지 보여요
//   project(좌표) → 화면 위치: 지도가 움직이거나 돌거나 눕혀져도 매 프레임 새로 계산해서 경로선에 딱 붙어 있어요.
import { useEffect, useRef, type CSSProperties } from 'react'
import { darken, lighten, slicePath, waveBands, waveSection } from '../../lib/coachWave'
import { cumulative, type LngLat } from '../../lib/geo'

type Pt = { x: number; y: number }

/** 방향 화살표 후보를 경로를 따라 이 간격(m)마다 고정해 두고, 화면에서 대략 이만큼(px) 간격이 되도록 2^k 개마다 하나씩 그려요 */
const ARROW_STEP_M = 20
const ARROW_GAP_PX = 70
/** 카메라·출발/도착·코칭 표시물 중심에서 이 반경(px) 안쪽에는 화살표를 그리지 않아요 */
const ARROW_AVOID_PX = 26

export function CoachWaveCanvas({
  sections,
  routePath,
  project,
  color,
  corners,
  traveledM,
  carAt,
  avoidPoints,
  style,
}: {
  sections: LngLat[][] | null | undefined
  /** 진행 방향 화살표를 그릴 경로 전체 (없으면 화살표 없음) */
  routePath?: LngLat[] | null
  /** 좌표 → 이 캔버스 안 화면 위치 (못 구하면 null) */
  project: (p: LngLat) => Pt | null
  /** 경로선 색 (#rrggbb) */
  color: string
  /** 지도가 경로선 꺾이는 곳을 둥글게만 그릴 때(티맵): 꺾이는 곳 바깥을 각지게 메워 줘요 */
  corners?: { casing: string; casingW: number; line: string; lineW: number; segColors?: string[] } | null
  /** 지나온 거리(m): 경로선 앞부분을 회색으로 덮어요 (티맵처럼) */
  traveledM?: number | null
  /** 화면에 고정된 내 차 자리 (캔버스 안 비율, 따라가기 중일 때) — 회색을 매 프레임 이 자리에서 딱 끊어요 */
  carAt?: { fx: number; fy: number } | null
  /** 카메라·출발/도착 등 지도 위 아이콘 좌표 — 이 근처에서는 진행 방향 화살표를 건너뛰어요 */
  avoidPoints?: LngLat[] | null
  style?: CSSProperties
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const projectRef = useRef(project)
  const levelRef = useRef(0)
  const traveledRef = useRef(traveledM ?? 0)
  traveledRef.current = traveledM ?? 0
  const carAtRef = useRef(carAt)
  carAtRef.current = carAt // 화살표 간격 단계 (2^level 개마다 하나)
  const avoidRef = useRef<LngLat[]>(avoidPoints ?? [])
  avoidRef.current = avoidPoints ?? []
  projectRef.current = project
  const key = (sections ?? []).map((p) => `${p[0]?.join(',')}>${p[p.length - 1]?.join(',')}`).join('|')
  const routeKey = routePath && routePath.length > 1 ? `${routePath.length}:${routePath[0].join(',')}:${routePath[routePath.length - 1].join(',')}` : ''

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const secs = (sections ?? []).filter((p) => p.length >= 2).map(waveSection).filter((s) => s.length > 5)
    // 방향 화살표 후보: 경로를 따라 ARROW_STEP_M 마다 (좌표 + 바로 앞 좌표로 방향)
    const marks: [LngLat, LngLat][] = []
    const markAt: number[] = []
    const routeCum = routePath && routePath.length > 1 ? cumulative(routePath) : []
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
    // 꺾이는 곳 후보: 경로에서 방향이 8° 넘게 바뀌는 점 (앞뒤 점과 함께)
    const bends: [LngLat, LngLat, LngLat, number][] = []
    if (corners && routePath && routePath.length > 2) {
      const k = Math.cos((routePath[0][1] * Math.PI) / 180)
      for (let i = 1; i < routePath.length - 1; i++) {
        const [a, b, c] = [routePath[i - 1], routePath[i], routePath[i + 1]]
        const h1 = Math.atan2(b[1] - a[1], (b[0] - a[0]) * k)
        const h2 = Math.atan2(c[1] - b[1], (c[0] - b[0]) * k)
        const turn = Math.abs(((h2 - h1 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)
        if (turn > (8 * Math.PI) / 180) bends.push([a, b, c, i])
      }
    }
    const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (!secs.length && !marks.length && !bends.length && !(routePath && routePath.length > 1)) {
      clear()
      return
    }
    const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
    const sectionColor = color // 구간은 테마색 그대로 (경로선과 같은 색), 그 위로 조금 더 밝은 테마색이 흘러가요
    const glow = lighten(color, 0.42)
    const head = lighten(color, 0.22)
    const line = (pts: Pt[]) => {
      ctx.beginPath()
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.stroke()
    }
    const toScreen = (pts: LngLat[]) => {
      const out: Pt[] = []
      for (const p of pts) {
        const s = projectRef.current(p)
        if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y)) return null
        out.push(s)
      }
      return out
    }
    let raf = 0
    const draw = (now: number) => {
      let travNow = traveledRef.current
      raf = requestAnimationFrame(draw)
      const dpr = Math.min(3, window.devicePixelRatio || 1)
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.lineWidth = 8 // 지도 경로선(안쪽 선)과 같은 굵기로 그 위에 덮어요
      ctx.lineCap = 'round'
      ctx.lineJoin = 'miter' // 꺾이는 곳은 둥글지 않고 각지게
      ctx.miterLimit = 3
      // 0) 경로선 꺾이는 곳 바깥 모서리를 각지게 메워요 (테두리 색 → 안쪽 선 색 순서)
      if (corners && bends.length) {
        for (const [pa, pb, pc, bi] of bends) {
          const B = projectRef.current(pb)
          if (!B || B.x < -40 || B.y < -40 || B.x > w + 40 || B.y > h + 40) continue
          const A = projectRef.current(pa)
          const C = projectRef.current(pc)
          if (!A || !C) continue
          const l1 = Math.hypot(B.x - A.x, B.y - A.y)
          const l2 = Math.hypot(C.x - B.x, C.y - B.y)
          if (l1 < 0.5 || l2 < 0.5) continue
          const d1 = { x: (B.x - A.x) / l1, y: (B.y - A.y) / l1 }
          const d2 = { x: (C.x - B.x) / l2, y: (C.y - B.y) / l2 }
          const cross = d1.x * d2.y - d1.y * d2.x
          const cos = d1.x * d2.x + d1.y * d2.y
          const theta = Math.acos(Math.max(-1, Math.min(1, cos))) // 꺾인 각도
          if (theta < 0.1 || theta > 2.1) continue // 거의 직진이거나 유턴처럼 너무 급하면 그대로
          const side = cross > 0 ? -1 : 1 // 바깥쪽
          const n1 = { x: -d1.y * side, y: d1.x * side }
          const n2 = { x: -d2.y * side, y: d2.x * side }
          const mx = n1.x + n2.x
          const my = n1.y + n2.y
          const ml = Math.hypot(mx, my) || 1
          const miter = 1 / Math.cos(theta / 2)
          const wedge = (half: number, fill: string) => {
            ctx.fillStyle = fill
            ctx.beginPath()
            ctx.moveTo(B.x, B.y)
            ctx.lineTo(B.x + n1.x * half, B.y + n1.y * half)
            ctx.lineTo(B.x + (mx / ml) * half * miter, B.y + (my / ml) * half * miter)
            ctx.lineTo(B.x + n2.x * half, B.y + n2.y * half)
            ctx.closePath()
            ctx.fill()
          }
          // 정체 색으로 칠한 구간이면 그 구간 색으로 (꺾이는 점 앞 구간)
          const segC = corners.segColors?.[bi - 1]
          wedge(corners.casingW / 2, segC ? darken(segC, 0.38) : corners.casing)
          wedge(corners.lineW / 2, segC ?? corners.line)
        }
      }
      // 0-1) 지나온 길: 회색 (테두리 + 안쪽 선)
      //   위치는 1초에 한 번쯤 들어오고 지도는 그 사이 부드럽게 따라가서, 받은 위치로 자르면 내 차보다 조금 앞에서 뚝뚝 바뀌었어요.
      //   따라가기 중에는 매 프레임 화면의 내 차 자리에서 가장 가까운 경로 지점을 찾아 거기서 끊어요
      let tm = traveledRef.current
      const car = carAtRef.current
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
      ctx.lineWidth = 8
      for (const s of secs) {
        const pts = toScreen(s.path)
        if (!pts) continue
        // 1) 구간 전체: 테마색 (움직임 줄이기를 켠 기기는 흐르는 띠 대신 구간만 조금 밝게)
        ctx.strokeStyle = reduce ? lighten(color, 0.2) : sectionColor
        line(pts)
        if (reduce) continue
        // 2) 조금 더 밝은 테마색 띠: 꼬리는 테마색에 스며들고 머리 쪽으로 밝아지다 맨 앞은 살짝 부드럽게
        for (const band of waveBands(s.length, now)) {
          if (!band) continue
          const bp = toScreen(slicePath(s.path, s.cum, band[0], band[1]))
          if (!bp || bp.length < 2) continue
          const a = bp[0]
          const b = bp[bp.length - 1]
          const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y)
          g.addColorStop(0, sectionColor)
          g.addColorStop(0.8, glow)
          g.addColorStop(1, head)
          ctx.strokeStyle = g
          line(bp)
        }
      }
      // 지나온 길 회색은 코칭 물결보다 위에 (물결 구간 안을 지나가도 내 차 뒤는 회색)
      ctx.lineCap = 'butt'
      if (routePath && routeCum.length && travNow > 5) {
        const done = slicePath(routePath, routeCum, 0, travNow)
        const sp: Pt[] = []
        for (const p of done) {
          const q = projectRef.current(p)
          if (q && Number.isFinite(q.x) && Number.isFinite(q.y)) sp.push(q)
        }
        if (sp.length >= 2) {
          ctx.lineWidth = 12
          ctx.strokeStyle = '#6E767E'
          line(sp)
          ctx.lineWidth = 8
          ctx.strokeStyle = '#A7AEB5'
          line(sp)
        }
      }
      ctx.lineCap = 'round'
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
  }, [key, routeKey, color, corners?.casing, corners?.line])

  return <canvas ref={ref} className="map__wave" style={style} aria-hidden="true" />
}
