// 차종·공인연비 목록 — 에너지공단 '자동차 표시연비' 공공데이터 (서버 /api/car-models)
// 데이터를 아직 안 넣었으면(제조사 0곳) 화면은 예전 예시 목록(mocks/data.ts)으로 대신 보여 줘요.
import { useEffect, useState } from 'react'
import { apiFetch } from './auth'
import type { Fuel, HybridFuel, VehicleType } from '../mocks/data'

export type ServerFuel = 'GASOLINE' | 'DIESEL' | 'LPG' | 'HYBRID'

export type CarModel = {
  id: string
  maker: string
  model: string
  year: number | null
  fuel: ServerFuel
  hybridFuel: HybridFuel | null
  /** 모델명에 연료 표시가 없어 휘발유로 본 것 → 연료는 사람이 직접 고르게 해요 */
  fuelGuessed: boolean
  vehicleType: VehicleType | null
  combinedKmL: number
  cityKmL: number | null
  highwayKmL: number | null
  grade: number | null
  gradeLabel: string | null
}

/** 폼이 들고 있는 고른 모델 (저장된 차를 고칠 때는 이름·복합연비만 있을 수 있어요) */
export type CarModelPick = Pick<CarModel, 'id' | 'maker' | 'model' | 'combinedKmL'> & Partial<Omit<CarModel, 'id' | 'maker' | 'model' | 'combinedKmL'>>

export type CarMaker = { maker: string; count: number }
type MakersState = { status: 'loading' | 'ready' | 'empty' | 'error'; makers: CarMaker[] }

// 제조사 목록은 앱을 켜 있는 동안 한 번만 받아요
let makersCache: Promise<CarMaker[]> | null = null
function loadMakers() {
  if (!makersCache) {
    makersCache = apiFetch('/api/car-models/makers')
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return ((await res.json()).makers ?? []) as CarMaker[]
      })
      .catch((err) => {
        makersCache = null // 실패하면 다음에 다시 시도
        throw err
      })
  }
  return makersCache
}

export function useCarMakers(): MakersState {
  const [state, setState] = useState<MakersState>({ status: 'loading', makers: [] })
  useEffect(() => {
    let alive = true
    loadMakers()
      .then((makers) => alive && setState({ status: makers.length ? 'ready' : 'empty', makers }))
      .catch(() => alive && setState({ status: 'error', makers: [] }))
    return () => {
      alive = false
    }
  }, [])
  return state
}

export async function searchCarModels(maker: string, q: string, signal?: AbortSignal) {
  const qs = new URLSearchParams({ limit: '40' })
  if (maker) qs.set('maker', maker) // 비우면 모든 제조사에서 찾아요
  if (q.trim()) qs.set('q', q.trim())
  const res = await apiFetch(`/api/car-models?${qs}`, { signal })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.message || `모델 목록을 불러오지 못했어요. (HTTP ${res.status})`)
  return body as { models: CarModel[]; total: number }
}

/* ---------- 보여 주기용 ---------- */
export const toFormFuel = (f: ServerFuel) => f.toLowerCase() as Fuel

const FUEL_LABEL: Record<ServerFuel, string> = { GASOLINE: '휘발유', DIESEL: '경유', LPG: 'LPG', HYBRID: '하이브리드' }
export function carModelMeta(m: CarModelPick) {
  return [
    m.fuel && !m.fuelGuessed ? FUEL_LABEL[m.fuel] : null,
    `복합 ${m.combinedKmL}km/L`,
    m.gradeLabel && /등급$/.test(m.gradeLabel) ? m.gradeLabel : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** 고속도로 통행료 차종: 승용·SUV·16인승 이하 승합은 1종, 경차는 1종에서 50% 할인 */
export const tollClassFor = (vehicleType: VehicleType) => (vehicleType === 'compact' ? '1종(경차 50% 할인)' : '1종(소형차)')
