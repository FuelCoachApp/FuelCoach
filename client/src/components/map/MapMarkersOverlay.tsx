import { useEffect, useRef } from 'react'
import { markerHTML, type LngLat, type MapMarker } from './MapView'

/** 지도 위에 HTML 로 그릴 표시 하나 (anchor: 그 좌표에 올 자리 — 가운데 · 아래 가운데) */
export type MapHtmlItem = { key: string; at: LngLat; html: string; anchor: 'center' | 'bottom' }

/**
 * 지도 위 표시(단속카메라 · 코칭 지점 · 출발 · 도착 · 경유지 · 주유소 가격표)를 HTML 로 그려요.
 * 경로선 · 지나간 회색 경로 · 코칭 물결은 지도 위 캔버스(CoachWaveCanvas)에 그려서, 지도 안 표시(Tmap Marker)로 두면
 * 캔버스에 가려 표시가 경로선 밑으로 들어갔어요. 그래서 캔버스보다 위에 매 프레임 위치를 맞춰 그려요 (앞 항목일수록 아래)
 */
export function MapHtmlOverlay({ items, project }: { items: MapHtmlItem[]; project: (p: LngLat) => { x: number; y: number } | null }) {
  const refs = useRef<(HTMLDivElement | null)[]>([])
  const projectRef = useRef(project)
  projectRef.current = project
  const pos = items.map((m) => `${m.at[0]},${m.at[1]}`).join('|')
  useEffect(() => {
    const pts = pos ? pos.split('|').map((s) => s.split(',').map(Number) as LngLat) : []
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      pts.forEach((pt, i) => {
        const el = refs.current[i]
        if (!el) return
        const p = projectRef.current(pt)
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
          el.style.visibility = 'hidden'
          return
        }
        el.style.visibility = 'visible'
        el.style.transform = `translate(${p.x}px, ${p.y}px)`
      })
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [pos])
  return (
    <>
      {items.map((m, i) => (
        <div key={m.key} ref={(el) => void (refs.current[i] = el)} className="map-marker-ov" style={{ visibility: 'hidden' }}>
          <div className={`map-marker-ov__in map-marker-ov__in--${m.anchor}`} dangerouslySetInnerHTML={{ __html: m.html }} />
        </div>
      ))}
    </>
  )
}

/** 코칭 지점(오르막 표시는 빼요) → 지도 위 HTML 표시 */
export function coachMarkerItems(markers: MapMarker[]): MapHtmlItem[] {
  return markers
    .filter((m) => m.type !== 'UPHILL')
    .map((m, i) => ({ key: `c:${m.x},${m.y},${i}`, at: [m.x, m.y] as LngLat, html: markerHTML(m), anchor: 'center' as const }))
}
