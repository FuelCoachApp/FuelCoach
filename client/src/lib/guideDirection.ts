// 길안내 방면을 카카오 데이터로 알 수 없을 때(이름 없는 골목 등), 돌고 나서 가는 쪽의 동 이름을 받아 와요.
//   예) "300미터 앞, 신부동 방면 좌회전입니다."
// 다음 안내가 2km 안으로 들어오면 한 번만 물어보고, 같은 지점은 다시 묻지 않아요.
import { useEffect, useRef, useState } from 'react'
import { apiFetch } from './auth'
import { distanceM, pointAlong, type LngLat } from './geo'
import { needsDirection, type GuideOnPath } from './guidance'

const cache = new Map<string, string>() // 안내 지점 → 동 이름 ('' 이면 못 찾음)
const AHEAD_M = 200 // 돌고 나서 이만큼 간 곳의 동 이름을 써요
const ASK_WITHIN_M = 2000

async function reverseAt([x, y]: LngLat): Promise<{ region: string; roadName: string }> {
  try {
    const res = await apiFetch(`/api/places/reverse?x=${x}&y=${y}`)
    if (!res.ok) return { region: '', roadName: '' }
    const body = (await res.json()) as { region?: string; roadName?: string }
    return { region: (body.region ?? '').trim(), roadName: (body.roadName ?? '').trim() }
  } catch {
    return { region: '', roadName: '' }
  }
}
const regionAt = async (p: LngLat) => (await reverseAt(p)).region

/** 지금 안내 지점들의 동 이름 (key: 'x,y') */
export function useGuideRegions(guides: (GuideOnPath | null)[], distM: number, path: LngLat[] | undefined, cum: number[] | undefined) {
  const [, bump] = useState(0)
  const want = guides.filter((g): g is GuideOnPath => !!g && !g.direction && needsDirection(g))
  const keys = want.map((g) => `${g.x},${g.y}`).join('|')
  const near = distM <= ASK_WITHIN_M
  useEffect(() => {
    if (!near || !path || !cum || path.length < 2) return
    let alive = true
    const total = cum[cum.length - 1]
    for (const g of want) {
      const key = `${g.x},${g.y}`
      if (cache.has(key)) continue
      cache.set(key, '') // 묻는 중 (두 번 묻지 않게)
      regionAt(pointAlong(path, cum, Math.min(total, g.alongM + AHEAD_M)).point).then((name) => {
        cache.set(key, name)
        if (alive && name) bump((n) => n + 1)
      })
    }
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, near, path, cum])
  return (g: GuideOnPath | null) => (g ? cache.get(`${g.x},${g.y}`) || null : null)
}

const HERE_EVERY_M = 150 // 이만큼 움직이면 현재 위치 이름을 다시 받아요

/** 지금 달리는 곳 이름 (주행 하단 바 '현위치'). 도로명이 없으면 동 이름 */
export function useHereName(pos: LngLat | null) {
  const [here, setHere] = useState<{ name: string; area: string } | null>(null)
  const asked = useRef<LngLat | null>(null)
  const busy = useRef(false)
  useEffect(() => {
    if (!pos || busy.current) return
    if (asked.current && distanceM(asked.current, pos) < HERE_EVERY_M) return
    asked.current = pos
    busy.current = true
    reverseAt(pos).then(({ roadName, region }) => {
      busy.current = false
      if (roadName || region) setHere({ name: roadName || region, area: roadName ? region : '' })
    })
  }, [pos])
  return here
}
