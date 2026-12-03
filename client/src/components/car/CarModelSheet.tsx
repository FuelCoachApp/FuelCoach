// 모델 고르기 시트 — 차 이름 → 연식 → 엔진 순서로 좁혀요
//   1) 차 이름: '카니발', '쏘렌토'… (위 칸에 치면 바로 걸러져요. 차 이름에 없으면 세부 모델·다른 제조사까지 찾아요)
//   2) 연식: 2024, 2023 … (출시년도 기준. 내 차 연식이 없으면 가장 가까운 해)
//   3) 엔진: '2.2 디젤 · 2WD · 9인승 · 18인치' + 공인 복합연비
// 공공데이터는 같은 차도 타이어·인승·연식별로 줄이 나뉘어 있어서, 한 번에 늘어놓지 않고 단계별로 보여 줘요.
import { useEffect, useMemo, useRef, useState } from 'react'
import { BottomSheet, Icon } from '../ui'
import { fetchCarFamilies, fetchCarVariants, searchCarModels, type CarFamily, type CarModel } from '../../lib/carModels'

type Props = {
  maker: string
  selectedId: string | null
  /** null = 목록에 내 차가 없어요 (평균 연비로 계산) */
  onPick: (m: CarModel | null) => void
  onClose: () => void
}

type Step = { kind: 'family' } | { kind: 'year'; family: CarFamily } | { kind: 'variant'; family: CarFamily; year: number | 'none' | null }

const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase()
const yearRange = (years: number[]) =>
  years.length ? (years.length === 1 ? `${years[0]}년` : `${years[years.length - 1]}~${years[0]}년`) : '연식 정보 없음'

export function CarModelSheet({ maker, selectedId, onPick, onClose }: Props) {
  const [step, setStep] = useState<Step>({ kind: 'family' })
  const [q, setQ] = useState('')
  const [families, setFamilies] = useState<CarFamily[] | null>(null)
  const [variants, setVariants] = useState<CarModel[] | null>(null)
  const [found, setFound] = useState<{ models: CarModel[]; elsewhere: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const fail = (err: Error) => {
    if (err.name !== 'AbortError') setError(err.message === 'Failed to fetch' ? '서버에 연결하지 못했어요.' : err.message)
  }

  // 1) 이 제조사의 차 이름 목록
  useEffect(() => {
    const ctrl = new AbortController()
    fetchCarFamilies(maker, ctrl.signal).then(setFamilies).catch(fail)
    return () => ctrl.abort()
  }, [maker])

  // 3) 엔진 목록
  useEffect(() => {
    if (step.kind !== 'variant') return
    const ctrl = new AbortController()
    setVariants(null)
    fetchCarVariants(maker, step.family.family, step.year, ctrl.signal).then((b) => setVariants(b.models)).catch(fail)
    return () => ctrl.abort()
  }, [maker, step])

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
    // 연식 정보가 없거나 한 해뿐이면 연식 단계는 건너뛰어요
    if (f.years.length === 0) return setStep({ kind: 'variant', family: f, year: null })
    if (f.years.length === 1 && !f.noYear) return setStep({ kind: 'variant', family: f, year: f.years[0] })
    setStep({ kind: 'year', family: f })
  }
  const back = () => {
    setError(null)
    if (step.kind === 'variant' && (step.family.years.length > 1 || (step.family.years.length && step.family.noYear))) {
      return setStep({ kind: 'year', family: step.family })
    }
    setStep({ kind: 'family' })
  }

  const title =
    step.kind === 'family'
      ? '모델 고르기'
      : step.kind === 'year'
        ? step.family.family
        : `${step.family.family}${typeof step.year === 'number' ? ` · ${step.year}년` : ''}`
  const desc =
    step.kind === 'family'
      ? `${maker} · 차 이름을 골라 주세요`
      : step.kind === 'year'
        ? '연식(출시년도)을 골라 주세요. 내 차 연식이 없으면 가장 가까운 해를 고르면 돼요.'
        : '엔진을 골라 주세요. 오른쪽 숫자는 에너지공단 공인 복합연비예요.'

  const variantRow = (m: CarModel, showWhere = false) => (
    <button
      key={m.id}
      type="button"
      role="option"
      aria-selected={m.id === selectedId}
      className={`carpick-variant ${m.id === selectedId ? 'carpick-variant--on' : ''}`}
      onClick={() => onPick(m)}
    >
      <span className="carpick-variant__body">
        <b>{showWhere ? [m.family, m.year && `${m.year}년`, m.trim].filter(Boolean).join(' · ') : m.trim || m.model}</b>
        <small>{showWhere ? `${m.maker} · ${m.model}` : m.model}</small>
      </span>
      <span className="carpick-variant__kml">
        <strong>{m.combinedKmL}</strong>
        <small>km/L{m.grade ? ` · ${m.grade}등급` : ''}</small>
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
          ) : found === null ? (
            <p className="carpick-empty">찾는 중…</p>
          ) : found.models.length ? (
            <>
              <p className="carpick-note">
                {found.elsewhere ? `${maker}에는 ‘${q}’ 차가 없어서 다른 제조사에서 찾았어요.` : `‘${q}’이(가) 들어간 세부 모델이에요.`}
              </p>
              {found.models.map((m) => variantRow(m, true))}
            </>
          ) : (
            <p className="carpick-empty">‘{q}’에 맞는 차가 없어요. 짧게(예: ‘카니발’) 검색해 보세요.</p>
          ))}

        {!error && step.kind === 'year' && (
          <div className="carpick-years">
            {step.family.years.map((y) => (
              <button key={y} type="button" className="carpick-year" onClick={() => setStep({ kind: 'variant', family: step.family, year: y })}>
                {y}
              </button>
            ))}
            {step.family.noYear > 0 && (
              <button type="button" className="carpick-year carpick-year--none" onClick={() => setStep({ kind: 'variant', family: step.family, year: 'none' })}>
                연식 표시 없음
              </button>
            )}
          </div>
        )}

        {!error &&
          step.kind === 'variant' &&
          (variants === null ? (
            <p className="carpick-empty">불러오는 중…</p>
          ) : (
            variants.map((m) => variantRow(m))
          ))}
      </div>

      <button type="button" className="carpick-none" onClick={() => onPick(null)}>
        목록에 내 차가 없어요 <small>평균 연비로 계산해요</small>
      </button>
    </BottomSheet>
  )
}
