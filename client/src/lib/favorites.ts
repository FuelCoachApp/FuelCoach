// 즐겨찾기(장소·경로) 실시간 상태 관리 + 서버 DB 동기화
// - 로컬 캐시(localStorage)로 즉시 반영하고, 로그인 상태면 서버(/api/places, /api/saved-routes)와 동기화해요.
// - 어느 화면에서 추가·수정·삭제해도 CustomEvent · storage 이벤트를 통해 모든 화면에 바로 반영돼요.
import { useCallback, useEffect, useState } from 'react'
import { apiFetch, getUser, isLoggedIn } from './auth'

export type FavoritePlaceKind = 'HOME' | 'WORK' | 'CUSTOM'

export type FavoritePlace = {
  id: string
  kind: FavoritePlaceKind
  name: string
  address: string
  x: number
  y: number
  coordSource: 'pin' | 'gps' | 'juso' | 'search'
  createdAt?: string
  updatedAt?: string
}

export type RoutePriority = 'RECOMMEND' | 'TIME' | 'DISTANCE'
export type FavoriteRouteOption = 'rec' | 'fast' | 'short' | 'free'

export type RouteWaypoint = {
  name: string
  address?: string
  x?: number
  y?: number
}

export type FavoriteRoute = {
  id: string
  name: string
  dest: {
    name: string
    address?: string
    x?: number
    y?: number
  }
  waypoints: RouteWaypoint[]
  priority: RoutePriority
  avoid: string[]
  hipass?: boolean
  useCount?: number
  lastUsedAt?: string | null
  createdAt?: string
  updatedAt?: string
}

/** 즐겨찾기 최대 개수 — 장소(집 포함)와 경로 각각. 서버(routes/places.js, savedRoutes.js)에도 같은 값이 있어요 */
export const MAX_FAVORITES = 40

/** 최대 개수를 넘겨서 저장하지 못했을 때 (message 를 화면에 그대로 보여 줘요) */
export class FavoriteLimitError extends Error {
  constructor(what: '장소' | '경로') {
    super(`${what}는 ${MAX_FAVORITES}개까지 등록할 수 있어요. 안 쓰는 ${what}를 지우고 다시 저장해 주세요.`)
  }
}

const FAV_EVENT = 'soz:favorites-change'
const placesKey = () => `soz.favoritePlaces.${getUser()?.id ?? 'guest'}`
const routesKey = () => `soz.favoriteRoutes.${getUser()?.id ?? 'guest'}`

let inflightSync: Promise<void> | null = null

function notify() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FAV_EVENT))
  }
}

function readJson<T>(storageKey: string): T[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) || '[]')
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function writeJson<T>(storageKey: string, list: T[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(list))
  } catch {
    /* 저장소 접근 불가 시에도 메모리 흐름 유지 */
  }
  notify()
  return list
}

export function getFavoritePlaces(): FavoritePlace[] {
  return readJson<FavoritePlace>(placesKey())
}

export function getFavoriteRoutes(): FavoriteRoute[] {
  return readJson<FavoriteRoute>(routesKey())
}

export function optionToRouteParams(opt: FavoriteRouteOption): { priority: RoutePriority; avoid: string[] } {
  if (opt === 'fast') return { priority: 'TIME', avoid: [] }
  if (opt === 'short') return { priority: 'DISTANCE', avoid: [] }
  if (opt === 'free') return { priority: 'RECOMMEND', avoid: ['toll'] }
  return { priority: 'RECOMMEND', avoid: [] }
}

export function routeParamsToOption(priority?: RoutePriority, avoid?: string[]): FavoriteRouteOption {
  if (avoid?.includes('toll')) return 'free'
  if (priority === 'TIME') return 'fast'
  if (priority === 'DISTANCE') return 'short'
  return 'rec'
}

export function routeOptionLabel(priority?: RoutePriority, avoid?: string[]): string {
  const opt = routeParamsToOption(priority, avoid)
  if (opt === 'fast') return '최소 시간'
  if (opt === 'short') return '최단 거리'
  if (opt === 'free') return '무료 도로'
  return '추천 경로'
}

export function formatRoutePath(route: FavoriteRoute): string {
  const parts = ['내 위치', ...route.waypoints.map((w) => w.name), route.dest.name].filter(Boolean)
  return parts.join(' → ')
}

