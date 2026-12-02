// 작은 저장소: 값을 브라우저(localStorage·sessionStorage)에 저장하고,
// 값이 바뀌면 그 값을 쓰는 모든 화면이 바로 다시 그려져요 (실시간 반영).
import { useSyncExternalStore } from 'react'

type Storage = 'local' | 'session'

export function createStore<T>(key: string, initial: T, storage: Storage = 'local') {
  const area = () => (storage === 'local' ? localStorage : sessionStorage)
  let value: T = initial
  try {
    const raw = area().getItem(key)
    if (raw !== null) {
      const saved = JSON.parse(raw)
      // 객체면 새로 생긴 항목의 기본값을 살려요
      value = Array.isArray(initial) || typeof initial !== 'object' || initial === null ? saved : { ...initial, ...saved }
    }
  } catch {
    /* 저장소를 못 쓰는 환경(시크릿 창 등)에서도 화면은 계속 돌아가요 */
  }
  const listeners = new Set<() => void>()

  const get = () => value
  const set = (next: T | ((prev: T) => T)) => {
    value = typeof next === 'function' ? (next as (p: T) => T)(value) : next
    try {
      area().setItem(key, JSON.stringify(value))
    } catch {
      /* 저장 못 해도 이번 실행에서는 계속 써요 */
    }
    listeners.forEach((l) => l())
  }
  const subscribe = (l: () => void) => {
    listeners.add(l)
    // 다른 탭에서 바꿔도 반영
    const onStorage = (e: StorageEvent) => {
      if (e.key !== key || e.newValue === null) return
      try {
        value = JSON.parse(e.newValue) as T
        l()
      } catch {
        /* 무시 */
      }
    }
    window.addEventListener('storage', onStorage)
    return () => {
      listeners.delete(l)
      window.removeEventListener('storage', onStorage)
    }
  }
  const useValue = () => useSyncExternalStore(subscribe, get, get)

  return { get, set, subscribe, useValue }
}
