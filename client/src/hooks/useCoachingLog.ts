// 코칭 지점을 지날 때마다 기록해요 (주행 기록 저장 때 서버로 보내서 절감량·에코 점수 계산)
//  - 지점을 지나는 순간의 속도(passKmh)와 제한속도를 남기고
//  - 제한속도가 있으면 그 이하로 지났는지, 없으면 코칭대로 속도를 줄였는지(알림 때보다 느려졌는지)를 followed 로 봐요
import { useEffect, useRef } from 'react'
import type { CoachPoint } from '../lib/coaching'
import type { CoachingEvent } from '../lib/trips'

export function useCoachingLog(upcoming: { point: CoachPoint; distM: number }[], speedKmh: number) {
  const events = useRef<CoachingEvent[]>([])
  const lastDist = useRef(new Map<string, number>())
  const alertSpeed = useRef(new Map<string, number>())
  useEffect(() => {
    for (const { point, distM } of upcoming) {
      // 막힘 없는 길(정속 주행)은 '줄였는지'로 볼 수 없어서 기록 · 점수에 넣지 않아요
      if (point.type === 'CRUISE') continue
      const prev = lastDist.current.get(point.id)
      lastDist.current.set(point.id, distM)
      // 300m 안에 들어올 때 속도를 기억
      if (distM <= 300 && distM > 0 && !alertSpeed.current.has(point.id)) alertSpeed.current.set(point.id, speedKmh)
      if (prev !== undefined && prev > 0 && distM <= 0) {
        const limit = Number(point.attrs?.limitKmh) || null
        const before = alertSpeed.current.get(point.id) ?? speedKmh
        events.current.push({
          pointId: point.id,
          type: point.type,
          at: Date.now(),
          passKmh: Math.round(speedKmh),
          limitKmh: limit,
          // 오르막은 속도를 줄이는 게 아니라 '더 밟지 않기'라서, 알림 때보다 크게(3km/h 넘게) 빨라지지만 않았으면 따른 것
          followed: limit ? speedKmh <= limit : point.type === 'UPHILL' ? speedKmh <= before + 3 : speedKmh <= before,
        })
      }
    }
  }, [upcoming, speedKmh])
  return events
}
