// 회전 직전 지도 위 큰 화살표 — 도는 교차로 바로 위에 굵은 검은 화살표 + 남은 거리 (티맵처럼)
//   고속도로 출구 · IC 는 초록 화살표 + 'OUT' 방패 표지.
//   project(좌표) → 화면 위치를 매 프레임 다시 재서 지도를 움직이거나 돌려도 그 교차로에 붙어 있어요.
import { useEffect, useRef } from 'react'
import type { LngLat } from '../../lib/geo'

export type MapTurn = {
  /** 도는 지점 */
  at: LngLat
  /** 화살표 모양 */
  dir: 'left' | 'right' | 'uturn' | 'bear-left' | 'bear-right' | 'straight'
  /** 화살표 아래 남은 거리 ('36m') */
  distance: string
  /** 고속도로 출구면 'OUT' 방패 + 초록 화살표 */
  exit?: boolean
}

/** 굵은 화살표 경로 (viewBox 0 0 64 64, 아래에서 올라와서 도는 모양) */
const ARROW: Record<MapTurn['dir'], string> = {
  right: 'M22 60V30Q22 22 30 22H44',
  left: 'M42 60V30Q42 22 34 22H20',
  'bear-right': 'M24 60V40Q24 32 30 27L42 16',
  'bear-left': 'M40 60V40Q40 32 34 27L22 16',
  uturn: 'M40 60V26Q40 14 30 14Q20 14 20 26V40',
  straight: 'M32 60V18',
}
/** 화살촉 (끝점, 방향°: 0 = 위, 90 = 오른쪽) */
const HEAD: Record<MapTurn['dir'], [number, number, number]> = {
  right: [56, 22, 90],
  left: [8, 22, 270],
  'bear-right': [50, 9, 45],
  'bear-left': [14, 9, 315],
  uturn: [20, 50, 180],
  straight: [32, 6, 0],
}

function head([x, y, deg]: [number, number, number]) {
  // 끝점 (x, y) 에서 방향 deg 로 뾰족한 삼각형 (길이 13, 폭 24)
  const r = (deg * Math.PI) / 180
  const fx = Math.sin(r)
  const fy = -Math.cos(r)
  const bx = x - fx * 13
  const by = y - fy * 13
  return `M${x} ${y}L${bx - fy * 12} ${by + fx * 12}L${bx + fy * 12} ${by - fx * 12}Z`
}

export function MapTurnSign({
  turn,
  project,
  bearing = 0,
}: {
  turn: MapTurn
  project: (p: LngLat) => { x: number; y: number } | null
  bearing?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const projectRef = useRef(project)
  projectRef.current = project
  const [lng, lat] = turn.at
  useEffect(() => {
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const el = ref.current
      if (!el) return
      const p = projectRef.current([lng, lat])
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        el.style.visibility = 'hidden'
        return
      }
      el.style.visibility = 'visible'
      el.style.transform = `translate(${p.x}px, ${p.y}px)`
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [lng, lat])
  const fill = turn.exit ? '#2FB36A' : '#15191D'
  const path = ARROW[turn.dir]
  const tip = head(HEAD[turn.dir])
  return (
    <div ref={ref} className="map-turn" style={{ visibility: 'hidden' }} aria-hidden="true">
      <div className="map-turn__sign" style={{ transform: `rotate(${bearing}deg) translate(-50%, calc(-100% - 6px))` }}>
        <div className="map-turn__pic">
          {turn.exit && (
            <svg className="map-turn__shield" width="34" height="30" viewBox="0 0 34 30">
              <path d="M2 4Q17 0 32 4V16Q32 25 17 29Q2 25 2 16Z" fill="#2C4FA8" stroke="#fff" strokeWidth="2" />
              <path d="M3.5 5Q17 1.6 30.5 5V9H3.5Z" fill="#D8343A" />
              <text x="17" y="21.5" textAnchor="middle" fontSize="10" fontWeight="900" fill="#fff">OUT</text>
            </svg>
          )}
          <svg width="64" height="64" viewBox="0 0 64 64">
            <path d={path} stroke="#fff" strokeWidth="17" strokeLinejoin="round" fill="none" />
            <path d={tip} fill="#fff" stroke="#fff" strokeWidth="6" strokeLinejoin="round" />
            <path d={path} stroke={fill} strokeWidth="11" strokeLinejoin="round" fill="none" />
            <path d={tip} fill={fill} />
          </svg>
        </div>
        <b className="map-turn__dist">{turn.distance}</b>
      </div>
    </div>
  )
}
