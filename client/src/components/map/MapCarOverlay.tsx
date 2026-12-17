// 지도 위 그 자리의 내 차 화살표 — 지도 위 캔버스(지나온 길 회색 · 물결 · 화살표)보다 위에 그려요
//   지도 안 마커로 그리면 캔버스가 위를 덮어서 회색 줄에 가려졌어요. project(좌표) → 화면 위치를 매 프레임 다시 재요
import { useEffect, useRef } from 'react'
import { continuousDeg, type LngLat } from '../../lib/geo'

export function MapCarOverlay({
  at,
  heading,
  tone,
  project,
  getAt,
  getHeading,
}: {
  at: LngLat
  /** 화면에서 화살표가 가리킬 각도(도) */
  heading: number
  tone: string
  project: (p: LngLat) => { x: number; y: number } | null
  /** 따라가기 중: 지도가 미끄러지는 동안의 내 차 위치를 프레임마다 (없으면 at) */
  getAt?: () => LngLat | null
  /** 따라가기 중: 지도가 도는 동안의 화살표 각도를 프레임마다 (없으면 heading) */
  getHeading?: () => number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const projectRef = useRef(project)
  projectRef.current = project
  const atRef = useRef(at)
  atRef.current = at
  const getRef = useRef({ getAt, getHeading })
  getRef.current = { getAt, getHeading }
  const headingRef = useRef(heading)
  headingRef.current = heading
  const shownDeg = useRef<number | null>(null) // 화면에 돌려 둔 각도 (이어지게 — continuousDeg)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const el = ref.current
      if (!el) return
      const p = projectRef.current(getRef.current.getAt?.() ?? atRef.current)
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        el.style.visibility = 'hidden'
        return
      }
      el.style.visibility = 'visible'
      el.style.transform = `translate(${p.x}px, ${p.y}px)`
      const hd = getRef.current.getHeading?.() ?? headingRef.current
      if (Number.isFinite(hd)) {
        const deg = continuousDeg(shownDeg.current, hd)
        if (deg !== shownDeg.current) {
          shownDeg.current = deg
          ;(el.firstElementChild as HTMLElement | null)?.style.setProperty('--heading', `${deg}deg`)
        }
      }
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div ref={ref} className="map-car-pos" style={{ visibility: 'hidden' }}>
      <span className={`map-car map-car--${tone}`} aria-label="내 차 위치" />
    </div>
  )
}
