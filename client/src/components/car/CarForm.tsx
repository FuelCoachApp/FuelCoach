// 내 차 입력 폼 — '내 차 설정', '하이브리드 유종 선택', '내 차 수정' 프레임이 함께 써요.
// mode='new'  : 차종 줄 없음, 평균 연비 카드 청록색
// mode='edit' : 차종 줄 있음, 평균 연비 카드 짙은 초록
//
// 제조사·모델·공인연비는 에너지공단 '자동차 표시연비' 공공데이터(서버 /api/car-models)에서 와요.
//   - 제조사를 고르고 → 모델은 시트에서 이름으로 검색해서 골라요 (예: '쏘렌토 디젤')
//   - 모델을 고르면 연료·차종도 그 데이터로 미리 골라 줘요 (모델명에 연료 표시가 없으면 연료는 직접)
//   - 목록에 없는 차(오래된 차 등)는 '목록에 내 차가 없어요' → 차 이름·공인연비·연식을 직접 적어요
//     (연비를 비워 두면 연료별 평균 연비로 계산)
// 서버에 데이터가 아직 없으면(data/load_car_models.py 실행 전) 예전 예시 목록으로 보여 줘요.
import { useEffect, useState } from 'react'
import { Badge, ChoiceChips, Icon, Select, TextField } from '../ui'
import {
  FUELS, HYBRID_FUELS, MANUFACTURERS, MODELS, VEHICLE_TYPES,
  type Fuel, type HybridFuel, type VehicleType,
} from '../../mocks/data'
import {
  AVERAGE_KML, VAN_SIZES, carModelTitle, parseManualKmL, tollInfo, toFormFuel, useCarMakers, type CarModel, type CarModelPick, type VanSize,
} from '../../lib/carModels'
import { CarModelSheet } from './CarModelSheet'
import './car.css'

export type CarFormValue = {
  vehicleType: VehicleType
  /** 공공데이터 제조사 이름(예: '기아') — 예시 목록일 때는 'hyundai' 같은 값 */
  maker: string
  /** 공공데이터 모델 id — 예시 목록일 때는 'avante-cn7' 같은 값, 안 골랐으면 '' */
  model: string
  /** 공공데이터에서 고른 모델 (없으면 null) */
  carModel?: CarModelPick | null
  /** '목록에 내 차가 없어요'를 눌렀으면 true → 아래 직접 적은 값으로 저장 */
  notListed?: boolean
  /** 목록에 없는 차: 차 이름 (선택, 예: '티볼리 에어 1.6 디젤') */
  manualName?: string
  /** 목록에 없는 차: 공인 복합연비 km/L (적은 글자 그대로 — 비우면 연료별 평균) */
  manualKmL?: string
  /** 목록에 없는 차: 연식 (선택) */
  manualYear?: number | null
  /** 아직 안 골랐으면 null */
  fuel: Fuel | null
  hybridFuel: HybridFuel | null
  /** 승합차 인승 → 고속도로 통행료 차종 (16인승 이하 1종 · 17~32인승 2종 · 33인승 이상 3종). 없으면 16인승 이하 */
  vanSize?: VanSize
}

