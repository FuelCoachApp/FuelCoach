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

/* ---------- 엔진 목록을 차종 · 연료 · 구동방식으로 묶기 ---------- */
// 공공데이터는 같은 차도 타이어 크기·인승·빌트인캠마다 줄이 따로 있어서 늘어놓으면 너무 많아요.
// 화면은 '차종 · 연료 · 구동방식'(예: SUV · 경유 · 2WD)만 고르게 하고, 묶인 줄들 가운데 가운데 값(중앙값)의 공인연비를 써요.
export type Drive = '2WD' | '4WD' | 'AWD'
const RE_AWD = /\bAWD\b|xDrive|quattro|4MATIC|ALL4|4motion|HTRAC/i
const RE_4WD = /\b4WD\b|4X4|4륜/i
/** 구동방식 — 모델명에 없으면 국산 기본인 2WD 로 봐요 */
export function driveOf(m: Pick<CarModel, 'model'> & { trim?: string | null }): Drive {
  const text = `${m.trim ?? ''} ${m.model}`
  return RE_AWD.test(text) ? 'AWD' : RE_4WD.test(text) ? '4WD' : '2WD'
}

export type VariantGroup = {
  key: string
  vehicleType: VehicleType | null
  fuel: ServerFuel
  fuelGuessed: boolean
  drive: Drive
  /** 고르면 저장되는 대표 모델 (묶인 줄들의 공인연비 중앙값) */
  pick: CarModel
  /** 묶인 줄들의 복합연비 범위 */
  minKmL: number
  maxKmL: number
  /** 배기량들 (예: ['2.0', '2.2']) */
  engines: string[]
  /** 묶인 모델 id 들 (이미 고른 모델이 어느 묶음인지 표시) */
  ids: string[]
}
const FUEL_ORDER: ServerFuel[] = ['GASOLINE', 'DIESEL', 'LPG', 'HYBRID']
const DRIVE_ORDER: Drive[] = ['2WD', '4WD', 'AWD']
/** extraKey: 더 나눌 기준 (검색 결과처럼 여러 차·연식이 섞였을 때 제조사·차 이름·연식) */
export function groupVariants(models: CarModel[], extraKey: (m: CarModel) => string = () => ''): VariantGroup[] {
  const map = new Map<string, CarModel[]>()
  for (const m of models) {
    const key = [extraKey(m), m.vehicleType ?? '', m.fuel, driveOf(m)].join('|')
    map.set(key, [...(map.get(key) ?? []), m])
  }
  return [...map.entries()]
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => a.combinedKmL - b.combinedKmL)
      const pick = sorted[Math.floor((sorted.length - 1) / 2)]
      const engines = [...new Set(list.map((m) => (m.displacementCc ? (m.displacementCc / 1000).toFixed(1) : null)).filter(Boolean) as string[])].sort()
      return {
        key,
        vehicleType: pick.vehicleType,
        fuel: pick.fuel,
        fuelGuessed: list.every((m) => m.fuelGuessed),
        drive: driveOf(pick),
        pick,
        minKmL: sorted[0].combinedKmL,
        maxKmL: sorted[sorted.length - 1].combinedKmL,
        engines,
        ids: list.map((m) => m.id),
      }
    })
    .sort(
      (a, b) =>
        a.key.split('|')[0].localeCompare(b.key.split('|')[0], 'ko') ||
        FUEL_ORDER.indexOf(a.fuel) - FUEL_ORDER.indexOf(b.fuel) || DRIVE_ORDER.indexOf(a.drive) - DRIVE_ORDER.indexOf(b.drive) ||
        String(a.vehicleType).localeCompare(String(b.vehicleType)),
    )
}
export const fuelLabel = (f: ServerFuel, guessed = false) => (guessed ? `${FUEL_LABEL[f]}(추정)` : FUEL_LABEL[f])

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

/** 승합차 크기 — 고속도로 통행료 차종이 인승에 따라 달라져요 */
export type VanSize = 'small' | 'mid' | 'large'
export const VAN_SIZES: { value: VanSize; label: string }[] = [
  { value: 'small', label: '16인승 이하' },
  { value: 'mid', label: '17~32인승' },
  { value: 'large', label: '33인승 이상' },
]

