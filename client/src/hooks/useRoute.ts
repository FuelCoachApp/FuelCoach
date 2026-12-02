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
  coachingPoints: CoachingPoint[]
}

export type UseRouteOptions = {
  waypoints?: LngLat[]
  priority?: 'RECOMMEND' | 'TIME' | 'DISTANCE'
  avoid?: string[]
}

export function useRoute(origin?: LngLat, destination?: LngLat, options?: UseRouteOptions) {
  const [route, setRoute] = useState<RouteResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const waypointsParam = options?.waypoints?.length ? options.waypoints.map((w) => w.join(',')).join('|') : ''
  const priorityParam = options?.priority ?? 'RECOMMEND'
  const avoidParam = options?.avoid?.length ? options.avoid.join(',') : ''

  const key =
    origin && destination
      ? `${origin.join(',')}|${destination.join(',')}|${waypointsParam}|${priorityParam}|${avoidParam}`
      : ''

  useEffect(() => {
    if (!origin || !destination) return
    const ctrl = new AbortController()
    setLoading(true)
    setError(null)
    const qs = new URLSearchParams({ origin: origin.join(','), destination: destination.join(',') })
    if (waypointsParam) qs.set('waypoints', waypointsParam)
    if (priorityParam) qs.set('priority', priorityParam)
    if (avoidParam) qs.set('avoid', avoidParam)
    // 로그인 토큰을 붙여서 불러요 (서버가 로그인한 사람만 길찾기를 허용해요)
    apiFetch(`/api/directions?${qs}`, { signal: ctrl.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.message || `서버 오류 (HTTP ${res.status})`)
        return body as { routes: RouteResult[] }
      })
      .then((body) => setRoute(body.routes[0] ?? null))
      .catch((err: Error) => {
        if (err.name === 'AbortError') return
        // 서버가 꺼져 있으면 'Failed to fetch' 가 와요.
        setError(err.message === 'Failed to fetch' ? '서버에 연결하지 못했어요. server 폴더에서 npm run dev 를 켜 주세요.' : err.message)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
    return () => ctrl.abort()
    // 좌표·옵션 값이 바뀔 때만 다시 불러요.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return { route, error, loading }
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
) {
  const [routes, setRoutes] = useState<Partial<Record<RouteOptionId, RouteResult>>>({})
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const waypointsParam = waypoints.length ? waypoints.map((w) => w.join(',')).join('|') : ''
  const key =
    origin && destination
      ? `${origin.join(',')}|${destination.join(',')}|${waypointsParam}|${includeFree ? '1' : '0'}`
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
