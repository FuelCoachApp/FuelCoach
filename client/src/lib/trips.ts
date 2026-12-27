// 주행 기록 — 주행이 끝나면 서버에 저장하고, 누적 합계를 다시 받아 모든 화면에 바로 반영해요.
import { apiFetch, getUser } from './auth'
import { createStore } from './store'

/** 이만큼(m)은 움직여야 주행으로 기록해요. 서버(services/fuelSaving.js)에도 같은 값이 있어요 */
export const MIN_TRIP_M = 300

export type TripSummary = {
  trips: number
  distanceM: number
  savedL: number
  savedWon: number
  byVehicle: Record<string, { distanceM: number; savedWon: number }>
}

export type CoachingEvent = {
  pointId?: string
  type: string
  at: number
  /** 알림 거리에 들어왔을 때 속도 */
  alertKmh?: number
  passKmh: number
  limitKmh: number | null
  followed: boolean
  /** 알림부터 지날 때까지 가장 세게 줄인 정도 (초당 km/h) */
  maxDecelKmhS?: number
  /** 초당 8km/h 넘게 줄임 = 브레이크 (탄력주행이 아님) */
  braked?: boolean
}

export type NewTrip = {
  startedAt: number
  endedAt: number
  vehicleId?: string | null
  originLabel?: string
  destLabel?: string
  distanceM: number
  durationS: number
  maxKmh?: number
  /** 급가속 횟수 */
  hardAccel?: number
  /** 급회전 횟수 (폰 자이로 · GPS 진행 방향으로 잰 것) */
  sharpTurn?: number
  coachingEvents: CoachingEvent[]
  /** 주행마다 앱이 만든 고유값 — 같은 주행을 여러 번 보내도 서버에 기록이 하나만 생겨요 (lib/activeTrip.ts) */
  clientKey?: string
}

const EMPTY: TripSummary = { trips: 0, distanceM: 0, savedL: 0, savedWon: 0, byVehicle: {} }
const store = createStore<{ userId: string | null; summary: TripSummary; loaded: boolean }>('soz.tripSummary', {
  userId: null,
  summary: EMPTY,
  loaded: false,
})

export function useTripSummary() {
  const s = store.useValue()
  const uid = getUser()?.id ?? null
  return s.userId === uid ? s : { userId: uid, summary: EMPTY, loaded: false }
}

export async function refreshTripSummary() {
  try {
    // 서버: GET /api/reports/summary → { totals, byVehicle, latestTrip, ... }
    const res = await apiFetch('/api/reports/summary')
    if (!res.ok) return
    const body = await res.json()
    const t = body.totals ?? {}
    const summary: TripSummary = {
      trips: t.trips ?? 0,
      distanceM: t.distanceM ?? 0,
      savedL: t.savedL ?? 0,
      savedWon: t.savedWon ?? 0,
      byVehicle: body.byVehicle ?? {},
    }
    store.set({ userId: getUser()?.id ?? null, summary, loaded: true })
  } catch {
    /* 서버가 꺼져 있으면 지난 값 그대로 */
  }
}

/** 주행 1건 저장(POST /api/trips) → 합계 새로고침. 서버가 기준 유가(내 설정)로 절감 금액을 계산해요.
 *  실패해도 주행 화면은 계속 넘어가요 */
export async function saveTrip(trip: NewTrip, opts: { keepalive?: boolean } = {}) {
  const iso = (t: number) => new Date(t).toISOString()
  try {
    const res = await apiFetch('/api/trips', {
      method: 'POST',
      // 앱이 닫히는 중에도 끝까지 보내요 (pagehide · 화면 꺼짐)
      ...(opts.keepalive ? { keepalive: true } : {}),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        startedAt: iso(trip.startedAt),
        endedAt: iso(trip.endedAt),
        ...(trip.vehicleId ? { vehicleId: trip.vehicleId } : {}),
        originLabel: trip.originLabel ?? '내 위치',
        destLabel: trip.destLabel ?? '',
        measured: { distanceM: Math.round(trip.distanceM), durationS: Math.round(trip.durationS), maxKmh: trip.maxKmh, hardAccel: trip.hardAccel, sharpTurn: trip.sharpTurn },
        coachingEvents: trip.coachingEvents.map((e) => ({ ...e, at: iso(e.at), limitKmh: e.limitKmh ?? undefined })),
        ...(trip.clientKey ? { clientKey: trip.clientKey } : {}),
      }),
    })
    if (!res.ok) return null
    const body = await res.json()
    refreshTripSummary()
    return body.trip as { id: string; savedWon: number; savedL: number }
  } catch {
    return null
  }
}

/* ---------- 보여 주기용 ---------- */
export const kmLabel = (m: number) => `${m >= 100_000 ? Math.round(m / 1000).toLocaleString('ko-KR') : (Math.round(m / 100) / 10).toLocaleString('ko-KR')}km`
export const wonLabel = (won: number) => `약 ${Math.round(won).toLocaleString('ko-KR')}원`
export function literLabel(l: number) {
  if (l > 0 && l < 0.01) return '0.01L 미만'
  return `${l >= 1 ? l.toFixed(1) : l.toFixed(2)}L`
}