export type TollInfo = {
  /** 카카오 길찾기 car_type (= 통행료 차종): 1 1종, 2 2종, 3 3종, 6 경차 */
  carType: number
  /** 카드 왼쪽 배지 (예: '1종', '경차') */
  badge: string
  /** 저장 · 표시용 이름 (예: '1종(승용차)') */
  label: string
  /** 카드 설명 */
  desc: string
  /** 연료 등에 따른 덧붙임 (하이브리드는 할인이 없어요 등) */
  note?: string
}

/** 경차 기준 배기량 (1,000cc 미만) */
const COMPACT_MAX_CC = 1000

/**
 * 고속도로 통행료 차종 (한국도로공사 기준)
 *   승용 · SUV · 16인승 이하 승합(카니발 · 스타리아) → 1종 / 경차(1,000cc 미만) → 1종 요금에서 50% 할인
 *   17~32인승 승합(쏠라티 · 카운티) → 2종 / 33인승 이상 승합(버스) → 3종
 *   하이브리드는 통행료 할인이 없어요 (할인은 전기 · 수소차만)
 * extra.cc: 고른 모델 배기량 — 1,000cc 미만이면 차종 버튼과 상관없이 경차로 봐요
 */
export function tollInfo(
  vehicleType: VehicleType,
  vanSize: VanSize = 'small',
  extra: { fuel?: Fuel | null; cc?: number | null } = {},
): TollInfo {
  const compactByCc = !!extra.cc && extra.cc > 0 && extra.cc < COMPACT_MAX_CC
  const note = extra.fuel === 'hybrid' ? '하이브리드는 통행료 할인 대상이 아니에요 (할인은 전기 · 수소차만). 일반 요금으로 계산해요.' : undefined
  let base: Omit<TollInfo, 'note'>
  if (vehicleType === 'compact' || compactByCc)
    base = {
      carType: 6, badge: '경차', label: '1종(경차 50% 할인)',
      desc: `${compactByCc && vehicleType !== 'compact' ? '배기량 1,000cc 미만이라 경차로 봐요. ' : ''}경차는 1종 요금에서 50% 할인돼요 (한국도로공사 기준). 경로 안내 때 할인된 통행료를 보여줘요.`,
    }
  else if (vehicleType === 'van' && vanSize === 'mid')
    base = { carType: 2, badge: '2종', label: '2종(17~32인승 승합)', desc: '17~32인승 승합차는 2종이에요 (한국도로공사 기준). 경로 안내 때 2종 통행료를 보여줘요.' }
  else if (vehicleType === 'van' && vanSize === 'large')
    base = { carType: 3, badge: '3종', label: '3종(33인승 이상 승합)', desc: '33인승 이상 승합차는 3종이에요 (한국도로공사 기준). 경로 안내 때 3종 통행료를 보여줘요.' }
  else if (vehicleType === 'van')
    base = { carType: 1, badge: '1종', label: '1종(16인승 이하 승합)', desc: '16인승 이하 승합차(카니발 · 스타리아)는 1종이에요 (한국도로공사 기준). 경로 안내 때 이 기준으로 통행료를 보여줘요.' }
  else if (vehicleType === 'suv')
    base = { carType: 1, badge: '1종', label: '1종(SUV)', desc: 'SUV는 승용차와 같은 1종이에요 (한국도로공사 기준). 경로 안내 때 이 기준으로 통행료를 보여줘요.' }
  else base = { carType: 1, badge: '1종', label: '1종(승용차)', desc: '승용차는 1종이에요 (한국도로공사 기준). 경로 안내 때 이 기준으로 통행료를 보여줘요.' }
  return note ? { ...base, note } : base
}

/** 저장된 통행료 이름('2종(17~32인승 승합)')에서 승합차 크기를 다시 읽어요 */
export const vanSizeFromToll = (tollClass?: string | null): VanSize =>
  tollClass?.startsWith('2종') ? 'mid' : tollClass?.startsWith('3종') ? 'large' : 'small'

export const tollClassFor = (vehicleType: VehicleType, vanSize?: VanSize, extra?: { fuel?: Fuel | null; cc?: number | null }) =>
  tollInfo(vehicleType, vanSize, extra).label
