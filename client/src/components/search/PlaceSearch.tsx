// 장소 검색 패널 (전국 · 장소 이름과 주소 둘 다): 검색 화면(/search)과 주행 중 목적지 바꾸기·모의 주행 출발지/목적지 고르기에 같이 써요.
// - 입력하고 0.3초 쉬면 서버(/api/places/search)로 찾아요. 고른 곳은 '최근'에 올라가요.
// - 주소를 치면(예: '경기 의왕시 오전로 156') 맨 위에 주소 카드가 떠요 — 카카오내비처럼
//   · 카드를 누르면 그 주소로 바로 정해요
//   · 키보드의 검색(엔터)을 누르면, 그 주소가 한 곳뿐일 때 목록을 거치지 않고 바로 정해요
//     (같은 주소가 여러 도시에 있으면 카드만 보여 주고 고르게 해요)
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Badge, Icon } from '../ui'
import { apiFetch } from '../../lib/auth'
import { shortAddress, useRecentPlaces, type Place } from '../../lib/recentSearch'
import { getLastKnownLocation } from '../map/MapView'
import { formatDistance } from '../../lib/geo'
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

/** 주소를 도착지 이름으로: '경기도 의왕시 오전로 156' → '의왕시 오전로 156' (시·도는 빼요) */
function addressTitle(address: string): string {
  const t = address.trim().split(/\s+/)
  return t.length > 2 && /(도|특별시|광역시|특별자치시|특별자치도)$|^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)$/.test(t[0])
    ? t.slice(1).join(' ')
    : address.trim()
}

/** 서버 주소 결과 → 도착지로 쓸 장소: 이름은 주소, 건물 이름은 주소 뒤 괄호에 */
function addressPlace(p: Place): Place {
  const building = p.name && p.name !== p.address ? p.name : ''
  return { ...p, name: addressTitle(p.address), address: building ? `${p.address} (${building})` : p.address }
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
  /** 주소 카드 오른쪽 버튼 글자 (도착 · 출발 · 경유 · 선택) */
  pickLabel?: string
}

export function PlaceSearch({
  placeholder,
  onPick,
  onBack,
  label = '목적지 검색',
  overlay = false,
  remember = true,
  onUseCurrentLocation,
  pickLabel = '선택',
}: PlaceSearchProps) {
  const [query, setQuery] = useState('')
  const [addressQuery, setAddressQuery] = useState(false) // 서버가 본 '주소처럼 생긴 검색어'
  const [resultQ, setResultQ] = useState('') // 지금 결과가 어떤 검색어의 결과인지
  const [submitQ, setSubmitQ] = useState<string | null>(null) // 엔터를 누른 검색어 (결과가 오면 처리)
  const inputRef = useRef<HTMLInputElement>(null)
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
      setAddressQuery(false)
      setResultQ('')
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
          const data = body as { places: Place[]; addressQuery?: boolean }
          setPlaces(data.places)
          setAddressQuery(Boolean(data.addressQuery))
          setResultQ(q)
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
  // 주소 카드: 주소처럼 생긴 검색어의 주소 결과 (같은 주소는 한 번만)
  const addrHits =
    addressQuery && resultQ === q
      ? places.filter((p, i, all) => p.category === '주소' && all.findIndex((o) => o.category === '주소' && o.address === p.address) === i)
      : []
  const addrIds = new Set(addrHits.map((p) => p.id))
  const placeRows = places.filter((p) => !recentIds.has(p.id) && !addrIds.has(p.id)) // 최근 · 주소 카드에 있는 곳은 한 번만

  const pick = (place: Place) => {
    if (remember) addRecent(place)
    onPick(place)
  }
  const pickAddress = (p: Place) => pick(addressPlace(p))

  // 키보드 검색(엔터): 결과가 오면 주소가 한 곳뿐일 때 바로 정해요
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!q) return
    inputRef.current?.blur() // 키보드 내리기
    setSubmitQ(q)
  }
  const onlyAddress = addrHits.length === 1 ? addrHits[0] : null
  useEffect(() => {
    if (submitQ === null) return
    if (submitQ !== q) {
      setSubmitQ(null) // 엔터 뒤에 검색어를 또 바꿨으면 취소
      return
    }
    if (loading || resultQ !== q) return // 결과 기다리는 중
    setSubmitQ(null)
    if (onlyAddress) pickAddress(onlyAddress)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitQ, q, loading, resultQ, onlyAddress?.id])

  return (
    <main className={`screen search ${overlay ? 'search--overlay' : ''}`}>
      <div className="search__bar">
        <button className="search__back" onClick={onBack} aria-label="뒤로 가기">
          <Icon name="back" size={26} strokeWidth={2.2} />
        </button>
        <form className="search__field" onSubmit={onSubmit} role="search">
          <Icon name="search" size={20} strokeWidth={2.2} />
          <input
            ref={inputRef}
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            autoFocus
            aria-label={label}
          />
          {query && (
            <button type="button" className="search__clear" onClick={() => setQuery('')} aria-label="지우기">
              <Icon name="close" size={12} strokeWidth={2.8} />
            </button>
          )}
        </form>
      </div>

      {onUseCurrentLocation && (
        <button type="button" className="search__current" onClick={onUseCurrentLocation}>
          <Icon name="locate" size={18} strokeWidth={2.2} />
          <span>현재 위치로 설정 (내 위치)</span>
        </button>
      )}

      {addrHits.length > 0 && (
        <section>
          <h2 className="search__section">주소</h2>
          {addrHits.map((p) => {
            const building = p.name && p.name !== p.address ? p.name : ''
            const dist = (p as Place & { distance?: number }).distance
            return (
              <button key={p.id} type="button" className="search-addr" onClick={() => pickAddress(p)}>
                <span className="search-addr__icon"><Icon name="pin" size={20} strokeWidth={2.2} /></span>
                <span className="search-addr__body">
                  <b>{shortAddress(p.address)}</b>
                  <span>
                    {[building, addrHits.length > 1 && Number.isFinite(dist) ? formatDistance(dist as number) : '']
                      .filter(Boolean)
                      .join(' · ') || '이 주소로 바로 정해요'}
                  </span>
                </span>
                <span className="search-addr__go">{pickLabel}</span>
              </button>
            )
          })}
        </section>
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
