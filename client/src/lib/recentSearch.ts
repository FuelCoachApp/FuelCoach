// 목적지 검색 '최근' 목록: 고른 장소를 이 기기(localStorage)에 계정별로 저장해요. 최근 고른 게 맨 위.
import { getUser } from './auth'

export type Place = { id: string; name: string; address: string; category?: string; x: number; y: number }
export type RecentPlace = Place & { count: number; at: number }

const MAX = 10
const key = () => `soz.recentSearch.${getUser()?.id ?? 'guest'}`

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
  return list
}

/** 고른 장소를 맨 위로 (이미 있으면 방문 횟수 +1) */
export function addRecent(place: Place): RecentPlace[] {
  const list = getRecent()
  const prev = list.find((r) => r.id === place.id)
  const next: RecentPlace = { ...place, count: (prev?.count ?? 0) + 1, at: Date.now() }
  return save([next, ...list.filter((r) => r.id !== place.id)].slice(0, MAX))
}

export function removeRecent(id: string): RecentPlace[] {
  return save(getRecent().filter((r) => r.id !== id))
}
