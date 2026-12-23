// 코칭 지점을 지날 때마다 기록해요 (주행 기록 저장 때 서버로 보내서 절감량·에코 점수 계산)
//  - 실제 감속 코칭이 발동한 지점만 평가해요 (정속 주행·졸음쉼터·신호등·이미 저속 통과 구간 제외)
//  - 지점 앞 감속 구간(60m 안)에서 기록된 최저 속도와 진입 속도를 비교해, GPS 오차(+3km/h)를 고려해 정확하게 판정해요
import { useEffect, useRef } from 'react'
import { alertDistance, coachTargetKmh, type CoachPoint } from '../lib/coaching'
import type { CoachingEvent } from '../lib/trips'

const SKIP_LOG_TYPES = new Set(['CRUISE', 'DROWSY_REST', 'SIGNAL'])
const GPS_TOLERANCE_KMH = 3

export function useCoachingLog(upcoming: { point: CoachPoint; distM: number }[], speedKmh: number) {
  const events = useRef<CoachingEvent[]>([])
  const lastDist = useRef(new Map<string, number>())
  const entrySpeed = useRef(new Map<string, number>())
  const minApproachSpeed = useRef(new Map<string, number>())

  useEffect(() => {
    for (const { point, distM } of upcoming) {
      if (SKIP_LOG_TYPES.has(point.type)) continue
      const prev = lastDist.current.get(point.id)
      lastDist.current.set(point.id, distM)

      // 실제 코칭 알림 거리 안에 진입했을 때의 속도만 기록 (알림이 필요 없었던 저속 통과는 기록하지 않아요)
      const reachM = alertDistance(point, speedKmh)
      if (distM > 0 && reachM > 0 && distM <= reachM && !entrySpeed.current.has(point.id)) {
        entrySpeed.current.set(point.id, speedKmh)
      }

      // 지점 직전 60m 감속 구간에서 달성한 최저 속도 추적 (코너 탈출 재가속으로 인한 오판 방지)
      if (distM > -5 && distM <= 60 && entrySpeed.current.has(point.id)) {
        const curMin = minApproachSpeed.current.get(point.id)
        if (curMin === undefined || speedKmh < curMin) {
          minApproachSpeed.current.set(point.id, speedKmh)
        }
      }

      if (prev !== undefined && prev > 0 && distM <= 0) {
        const before = entrySpeed.current.get(point.id)
        if (before === undefined) continue // 코칭이 발동하지 않은 지점은 이행률 통계에서 제외
        const minKmh = minApproachSpeed.current.get(point.id) ?? speedKmh
        const limit = Number(point.attrs?.limitKmh) || null
        const target = coachTargetKmh(point)
        const followed = limit
          ? minKmh <= limit + GPS_TOLERANCE_KMH
          : point.type === 'DOWNHILL'
            ? minKmh <= before + 1
            : minKmh <= target + 5 || minKmh <= before - 3

        events.current.push({
          pointId: point.id,
          type: point.type,
          at: Date.now(),
          passKmh: Math.round(minKmh),
          limitKmh: limit,
          followed,
        })
      }
    }
  }, [upcoming, speedKmh])
  return events
}
