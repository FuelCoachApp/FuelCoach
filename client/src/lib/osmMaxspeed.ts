// 단속카메라 제한속도가 공공데이터에 비어 있을 때: OSM 도로의 제한속도(maxspeed)로 채워요
//   카메라 자리(경로 위) 15m 안 · 진행 방향과 35° 안으로 나란한 도로만 봐요 (옆 골목 · 교차 도로 제외)
//   그런 도로가 여럿인데 제한속도가 서로 다르면 짐작하지 않고 null. OSM 에도 없으면 null → 표지는 '단속' 그대로
import { angleDiff, bearingDeg, distanceM, type LngLat } from './geo'

const OVERPASS = 'https://overpass-api.de/api/interpreter'
type OsmWay = { tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }

/** '50' · '50 km/h' → 50 / 'KR:urban' · '30 mph' · 'none' → null */
export function parseMaxspeed(v: string | undefined): number | null {
  const m = v?.trim().match(/^(\d{2,3})(\s*km\/h)?$/)
  return m ? Number(m[1]) : null
}

const toXY = (o: LngLat, p: LngLat) => [(p[0] - o[0]) * Math.cos((o[1] * Math.PI) / 180) * 111320, (p[1] - o[1]) * 110540]
function distToSeg(p: LngLat, a: LngLat, b: LngLat) {
  const [bx, by] = toXY(a, b)
  const [px, py] = toXY(a, p)
  const L = bx * bx + by * by
  const t = L ? Math.max(0, Math.min(1, (px * bx + py * by) / L)) : 0
  return Math.hypot(px - t * bx, py - t * by)
}

/** 받은 OSM 도로들에서 카메라 자리 · 진행 방향에 맞는 제한속도 하나 (애매하면 null) */
export function pickMaxspeed(ways: OsmWay[], at: LngLat, heading: number): number | null {
  const found = new Set<number>()
  for (const w of ways) {
    const g = (w.geometry ?? []).map((n) => [n.lon, n.lat] as LngLat)
    const tags = w.tags ?? {}
    for (let i = 0; i + 1 < g.length; i++) {
      if (distanceM(g[i], g[i + 1]) < 1 || distToSeg(at, g[i], g[i + 1]) > 15) continue
      const b = bearingDeg(g[i], g[i + 1])
      let v: number | null = null
      if (angleDiff(b, heading) < 35) v = parseMaxspeed(tags['maxspeed:forward']) ?? parseMaxspeed(tags.maxspeed)
      else if (angleDiff(b, heading + 180) < 35) v = parseMaxspeed(tags['maxspeed:backward']) ?? parseMaxspeed(tags.maxspeed)
      if (v) found.add(v)
    }
  }
  return found.size === 1 ? [...found][0] : null
}

const cache = new Map<string, Promise<number | null>>()

/** 이 자리 · 방향 도로의 OSM 제한속도 (한 번 받은 건 기억해요) */
export function fetchOsmMaxspeed(at: LngLat, heading: number): Promise<number | null> {
  const key = `${at[0].toFixed(5)},${at[1].toFixed(5)},${Math.round(heading / 10)}`
  const hit = cache.get(key)
  if (hit) return hit
  const job = (async () => {
    const q = `[out:json][timeout:8];way(around:25,${at[1]},${at[0]})[highway][~"^maxspeed(:forward|:backward)?$"~"."];out tags geom;`
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 9000)
    try {
      const res = await fetch(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: q }), signal: ctrl.signal })
      if (!res.ok) throw new Error(String(res.status))
      const json = (await res.json()) as { elements?: OsmWay[] }
      return pickMaxspeed(json.elements ?? [], at, heading)
    } catch {
      cache.delete(key) // 네트워크 실패는 다음에 다시
      return null
    } finally {
      clearTimeout(timer)
    }
  })()
  cache.set(key, job)
  return job
}
