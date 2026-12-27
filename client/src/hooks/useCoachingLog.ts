// 코칭 지점을 지날 때마다 기록해요 (주행 기록 저장 때 서버로 보내서 절감량·에코 점수 계산)
//  - 실제 감속 코칭이 발동한 지점만 평가해요 (정속 주행·졸음쉼터·신호등·이미 저속 통과 구간 제외)
//  - 지점 앞 감속 구간(60m 안)에서 기록된 최저 속도와 진입 속도를 비교해, GPS 오차(+3km/h)를 고려해 정확하게 판정해요
//  - 속도만 보면 브레이크로 급히 줄여도 '따름'이 돼서, 줄인 세기(초당 몇 km/h)도 봐요
//      초당 5km/h 이하 = 발만 뗀 탄력주행 · 5~8 = 살짝 브레이크도 섞임(따름으로 쳐요) · 8 넘음 = 브레이크로 줄임(안 따름)
//      세기는 알림부터 지날 때까지 2초 넘게 떨어진 두 순간 사이 속도 차이로 재요 (1초 GPS 튐을 빼려고)
import { useEffect, useRef } from 'react'
import { alertDistance, coachTargetKmh, type CoachPoint } from '../lib/coaching'
import type { CoachingEvent } from '../lib/trips'

const SKIP_LOG_TYPES = new Set(['CRUISE', 'DROWSY_REST', 'SIGNAL'])
const GPS_TOLERANCE_KMH = 3
/** 이보다 세게(초당 km/h) 줄이면 브레이크로 줄인 걸로 봐요 */
export const BRAKE_DECEL_KMH_S = 8
/** 이 이하는 탄력주행 (참고값 — 5~8 사이도 따름으로 쳐요) */
export const COAST_DECEL_KMH_S = 5
const DECEL_MIN_DT_S = 2
const DECEL_MAX_DT_S = 5

/** 속도 기록(시각 ms, km/h)에서 가장 세게 줄인 정도 (초당 km/h, 0 = 안 줄임) */
export function maxDecelKmhS(samples: { t: number; v: number }[]) {
  let max = 0
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      const dt = (samples[j].t - samples[i].t) / 1000
      if (dt < DECEL_MIN_DT_S) continue
      if (dt > DECEL_MAX_DT_S) break
      const d = (samples[i].v - samples[j].v) / dt
      if (d > max) max = d
    }
  }
  return Math.min(100, max)
}

export function useCoachingLog(upcoming: { point: CoachPoint; distM: number }[], speedKmh: number) {
  const events = useRef<CoachingEvent[]>([])
  const lastDist = useRef(new Map<string, number>())
  const entrySpeed = useRef(new Map<string, number>())
  const minApproachSpeed = useRef(new Map<string, number>())
  const speedSamples = useRef(new Map<string, { t: number; v: number }[]>())

  useEffect(() => {
    for (const { point, distM } of upcoming) {
      if (SKIP_LOG_TYPES.has(point.type)) continue
      const prev = lastDist.current.get(point.id)
      lastDist.current.set(point.id, distM)

      // 실제 코칭 알림 거리 안에 진입했을 때의 속도만 기록 (알림이 필요 없었던 저속 통과는 기록하지 않아요)
      const reachM = alertDistance(point, speedKmh)
      if (distM > 0 && reachM > 0 && distM <= reachM && !entrySpeed.current.has(point.id)) {
        entrySpeed.current.set(point.id, speedKmh)
        speedSamples.current.set(point.id, [])
      }
      // 알림부터 지날 때까지 속도를 모아 둬요 (줄인 세기 재기)
      const samples = speedSamples.current.get(point.id)
      if (samples && distM > -5) {
        const t = Date.now()
        const last = samples[samples.length - 1]
        if (!last || t - last.t >= 300) samples.push({ t, v: speedKmh })
        if (samples.length > 400) samples.shift()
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
        // 제한속도: 단속카메라는 그 카메라 제한속도, 제한속도가 낮아지는 곳(LIMIT)은 바뀐 제한속도
        const limit = Number(point.attrs?.limitKmh ?? point.attrs?.toKmh) || null
        const target = coachTargetKmh(point)
        const slowedEnough = limit
          ? minKmh <= limit + GPS_TOLERANCE_KMH
          : point.type === 'DOWNHILL'
            ? minKmh <= before + 1
            : minKmh <= target + 5 || minKmh <= before - 3
        const decel = maxDecelKmhS(speedSamples.current.get(point.id) ?? [])
        const braked = decel > BRAKE_DECEL_KMH_S
        // 충분히 줄였어도 브레이크로 급히 줄였으면 코칭(발 떼기)을 따른 게 아니에요
        const followed = slowedEnough && !braked
        speedSamples.current.delete(point.id)

        events.current.push({
          pointId: point.id,
          type: point.type,
          at: Date.now(),
          alertKmh: Math.round(before),
          passKmh: Math.round(minKmh),
          limitKmh: limit,
          followed,
          maxDecelKmhS: Math.round(decel * 10) / 10,
          braked,
        })
      }
    }
  }, [upcoming, speedKmh])
  return events
}
