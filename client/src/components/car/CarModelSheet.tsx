// 모델 고르기 시트 — 차 이름 → 연식 → 엔진 순서로 좁혀요
//   1) 차 이름: '카니발', '쏘렌토'… (위 칸에 치면 바로 걸러져요. 차 이름에 없으면 세부 모델·다른 제조사까지 찾아요)
//   2) 연식: 내 차 연식(2026 … 가장 오래된 자료의 해)
//      에너지공단 자료의 '출시연도'는 그 엔진이 처음 신고된 해라서, 같은 차라도 해마다 있지 않아요.
//      그래서 고른 연식 '이전에 가장 최근 신고된 해'의 연비를 보여 줘요 (예: 2020년식 티볼리 → 2019년 신고)
//      자료보다 오래된 차는 가장 오래된 자료를 보여 주면서 '목록에 내 차가 없어요'를 안내해요
//   3) 차종 · 연료 · 구동방식: 'SUV · 경유 · 2WD' + 공인 복합연비
// 공공데이터는 같은 차도 타이어·인승·빌트인캠마다 줄이 나뉘어 있어서, 차종·연료·구동방식으로만 묶어 보여 줘요 (lib/carModels groupVariants).
import { useEffect, useMemo, useRef, useState } from 'react'
import { BottomSheet, Icon } from '../ui'
import {
  fetchCarFamilies, fetchCarVariants, fuelLabel, groupVariants, searchCarModels, type CarFamily, type CarModel, type VariantGroup,
} from '../../lib/carModels'
import { VEHICLE_TYPES, type VehicleType } from '../../mocks/data'

type Props = {
  maker: string
  /** 폼에서 고른 차종(승용·SUV·경차·승합) — 그 차종 모델만 보여 줘요 (없으면 전체) */
  vehicleType?: VehicleType | null
  selectedId: string | null
  /** null = 목록에 내 차가 없어요 → 보고 있던 차 이름·연식을 같이 넘겨서 직접 입력 칸에 미리 채워요 */
  onPick: (m: CarModel | null, ctx?: { family?: string; year?: number | null }) => void
  onClose: () => void
}

type Step =
  | { kind: 'family' }
  | { kind: 'year'; family: CarFamily }
  /** carYear: 사람이 고른 내 차 연식, certYear: 실제로 불러올 신고 연도 */
  | { kind: 'variant'; family: CarFamily; carYear: number | null; certYear: number | 'none' | null; note?: string }

const OLDEST_YEAR = 2010 // data/load_car_models.py 의 --from-year 와 같게
const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase()
const yearRange = (years: number[]) =>
  years.length ? (years.length === 1 ? `${years[0]}년` : `${years[years.length - 1]}~${years[0]}년`) : '연식 정보 없음'

