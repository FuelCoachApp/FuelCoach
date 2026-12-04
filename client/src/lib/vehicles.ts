// 내 차 목록 — 서버(/api/vehicles)와 동기화하고, 바꾸면 모든 화면(나의 정보·내 차 관리·주행)에 바로 반영돼요.
import { apiFetch, ApiError, getUser } from './auth'
import { createStore } from './store'
import { FUELS, HYBRID_FUELS, MANUFACTURERS, MODELS, VEHICLE_TYPES, type Fuel, type HybridFuel, type VehicleType } from '../mocks/data'
import type { CarFormValue } from '../components/car/CarForm'
import { parseManualKmL, tollClassFor, tollInfo, vanSizeFromToll, type ServerFuel } from './carModels'

export type { ServerFuel }

export type Vehicle = {
  id: string
  nickname: string
  vehicleType: VehicleType
  maker: string
  model: string
  modelLabel: string
  /** 공공데이터(차종·공인연비 목록)에서 고른 모델 id — 없으면 null */
  carModelId: string | null
  /** 공공데이터 모델의 출시년도 */
  modelYear: number | null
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

/** 화면 폼 값 → 서버에 보낼 값
 *  공공데이터에서 고른 모델이면 carModelId만 믿고, 이름·공인연비는 서버가 그 데이터로 다시 채워요. */
export function formToVehicle(v: CarFormValue) {
  const base = {
    vehicleType: v.vehicleType,
    fuel: (v.fuel ?? 'gasoline').toUpperCase() as ServerFuel,
    hybridFuel: v.fuel === 'hybrid' ? v.hybridFuel : null,
  }
  if (v.carModel) {
    return {
      ...base,
      carModelId: v.carModel.id,
      modelYear: v.carModel.year ?? null, // 내 차 연식 (고른 해)
      maker: v.carModel.maker,
      model: v.carModel.model,
      modelLabel: v.carModel.label || v.carModel.model,
      officialKmL: v.carModel.combinedKmL,
      tollClass: tollClassFor(v.vehicleType, v.vanSize, { fuel: v.fuel, cc: v.carModel.displacementCc }),
    }
  }
  // '목록에 내 차가 없어요' → 사람이 적은 이름·연식·공인연비 (연비를 비우면 서버가 연료별 평균으로 계산)
  if (v.notListed) {
    const kml = parseManualKmL(v.manualKmL)
    return {
      ...base,
      carModelId: null,
      modelYear: v.manualYear ?? null,
      maker: v.maker,
      model: '',
      modelLabel: (v.manualName ?? '').trim().slice(0, 30),
      officialKmL: typeof kml === 'number' ? kml : null,
      tollClass: tollClassFor(v.vehicleType, v.vanSize, { fuel: v.fuel }),
    }
  }
  // 예시 목록에서 골랐을 때(예전 방식)
  const legacy = (MODELS[v.maker] ?? []).find((m) => m.value === v.model)
  return {
    ...base,
    carModelId: null,
    modelYear: null,
    maker: v.maker,
    model: legacy ? v.model : '',
    modelLabel: legacy?.label ?? '',
    officialKmL: legacy?.avgKmL ?? null,
    tollClass: tollClassFor(v.vehicleType, v.vanSize, { fuel: v.fuel }),
  }
}
/** 서버 값 → 화면 폼 값 */
export function vehicleToForm(v: Vehicle): CarFormValue {
  return {
    vehicleType: v.vehicleType,
    maker: v.maker,
    model: v.carModelId ?? v.model,
    carModel: v.carModelId
      ? { id: v.carModelId, maker: v.maker, model: v.model, label: v.modelLabel || v.model, year: v.modelYear, combinedKmL: v.officialKmL ?? 0 }
      : null,
    notListed: !v.carModelId && !v.model,
    // 목록에 없는 차로 저장했으면 적어 둔 값을 다시 채워요
    manualName: !v.carModelId && !v.model ? v.modelLabel : '',
    manualKmL: !v.carModelId && !v.model && v.officialKmL ? String(v.officialKmL) : '',
    manualYear: !v.carModelId && !v.model ? v.modelYear : null,
    fuel: v.fuel.toLowerCase() as Fuel,
    hybridFuel: v.hybridFuel,
    vanSize: vanSizeFromToll(v.tollClass),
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

/** 이 차의 고속도로 통행료 차종 — 저장된 통행료 이름(승합차 인승)까지 봐요 */
export const vehicleToll = (v: Pick<Vehicle, 'vehicleType' | 'tollClass'> & Partial<Pick<Vehicle, 'fuel'>>) =>
  tollInfo(v.tollClass?.includes('경차') ? 'compact' : v.vehicleType, vanSizeFromToll(v.tollClass), { fuel: v.fuel === 'HYBRID' ? 'hybrid' : null })
/** 길찾기에 넘길 카카오 차종 (통행료 차종) */
export const vehicleCarType = (v: Pick<Vehicle, 'vehicleType' | 'tollClass'> | null | undefined) => (v ? vehicleToll(v).carType : 1)

/* ---------- 보여 주기용 글자 ---------- */
const label = <T extends string>(list: { value: T; label: string }[], v: string) => list.find((x) => x.value === v)?.label ?? ''
// 공공데이터 제조사는 이름 그대로('기아'), 예시 목록은 'hyundai' → '현대'
const makerLabel = (v: Vehicle) => label(MANUFACTURERS, v.maker) || v.maker
export const vehicleName = (v: Vehicle) => v.nickname || v.modelLabel || makerLabel(v) || '내 차'
export const vehicleTypeLabel = (v: Vehicle) => label(VEHICLE_TYPES, v.vehicleType)
export const makerModelLabel = (v: Vehicle) =>
  [makerLabel(v), v.modelLabel, v.modelYear ? `(${v.modelYear}년식)` : null].filter(Boolean).join(' ')
export function fuelLabel(v: Pick<Vehicle, 'fuel' | 'hybridFuel'>) {
  if (v.fuel === 'HYBRID') {
    const h = HYBRID_FUELS.find((x) => x.value === v.hybridFuel)
    return h ? `하이브리드 · ${h.short}` : '하이브리드'
  }
  return label(FUELS, v.fuel.toLowerCase())
}
export const vehicleSpec = (v: Vehicle) =>
  [v.modelYear ? `${v.modelYear}년식` : null, fuelLabel(v), `통행료 ${vehicleToll(v).badge}`].filter(Boolean).join(' · ')
