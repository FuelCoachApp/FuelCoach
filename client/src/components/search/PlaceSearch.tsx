// 장소 검색 패널 (전국 · 장소 이름과 주소 둘 다): 검색 화면(/search)과 주행 중 목적지 바꾸기·모의 주행 출발지/목적지 고르기에 같이 써요.
// - 입력하고 0.3초 쉬면 서버(/api/places/search)로 찾아요. 고른 곳은 '최근'에 올라가요.
import { useEffect, useState, type ReactNode } from 'react'
import { Badge, Icon } from '../ui'
import { apiFetch } from '../../lib/auth'
import { shortAddress, useRecentPlaces, type Place } from '../../lib/recentSearch'
import { getLastKnownLocation } from '../map/MapView'
import '../../screens/27_Search/SearchScreen.css'

/** 검색어와 같은 부분을 민트색으로 표시 */
function highlight(text: string, query: string): ReactNode {
  const i = query ? text.indexOf(query) : -1
  if (i < 0) return text
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + query.length)}</mark>
      {text.slice(i + query.length)}
    </>
  )
}

/** 최근 기록 날짜를 'MM.DD' 형식으로 표시 */
function formatRecentDate(at?: number): string {
  if (!at || !Number.isFinite(at)) return ''
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

type PlaceSearchProps = {
  placeholder: string
  onPick: (place: Place) => void
  onBack: () => void
  /** 입력칸 읽어 줄 이름 */
  label?: string
  /** 주행 화면 위에 덮어서 띄울 때 */
  overlay?: boolean
  /** 고른 곳을 '최근'에 남길지 (즐겨찾기 등록·경유지 고르기는 안 남겨요) */
  remember?: boolean
  /** 출발지 검색 등에서 '현재 위치(내 위치)'를 바로 고를 수 있는 버튼 */
  onUseCurrentLocation?: () => void
}

export function PlaceSearch({
  placeholder,
  onPick,
  onBack,
  label = '목적지 검색',
  overlay = false,
  remember = true,
  onUseCurrentLocation,
}: PlaceSearchProps) {
  const [query, setQuery] = useState('')
  const { recent: recentAll, addRecent, removeRecent } = useRecentPlaces()
  const [places, setPlaces] = useState<Place[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const q = query.trim()

  // 입력하고 0.3초 쉬면 검색 (이전 요청은 취소)
  useEffect(() => {
    setError(null)
    if (!q) {
      setPlaces([])
      setLoading(false)
      return
    }
    const ctrl = new AbortController()
    setLoading(true)
    const t = setTimeout(() => {
      // 지금(마지막) 위치를 같이 보내서, 같은 이름이 여러 곳이면 가까운 곳이 앞에 오게 해요
      const here = getLastKnownLocation()
      const near = here ? `&near=${here[0]},${here[1]}` : ''
      apiFetch(`/api/places/search?q=${encodeURIComponent(q)}${near}`, { signal: ctrl.signal })
        .then(async (res) => {
          const body = await res.json().catch(() => ({}))
          if (!res.ok) throw new Error(body.message || `서버 오류 (HTTP ${res.status})`)
          setPlaces((body as { places: Place[] }).places)
        })
        .catch((err: Error) => {
          if (err.name === 'AbortError') return
          setPlaces([])
          setError(err.message === 'Failed to fetch' ? '서버에 연결하지 못했어요. server 폴더에서 npm run dev 를 켜 주세요.' : err.message)
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false)
        })
    }, 300)
    return () => {
      clearTimeout(t)
      ctrl.abort()
    }
  }, [q])

  const recent = recentAll.filter((r) => !q || r.name.includes(q))
  const recentIds = new Set(recent.map((r) => r.id))
  const placeRows = places.filter((p) => !recentIds.has(p.id)) // 최근에 있는 곳은 한 번만

  const pick = (place: Place) => {
    if (remember) addRecent(place)
    onPick(place)
  }

  return (
    <main className={`screen search ${overlay ? 'search--overlay' : ''}`}>
      <div className="search__bar">
        <button className="search__back" onClick={onBack} aria-label="뒤로 가기">
          <Icon name="back" size={26} strokeWidth={2.2} />
        </button>
        <label className="search__field">
          <Icon name="search" size={20} strokeWidth={2.2} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder} autoFocus aria-label={label} />
          {query && (
            <button className="search__clear" onClick={() => setQuery('')} aria-label="지우기">
              <Icon name="close" size={12} strokeWidth={2.8} />
            </button>
          )}
        </label>
      </div>

      {onUseCurrentLocation && (
        <button type="button" className="search__current" onClick={onUseCurrentLocation}>
          <Icon name="locate" size={18} strokeWidth={2.2} />
          <span>현재 위치로 설정 (내 위치)</span>
        </button>
      )}

      {recent.length > 0 && (
        <section>
          <h2 className="search__section">최근</h2>
          {recent.map((r) => {
            const recentDate = formatRecentDate(r.at)
            return (
              <div key={r.id} className="search-row">
                <button className="search-row__main" onClick={() => pick(r)}>
                  <Icon name="clock" size={22} />
                  <div className="search-row__body">
                    <b>{highlight(r.name, q)}</b>
                    <span>{shortAddress(r.address)}</span>
                  </div>
                  {recentDate && <Badge tone="mint-soft">{recentDate}</Badge>}
                </button>
                <button className="search-row__remove" onClick={() => removeRecent(r.id)} aria-label={`${r.name} 최근 기록 지우기`}>
                  <Icon name="close" size={12} strokeWidth={2.4} />
                </button>
              </div>
            )
          })}
        </section>
      )}

      {placeRows.length > 0 && (
        <section>
          <h2 className="search__section">장소</h2>
          {placeRows.map((p) => (
            <div key={p.id} className="search-row">
              <button className="search-row__main" onClick={() => pick(p)}>
                <Icon name="pin" size={22} />
                <div className="search-row__body">
                  <b>{highlight(p.name, q)}</b>
                  <span>{shortAddress(p.address)}{p.category ? ` · ${p.category}` : ''}</span>
                </div>
              </button>
            </div>
          ))}
        </section>
      )}

      {q && !loading && !error && places.length === 0 && recent.length === 0 && (
        <p className="search__empty">'{q}'에 맞는 장소가 없어요.</p>
      )}
      {error && <p className="search__empty search__empty--error">{error}</p>}
    </main>
  )
}
