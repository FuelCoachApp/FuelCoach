// 실시간 내 위치
//   mode 'gps' : 휴대폰 GPS (navigator.geolocation.watchPosition) — 실제 주행
//   mode 'sim' : 모의 주행 — 경로선을 따라 일정 속도로 움직여요. 컴퓨터에서 알림·화면 전환을 확인할 때 써요.
import { useCallback, useEffect, useRef, useState } from 'react'
import { createStore } from '../lib/store'
import { bearingDeg, cumulative, distanceM, pointAlong, projectOnPath, type LngLat } from '../lib/geo'
import { saveLastKnownLocation } from '../components/map/MapView'
import { createPositionFilter } from '../lib/positionFilter'
import { appSettings } from '../lib/appSettings'

export type LiveStatus = 'locating' | 'ok' | 'denied' | 'unavailable' | 'error' | 'waiting-path' | 'finished'

export type LivePosition = {
  pos: LngLat | null
  /** 진행 방향(도). 멈춰 있어 모르면 null */
  heading: number | null
  /** 실제 속도 (GPS). 거리 · 연비 계산에 써요 */
  speedKmh: number
  /** 화면에 보여 줄 속도 — 차 계기판처럼 보정한 값 (계기판은 법으로 실제보다 조금 높게 보여요) */
  displayKmh: number
  accuracyM: number | null
  /** 기기가 직접 잰 속도와 그 시각(ms). 위치 차이로 어림한 속도는 흔들려서 넣지 않아요 (급가속 판단용) */
  measured: { kmh: number; t: number } | null
  status: LiveStatus
  /** 위치를 새로 받아요 (GPS 새로고침). 모의 주행이면 지금 위치를 그대로 돌려줘요 */
  refresh: () => Promise<LngLat | null>
}

type Options = {
  mode: 'gps' | 'sim'
  /** 모의 주행이 따라갈 경로 */
  simPath?: LngLat[]
  /** 바뀌면 모의 주행을 경로 처음부터 다시 달려요 (출발지를 바꿨을 때) */
  simRestart?: number
  /** 모의 주행 목표 속도 (기본 40km/h). 달리는 중에 바꾸면 서서히 따라가요 */
  simSpeedKmh?: number
  enabled?: boolean
}

const SIM_TICK_MS = 500
/** 처음 위치는 이 정확도(m) 안쪽일 때 바로 써요 */
const GOOD_FIRST_FIX_M = 50
/** 그보다 거친 위치(와이파이 · 기지국 짐작)만 오면 이만큼 더 기다렸다가 그중 가장 정확한 것을 써요 */
const FIRST_FIX_WAIT_MS = 6000

function clearPendingFix(timer: { current: ReturnType<typeof setTimeout> | null }, fix: { current: GeolocationPosition | null }) {
  if (timer.current) clearTimeout(timer.current)
  timer.current = null
  fix.current = null
}

/** 이보다 느리면 GPS 가 주는 진행 방향을 안 써요 (천천히 갈 때 좌우로 크게 흔들려요) */
const SLOW_HEADING_KMH = 8
/** 이만큼 움직였을 때만 방향을 새로 계산해요 (멈춰 있거나 천천히 갈 때 화살표가 흔들리지 않게) */
const HEADING_MOVE_M = 10

