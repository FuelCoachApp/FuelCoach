// 연비 계산 유가 기준 — '전국 평균 자동' 또는 '직접 입력'. 절감 금액 계산에 써요.
// 직접 정한 값은 서버(내 정보 fuelPriceWon)에 저장돼서, 주행 기록을 저장할 때 서버가 그 값으로 계산해요.
// 자동이면 서버가 최근 전국 평균(오피넷, 없으면 기본값)으로 계산해요.
import { apiFetch, getUser, updateProfile } from './auth'
import { createStore } from './store'
import type { Vehicle } from './vehicles'

export type PriceFuel = 'GASOLINE' | 'DIESEL' | 'LPG'
export const PRICE_FUEL_LABEL: Record<PriceFuel, string> = { GASOLINE: '휘발유', DIESEL: '경유', LPG: 'LPG' }

type Latest = Record<PriceFuel, { won: number; date: string | null; source: 'opinet' | 'default' }>

// 서버(services/fuelSaving.js DEFAULT_PRICE)와 같은 기본값 — 오피넷 전국 평균 2026-12-04 기준
const DEFAULT_LATEST: Latest = {
  GASOLINE: { won: 1853, date: null, source: 'default' },
  DIESEL: { won: 1841, date: null, source: 'default' },
  LPG: { won: 1178, date: null, source: 'default' },
}

export const latestFuelPrices = createStore<Latest>('soz.fuelPriceLatest', DEFAULT_LATEST)
/** 직접 정한 값 (null 이면 자동). 로그인 정보와 같이 바뀌어요 */
export const manualFuelPrice = createStore<{ userId: string | null; won: number | null }>('soz.fuelPriceManual', {
  userId: null,
  won: null,
})

export function useManualFuelPrice() {
  const s = manualFuelPrice.useValue()
  const u = getUser()
  // 다른 계정 값이면 내 정보(로그인 때 받은 값)로
  return s.userId === (u?.id ?? null) ? s.won : u?.fuelPriceWon ?? null
}

/** 내 정보(서버)에서 받은 값으로 맞춰요 (나의 정보 화면을 열 때) */
export function syncManualFuelPrice(won: number | null | undefined) {
  manualFuelPrice.set({ userId: getUser()?.id ?? null, won: won ?? null })
}

/** 저장: 직접 입력이면 원/L, 자동이면 null → 서버 PATCH /api/auth/me */
export async function saveFuelPrice(won: number | null) {
  await updateProfile({ fuelPriceWon: won })
  syncManualFuelPrice(won)
}

export async function refreshFuelPrices() {
  try {
    const res = await apiFetch('/api/fuel-prices/latest')
    if (!res.ok) return
    const body = await res.json()
    if (body?.prices) latestFuelPrices.set({ ...DEFAULT_LATEST, ...body.prices })
  } catch {
    /* 기본값 사용 */
  }
}

/** 차의 연료로 유가 종류 고르기 (하이브리드는 휘발유 — 서버 계산과 같게) */
export function priceFuelOf(v: Pick<Vehicle, 'fuel'> | null): PriceFuel {
  if (!v) return 'GASOLINE'
  return v.fuel === 'DIESEL' || v.fuel === 'LPG' ? v.fuel : 'GASOLINE'
}
