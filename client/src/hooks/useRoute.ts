// 서버 길찾기(/api/directions)를 불러오는 훅
// 서버가 카카오 길찾기를 대신 부르고, 경로 위 코칭 지점(단속카메라 등)까지 붙여서 돌려줘요.
import { useEffect, useState } from 'react'
import type { LngLat, MapMarker, RouteRoad } from '../components/map/MapView'
import { apiFetch } from '../lib/auth'

export type CoachingPoint = MapMarker & {
  id: string
  type: string
  alongM: number // 출발지에서 경로를 따라간 거리(m)
  offsetM: number // 경로선에서 떨어진 거리(m)
  attrs?: Record<string, unknown>
}

export type RouteGuide = {
  x: number
  y: number
  type: number
  name: string
  guidance: string
  distance: number
  duration: number
}

export type RouteResult = {
  distance: number // m
  duration: number // 초
  toll: number // 원
  path: LngLat[]
  roads: (RouteRoad & { name: string; distance: number; duration: number; trafficSpeed: number })[]
  guides: RouteGuide[]
  /** 공공데이터 지점 + 서버가 경로 모양으로 찾은 급커브 + 경로 고도로 찾은 내리막 · 오르막 */
  coachingPoints: CoachingPoint[]
  /** 경사를 잰 고도 출처 ('dem' · 'open-meteo' …). null 이면 고도를 못 받아서 경사 코칭이 없어요 → 폰 센서로 내리막을 재요 */
  slopeSource?: string | null
  /** 경로 고도 (경로 위 거리 s[m] · 높이 e[m]) — 코칭 지점 앞길이 오르막인지 재요. 고도를 못 받았으면 null */
  elevation?: { s: number[]; e: number[] } | null
}

/** 길찾기 옵션 (서버 /api/directions 쿼리) */
export type RouteQuery = {
  /** 경유지 (최대 5개) */
  waypoints?: LngLat[]
  priority?: 'RECOMMEND' | 'TIME' | 'DISTANCE'
  avoid?: string[]
  fuel?: 'GASOLINE' | 'DIESEL' | 'LPG' | 'HYBRID'
  hipass?: boolean
  /** 카카오 차종 = 고속도로 통행료 차종 (1 1종 · 2 2종 · 3 3종 · 6 경차) — 내 차에서 vehicleCarType() 으로 구해요 */
  carType?: number
  /** 출발할 때 차가 달리는 방향(도, 0 = 북쪽). 재탐색 때 넣으면 그 방향 차로에서 출발하는 길을 찾아요 (되돌아가라는 길 X) */
  heading?: number
  /** 주행 중 실시간 교통(정체 색·소요시간)만 빠르게 갱신할 때 true */
  trafficOnly?: boolean
}

function errorText(err: Error) {
  // 서버가 꺼져 있으면 'Failed to fetch' 가 와요.
  return err.message === 'Failed to fetch' ? '서버에 연결하지 못했어요. server 폴더에서 npm run dev 를 켜 주세요.' : err.message
}

/** 길찾기 한 번 부르기 (경로 변경 시트처럼 여러 경로를 비교할 때 직접 써요) */
export async function fetchRoute(origin: LngLat, destination: LngLat, q: RouteQuery = {}, signal?: AbortSignal): Promise<RouteResult> {
  const qs = new URLSearchParams({ origin: origin.join(','), destination: destination.join(',') })
  if (q.waypoints?.length) qs.set('waypoints', q.waypoints.map((w) => w.join(',')).join('|'))
  if (q.priority) qs.set('priority', q.priority)
  if (q.avoid?.length) qs.set('avoid', q.avoid.join(','))
  if (q.fuel) qs.set('fuel', q.fuel)
  if (q.hipass) qs.set('hipass', 'true')
  if (q.carType) qs.set('carType', String(q.carType))
  if (q.heading != null && Number.isFinite(q.heading)) qs.set('heading', String(Math.round(q.heading)))
  if (q.trafficOnly) qs.set('trafficOnly', 'true')
  // 로그인 토큰을 붙여서 불러요 (서버가 로그인한 사람만 길찾기를 허용해요)
  let res: Response
  try {
    res = await apiFetch(`/api/directions?${qs}`, { signal })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new Error(errorText(err as Error))
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.message || `서버 오류 (HTTP ${res.status})`)
  const route = (body as { routes: RouteResult[] }).routes?.[0]
  if (!route) throw new Error('경로를 찾지 못했어요.')
  return route
}

/** (예전 이름) 경로 추천 화면에서 쓰던 옵션 타입 */
export type UseRouteOptions = RouteQuery