export function useLivePosition({ mode, simPath, simSpeedKmh = 40, enabled = true, simRestart = 0 }: Options): LivePosition {
  const [pos, setPos] = useState<LngLat | null>(null)
  const [heading, setHeading] = useState<number | null>(null)
  const [speedKmh, setSpeedKmh] = useState(0)
  const [rawKmh, setRawKmh] = useState(0)
  const { speedoPct } = appSettings.useValue()
  const [accuracyM, setAccuracyM] = useState<number | null>(null)
  const [measured, setMeasured] = useState<{ kmh: number; t: number } | null>(null)
  const [status, setStatus] = useState<LiveStatus>(mode === 'sim' ? 'waiting-path' : 'locating')

  const last = useRef<{ pos: LngLat; t: number } | null>(null)
  const filter = useRef(createPositionFilter())
  const posRef = useRef<LngLat | null>(null)
  posRef.current = pos

  // 주행을 시작하자마자 오는 첫 위치는 와이파이 · 기지국으로 짐작한 거친 위치일 때가 많아요 (수백 m 어긋남).
  //   그걸 바로 쓰면 내 차가 엉뚱한 곳에 뜨고, 길찾기 출발지도 거기로 잡혀요 → 처음엔 정확한 위치를 잠깐 기다려요
  const watchStartedAt = useRef(0)
  const pendingFix = useRef<GeolocationPosition | null>(null)
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fallbackTried = useRef(false) // 시간 초과 뒤 빠른 위치를 한 번 물어봤는지

  /** GPS 한 번 받은 값을 반영 */
  const apply = useCallback((p: GeolocationPosition) => {
    if (!posRef.current) {
      const acc = p.coords.accuracy ?? Infinity
      const waited = Date.now() - watchStartedAt.current
      if (acc > GOOD_FIRST_FIX_M && waited < FIRST_FIX_WAIT_MS) {
        // 거친 위치는 모아 두고, 기다리는 시간이 끝날 때까지 더 정확한 게 안 오면 그중 가장 나은 걸 써요
        if (!pendingFix.current || acc < (pendingFix.current.coords.accuracy ?? Infinity)) pendingFix.current = p
        if (!pendingTimer.current) {
          pendingTimer.current = setTimeout(() => {
            pendingTimer.current = null
            const best = pendingFix.current
            pendingFix.current = null
            if (best && !posRef.current) applyRef.current(best)
          }, FIRST_FIX_WAIT_MS - waited)
        }
        return
      }
      clearPendingFix(pendingTimer, pendingFix)
    }
    const now = p.timestamp || Date.now()
    // 흔들림 · 튀는 값을 걸러요 (lib/positionFilter.ts). 튀는 값이면 이번 값은 버려요
    const here = filter.current.push({
      lng: p.coords.longitude, lat: p.coords.latitude, accuracy: p.coords.accuracy, speed: p.coords.speed, t: now,
    })
    if (!here) return
    const prev = last.current
    let kmh = p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed * 3.6 : NaN
    let dir = p.coords.heading != null && !Number.isNaN(p.coords.heading) ? p.coords.heading : NaN
    if (prev) {
      const moved = distanceM(prev.pos, here)
      const dt = (now - prev.t) / 1000
      if (Number.isNaN(kmh) && dt > 0) kmh = (moved / dt) * 3.6
      // 아주 천천히 갈 때(시속 8km 아래)는 GPS 가 주는 방향이 크게 흔들려요 → 버리고, 충분히(10m) 움직였을 때만 직접 계산해요
      if (!Number.isNaN(kmh) && kmh < SLOW_HEADING_KMH) dir = NaN
      if (Number.isNaN(dir) && moved > HEADING_MOVE_M) dir = bearingDeg(prev.pos, here)
    }
    if (!prev || distanceM(prev.pos, here) > HEADING_MOVE_M) last.current = { pos: here, t: now }
    posRef.current = here
    setPos(here)
    setMeasured(p.coords.speed != null && p.coords.speed >= 0 ? { kmh: p.coords.speed * 3.6, t: now } : null)
    setAccuracyM(p.coords.accuracy ?? null)
    setSpeedKmh(Number.isNaN(kmh) ? 0 : Math.round(kmh))
    setRawKmh(Number.isNaN(kmh) ? 0 : kmh)
    if (!Number.isNaN(dir)) setHeading(dir)
    setStatus('ok')
    // 다른 화면(홈 · 경로 추천)도 이 위치에서 시작하게 남겨 둬요
    saveLastKnownLocation(here)
  }, [])
  const applyRef = useRef(apply)
  applyRef.current = apply

  const onError = useCallback((e: GeolocationPositionError) => {
    // 이미 위치를 받은 뒤의 '시간 초과'·'잠깐 못 받음'은 무시해요.
    //   watchPosition 은 위치가 바뀔 때만 새 값을 줘서, 멈춰 있거나 컴퓨터(와이파이 위치)에서는
    //   timeout(15초)마다 '시간 초과' 오류가 와요. 그때마다 안내가 떴다 사라지던 문제였어요. 감시는 계속 돌아가요.
    if ((posRef.current || pendingFix.current) && e.code !== e.PERMISSION_DENIED) return
    // 처음 위치를 15초 안에 못 받았을 때(시간 초과): 바로 '오래 걸려요'를 띄우지 않고, 빠른 방법으로 한 번 더 물어요.
    //   정확한 GPS(enableHighAccuracy + 새로 잰 위치만)는 실내 · 컴퓨터(와이파이 위치)에서 한참 걸리거나 안 와요.
    //   와이파이 · 기지국 위치(정확도 낮음, 2분 안에 잰 값도 OK)는 보통 바로 와요 → 그걸로 먼저 시작하고, 정확한 위치가 오면 바뀌어요
    if (e.code === e.TIMEOUT && !fallbackTried.current) {
      fallbackTried.current = true
      navigator.geolocation.getCurrentPosition(
        (p) => {
          if (!posRef.current) applyRef.current(p)
        },
        () => {
          if (!posRef.current) setStatus('error')
        },
        { enableHighAccuracy: false, maximumAge: 120000, timeout: 10000 },
      )
      return
    }
    if (e.code === e.TIMEOUT && fallbackTried.current && !posRef.current) {
      // 빠른 방법도 기다리는 중이면 그 결과를 봐요 (위 콜백이 'error' 로 바꿔요)
      return
    }
    setStatus(e.code === e.PERMISSION_DENIED ? 'denied' : e.code === e.POSITION_UNAVAILABLE ? 'unavailable' : 'error')
  }, [])

  /* ---------- GPS ---------- */
  useEffect(() => {
    if (!enabled || mode !== 'gps') return
    if (!navigator.geolocation) {
      setStatus('unavailable')
      return
    }
    setStatus((s) => (s === 'ok' ? s : 'locating'))
    watchStartedAt.current = Date.now()
    fallbackTried.current = false
    filter.current.reset()
    const id = navigator.geolocation.watchPosition(apply, onError, {
      enableHighAccuracy: true,
      // 예전에 받아 둔 위치(다른 곳)를 다시 주지 않게, 처음엔 새로 잰 위치만 받아요
      maximumAge: 0,
      timeout: 15000,
    })
    return () => {
      navigator.geolocation.clearWatch(id)
      clearPendingFix(pendingTimer, pendingFix)
    }
  }, [enabled, mode, apply, onError])

  /* ---------- 모의 주행 ---------- */
  // 목표 속도(simSpeedKmh)는 달리는 중에도 바꿀 수 있어요. 실제 차처럼 서서히 가속·감속해요.
  const simAlong = useRef(0)
  const lastRestart = useRef(simRestart)
  const restartFrom = useRef<LngLat[] | null>(null)
  const simKmh = useRef(0)
  const simTarget = useRef(simSpeedKmh)
  simTarget.current = simSpeedKmh
  useEffect(() => {
    if (!enabled || mode !== 'sim') return
    if (!simPath || simPath.length < 2) {
      setStatus('waiting-path')
      return
    }
    const cum = cumulative(simPath)
    const total = cum[cum.length - 1]
    // 출발지를 바꿨으면 처음부터, 경로만 바뀌었으면(경로 변경·재탐색) 지금 위치에서 이어서 달려요
    // (출발지를 바꾸면 새 경로가 도착한 다음에 처음부터 달려요)
    if (lastRestart.current !== simRestart) {
      lastRestart.current = simRestart
      restartFrom.current = simPath
    } else if (restartFrom.current && restartFrom.current !== simPath) {
      restartFrom.current = null
      posRef.current = null
      simAlong.current = 0
      simKmh.current = 0
    }
    if (posRef.current) simAlong.current = projectOnPath(simPath, cum, posRef.current)?.alongM ?? 0
    const dt = SIM_TICK_MS / 1000
    const step = () => {
      const target = Math.max(0, simTarget.current)
      const v = simKmh.current
      // 가속 초당 8km/h, 감속 초당 12km/h
      simKmh.current = v < target ? Math.min(target, v + 8 * dt) : Math.max(target, v - 12 * dt)
      const kmh = simKmh.current
      simAlong.current = Math.min(total, simAlong.current + (kmh / 3.6) * dt)
      const { point, heading: dir } = pointAlong(simPath, cum, simAlong.current)
      setPos(point)
      setHeading(dir)
      const done = simAlong.current >= total
      setSpeedKmh(done ? 0 : Math.round(kmh))
      setRawKmh(done ? 0 : kmh)
      setAccuracyM(5)
      setStatus(done ? 'finished' : 'ok')
      return done
    }
    step()
    const id = setInterval(() => {
      if (step()) clearInterval(id)
    }, SIM_TICK_MS)
    return () => clearInterval(id)
  }, [enabled, mode, simPath, simRestart])

  const refresh = useCallback((): Promise<LngLat | null> => {
    if (mode === 'sim' || !navigator.geolocation) return Promise.resolve(posRef.current)
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (p) => {
          apply(p)
          resolve(posRef.current ?? [p.coords.longitude, p.coords.latitude])
        },
        (e) => {
          onError(e)
          resolve(posRef.current)
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
      )
    })
  }, [mode, apply, onError])

  // 모의 주행 속도는 '계기판 속도'로 보고 그대로 보여요
  const displayKmh = mode === 'sim' ? speedKmh : speedoKmh(rawKmh, speedoPct)
  return { pos, heading, speedKmh, displayKmh, accuracyM, measured, status, refresh }
}

