// 경로 앞 제한속도가 낮아지는 곳 (LIMIT) — lib/limitDrops.ts
//   내 위치 앞 2km 를 150m 갈 때마다 · 차로 타일을 새로 받을 때마다 다시 읽어요.
//   한 번 찾은 지점은 지나간 뒤에도 두어요 (주행 기록의 코칭 결과에 남게). 경로가 바뀌면(재탐색) 처음부터
import { useMemo, useRef, useSyncExternalStore } from 'react'
import type { CoachPoint } from '../lib/coaching'
import type { LngLat } from '../lib/geo'
import { findLimitDrops, limitDropPoints, limitProfile } from '../lib/limitDrops'
import { currentRoadLanes, laneDataVersion, subscribeLaneData } from '../lib/osmLanes'

const AHEAD_M = 2000
const BEHIND_M = 300 // 지금 달리는 길의 제한속도를 알려면 조금 뒤부터
const RESCAN_M = 150

type Pt = CoachPoint & { alongM: number }

export function useLimitDrops(path: LngLat[] | undefined, cum: number[] | undefined, others: Pt[] | undefined, myAlong: number) {
  const lanesVer = useSyncExternalStore(subscribeLaneData, laneDataVersion)
  const found = useRef<{ path?: LngLat[]; points: Map<string, Pt> }>({ points: new Map() })
  const bucket = Math.floor(myAlong / RESCAN_M)
  return useMemo(() => {
    if (!path || !cum || cum.length < 2) return []
    if (found.current.path !== path) found.current = { path, points: new Map() }
    const from = Math.max(0, bucket * RESCAN_M - BEHIND_M)
    const to = bucket * RESCAN_M + AHEAD_M
    const samples = limitProfile(path, cum, from, to, (p, h) => currentRoadLanes(p, h)?.speedLimit ?? null)
    const fresh = limitDropPoints(path, cum, findLimitDrops(samples), others ?? [])
    // 이번에 읽은 범위 안은 새 결과로 바꿔요 (타일을 더 받아서 달라졌을 수 있어요). 뒤(지나온 곳)는 그대로
    const points = found.current.points
    for (const [id, p] of points) if (p.alongM > from + BEHIND_M && p.alongM <= to) points.delete(id)
    for (const p of fresh) if (!points.has(p.id)) points.set(p.id, p)
    return [...points.values()].sort((a, b) => a.alongM - b.alongM)
    // lanesVer: 앞 칸 차로 타일을 다 받으면 다시 읽어요
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, cum, others, bucket, lanesVer])
}
