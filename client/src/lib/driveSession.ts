// 이번 주행 정보: 어디로(목적지), 무슨 차로(차량), 어떤 경로 옵션으로, 끝난 뒤 요약
// 경로 추천 → 차량 선택 → 주행 → 도착 화면이 이 값을 이어서 써요. 창을 닫으면 사라져요(sessionStorage).
import { createStore } from './store'
import type { LngLat } from './geo'
import { mockDestination, mockTrip } from '../mocks/data'

export type Fuel = 'GASOLINE' | 'DIESEL' | 'LPG' | 'HYBRID'
export type Priority = 'RECOMMEND' | 'TIME' | 'DISTANCE'

export type DriveVehicle = {
  id: string
  name: string
  spec: string
  fuel: Fuel
  hipass: boolean
  /** 카카오 길찾기 차종 (1 승용·SUV, 2 승합, 7 경차) */
  carType: number
  /** 임시 차량(렌트카·다른 사람 차) — 기록을 내 차와 따로 저장해요 */
  temp?: boolean
}

export type DriveDestination = { name: string; area: string; lngLat: LngLat }

export type RouteOptions = { priority: Priority; avoid: string[]; waypoints?: LngLat[] }

export type TripSummary = {
  destName: string
  distanceM: number
  durationS: number
  arrivedAt: number
  /** 목적지까지 가서 끝났는지 (중간에 '주행 종료'면 false) */
  arrived: boolean
}

type Session = {
  destination: DriveDestination
  vehicle: DriveVehicle | null
  /** 차량 선택 화면에서 만든 임시 차량 (다시 열어도 남아 있게) */
  tempVehicle: DriveVehicle | null
  options: RouteOptions
  summary: TripSummary | null
}

// 목적지는 경로 추천 화면의 '안내 시작'에서 채워요. 그 전(주행 화면만 바로 열 때)에는 목업 목적지예요.
const DEFAULT_SESSION: Session = {
  destination: { name: mockDestination.name, area: mockDestination.area, lngLat: mockTrip.destination },
  vehicle: null,
  tempVehicle: null,
  options: { priority: 'RECOMMEND', avoid: [] },
  summary: null,
}

export const driveSession = createStore<Session>('soz.driveSession', DEFAULT_SESSION, 'session')

export function updateDriveSession(patch: Partial<Session>) {
  driveSession.set((s) => ({ ...s, ...patch }))
}