export function CarModelSheet({ maker, vehicleType = null, selectedId, onPick, onClose }: Props) {
  const [step, setStep] = useState<Step>({ kind: 'family' })
  // 차종 거르기: 처음엔 폼에서 고른 차종, '전체 차종 보기'를 누르면 풀어요
  const [typeFilter, setTypeFilter] = useState<VehicleType | null>(vehicleType)
  const typeLabel = VEHICLE_TYPES.find((t) => t.value === typeFilter)?.label
  const [q, setQ] = useState('')
  const [families, setFamilies] = useState<CarFamily[] | null>(null)
  const [variants, setVariants] = useState<CarModel[] | null>(null)
  const [found, setFound] = useState<{ models: CarModel[]; elsewhere: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const fail = (err: Error) => {
    if (err.name !== 'AbortError') setError(err.message === 'Failed to fetch' ? '서버에 연결하지 못했어요.' : err.message)
  }

  // 1) 이 제조사의 차 이름 목록 (차종으로 거른 것)
  useEffect(() => {
    const ctrl = new AbortController()
    setFamilies(null)
    setStep({ kind: 'family' })
    fetchCarFamilies(maker, typeFilter, ctrl.signal).then(setFamilies).catch(fail)
    return () => ctrl.abort()
  }, [maker, typeFilter])

  // 3) 엔진 목록
  useEffect(() => {
    if (step.kind !== 'variant') return
    const ctrl = new AbortController()
    setVariants(null)
    fetchCarVariants(maker, step.family.family, step.certYear, typeFilter, ctrl.signal).then((b) => setVariants(b.models)).catch(fail)
    return () => ctrl.abort()
  }, [maker, step, typeFilter])

  // 단계가 바뀌면 목록을 맨 위로
  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 })
  }, [step])

  const shownFamilies = useMemo(() => {
    if (!families) return []
    const key = squash(q)
    return key ? families.filter((f) => squash(f.family).includes(key)) : families
  }, [families, q])

  // 차 이름에 없는 말을 치면 → 이 제조사의 세부 모델에서, 그래도 없으면 다른 제조사에서 찾아요
  useEffect(() => {
    setFound(null)
    if (!q.trim() || !families || shownFamilies.length) return
    const ctrl = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const here = await searchCarModels(maker, q, ctrl.signal)
        if (here.models.length) return setFound({ models: here.models, elsewhere: false })
        const all = await searchCarModels('', q, ctrl.signal)
        setFound({ models: all.models.slice(0, 12), elsewhere: true })
      } catch (err) {
        fail(err as Error)
      }
    }, 300)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [maker, q, families, shownFamilies.length])

  const openFamily = (f: CarFamily) => {
    setError(null)
    // 연식 정보가 없는 데이터(CSV)면 연식 단계는 건너뛰어요
    if (f.years.length === 0) return setStep({ kind: 'variant', family: f, carYear: null, certYear: null })
    setStep({ kind: 'year', family: f })
  }
  // 내 차 연식 → 그해까지 가장 최근에 신고된 연비 (years 는 최신 먼저)
  const chooseYear = (f: CarFamily, carYear: number) => {
    const cert = f.years.find((y) => y <= carYear)
    if (cert === undefined) {
      const oldest = f.years[f.years.length - 1]
      return setStep({
        kind: 'variant', family: f, carYear, certYear: oldest,
        note: `${carYear}년식 자료는 없어서 가장 오래된 ${oldest}년 자료를 보여 드려요. 엔진(배기량·연료)이 다르면 아래 ‘목록에 내 차가 없어요’를 눌러 주세요.`,
      })
    }
    setStep({
      kind: 'variant', family: f, carYear, certYear: cert,
      note: cert !== carYear ? `${carYear}년식은 ${cert}년에 신고된 연비를 그대로 써요.` : undefined,
    })
  }
  const back = () => {
    setError(null)
    if (step.kind === 'variant' && step.family.years.length) return setStep({ kind: 'year', family: step.family })
    setStep({ kind: 'family' })
  }
  // 연식 버튼: 올해부터 2010년식까지 (자료보다 오래된 해는 흐리게 — 눌러도 가장 가까운 자료와 '목록에 없어요'를 안내)
  const thisYear = new Date().getFullYear()
  const yearButtons = (f: CarFamily) => {
    const top = Math.max(thisYear, f.years[0])
    const bottom = Math.min(OLDEST_YEAR, f.years[f.years.length - 1])
    return Array.from({ length: top - bottom + 1 }, (_, i) => top - i)
  }

  const title =
    step.kind === 'family'
      ? '모델 고르기'
      : step.kind === 'year'
        ? step.family.family
        : `${step.family.family}${step.carYear ? ` · ${step.carYear}년식` : ''}`
  const desc =
    step.kind === 'family'
      ? `${maker}${typeLabel ? ` · ${typeLabel}` : ''} · 차 이름을 골라 주세요`
      : step.kind === 'year'
        ? '내 차 연식을 골라 주세요. 그해에 맞는 공인연비를 찾아 드려요.'
        : '연료와 구동방식을 골라 주세요. 오른쪽 숫자는 공인 복합연비예요.'

  const typeName = (t: VehicleType | null) => VEHICLE_TYPES.find((v) => v.value === t)?.label
  const groups = useMemo(() => (variants ? groupVariants(variants) : []), [variants])
  const manyTypes = new Set(groups.map((g) => g.vehicleType)).size > 1
  // 묶음을 고르면 대표 모델(공인연비 중앙값)을 저장하고, 이름은 '쏘렌토 · 경유 · 2WD'로 보여 줘요
  const pickGroup = (g: VariantGroup) => {
    const name = [g.pick.family, fuelLabel(g.fuel, g.fuelGuessed), g.drive].join(' · ')
    // 연식 단계에서 골랐으면 내 차 연식으로 저장해요 (신고 연도가 아니라)
    const year = step.kind === 'variant' && step.carYear ? step.carYear : g.pick.year
    onPick({ ...g.pick, label: name, trim: null, year })
  }
  const foundGroups = useMemo(
    () => (found ? groupVariants(found.models, (m) => `${m.maker}|${m.family}|${m.year ?? ''}`) : []),
    [found],
  )
  const groupRow = (g: VariantGroup) => {
    const on = selectedId !== null && g.ids.includes(selectedId)
    return (
      <button
        key={g.key}
        type="button"
        role="option"
        aria-selected={Boolean(on)}
        className={`carpick-variant ${on ? 'carpick-variant--on' : ''}`}
        onClick={() => pickGroup(g)}
      >
        <span className="carpick-variant__body">
          <b>{[manyTypes ? typeName(g.vehicleType) : null, fuelLabel(g.fuel, g.fuelGuessed), g.drive].filter(Boolean).join(' · ')}</b>
          <small>
            {[g.engines.length ? `${g.engines.join(' · ')}L` : null, g.minKmL !== g.maxKmL ? `${g.minKmL}~${g.maxKmL}km/L 중 가운데 값` : null]
              .filter(Boolean)
              .join(' · ') || '공인 복합연비'}
          </small>
        </span>
        <span className="carpick-variant__kml">
          <strong>{g.pick.combinedKmL}</strong>
          <small>km/L</small>
        </span>
      </button>
    )
  }

  // 검색 결과: 차 이름 · 연식 · 연료 · 구동방식
  const foundRow = (g: VariantGroup) => (
    <button
      key={g.key}
      type="button"
      role="option"
      aria-selected={selectedId !== null && g.ids.includes(selectedId)}
      className={`carpick-variant ${selectedId !== null && g.ids.includes(selectedId) ? 'carpick-variant--on' : ''}`}
      onClick={() => pickGroup(g)}
    >
      <span className="carpick-variant__body">
        <b>{[g.pick.family, g.pick.year ? `${g.pick.year}년` : null, fuelLabel(g.fuel, g.fuelGuessed), g.drive].filter(Boolean).join(' · ')}</b>
        <small>{[g.pick.maker, typeName(g.vehicleType)].filter(Boolean).join(' · ')}</small>
      </span>
      <span className="carpick-variant__kml">
        <strong>{g.pick.combinedKmL}</strong>
        <small>km/L</small>
      </span>
    </button>
  )

  return (
    <BottomSheet backdrop onClose={onClose} label="모델 고르기">
      <div className="carpick-head">
        {step.kind !== 'family' && (
          <button type="button" className="carpick-back" onClick={back} aria-label="이전 단계">
            <Icon name="back" size={20} strokeWidth={2.4} />
          </button>
        )}
        <div>
          <h2 className="sheet__title">{title}</h2>
          <p className="sheet__desc">{desc}</p>
        </div>
      </div>

      {step.kind === 'family' && (
        <label className="carpick-search">
          <Icon name="search" size={18} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="차 이름 검색 (예: 카니발, 쏘렌토, K5)"
            aria-label="차 이름 검색"
            enterKeyHint="search"
          />
          {q && (
            <button type="button" className="carpick-search__clear" onClick={() => setQ('')} aria-label="검색어 지우기">
              <Icon name="close" size={16} />
            </button>
          )}
        </label>
      )}

      {step.kind === 'family' && vehicleType && (
        <div className="carpick-filter">
          {typeFilter ? (
            <>
              <span>
                <b>{typeLabel}</b>만 보고 있어요
              </span>
              <button type="button" onClick={() => setTypeFilter(null)}>전체 차종 보기</button>
            </>
          ) : (
            <>
              <span>모든 차종을 보고 있어요</span>
              <button type="button" onClick={() => setTypeFilter(vehicleType)}>
                {VEHICLE_TYPES.find((t) => t.value === vehicleType)?.label}만 보기
              </button>
            </>
          )}
        </div>
      )}

      <div ref={listRef} className="carpick-list" role="listbox" aria-label={title}>
        {error && <p className="carpick-empty" role="alert">{error}</p>}

        {!error && step.kind === 'family' &&
          (families === null ? (
            <p className="carpick-empty">불러오는 중…</p>
          ) : shownFamilies.length ? (
            shownFamilies.map((f) => (
              <button key={f.family} type="button" className="carpick-family" onClick={() => openFamily(f)}>
                <b>{f.family}</b>
                <span>{yearRange(f.years)}</span>
                <Icon name="chevron" size={18} />
              </button>
            ))
          ) : !q.trim() && typeFilter ? (
            <p className="carpick-empty">
              {maker}에는 {typeLabel} 자료가 없어요.{' '}
              <button type="button" className="carpick-link" onClick={() => setTypeFilter(null)}>전체 차종 보기</button>
            </p>
          ) : found === null ? (
            <p className="carpick-empty">찾는 중…</p>
          ) : found.models.length ? (
            <>
              <p className="carpick-note">
                {found.elsewhere ? `${maker}에는 ‘${q}’ 차가 없어서 다른 제조사에서 찾았어요.` : `‘${q}’이(가) 들어간 세부 모델이에요.`}
              </p>
              {foundGroups.map(foundRow)}
            </>
          ) : (
            <p className="carpick-empty">‘{q}’에 맞는 차가 없어요. 짧게(예: ‘카니발’) 검색해 보세요.</p>
          ))}

        {!error && step.kind === 'year' && (
          <>
            <div className="carpick-years">
              {yearButtons(step.family).map((y) => {
                const noData = y < step.family.years[step.family.years.length - 1]
                return (
                  <button
                    key={y}
                    type="button"
                    className={`carpick-year ${noData ? 'carpick-year--nodata' : ''}`}
                    onClick={() => chooseYear(step.family, y)}
                    aria-label={noData ? `${y}년식 (자료 없음)` : `${y}년식`}
                  >
                    {y}
                    {noData && <small>자료 없음</small>}
                  </button>
                )
              })}
              {step.family.noYear > 0 && (
                <button
                  type="button"
                  className="carpick-year carpick-year--none"
                  onClick={() => setStep({ kind: 'variant', family: step.family, carYear: null, certYear: 'none' })}
                >
                  연식 표시 없음
                </button>
              )}
            </div>
            <p className="carpick-note">
              이 차는 {step.family.years[step.family.years.length - 1]}년식부터 공인연비 자료가 있어요. 그 전 연식은 ‘목록에 내 차가 없어요’로 적어 주세요.
            </p>
          </>
        )}

        {!error && step.kind === 'variant' && step.note && <p className="carpick-note carpick-note--top">{step.note}</p>}
        {!error &&
          step.kind === 'variant' &&
          (variants === null ? (
            <p className="carpick-empty">불러오는 중…</p>
          ) : groups.length ? (
            groups.map(groupRow)
          ) : (
            <p className="carpick-empty">이 연식 자료가 없어요. 아래 ‘목록에 내 차가 없어요’를 눌러 주세요.</p>
          ))}
      </div>

      <button
        type="button"
        className="carpick-none"
        onClick={() =>
          onPick(null, step.kind === 'family' ? {} : { family: step.family.family, year: step.kind === 'variant' ? step.carYear : null })
        }
      >
        목록에 내 차가 없어요 <small>연비를 직접 적을 수 있어요</small>
      </button>
    </BottomSheet>
  )
}
