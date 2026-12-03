// 이번 주행에서 실제로 움직인 거리·최고 속도·급가속 횟수를 재요.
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

// 급가속: 시속 6km 이상에서, 약 2초 동안 평균 1초에 8km/h 넘게 빨라졌을 때
//  (GPS 속도가 한 번 튄 것에 속지 않게 2초를 봐요)
const ACCEL_MIN_KMH = 6
const ACCEL_KMH_PER_S = 8
const ACCEL_REARM_KMH_PER_S = 4 // 가속이 이 아래로 줄어야 다음 급가속을 새로 세요 (한 번 밟은 것은 한 번만)
const ACCEL_GLITCH_KMH_PER_S = 25 // 차가 낼 수 없는 가속 → GPS가 튄 것
const ACCEL_WINDOW_MIN_MS = 1500
const ACCEL_WINDOW_MAX_MS = 3500

export function useTripMeter(live: LivePosition) {
  const traveled = useRef(0)
  const maxKmh = useRef(0)
  const anchor = useRef<{ pos: LngLat; t: number } | null>(null)

  const hardAccel = useRef(0)
  const speeds = useRef<{ kmh: number; t: number }[]>([])
  const armed = useRef(true)

  const { pos, accuracyM, speedKmh, measured } = live

  // 급가속
  useEffect(() => {
    if (!measured || (accuracyM ?? 0) > MAX_ACCURACY_M) {
      speeds.current = []
      return
    }
    const list = speeds.current
    const prev = list[list.length - 1]
    if (prev) {
      if (measured.t <= prev.t) return // 같은(또는 늦게 온) 위치
      const perS = (measured.kmh - prev.kmh) / ((measured.t - prev.t) / 1000)
      if (measured.t - prev.t > ACCEL_WINDOW_MAX_MS || Math.abs(perS) > ACCEL_GLITCH_KMH_PER_S) {
        // 신호가 끊겼거나 튀었으면 처음부터 다시 봐요
        speeds.current = [measured]
        return
      }
    }
    list.push(measured)
    while (measured.t - list[0].t > ACCEL_WINDOW_MAX_MS) list.shift()
    // 1.5초 이상 지난 것 중 가장 가까운 값과 비교
    const base = [...list].reverse().find((s) => measured.t - s.t >= ACCEL_WINDOW_MIN_MS)
    if (!base) return
    const accel = (measured.kmh - base.kmh) / ((measured.t - base.t) / 1000)
    if (accel < ACCEL_REARM_KMH_PER_S) armed.current = true
    else if (armed.current && base.kmh >= ACCEL_MIN_KMH && accel >= ACCEL_KMH_PER_S) {
      armed.current = false
      hardAccel.current += 1
    }
  }, [measured, accuracyM])

  // 거리 · 최고 속도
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

  return { traveled, maxKmh, hardAccel }
}
