// 목적지 검색 '최근' 목록: 고른 장소를 이 기기(localStorage)에 계정별로 저장하고 모든 화면에 실시간 반영해요.
import { useEffect, useState } from 'react'
import { getUser } from './auth'

export type Place = { id: string; name: string; address: string; category?: string; x: number; y: number }
export type RecentPlace = Place & { count: number; at: number }

const MAX = 10
const RECENT_EVENT = 'soz:recent-change'
const key = () => `soz.recentSearch.${getUser()?.id ?? 'guest'}`

function notify() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(RECENT_EVENT))
  }
}

export function getRecent(): RecentPlace[] {
  try {
    const list = JSON.parse(localStorage.getItem(key()) || '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function save(list: RecentPlace[]) {
  try {
    localStorage.setItem(key(), JSON.stringify(list))
  } catch {
    /* 저장 못 해도 화면은 계속 써요 */
  }
  notify()
  return list
}

/** 고른 장소를 맨 위로 (이미 있으면 방문 횟수 +1) */
export function addRecent(place: Place): RecentPlace[] {
  const list = getRecent()
  const prev = list.find((r) => r.id === place.id || (r.name === place.name && Math.abs(r.x - place.x) < 0.0005 && Math.abs(r.y - place.y) < 0.0005))
  const next: RecentPlace = { ...place, id: prev?.id ?? place.id, count: (prev?.count ?? 0) + 1, at: Date.now() }
  return save([next, ...list.filter((r) => r.id !== next.id)].slice(0, MAX))
}

export function removeRecent(id: string): RecentPlace[] {
  return save(getRecent().filter((r) => r.id !== id))
}

export function subscribeRecent(listener: () => void) {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === key()) listener()
  }
  window.addEventListener(RECENT_EVENT, listener)
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', listener)
  return () => {
    window.removeEventListener(RECENT_EVENT, listener)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('focus', listener)
  }
}

/** 최근 목적지 실시간 구독 훅 — 검색·메인 등 어디서 바뀌어도 즉시 반영돼요 */
export function useRecentPlaces() {
  const [recent, setRecent] = useState<RecentPlace[]>(getRecent)
  useEffect(() => {
    setRecent(getRecent())
    return subscribeRecent(() => setRecent(getRecent()))
  }, [])
  return {
    recent,
    addRecent,
    removeRecent,
  }
}

/** 주소에서 '충남' 같은 앞부분을 빼고 짧게 */
export const shortAddress = (a?: string) => (a || '').replace(/^(충남|충청남도)\s*/, '')
