// 경로 추천(/route) ↔ 즐겨찾기 시트(/route/favorite) ↔ 검색(/search) 사이에 고른 목적지·경유지를 공유해요.
import type { LngLat } from '../components/map/MapView'
import type { FavoriteRouteOption, RouteWaypoint } from './favorites'

export type RouteDestination = {
  id?: string
  name: string
  address?: string
  x: number
  y: number
}

export type ActiveRouteSelection = {
  /** 출발지 (없거나 null 이면 현재 위치 '내 위치') */
  origin?: RouteDestination | null
  dest: RouteDestination
  waypoints?: RouteWaypoint[]
  option?: FavoriteRouteOption
}

const KEY = 'soz.activeRoute'
const ROUTE_EVENT = 'soz:active-route-change'

export function getActiveRoute(): ActiveRouteSelection | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ActiveRouteSelection
    if (parsed?.dest && typeof parsed.dest.name === 'string' && Number.isFinite(parsed.dest.x) && Number.isFinite(parsed.dest.y)) {
      const origin =
        parsed.origin && typeof parsed.origin.name === 'string' && Number.isFinite(parsed.origin.x) && Number.isFinite(parsed.origin.y)
          ? parsed.origin
          : null
      return { ...parsed, origin }
    }
  } catch {
    /* 저장소 접근 불가 */
  }
  return null
}

export function setActiveRoute(selection: ActiveRouteSelection) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(selection))
  } catch {
    /* 저장소 접근 불가 */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ROUTE_EVENT))
  }
}

export function subscribeActiveRoute(listener: () => void) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(ROUTE_EVENT, listener)
  return () => window.removeEventListener(ROUTE_EVENT, listener)
}

/** 두 좌표 [경도, 위도] 사이의 직선 거리 (km) */
export function haversineKm(a: LngLat, b: LngLat): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const R = 6371
  const dLat = toRad(b[1] - a[1])
  const dLng = toRad(b[0] - a[0])
  const lat1 = toRad(a[1])
  const lat2 = toRad(b[1])
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

export function formatDistanceLabel(from: LngLat | null, x?: number, y?: number): string {
  if (!from || !Number.isFinite(x) || !Number.isFinite(y)) return ''
  const km = haversineKm(from, [x!, y!])
  if (km < 1) return `${Math.max(10, Math.round(km * 100) * 10)}m`
  return `${km.toFixed(1)}km`
}
