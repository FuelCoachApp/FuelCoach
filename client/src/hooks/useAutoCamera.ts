import { useEffect, useRef, useState } from 'react'

/**
 * 주행 중 자동 확대 · 기울기 (티맵 · 카카오내비처럼)
 *   - 속도: 시속 80km 이상이 4초 이어지면 한 단계 멀리(앞이 길게 보이게) + 조금 더 눕혀요. 65km 아래로 4초 이어지면 돌아와요
 *   - 회전 · 분기 · 출구가 가까우면(시내 300m · 고속도로 600m 앞부터 지날 때까지) 한 단계 가까이 + 덜 눕혀서 갈 길이 잘 보이게
 *   - 멈추면(시속 3km 아래 3초) 한 단계 가까이
 *   확대는 티맵이 정수 단계만 받아서 레벨 1(가까이) · 2(보통) · 3(멀리) 세 가지예요. 기울기는 설정값을 기준으로 ±
 *   바뀌는 순간이 잦으면 어지러워서, 속도 · 멈춤은 몇 초 이어질 때만 바꿔요
 */
export type AutoCamera = { level: number; pitch: number; reason: 'normal' | 'fast' | 'turn' | 'stop' }

export function useAutoCamera(opts: {
  speedKmh: number
  basePitch: number
  /** 다음 회전 · 분기 안내까지 거리(m). 없으면 null */
  turnDistM: number | null
  /** 고속도로 안내(출구 · 분기점)인지 — 미리 크게 보여 주는 거리가 길어요 */
  turnHighway: boolean
  baseLevel?: number
}): AutoCamera {
  const { speedKmh, basePitch, turnDistM, turnHighway } = opts
  const baseLevel = opts.baseLevel ?? 2
  const [fast, setFast] = useState(false)
  const [stopped, setStopped] = useState(false)
  const since = useRef<{ fast: number | null; slow: number | null; stop: number | null; move: number | null }>({ fast: null, slow: null, stop: null, move: null })

  useEffect(() => {
    const now = Date.now()
    const s = since.current
    const held = (k: keyof typeof s, cond: boolean, ms: number) => {
      if (!cond) {
        s[k] = null
        return false
      }
      if (s[k] === null) s[k] = now
      return now - s[k]! >= ms
    }
    if (!fast && held('fast', speedKmh >= 80, 4000)) setFast(true)
    if (fast && held('slow', speedKmh < 65, 4000)) setFast(false)
    if (!stopped && held('stop', speedKmh < 3, 3000)) setStopped(true)
    if (stopped && held('move', speedKmh >= 8, 1000)) setStopped(false)
  }, [speedKmh, fast, stopped])

  // 위치가 안 들어와도(터널 · 신호 대기) 시간이 지나면 다시 판단하게 1초마다 한 번
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [])

  const turnNear = turnDistM !== null && turnDistM >= -20 && turnDistM <= (turnHighway ? 600 : 300)
  const speedLevel = fast ? baseLevel + 1 : baseLevel
  // 기울기를 '평면'으로 고른 사람은 늘 평면
  const speedPitch = basePitch === 0 ? 0 : fast ? Math.min(55, basePitch + 10) : basePitch
  if (turnNear) return { level: Math.max(1, speedLevel - 1), pitch: basePitch === 0 ? 0 : Math.max(10, basePitch - 15), reason: 'turn' }
  if (stopped) return { level: Math.max(1, baseLevel - 1), pitch: basePitch, reason: 'stop' }
  return { level: speedLevel, pitch: speedPitch, reason: fast ? 'fast' : 'normal' }
}
