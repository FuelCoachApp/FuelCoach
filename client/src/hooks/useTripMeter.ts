// 이번 주행에서 실제로 움직인 거리·최고 속도를 재요.
// GPS는 가만히 있어도 몇~수십 m씩 흔들려서, 그대로 더하면 안 움직여도 거리가 쌓여요.
// 그래서 기준점에서 '흔들림보다 멀리, 차처럼 빠르게' 벗어났을 때만 거리에 넣어요.
import { useEffect, useRef } from 'react'
import { distanceM, type LngLat } from '../lib/geo'
import type { LivePosition } from './useLivePosition'

const MAX_ACCURACY_M = 50 // 오차가 이보다 큰 위치는 믿지 않아요
const MIN_STEP_M = 30 // 기준점에서 적어도 이만큼, 그리고 GPS 오차의 3배만큼 벗어나야 움직인 것으로 봐요
const ACCURACY_TIMES = 3
const MIN_MPS = 0.8 // 이보다 느리게 벗어나면 GPS 흔들림 (약 3km/h)
const MAX_MPS = 70 // 이보다 빠르면 GPS가 튄 것 (약 250km/h)

export function useTripMeter(live: LivePosition) {
  const traveled = useRef(0)
  const maxKmh = useRef(0)
  const anchor = useRef<{ pos: LngLat; t: number } | null>(null)

  const { pos, accuracyM, speedKmh } = live
  useEffect(() => {
    const accuracy = accuracyM ?? 0
    if (!pos || accuracy > MAX_ACCURACY_M) return
    const now = Date.now()
    if (!anchor.current) {
      anchor.current = { pos, t: now }
      return
    }
    const moved = distanceM(anchor.current.pos, pos)
    if (moved < Math.max(MIN_STEP_M, accuracy * ACCURACY_TIMES)) return
    const mps = moved / Math.max(0.001, (now - anchor.current.t) / 1000)
    anchor.current = { pos, t: now }
    if (mps < MIN_MPS || mps > MAX_MPS) return
    traveled.current += moved
    maxKmh.current = Math.max(maxKmh.current, speedKmh)
  }, [pos, accuracyM, speedKmh])

  return { traveled, maxKmh }
}
