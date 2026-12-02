// 내 주변 코칭 지점 (안심주행용) — 서버 GET /api/coaching-points/near
// 700m 넘게 움직일 때마다 반경 2km 안의 지점을 새로 받아요.
import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../lib/auth'
import { distanceM, type LngLat } from '../lib/geo'
import type { CoachPoint } from '../lib/coaching'

const RADIUS_M = 2000
const REFETCH_AFTER_M = 700

export function useNearbyCoaching(pos: LngLat | null) {
  const [points, setPoints] = useState<CoachPoint[]>([])
  const [error, setError] = useState<string | null>(null)
  const lastCenter = useRef<LngLat | null>(null)
  const busy = useRef(false)
  const ctrl = useRef<AbortController | null>(null)

  useEffect(() => () => ctrl.current?.abort(), [])

  useEffect(() => {
    if (!pos || busy.current) return
    if (lastCenter.current && distanceM(lastCenter.current, pos) < REFETCH_AFTER_M) return
    lastCenter.current = pos
    busy.current = true
    ctrl.current = new AbortController()
    const qs = new URLSearchParams({ x: String(pos[0]), y: String(pos[1]), radius: String(RADIUS_M) })
    apiFetch(`/api/coaching-points/near?${qs}`, { signal: ctrl.current.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.message || `서버 오류 (HTTP ${res.status})`)
        setPoints(((body.points ?? []) as CoachPoint[]).map((p) => ({ ...p, id: String(p.id) })))
        setError(null)
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return
        lastCenter.current = null // 다음 위치에서 다시 시도
        setError(err.message === 'Failed to fetch' ? '서버에 연결하지 못했어요' : err.message)
      })
      .finally(() => {
        busy.current = false
      })
  }, [pos])

  return { points, error }
}
