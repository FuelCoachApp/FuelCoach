// 차종·공인연비 목록 — 에너지공단 자동차 표시연비 (서버 /api/car-models, data/load_car_models.py 로 채워요)
// 화면은 제조사 → 차 이름(카니발) → 연식(2020) → 엔진(2.2 디젤 · 9인승) 순서로 골라요.
// 데이터를 아직 안 넣었으면(제조사 0곳) 화면은 예전 예시 목록(mocks/data.ts)으로 대신 보여 줘요.
import { useEffect, useState } from 'react'
import { apiFetch } from './auth'
import type { Fuel, HybridFuel, VehicleType } from '../mocks/data'

export type ServerFuel = 'GASOLINE' | 'DIESEL' | 'LPG' | 'HYBRID'

export type CarModel = {
  id: string
  maker: string
  /** 모델명 그대로 (예: '카니발 2.2디젤 9인승 (18" 타이어)') */
  model: string
  /** 차 이름 (예: '카니발', '3시리즈') */
  family: string
  /** 읽기 쉬운 세부 (예: '2.2 디젤 · 9인승 · 18인치') */
  trim: string | null
  /** 짧은 이름 (예: '카니발 2.2 디젤') */
  label: string
  /** 출시년도 */
  year: number | null
  displacementCc: number | null
  transmission: string | null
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
/** years: 출시년도들(최신 먼저), noYear: 연식 표시가 없는 모델 수 */
export type CarFamily = { family: string; count: number; noYear: number; years: number[] }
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

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch(path, { signal })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.message || `목록을 불러오지 못했어요. (HTTP ${res.status})`)
  return body as T
}

/** 제조사의 차 이름 목록 (연식들 포함) */
export const fetchCarFamilies = (maker: string, type: VehicleType | null, signal?: AbortSignal) =>
  getJson<{ families: CarFamily[] }>(
    `/api/car-models/families?${new URLSearchParams(type ? { maker, type } : { maker })}`,
    signal,
  ).then((b) => b.families)

/** 한 차·한 연식의 엔진(세부 모델) 목록 — year 가 null 이면 연식 상관없이 */
export function fetchCarVariants(maker: string, family: string, year: number | 'none' | null, type: VehicleType | null, signal?: AbortSignal) {
  const qs = new URLSearchParams({ maker, family, limit: '80' })
  if (year !== null) qs.set('year', String(year))
  if (type) qs.set('type', type)
  return getJson<{ models: CarModel[]; total: number }>(`/api/car-models?${qs}`, signal)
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

/** 고른 모델을 한 줄로 (예: '카니발 2.2 디젤 · 2020년식') */
export const carModelTitle = (m: CarModelPick) => [m.label || m.model, m.year ? `${m.year}년식` : null].filter(Boolean).join(' · ')

/** 목록에 없는 차를 연비 없이 저장하면 서버가 쓰는 연료별 평균 (server/src/services/fuelSaving.js DEFAULT_KML 과 같게) */
export const AVERAGE_KML: Record<Fuel, number> = { gasoline: 12, diesel: 14, lpg: 9, hybrid: 17 }

/** 직접 적은 공인연비: 비었으면 null, 3~40 숫자면 그 값, 아니면 'bad' */
export function parseManualKmL(text?: string): number | null | 'bad' {
  const t = (text ?? '').trim().replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 3 && n <= 40 ? Math.round(n * 10) / 10 : 'bad'
}

/** 고속도로 통행료 차종 (한국도로공사): 승용·SUV·16인승 이하 승합(카니발·스타리아)은 1종, 경차는 1종에서 50% 할인 */
export const tollClassFor = (vehicleType: VehicleType) =>
  vehicleType === 'compact' ? '1종(경차 50% 할인)' : vehicleType === 'van' ? '1종(16인승 이하 승합)' : '1종(승용차)'
