// 교차로 차로 안내 — 지도 위 도는 지점 옆에 붙어 있는 차로 그림 (티맵처럼)
//   [↑][↑][↱][↱]  가야 할 차로만 테마색으로. 우회전이면 경로선 왼쪽 위, 좌회전이면 오른쪽 위에 붙여서 꺾이는 선을 가리지 않아요.
//   project(좌표) → 화면 위치를 매 프레임 다시 재서 지도를 움직이거나 돌려도 그 교차로에 딱 붙어 있어요.
import { useEffect, useRef } from 'react'
import { type IconName } from '../ui'
import { SheetIcon, type SheetIconName } from '../drive/guideIcons'
import type { LngLat } from '../../lib/geo'
import type { LaneArrow } from '../../lib/guidance'

export type MapLane = {
  /** 도는 지점 (교차로) */
  at: LngLat
  lanes: LaneArrow[]
  active: number[]
  /** 노면 색깔 유도선 색 (있으면 가야 할 차로를 이 색으로) */
  lineColor?: string | null
  /** 도는 쪽 — 그림을 반대쪽에 붙여요 */
  turnSide: 'left' | 'right'
}

const SHEET: Record<Exclude<LaneArrow, 'none'>, SheetIconName> = {
  up: 'laneStraight',
  left: 'laneLeft',
  right: 'laneRight',
  uturn: 'laneUturn',
  'bear-left': 'laneBearLeft',
  'bear-right': 'laneBearRight',
  'up-left': 'laneStraightLeft',
  'up-right': 'laneStraightRight',
}
const ICON: Record<Exclude<LaneArrow, 'none'>, IconName> = {
  up: 'arrowUp',
  left: 'turnLeft',
  right: 'turnRight',
  uturn: 'uturn',
  'bear-left': 'bearLeft',
  'bear-right': 'bearRight',
  'up-left': 'straightLeft',
  'up-right': 'straightRight',
}

export function MapLaneChip({
  lane,
  project,
  bearing = 0,
}: {
  lane: MapLane
  project: (p: LngLat) => { x: number; y: number } | null
  /** 지도 판을 돌려 그리는 경우(카카오 주행 보기) 그만큼 되돌려서 그림이 똑바로 서게 */
  bearing?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const projectRef = useRef(project)
  projectRef.current = project
  const [lng, lat] = lane.at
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
  const offset = lane.turnSide === 'right' ? 'translate(calc(-100% - 8px), calc(-100% - 8px))' : 'translate(8px, calc(-100% - 8px))'
  return (
    <div ref={ref} className="map-lane" style={{ visibility: 'hidden' }} aria-hidden="true">
      <div className="map-lane__chip" style={{ transform: `rotate(${bearing}deg) ${offset}` }}>
        {lane.lanes.map((l, i) => (
          <span
            key={i}
            className={`map-lane__lane ${lane.active.includes(i) ? 'map-lane__lane--on' : ''}`}
            style={lane.active.includes(i) && lane.lineColor ? { background: lane.lineColor } : undefined}
          >
            {l !== 'none' && <SheetIcon name={SHEET[l]} size={22} tight />}
          </span>
        ))}
      </div>
    </div>
  )
}