/** GPS 속도(실제 속도)를 차 계기판 속도로 바꿔요.
 *  계기판은 실제보다 낮게 보이면 안 돼서(안전기준) 대부분 3~6% 높게 보여요. 그래서 GPS 속도가 계기판보다 늘 몇 km/h 낮게 떠요.
 *  아주 느릴 때(3km/h 아래)는 GPS 흔들림이라 0으로 보여요 */
export function speedoKmh(rawKmh: number, pct: number) {
  if (!Number.isFinite(rawKmh) || rawKmh < 3) return 0
  return Math.round(rawKmh * (1 + Math.max(0, pct) / 100))
}

/** 위치 상태를 사람이 읽는 문장으로 */
export function liveStatusText(status: LiveStatus) {
  switch (status) {
    case 'locating':
      return '현재 위치를 찾는 중이에요…'
    case 'denied':
      return '위치 권한이 꺼져 있어요. 주소창 왼쪽 아이콘에서 위치를 허용해 주세요.'
    case 'unavailable':
      return '이 기기에서 위치를 받을 수 없어요.'
    case 'error':
      return '위치를 찾는 데 오래 걸리고 있어요. 창가나 밖에서 잠시 뒤 새로고침을 눌러 주세요.'
    case 'waiting-path':
      return '모의 주행 경로를 불러오는 중이에요…'
    default:
      return ''
  }
}

/** 모의 주행 목표 속도 — 주행·안심주행 화면이 같이 써요 (창을 닫으면 처음 값으로) */
export const simSpeed = createStore<{ kmh: number }>('soz.simSpeed', { kmh: 40 }, 'session')

/** 모의 주행 단속 제한속도 — 모의 주행에서는 모든 단속카메라를 이 속도로 봐요 */
export const simLimit = createStore<{ kmh: number }>('soz.simLimit', { kmh: 50 }, 'session')
