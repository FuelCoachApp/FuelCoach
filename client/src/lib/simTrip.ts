// 모의 주행(?sim=1) 출발지. 화면에서 직접 고를 수 있어요 (목적지는 주행 정보의 목적지를 같이 써요).
// 창을 닫으면 처음 값(목업 출발지)으로 돌아가요.
import { createStore } from './store'
import type { LngLat } from './geo'
import { mockTrip } from '../mocks/data'

export type SimPlace = { name: string; lngLat: LngLat }

export const SIM_DEFAULT_ORIGIN: SimPlace = { name: '기본 출발지', lngLat: mockTrip.origin }

export const simOrigin = createStore<SimPlace>('soz.simOrigin', SIM_DEFAULT_ORIGIN, 'session')