export function CarForm({ mode, value, onChange, onOpenHybrid }: {
  mode: 'new' | 'edit'
  value: CarFormValue
  onChange: (v: CarFormValue) => void
  onOpenHybrid: () => void
}) {
  const { status, makers } = useCarMakers()
  // 서버에 공공데이터가 없거나 서버에 못 붙으면 예전 예시 목록으로 (불러오는 동안에는 공공데이터 화면 모양 그대로)
  const legacyMode = status === 'empty' || status === 'error'
  const catalog = !legacyMode
  const [sheetOpen, setSheetOpen] = useState(false)

  const set = <K extends keyof CarFormValue>(k: K, v: CarFormValue[K]) => onChange({ ...value, [k]: v })
  const hybridLabel = value.fuel === 'hybrid' && value.hybridFuel
    ? `하이브리드 · ${HYBRID_FUELS.find((h) => h.value === value.hybridFuel)!.short}`
    : '하이브리드'

  // 예시 목록으로 보여 줄 때: 제조사가 비어 있으면 첫 번째로 채워요
  useEffect(() => {
    if (!legacyMode) return
    if (MODELS[value.maker]) return
    const maker = MANUFACTURERS[0].value
    onChange({ ...value, maker, model: MODELS[maker][0].value, carModel: null, notListed: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  const legacyModel = (MODELS[value.maker] ?? []).find((m) => m.value === value.model)
  const picked = catalog ? value.carModel ?? null : null
  const makerInCatalog = makers.some((m) => m.maker === value.maker)
  // 예전 예시 목록으로 등록해 둔 차를 공공데이터 화면에서 고칠 때
  const oldPick = catalog && status === 'ready' && !picked && !makerInCatalog && legacyModel

  const handleMakerChange = (maker: string) =>
    catalog
      ? onChange({ ...value, maker, model: '', carModel: null, notListed: false })
      : onChange({ ...value, maker, model: MODELS[maker]?.[0]?.value ?? '', carModel: null, notListed: false })

  // 모델을 고르면 연료·차종을 그 데이터로 미리 골라요
  const handlePick = (m: CarModel | null, ctx: { family?: string; year?: number | null } = {}) => {
    setSheetOpen(false)
    // 목록에 없으면 → 보고 있던 차 이름·연식을 직접 입력 칸에 미리 채워요
    if (!m) {
      return onChange({
        ...value,
        model: '',
        carModel: null,
        notListed: true,
        manualName: value.manualName || ctx.family || '',
        manualYear: ctx.year ?? value.manualYear ?? null,
      })
    }
    const knownFuel = !m.fuelGuessed
    // 배기량 1,000cc 미만이면 경차예요 (통행료 50% 할인) — 데이터에 차종이 승용으로 돼 있어도 경차로 골라 둬요
    const isCompact = !!m.displacementCc && m.displacementCc > 0 && m.displacementCc < 1000
    onChange({
      ...value,
      maker: m.maker,
      model: m.id,
      carModel: m,
      notListed: false,
      vehicleType: isCompact ? 'compact' : (m.vehicleType ?? value.vehicleType),
      fuel: knownFuel ? toFormFuel(m.fuel) : value.fuel,
      hybridFuel: knownFuel ? (m.fuel === 'HYBRID' ? m.hybridFuel : null) : value.hybridFuel,
    })
  }

  // 하이브리드를 누르면 유종 선택 시트를 열어요
  const handleFuelChange = (fuel: Fuel) => (fuel === 'hybrid' ? onOpenHybrid() : onChange({ ...value, fuel, hybridFuel: null }))

  // 목록에 없는 차: 적은 연비 → 없으면 연료별 평균
  const manual = catalog && value.notListed ? parseManualKmL(value.manualKmL) : null
  const average = catalog && value.notListed && value.fuel ? AVERAGE_KML[value.fuel] : null
  const kmL = picked?.combinedKmL ?? legacyModel?.avgKmL ?? (typeof manual === 'number' ? manual : average)
  const kmLKind = picked ? 'official' : legacyModel ? 'example' : typeof manual === 'number' ? 'manual' : 'average'
  // 통행료 차종: 차종 버튼 · 승합차 인승 · 배기량(경차) · 연료(하이브리드)를 바꾸면 바로 바뀌어요
  //   내 차 수정에서는 늘 보이고, 처음 설정에서는 모델을 고른 뒤에 보여요 (그 전엔 차종을 몰라요)
  const toll =
    mode === 'edit' || picked || value.notListed || legacyModel
      ? tollInfo(value.vehicleType, value.vanSize, { fuel: value.fuel, cc: picked?.displacementCc })
      : null
  const thisYear = new Date().getFullYear()
  const yearOptions = [{ value: '', label: '모름' }, ...Array.from({ length: thisYear - 1999 }, (_, i) => ({ value: String(thisYear - i), label: `${thisYear - i}년식` }))]

  return (
    <>
      <h2 className="page-title" style={{ marginTop: 8 }}>어떤 차를 타세요?</h2>
      <p className="page-desc">연비 계산과 코칭 타이밍, 통행료 계산에 쓰여요.</p>

      {mode === 'edit' && (
        <div style={{ marginTop: 20 }}>
          <p className="field-label">차종</p>
          <ChoiceChips options={VEHICLE_TYPES} value={value.vehicleType} onChange={(v) => set('vehicleType', v)} />
          {/* 승합차는 인승에 따라 통행료 차종이 달라요 */}
          {value.vehicleType === 'van' && (
            <div style={{ marginTop: 12 }}>
              <p className="field-label">승합차 인승 <span className="hint">· 통행료 차종</span></p>
              <ChoiceChips fit nowrap options={VAN_SIZES} value={value.vanSize ?? 'small'} onChange={(v) => set('vanSize', v)} />
            </div>
          )}
        </div>
      )}

      {catalog ? (
        <div style={{ marginTop: mode === 'edit' ? 16 : 24 }}>
          <Select
            label="제조사"
            value={makerInCatalog ? value.maker : ''}
            placeholder={status === 'loading' ? '차종 목록을 불러오는 중…' : '제조사 선택'}
            options={makers.map((m) => ({ value: m.maker, label: m.maker }))}
            onChange={handleMakerChange}
          />
          <p className="field-label" style={{ marginTop: 14 }}>모델</p>
          <button
            type="button"
            className={`carpick-field ${picked ? '' : 'carpick-field--empty'}`}
            onClick={() => setSheetOpen(true)}
            disabled={!makerInCatalog}
            aria-haspopup="dialog"
          >
            <Icon name="search" size={18} />
            {picked ? (
              <span className="carpick-field__text">
                <b>{carModelTitle(picked)}</b>
                {picked.trim && (
                  // 제목에 이미 있는 엔진(예: '2.2 디젤')은 빼고 나머지만
                  <small>{picked.trim.split(' · ').filter((p) => !(picked.label ?? '').endsWith(p)).join(' · ')}</small>
                )}
              </span>
            ) : value.notListed && makerInCatalog ? (
              <span className="carpick-field__text">
                <b>{value.manualName?.trim() || '목록에 없는 차'}{value.manualYear ? ` · ${value.manualYear}년식` : ''}</b>
                <small>직접 입력 · 다시 누르면 목록에서 고를 수 있어요</small>
              </span>
            ) : (
              <span>{!makerInCatalog ? '제조사를 먼저 골라 주세요' : '차 이름 · 연식 · 엔진 고르기'}</span>
            )}
            <Icon name="chevronDown" size={18} />
          </button>
          {value.notListed && makerInCatalog && (
            <div className="manual-car">
              <TextField
                label="차 이름 (선택)"
                placeholder="예: 티볼리 에어 1.6 디젤"
                value={value.manualName ?? ''}
                maxLength={30}
                onChange={(v) => set('manualName', v)}
              />
              <div className="manual-car__row">
                <div className="manual-car__kml">
                  <TextField
                    label="공인 복합연비"
                    placeholder="예: 13.8"
                    inputMode="decimal"
                    maxLength={5}
                    value={value.manualKmL ?? ''}
                    onChange={(v) => set('manualKmL', v.replace(/[^0-9.,]/g, ''))}
                    trailing="km/L"
                    status={manual === 'bad' ? 'error' : 'default'}
                    help={manual === 'bad' ? '3~40 사이 숫자로 적어 주세요.' : undefined}
                  />
                </div>
                <div className="manual-car__year">
                  <Select
                    label="연식 (선택)"
                    value={value.manualYear ? String(value.manualYear) : ''}
                    options={yearOptions}
                    onChange={(v) => set('manualYear', v ? Number(v) : null)}
                  />
                </div>
              </div>
              <p className="hint">
                공인연비는 차 뒷유리·주유구 쪽의 ‘에너지소비효율’ 스티커나 설명서에 있어요. 인터넷에 ‘차 이름 + 연식 + 공인연비’로 검색해도 나와요.
                비워 두면 연료별 평균
                {value.fuel ? `(${FUELS.find((f) => f.value === value.fuel)?.label} ${AVERAGE_KML[value.fuel]}km/L)` : ''}으로 계산해요.
              </p>
            </div>
          )}
          {oldPick && (
            <p className="hint" style={{ marginTop: 8 }}>
              지금은 예전 예시 목록의 ‘{MANUFACTURERS.find((m) => m.value === value.maker)?.label} {oldPick.label}’로 저장돼 있어요. 공인연비 데이터로 바꾸려면 제조사·모델을 다시 골라 주세요.
            </p>
          )}
        </div>
      ) : (
        <div className="select-row" style={{ marginTop: mode === 'edit' ? 16 : 24 }}>
          <div style={{ flex: 1 }}>
            <Select label="제조사" value={value.maker} options={MANUFACTURERS} onChange={handleMakerChange} />
          </div>
          <div style={{ flex: 1 }}>
            <Select label="모델" value={value.model} options={MODELS[value.maker] ?? []} onChange={(v) => set('model', v)} />
          </div>
        </div>
      )}

      {kmL !== null && (
        <div className={`fuel-card ${mode === 'new' ? 'fuel-card--teal' : ''}`}>
          <div className="fuel-card__label">
            {{ official: '공인 복합연비', example: '이 차의 평균 연비', manual: '직접 적은 공인연비', average: '연료별 평균 연비' }[kmLKind]}{' '}
            <Badge tone="dark">{{ official: '정부 신고', example: '예시', manual: '직접 입력', average: '평균' }[kmLKind]}</Badge>
          </div>
          <div className="fuel-card__value">
            {kmL}
            <small>km/L</small>
          </div>
          {picked && (picked.cityKmL || picked.highwayKmL || picked.gradeLabel) && (
            <p className="fuel-card__sub">
              {[picked.cityKmL && `도심 ${picked.cityKmL}`, picked.highwayKmL && `고속 ${picked.highwayKmL}`, picked.gradeLabel && /등급$/.test(picked.gradeLabel) && picked.gradeLabel]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>
      )}

      <div style={{ marginTop: mode === 'new' ? (kmL !== null ? 32 : 24) : 16 }}>
        <p className="field-label">연료</p>
        <ChoiceChips
          fit
          nowrap
          value={value.fuel}
          onChange={handleFuelChange}
          options={FUELS.map((f) =>
            f.value === 'hybrid'
              ? { ...f, label: hybridLabel, trailing: value.fuel === 'hybrid' ? undefined : <Icon name="chevronDown" size={16} /> }
              : f,
          )}
        />
        <p className="hint" style={{ marginTop: 8 }}>
          {picked?.fuelGuessed
            ? '모델 이름에 연료가 적혀 있지 않아요 · 연료를 직접 골라 주세요'
            : '하이브리드를 고르면 유종을 한 번 더 선택해요 · 전기차는 아직 지원하지 않아요'}
        </p>
      </div>

      {toll && (
        <div className="toll-card">
          <span className="toll-card__class">{toll.badge}</span>
          <div>
            <b>고속도로 통행료 {toll.label}</b>
            <p>{toll.desc}</p>
            {toll.note && <p className="toll-card__note">{toll.note}</p>}
          </div>
        </div>
      )}

      {sheetOpen && makerInCatalog && (
        <CarModelSheet
          maker={value.maker}
          // 차종 버튼이 보이는 화면(내 차 수정·추가)에서는 고른 차종 모델만 보여 줘요
          vehicleType={mode === 'edit' ? value.vehicleType : null}
          selectedId={picked?.id ?? null}
          onPick={handlePick}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </>
  )
}

/** 저장 전에 확인: 공공데이터 목록에서 모델을 아직 안 골랐으면 안내 문구, 괜찮으면 null */
export function carFormProblem(v: CarFormValue) {
  if (!v.model && !v.notListed) return '모델을 골라 주세요. 목록에 없으면 ‘목록에 내 차가 없어요’를 눌러 주세요.'
  if (!v.fuel) return '연료를 골라 주세요.'
  if (v.fuel === 'hybrid' && !v.hybridFuel) return '하이브리드 유종을 골라 주세요.'
  if (v.notListed && parseManualKmL(v.manualKmL) === 'bad') return '공인연비는 3~40 사이 숫자로 적어 주세요. 모르면 비워 두세요.'
  return null
}

/* ---------------- 처음 설정 중인 값 임시 보관 ----------------
   '내 차 설정' ↔ '하이브리드 유종 선택' 프레임을 오가도 고른 값이 남아 있도록
   화면 밖(모듈)에 보관해요.
   TODO(데이터): 나중에 전역 상태(Context, Zustand 등)로 옮겨도 돼요. */
let carDraft: CarFormValue = {
  vehicleType: 'sedan',
  maker: '',
  model: '',
  carModel: null,
  notListed: false,
  manualName: '',
  manualKmL: '',
  manualYear: null,
  fuel: null,
  hybridFuel: null,
}

export function useCarDraft() {
  const [value, setValue] = useState(carDraft)
  const update = (next: CarFormValue) => {
    carDraft = next
    setValue(next)
  }
  return [value, update] as const
}
