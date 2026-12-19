import { useEffect, useRef } from 'react'
import { markerHTML, type LngLat, type MapMarker } from './MapView'

/**
 * 코칭 지점(단속카메라 · 방지턱 등)을 지도 위 HTML 로 그려요.
 * 경로선 · 코칭 물결은 지도 위 캔버스(CoachWaveCanvas)에 그려서, 지도 안 표시(Tmap Marker)로 두면
 * 캔버스에 가려 카메라 표지판이 경로선 밑으로 들어갔어요. 그래서 캔버스보다 위에 매 프레임 위치를 맞춰 그려요
 */
export function MapMarkersOverlay({ markers, project }: { markers: MapMarker[]; project: (p: LngLat) => { x: number; y: number } | null }) {
  const refs = useRef<(HTMLDivElement | null)[]>([])
  const projectRef = useRef(project)
  projectRef.current = project
  const list = markers.filter((m) => m.type !== 'UPHILL')
  const pos = list.map((m) => `${m.x},${m.y}`).join('|')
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
      {list.map((m, i) => (
        <div key={`${m.x},${m.y},${i}`} ref={(el) => void (refs.current[i] = el)} className="map-marker-ov" style={{ visibility: 'hidden' }}>
          <div className="map-marker-ov__in" dangerouslySetInnerHTML={{ __html: markerHTML(m) }} />
        </div>
      ))}
    </>
  )
}