/** 서버에서 즐겨찾기(장소·경로)를 받아 로컬 캐시와 실시간 동기화해요 */
export async function syncFavorites(): Promise<void> {
  if (!isLoggedIn()) return
  if (inflightSync) return inflightSync

  inflightSync = (async () => {
    try {
      const [placesRes, routesRes] = await Promise.all([
        apiFetch('/api/places').catch(() => null),
        apiFetch('/api/saved-routes').catch(() => null),
      ])

      if (placesRes && placesRes.ok) {
        const body = (await placesRes.json().catch(() => null)) as { places?: FavoritePlace[] } | null
        if (body && Array.isArray(body.places)) {
          const unsynced = getFavoritePlaces().filter((p) => p.id.startsWith('local-'))
          writeJson(placesKey(), [...unsynced, ...body.places])
        }
      }

      if (routesRes && routesRes.ok) {
        const body = (await routesRes.json().catch(() => null)) as { routes?: FavoriteRoute[] } | null
        if (body && Array.isArray(body.routes)) {
          const unsynced = getFavoriteRoutes().filter((r) => r.id.startsWith('local-'))
          writeJson(routesKey(), [...unsynced, ...body.routes])
        }
      }
    } finally {
      inflightSync = null
    }
  })()

  return inflightSync
}

export type NewFavoritePlaceInput = {
  kind: FavoritePlaceKind
  name: string
  address: string
  x: number
  y: number
  coordSource?: 'pin' | 'gps' | 'juso' | 'search'
}

/** 즐겨찾기 장소 추가 (즉시 화면 반영 + 서버 저장) */
export async function addFavoritePlace(input: NewFavoritePlaceInput): Promise<FavoritePlace> {
  const tempId = `local-place-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const now = new Date().toISOString()
  const optimistic: FavoritePlace = {
    id: tempId,
    kind: input.kind,
    name: input.name.trim(),
    address: input.address.trim(),
    x: input.x,
    y: input.y,
    coordSource: input.coordSource ?? 'pin',
    createdAt: now,
    updatedAt: now,
  }

  const prev = getFavoritePlaces()
  const replacesHome = optimistic.kind === 'HOME' && prev.some((p) => p.kind === 'HOME')
  if (!replacesHome && prev.length >= MAX_FAVORITES) throw new FavoriteLimitError('장소')
  const nextList =
    optimistic.kind === 'HOME'
      ? [optimistic, ...prev.filter((p) => p.kind !== 'HOME')]
      : [optimistic, ...prev]
  writeJson(placesKey(), nextList)

  if (!isLoggedIn()) return optimistic

  try {
    const res = await apiFetch('/api/places', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: optimistic.kind,
        name: optimistic.name,
        address: optimistic.address,
        x: optimistic.x,
        y: optimistic.y,
        coordSource: optimistic.coordSource,
      }),
    })
    if (res.ok) {
      const { place } = (await res.json()) as { place: FavoritePlace }
      const current = getFavoritePlaces()
      const replaced = current.map((p) => (p.id === tempId ? place : p))
      writeJson(placesKey(), replaced)
      return place
    }
    if (res.status === 409) {
      writeJson(placesKey(), getFavoritePlaces().filter((p) => p.id !== tempId))
      throw new FavoriteLimitError('장소')
    }
  } catch (err) {
    if (err instanceof FavoriteLimitError) throw err
    /* 서버 미연결 시에도 로컬 저장분은 유지해요 */
  }
  return optimistic
}

/** 즐겨찾기 장소 수정 */
export async function updateFavoritePlace(
  id: string,
  patch: Partial<Pick<FavoritePlace, 'name' | 'address' | 'kind' | 'x' | 'y'>>,
): Promise<void> {
  const current = getFavoritePlaces()
  const updated = current.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: new Date().toISOString() } : p))
  writeJson(placesKey(), updated)

  if (!isLoggedIn() || id.startsWith('local-')) return
  try {
    const res = await apiFetch(`/api/places/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (res.ok) {
      const { place } = (await res.json()) as { place: FavoritePlace }
      writeJson(placesKey(), getFavoritePlaces().map((p) => (p.id === id ? place : p)))
    }
  } catch {
    /* 로컬 반영 유지 */
  }
}

/** 즐겨찾기 장소 삭제 */
export async function removeFavoritePlace(id: string): Promise<void> {
  writeJson(placesKey(), getFavoritePlaces().filter((p) => p.id !== id))
  if (!isLoggedIn() || id.startsWith('local-')) return
  try {
    await apiFetch(`/api/places/${encodeURIComponent(id)}`, { method: 'DELETE' })
  } catch {
    /* 로컬 반영 유지 */
  }
}

export type NewFavoriteRouteInput = {
  name: string
  dest: FavoriteRoute['dest']
  waypoints?: RouteWaypoint[]
  priority: RoutePriority
  avoid?: string[]
  hipass?: boolean
}

