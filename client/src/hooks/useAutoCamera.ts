import { useEffect, useRef, useState } from 'react'

/**
 * 주행 중 자동 확대 · 기울기 (티맵 · 카카오내비처럼)
 *   - 속도: 시속 80km 이상이 4초 이어지면 한 단계 멀리(앞이 길게 보이게) + 조금 더 눕혀요. 65km 아래로 4초 이어지면 돌아와요
 *   - 회전 · 분기 · 출구가 가까우면(시내 300m · 고속도로 600m 앞부터) 한 단계 가까이 + 덜 눕혀서 갈 길이 잘 보이게
 *     · 한 번 회전 모드에 들어가면 그 회전을 완전히 지나갈 때(회전 지점 +35m)까지 붙잡아 둬요 (래치).
 *       신호 대기 중 GPS 흔들림이나 교차로 진입 직전 다음 안내로 넘어가는 순간에 기울기(30°↔15°) · 확대가 왔다갔다하지 않아요.
 *   - 멈추면(시속 3km 아래 3초) 한 단계 가까이
 *   확대는 티맵이 정수 단계만 받아서 레벨 1(가까이) · 2(보통) · 3(멀리) 세 가지예요. 기울기는 설정값을 기준으로 ±
 *   바뀌는 순간이 잦으면 어지러워서, 속도 · 멈춤은 몇 초 이어질 때만 바꿔요
 */
export type AutoCamera = { level: number; pitch: number; reason: 'normal' | 'fast' | 'turn' | 'stop' }

/** 회전 지점을 이만큼(m) 완전히 지나간 뒤에야 회전 모드를 풀어요 */
const TURN_EXIT_PAST_M = 35
/** 진입 경계(300m · 600m) 신호 대기 중 GPS 가 뒤로 이만큼(m) 흔들려도 회전 모드를 유지해요 */
const TURN_JITTER_BACK_M = 80

export function useAutoCamera(opts: {
  speedKmh: number
  basePitch: number
  /** 다음 회전 · 분기 안내까지 거리(m). 없으면 null */
  turnDistM: number | null
  /** 고속도로 안내(출구 · 분기점)인지 — 미리 크게 보여 주는 거리가 길어요 */
  turnHighway: boolean
  /** 현재 경로 위 진행 거리(m) — 회전 모드 래치(회전을 다 지날 때까지 붙잡아 두기)에 사용 */
  myAlongM?: number | null
  /** 다음 회전 · 분기 안내의 경로 위 위치(m) */
  turnAlongM?: number | null
  /** 경로 식별 키 — 경로가 바뀌면(재탐색 등) 붙잡아 둔 회전 모드를 바로 풀어요 */
  routeKey?: string
  baseLevel?: number
}): AutoCamera {
  const { speedKmh, basePitch, turnDistM, turnHighway, myAlongM, turnAlongM, routeKey = '' } = opts
  const baseLevel = opts.baseLevel ?? 2
  const [fast, setFast] = useState(false)
  const [stopped, setStopped] = useState(false)
  const since = useRef<{ fast: number | null; slow: number | null; stop: number | null; move: number | null }>({ fast: null, slow: null, stop: null, move: null })

  // 위치가 안 들어와도(터널 · 신호 대기) 시간이 지나면 다시 판단하게 1초마다 한 번
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [])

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
  }, [speedKmh, fast, stopped, tick])

  // 회전 모드 래치: 한 번 회전 모드에 들어가면 그 회전을 35m 완전히 지나갈 때까지 기울기·확대를 고정해요
  const lockedTurnRef = useRef<{ routeKey: string; alongM: number; highway: boolean } | null>(null)
  if (lockedTurnRef.current && (lockedTurnRef.current.routeKey !== routeKey || myAlongM == null)) {
    lockedTurnRef.current = null
  }
  if (lockedTurnRef.current && myAlongM != null) {
    const locked = lockedTurnRef.current
    const lockedDist = locked.alongM - myAlongM
    const enterM = locked.highway ? 600 : 300
    // 회전을 완전히 지나갔거나(35m 통과) 경로상 너무 멀리 벗어난 경우에만 해제
    if (lockedDist <= -TURN_EXIT_PAST_M || lockedDist > enterM + TURN_JITTER_BACK_M) {
      lockedTurnRef.current = null
    }
  }
  if (myAlongM != null && turnAlongM != null) {
    const enterM = turnHighway ? 600 : 300
    const dist = turnAlongM - myAlongM
    if (dist >= -20 && dist <= enterM) {
      // 아직 래치 전이거나, 직전 회전을 통과한 직후 연달아 다음 회전이 가까우면 끊김 없이 다음 회전으로 이어 붙잡아요
      if (!lockedTurnRef.current || lockedTurnRef.current.alongM < myAlongM) {
        lockedTurnRef.current = { routeKey, alongM: turnAlongM, highway: turnHighway }
      }
    }
  }

  const locked = lockedTurnRef.current
  const turnNear =
    locked !== null ||
    (myAlongM == null && turnDistM !== null && turnDistM >= -20 && turnDistM <= (turnHighway ? 600 : 300))
  const speedLevel = fast ? baseLevel + 1 : baseLevel
  // 기울기를 '평면'으로 고른 사람은 늘 평면
  const speedPitch = basePitch === 0 ? 0 : fast ? Math.min(55, basePitch + 10) : basePitch
  if (turnNear) {
    // 회전 모드 중에는 감속으로 fast 상태가 바뀌어도 확대 단계가 흔들리지 않게 고정해요
    const turnLevel = (locked ? locked.highway : turnHighway) ? baseLevel : Math.max(1, baseLevel - 1)
    return { level: turnLevel, pitch: basePitch === 0 ? 0 : Math.max(10, basePitch - 15), reason: 'turn' }
  }
  if (stopped) return { level: Math.max(1, baseLevel - 1), pitch: basePitch, reason: 'stop' }
  return { level: speedLevel, pitch: speedPitch, reason: fast ? 'fast' : 'normal' }
}
