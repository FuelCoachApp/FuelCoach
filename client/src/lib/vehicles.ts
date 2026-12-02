// 내 차 목록 — 서버(/api/vehicles)와 동기화하고, 바꾸면 모든 화면(나의 정보·내 차 관리·주행)에 바로 반영돼요.
import { apiFetch, ApiError, getUser } from './auth'
import { createStore } from './store'
import { FUELS, HYBRID_FUELS, MANUFACTURERS, MODELS, VEHICLE_TYPES, type Fuel, type HybridFuel, type VehicleType } from '../mocks/data'
import type { CarFormValue } from '../components/car/CarForm'

export type ServerFuel = 'GASOLINE' | 'DIESEL' | 'LPG' | 'HYBRID'

export type Vehicle = {
  id: string
  nickname: string
  vehicleType: VehicleType
  maker: string
  model: string
  modelLabel: string
  fuel: ServerFuel
  hybridFuel: HybridFuel | null
  officialKmL: number | null
  tollClass: string
  kakaoCarType: number
  hipass: boolean
  isDefault: boolean
}

type State = { userId: string | null; list: Vehicle[]; loaded: boolean; error: string | null }

const store = createStore<State>('soz.vehicles', { userId: null, list: [], loaded: false, error: null })

/** 지금 로그인한 사람의 차 목록 (다른 계정 캐시는 무시) */
export function useVehicles() {
  const s = store.useValue()
  const uid = getUser()?.id ?? null
  return s.userId === uid ? s : { userId: uid, list: [], loaded: false, error: s.error }
}
export const getVehicles = () => (store.get().userId === (getUser()?.id ?? null) ? store.get().list : [])
export const getDefaultVehicle = () => getVehicles().find((v) => v.isDefault) ?? getVehicles()[0] ?? null

function setList(list: Vehicle[]) {
  store.set({ userId: getUser()?.id ?? null, list, loaded: true, error: null })
}

async function call(path: string, init: RequestInit = {}) {
  let res: Response
  try {
    res = await apiFetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers || {}) } })
  } catch {
    throw new ApiError('서버에 연결하지 못했어요. server 폴더에서 npm run dev 를 켜 주세요.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(body.message || `요청에 실패했어요. (HTTP ${res.status})`, body.field, body.error, res.status)
  return body
}

export async function refreshVehicles() {
  try {
    const body = await call('/api/vehicles')
    setList(body.vehicles ?? [])
  } catch (err) {
    store.set((s) => ({ ...s, error: (err as Error).message }))
  }
}

/** 화면 폼 값 → 서버에 보낼 값 */
export function formToVehicle(v: CarFormValue) {
  const model = (MODELS[v.maker] ?? []).find((m) => m.value === v.model)
  return {
    vehicleType: v.vehicleType,
    maker: v.maker,
    model: v.model,
    modelLabel: model?.label ?? '',
    officialKmL: model?.avgKmL ?? null,
    tollClass: model?.tollClass ?? '',
    fuel: (v.fuel ?? 'gasoline').toUpperCase() as ServerFuel,
    hybridFuel: v.fuel === 'hybrid' ? v.hybridFuel : null,
  }
}
/** 서버 값 → 화면 폼 값 */
export function vehicleToForm(v: Vehicle): CarFormValue {
  return {
    vehicleType: v.vehicleType,
    maker: v.maker || MANUFACTURERS[0].value,
    model: v.model,
    fuel: v.fuel.toLowerCase() as Fuel,
    hybridFuel: v.hybridFuel,
  }
}

export async function addVehicle(v: CarFormValue, opts: { isDefault?: boolean } = {}) {
  const body = await call('/api/vehicles', { method: 'POST', body: JSON.stringify({ ...formToVehicle(v), ...opts }) })
  setList(body.vehicles)
  return body.vehicle as Vehicle
}
export async function updateVehicle(id: string, v: CarFormValue) {
  const body = await call(`/api/vehicles/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(formToVehicle(v)) })
  setList(body.vehicles)
}
export async function setDefaultVehicle(id: string) {
  // 화면은 먼저 바꾸고(바로 반영), 서버 결과로 맞춰요
  setList(getVehicles().map((v) => ({ ...v, isDefault: v.id === id })))
  const body = await call(`/api/vehicles/${encodeURIComponent(id)}/default`, { method: 'POST' })
  setList(body.vehicles)
}
export async function removeVehicle(id: string) {
  const body = await call(`/api/vehicles/${encodeURIComponent(id)}`, { method: 'DELETE' })
  setList(body.vehicles)
}

/* ---------- 보여 주기용 글자 ---------- */
const label = <T extends string>(list: { value: T; label: string }[], v: string) => list.find((x) => x.value === v)?.label ?? ''
export const vehicleName = (v: Vehicle) => v.nickname || v.modelLabel || label(MANUFACTURERS, v.maker) || '내 차'
export const vehicleTypeLabel = (v: Vehicle) => label(VEHICLE_TYPES, v.vehicleType)
export const makerModelLabel = (v: Vehicle) => [label(MANUFACTURERS, v.maker), v.modelLabel].filter(Boolean).join(' ')
export function fuelLabel(v: Pick<Vehicle, 'fuel' | 'hybridFuel'>) {
  if (v.fuel === 'HYBRID') {
    const h = HYBRID_FUELS.find((x) => x.value === v.hybridFuel)
    return h ? `하이브리드 · ${h.short}` : '하이브리드'
  }
  return label(FUELS, v.fuel.toLowerCase())
}
export const vehicleSpec = (v: Vehicle) => [fuelLabel(v), v.tollClass && `통행료 ${v.tollClass.replace(/\(.*\)/, '')}`].filter(Boolean).join(' · ')
