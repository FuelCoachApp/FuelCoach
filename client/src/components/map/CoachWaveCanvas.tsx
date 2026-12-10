// 코칭 구간 물결을 지도 위 투명 캔버스에 직접 그려요 (lib/coachWave 의 계산을 그대로 써요)
//   지도 선(Polyline)으로 그리면 한 가지 색밖에 못 칠하고, 띠를 움직이려면 선을 계속 지우고 새로 만들어야 해서
//   지도에 따라 아예 안 보이거나 버벅였어요. 캔버스는 진짜 그라데이션으로, 화면이 바뀔 때마다(초당 60번) 부드럽게 그려요.
//   project(좌표) → 화면 위치: 지도가 움직이거나 돌아도 매번 새로 계산해서 경로선에 딱 붙어 있어요.
import { useEffect, useRef, type CSSProperties } from 'react'
import { lighten, slicePath, waveBands, waveSection } from '../../lib/coachWave'
import type { LngLat } from '../../lib/geo'

type Pt = { x: number; y: number }

export function CoachWaveCanvas({
  sections,
  project,
  color,
  style,
}: {
  sections: LngLat[][] | null | undefined
  /** 좌표 → 이 캔버스 안 화면 위치 (못 구하면 null) */
  project: (p: LngLat) => Pt | null
  /** 경로선 색 (#rrggbb) */
  color: string
  style?: CSSProperties
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const projectRef = useRef(project)
  projectRef.current = project
  const key = (sections ?? []).map((p) => `${p[0]?.join(',')}>${p[p.length - 1]?.join(',')}`).join('|')

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const secs = (sections ?? []).filter((p) => p.length >= 2).map(waveSection).filter((s) => s.length > 5)
    const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (!secs.length) {
      clear()
      window.dispatchEvent(new CustomEvent('coachwave', { detail: { drawn: 0, total: 0 } }))
      return
    }
    // 안 보일 때 원인 찾기용: 개발자 도구 콘솔에 한 줄씩
    console.info(`[코칭 물결] 구간 ${secs.length}개 (${secs.map((x) => Math.round(x.length) + 'm').join(', ')})`)
    let warned = false
    let firstMiss = 0
    let lastReport = 0
    const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
    const sectionColor = lighten(color, 0.45)
    const glow = lighten(color, 0.97)
    const head = lighten(color, 0.75)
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
      raf = requestAnimationFrame(draw)
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.lineWidth = 7 // 지도 경로선(안쪽 선)과 같은 굵기로 그 위에 덮어요
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      let drawn = 0
      for (const s of secs) {
        const pts = toScreen(s.path)
        if (!pts) continue
        drawn++
        // 1) 구간 전체: 경로색보다 밝게
        ctx.strokeStyle = sectionColor
        line(pts)
        if (reduce) continue
        // 2) 밝은 띠: 꼬리는 구간 색에 스며들고 머리 쪽으로 가장 밝다가 맨 앞은 살짝 부드럽게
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
      // 모의 주행 화면에 '물결 그린 구간 / 전체'를 보여 주려고 알려요 (0.5초마다)
      if (now - lastReport > 500) {
        lastReport = now
        window.dispatchEvent(new CustomEvent('coachwave', { detail: { drawn, total: secs.length } }))
      }
      if (drawn) firstMiss = 0
      else if (!firstMiss) firstMiss = now
      else if (!warned && now - firstMiss > 1500) {
        warned = true
        console.warn('[코칭 물결] 지도에서 화면 위치를 못 받아서 그리지 못하고 있어요')
      }
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      clear()
      window.dispatchEvent(new CustomEvent('coachwave', { detail: { drawn: 0, total: 0 } }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, color])

  return <canvas ref={ref} className="map__wave" style={style} aria-hidden="true" />
}
