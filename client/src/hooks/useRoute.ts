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

/** 길찾기 옵션 (서버 /api/directions 쿼리) */
export type RouteQuery = {
  /** 경유지 (최대 5개) */
  waypoints?: LngLat[]
  priority?: 'RECOMMEND' | 'TIME' | 'DISTANCE'
  avoid?: string[]
  fuel?: 'GASOLINE' | 'DIESEL' | 'LPG' | 'HYBRID'
  hipass?: boolean
  /** 카카오 차종 1~7 (1 승용, 7 경차) */
  carType?: number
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