/** 경로 즐겨찾기 추가 (즉시 화면 반영 + 서버 저장) */
export async function addFavoriteRoute(input: NewFavoriteRouteInput): Promise<FavoriteRoute> {
  const tempId = `local-route-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const now = new Date().toISOString()
  const optimistic: FavoriteRoute = {
    id: tempId,
    name: input.name.trim(),
    dest: input.dest,
    waypoints: input.waypoints ?? [],
    priority: input.priority,
    avoid: input.avoid ?? [],
    hipass: Boolean(input.hipass),
    useCount: 0,
    lastUsedAt: null,
    createdAt: now,
    updatedAt: now,
  }

  if (getFavoriteRoutes().length >= MAX_FAVORITES) throw new FavoriteLimitError('경로')
  writeJson(routesKey(), [optimistic, ...getFavoriteRoutes()])

  if (!isLoggedIn()) return optimistic

  try {
    const res = await apiFetch('/api/saved-routes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: optimistic.name,
        dest: optimistic.dest,
        waypoints: optimistic.waypoints,
        priority: optimistic.priority,
        avoid: optimistic.avoid,
        hipass: optimistic.hipass,
      }),
    })
    if (res.ok) {
      const { route } = (await res.json()) as { route: FavoriteRoute }
      writeJson(routesKey(), getFavoriteRoutes().map((r) => (r.id === tempId ? route : r)))
      return route
    }
    if (res.status === 409) {
      writeJson(routesKey(), getFavoriteRoutes().filter((r) => r.id !== tempId))
      throw new FavoriteLimitError('경로')
    }
  } catch (err) {
    if (err instanceof FavoriteLimitError) throw err
    /* 서버 미연결 시에도 로컬 저장분은 유지해요 */
  }
  return optimistic
}

/** 경로 즐겨찾기 수정 (이름·옵션) */
export async function updateFavoriteRoute(
  id: string,
  patch: Partial<Pick<FavoriteRoute, 'name' | 'priority' | 'avoid' | 'hipass'>>,
): Promise<void> {
  writeJson(
    routesKey(),
    getFavoriteRoutes().map((r) => (r.id === id ? { ...r, ...patch, updatedAt: new Date().toISOString() } : r)),
  )
  if (!isLoggedIn() || id.startsWith('local-')) return
  try {
    const res = await apiFetch(`/api/saved-routes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (res.ok) {
      const { route } = (await res.json()) as { route: FavoriteRoute }
      writeJson(routesKey(), getFavoriteRoutes().map((r) => (r.id === id ? route : r)))
    }
  } catch {
    /* 로컬 반영 유지 */
  }
}

/** 경로 즐겨찾기 삭제 */
export async function removeFavoriteRoute(id: string): Promise<void> {
  writeJson(routesKey(), getFavoriteRoutes().filter((r) => r.id !== id))
  if (!isLoggedIn() || id.startsWith('local-')) return
  try {
    await apiFetch(`/api/saved-routes/${encodeURIComponent(id)}`, { method: 'DELETE' })
  } catch {
    /* 로컬 반영 유지 */
  }
}

export function subscribeFavorites(listener: () => void) {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === placesKey() || e.key === routesKey()) listener()
  }
  window.addEventListener(FAV_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(FAV_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** 즐겨찾기(장소·경로) 실시간 구독 훅 */
export function useFavorites() {
  const [allPlaces, setAllPlaces] = useState<FavoritePlace[]>(getFavoritePlaces)
  const [routes, setRoutes] = useState<FavoriteRoute[]>(getFavoriteRoutes)
  const [loading, setLoading] = useState(false)

  const refreshLocal = useCallback(() => {
    setAllPlaces(getFavoritePlaces())
    setRoutes(getFavoriteRoutes())
  }, [])

  const sync = useCallback(async () => {
    setLoading(true)
    try {
      await syncFavorites()
      refreshLocal()
    } finally {
      setLoading(false)
    }
  }, [refreshLocal])

  useEffect(() => {
    refreshLocal()
    void sync()
    const unsub = subscribeFavorites(refreshLocal)
    const onFocus = () => {
      refreshLocal()
      void syncFavorites()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      unsub()
      window.removeEventListener('focus', onFocus)
    }
  }, [refreshLocal, sync])

  const home = allPlaces.find((p) => p.kind === 'HOME') ?? null
  const places = allPlaces.filter((p) => p.kind !== 'HOME')

  return {
    home,
    places,
    allPlaces,
    routes,
    loading,
    sync,
    addPlace: addFavoritePlace,
    updatePlace: updateFavoritePlace,
    removePlace: removeFavoritePlace,
    addRoute: addFavoriteRoute,
    updateRoute: updateFavoriteRoute,
    removeRoute: removeFavoriteRoute,
  }
}