/**
 * 출발·도착이 정해지면 길찾기를 불러요.
 * reloadKey 를 바꾸면 같은 좌표라도 다시 불러요 (재탐색).
 * setRoute 로 다른 경로(경로 변경 시트에서 고른 것)로 바꿀 수 있어요.
 */
export function useRoute(origin?: LngLat, destination?: LngLat, q: RouteQuery = {}, reloadKey = 0) {
  const [route, setRoute] = useState<RouteResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const key = origin && destination ? `${origin.join(',')}|${destination.join(',')}|${JSON.stringify(q)}|${reloadKey}` : ''

  useEffect(() => {
    if (!origin || !destination) return
    const ctrl = new AbortController()
    setLoading(true)
    setError(null)
    fetchRoute(origin, destination, q, ctrl.signal)
      .then(setRoute)
      .catch((err: Error) => {
        if (err.name === 'AbortError') return
        setError(err.message)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
    return () => ctrl.abort()
    // 좌표·옵션 값이 바뀔 때만 다시 불러요.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return { route, error, loading, setRoute }
}

export type RouteOptionId = 'rec' | 'fast' | 'short' | 'free'

const OPTION_PARAMS: Record<RouteOptionId, { priority: 'RECOMMEND' | 'TIME' | 'DISTANCE'; avoid?: string[]; alternatives?: boolean }> = {
  rec: { priority: 'RECOMMEND', alternatives: true },
  fast: { priority: 'TIME' },
  short: { priority: 'DISTANCE' },
  free: { priority: 'RECOMMEND', avoid: ['toll'] },
}

/** 추천·최소시간·최단거리(+무료도로) 경로를 한꺼번에 불러와 옵션 전환 시 지도에 즉시 반영해요 */
export function useRouteOptions(
  origin?: LngLat,
  destination?: LngLat,
  waypoints: LngLat[] = [],
  includeFree = false,
  /** 카카오 차종(= 통행료 차종): 1 승용·16인승 이하 승합, 2 17~32인승, 3 33인승 이상, 6 경차 — 본인 차량 기준으로 통행료를 계산해요 */
  carType = 1,
) {
  const [routes, setRoutes] = useState<Partial<Record<RouteOptionId, RouteResult>>>({})
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const waypointsParam = waypoints.length ? waypoints.map((w) => w.join(',')).join('|') : ''
  const key =
    origin && destination
      ? `${origin.join(',')}|${destination.join(',')}|${waypointsParam}|${includeFree ? '1' : '0'}|${carType}`
      : ''

  useEffect(() => {
    if (!origin || !destination) return
    const ctrl = new AbortController()
    setLoading(true)
    setError(null)

    const optionIds: RouteOptionId[] = includeFree ? ['rec', 'fast', 'short', 'free'] : ['rec', 'fast', 'short']

    const fetchOne = async (id: RouteOptionId): Promise<[RouteOptionId, RouteResult | null]> => {
      const cfg = OPTION_PARAMS[id]
      const qs = new URLSearchParams({
        origin: origin.join(','),
        destination: destination.join(','),
        priority: cfg.priority,
      })
      if (waypointsParam) qs.set('waypoints', waypointsParam)
      if (cfg.avoid?.length) qs.set('avoid', cfg.avoid.join(','))
      if (cfg.alternatives) qs.set('alternatives', 'true')
      if (carType !== 1) qs.set('carType', String(carType))

      const res = await apiFetch(`/api/directions?${qs}`, { signal: ctrl.signal })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.message || `서버 오류 (HTTP ${res.status})`)
      const list = (body as { routes?: RouteResult[] }).routes ?? []
      return [id, list[0] ?? null]
    }

    Promise.allSettled(optionIds.map(fetchOne))
      .then((results) => {
        if (ctrl.signal.aborted) return
        const next: Partial<Record<RouteOptionId, RouteResult>> = {}
        let firstError: string | null = null
        for (const r of results) {
          if (r.status === 'fulfilled') {
            const [id, route] = r.value
            if (route) next[id] = route
          } else if (r.reason?.name !== 'AbortError' && !firstError) {
            const msg = String(r.reason?.message || '경로를 불러오지 못했어요.')
            firstError = msg === 'Failed to fetch' ? '서버에 연결하지 못했어요. server 폴더에서 npm run dev 를 켜 주세요.' : msg
          }
        }
        setRoutes(next)
        if (Object.keys(next).length === 0 && firstError) setError(firstError)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })

    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return { routes, error, loading }
}
