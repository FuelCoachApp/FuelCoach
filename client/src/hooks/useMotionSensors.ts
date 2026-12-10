// 주행 중 폰 동작 센서 켜기 → 지금 길의 경사(%) · 급회전 횟수 (lib/motion.ts)
//   안드로이드: 권한 없이 바로 / 아이폰: 주행 시작 버튼에서 허용했으면 바로, 아니면 화면을 처음 누를 때 물어봐요
//   센서가 없거나 거절하면 경사는 null, 급회전은 GPS 진행 방향으로 재요
import { useEffect, useRef, useState } from 'react'
import { MotionTracker, motionAccess, motionSupported, requestMotionAccess, type MotionStatus, type Vec3 } from '../lib/motion'
import type { LivePosition } from './useLivePosition'

const VIEW_MS = 500 // 화면에 반영하는 간격 (센서는 초당 수십 번 와요)
const UNLOCK_EVENTS = ['touchend', 'click'] as const

function vec(v: DeviceMotionEventAcceleration | null | undefined): Vec3 | null {
  if (!v || v.x === null || v.y === null || v.z === null) return null
  return [v.x, v.y, v.z]
}

export function useMotionSensors(live: Pick<LivePosition, 'measured' | 'heading' | 'speedKmh'>, enabled = true) {
  const tracker = useRef(new MotionTracker()).current
  const [status, setStatus] = useState<MotionStatus>('off')
  // 경사는 0.5% 단위로만 화면에 반영해요 (값이 그대로면 화면을 다시 그리지 않게)
  const [gradePct, setGradePct] = useState<number | null>(null)

  useEffect(() => {
    if (!enabled) return
    if (!motionSupported()) {
      setStatus('unsupported')
      return
    }
    let last = 0
    const onMotion = (e: DeviceMotionEvent) => {
      const ag = vec(e.accelerationIncludingGravity)
      if (!ag) return
      const now = performance.now()
      // interval: 명세는 ms 인데 아이폰은 초로 줘요
      const iv = Number(e.interval)
      const dtS = iv > 0 ? (iv > 1 ? iv / 1000 : iv) : last ? (now - last) / 1000 : 0.016
      last = now
      const r = e.rotationRate
      const rot = r && r.alpha !== null && r.beta !== null && r.gamma !== null ? { alpha: r.alpha, beta: r.beta, gamma: r.gamma } : null
      tracker.onMotion(ag, vec(e.acceleration), rot, Math.min(dtS, 0.2), Date.now())
    }
    let attached = false
    const attach = () => {
      if (attached) return
      attached = true
      window.addEventListener('devicemotion', onMotion)
      setStatus('on')
    }
    const ask = () => {
      setStatus('asking')
      requestMotionAccess().then((r) => {
        if (r === 'granted') {
          attach()
          UNLOCK_EVENTS.forEach((ev) => window.removeEventListener(ev, ask, true))
        } else setStatus(motionAccess() === 'denied' ? 'denied' : 'off')
      })
    }
    if (motionAccess() === 'granted') attach()
    else if (motionAccess() === 'denied') setStatus('denied')
    else UNLOCK_EVENTS.forEach((ev) => window.addEventListener(ev, ask, true))

    const timer = window.setInterval(() => {
      const g = tracker.receiving(Date.now()) ? tracker.gradePct : null
      setGradePct(g === null ? null : Math.round(g * 2) / 2)
    }, VIEW_MS)
    return () => {
      window.removeEventListener('devicemotion', onMotion)
      UNLOCK_EVENTS.forEach((ev) => window.removeEventListener(ev, ask, true))
      window.clearInterval(timer)
    }
  }, [enabled, tracker])

  // GPS 속도 → 차 앞쪽 배우기 · 옆 가속 계산
  useEffect(() => {
    if (live.measured) tracker.onGps(live.measured.kmh, live.measured.t)
  }, [live.measured, tracker])
  // GPS 진행 방향 → 자이로가 없을 때 급회전
  useEffect(() => {
    tracker.onHeading(live.heading, live.speedKmh, Date.now())
    // 방향이 바뀔 때만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.heading, tracker])

  return { status, gradePct, tracker }
}
