// 모델 고르기 시트 — 제조사 안에서 이름으로 검색 (예: '쏘렌토 디젤', 'K5 LPI')
// 공공데이터라 같은 차도 타이어·인승·연식별로 줄이 나뉘어 있어서, 목록 대신 검색으로 좁혀요.
import { useEffect, useRef, useState } from 'react'
import { BottomSheet, Icon } from '../ui'
import { carModelMeta, searchCarModels, type CarModel } from '../../lib/carModels'

type Props = {
  maker: string
  selectedId: string | null
  /** null = 목록에 내 차가 없어요 (평균 연비로 계산) */
  onPick: (m: CarModel | null) => void
  onClose: () => void
}

export function CarModelSheet({ maker, selectedId, onPick, onClose }: Props) {
  const [q, setQ] = useState('')
  const [models, setModels] = useState<CarModel[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // 이 제조사에 없으면 다른 제조사에서 찾아 줘요 (예: 현대에서 '카니발' → 기아)
  const [others, setOthers] = useState<CarModel[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // 글자를 멈추고 0.25초 뒤에 검색해요
  useEffect(() => {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => {
      setLoading(true)
      searchCarModels(maker, q, ctrl.signal)
        .then(async (body) => {
          setModels(body.models)
          setTotal(body.total)
          setError(null)
          const elsewhere = body.total === 0 && q.trim() ? (await searchCarModels('', q, ctrl.signal)).models.slice(0, 8) : []
          setOthers(elsewhere)
        })
        .catch((err: Error) => {
          if (err.name === 'AbortError') return
          setError(err.message === 'Failed to fetch' ? '서버에 연결하지 못했어요.' : err.message)
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false)
        })
    }, q ? 250 : 0)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [maker, q])

  return (
    <BottomSheet backdrop onClose={onClose} label="모델 고르기">
      <h2 className="sheet__title">모델 고르기</h2>
      <p className="sheet__desc">{maker} · 에너지공단 공인연비 기준</p>

      <label className="carpick-search">
        <Icon name="search" size={18} />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="예: 쏘렌토 디젤, K5 LPI, 아반떼 1.6"
          aria-label="모델 이름 검색"
          enterKeyHint="search"
        />
        {q && (
          <button type="button" className="carpick-search__clear" onClick={() => setQ('')} aria-label="검색어 지우기">
            <Icon name="close" size={16} />
          </button>
        )}
      </label>

      <div className="carpick-list" role="listbox" aria-label="모델 목록" aria-busy={loading}>
        {error ? (
          <p className="carpick-empty" role="alert">{error}</p>
        ) : models.length === 0 && !loading ? (
          <>
            <p className="carpick-empty">
              {maker}에는 ‘{q}’에 맞는 모델이 없어요.{others.length ? ' 다른 제조사에서 찾았어요.' : ' 띄어쓰기로 나눠서 짧게 검색해 보세요.'}
            </p>
            {others.map((m) => (
              <button key={m.id} type="button" role="option" aria-selected={false} className="carpick-item" onClick={() => onPick(m)}>
                <b>{m.model}</b>
                <span>{m.maker} · {carModelMeta(m)}</span>
              </button>
            ))}
          </>
        ) : (
          models.map((m) => (
            <button
              key={m.id}
              type="button"
              role="option"
              aria-selected={m.id === selectedId}
              className={`carpick-item ${m.id === selectedId ? 'carpick-item--on' : ''}`}
              onClick={() => onPick(m)}
            >
              <b>{m.model}</b>
              <span>{carModelMeta(m)}</span>
            </button>
          ))
        )}
        {!error && total > models.length && (
          <p className="carpick-more">{total.toLocaleString()}개 중 {models.length}개 · 검색어를 더 넣으면 좁혀져요</p>
        )}
      </div>

      <button type="button" className="carpick-none" onClick={() => onPick(null)}>
        목록에 내 차가 없어요 <small>평균 연비로 계산해요</small>
      </button>
    </BottomSheet>
  )
}
