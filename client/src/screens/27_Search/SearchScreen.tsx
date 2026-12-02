// [프레임] 목적지 검색  |  주소: /search
// - 처음엔 빈 칸. 입력하고 0.3초 쉬면 서버(/api/places/search)로 천안 지역 장소만 찾아요.
// - 장소를 고르면 '최근'에 바로 올라가고(실시간 반영), 경로 추천·장소 등록·경유지 추가 등 호출한 화면으로 넘겨요.
import { useEffect, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Badge, Icon } from '../../components/ui'
import { apiFetch } from '../../lib/auth'
import { shortAddress, useRecentPlaces, type Place } from '../../lib/recentSearch'
import { getActiveRoute, setActiveRoute } from '../../lib/routeSelection'
import './SearchScreen.css'

type SearchModeState = {
  mode?: 'pick-place' | 'pick-via'
  presetKind?: 'home' | 'work' | 'school' | 'custom'
}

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

export function SearchScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const navState = (location.state as SearchModeState | null) ?? null
  const mode = navState?.mode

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
      apiFetch(`/api/places/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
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

  const handlePick = (place: Place) => {
    if (mode === 'pick-place') {
      navigate('/places/new', {
        replace: true,
        state: { pickedPlace: place, presetKind: navState?.presetKind },
      })
      return
    }

    if (mode === 'pick-via') {
      const current = getActiveRoute()
      if (current) {
        const nextWaypoints = [
          ...(current.waypoints ?? []).filter((w) => w.name !== place.name),
          { name: place.name, address: place.address, x: place.x, y: place.y },
        ].slice(0, 3)
        setActiveRoute({ ...current, waypoints: nextWaypoints })
      }
      navigate('/route', { replace: true })
      return
    }

    addRecent(place)
    setActiveRoute({
      dest: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
      waypoints: [],
      option: 'rec',
    })
    navigate('/route')
  }

  const placeholder =
    mode === 'pick-place'
      ? '즐겨찾기할 천안 장소 검색'
      : mode === 'pick-via'
        ? '경유할 천안 장소 검색'
        : '천안 어디로 갈까요?'

  return (
    <main className="screen search">
      <div className="search__bar">
        <button className="search__back" onClick={() => navigate(-1)} aria-label="뒤로 가기">
          <Icon name="back" size={26} strokeWidth={2.2} />
        </button>
        <label className="search__field">
          <Icon name="search" size={20} strokeWidth={2.2} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder} autoFocus aria-label="목적지 검색" />
          {query && (
            <button className="search__clear" onClick={() => setQuery('')} aria-label="지우기">
              <Icon name="close" size={12} strokeWidth={2.8} />
            </button>
          )}
        </label>
      </div>

      {recent.length > 0 && (
        <section>
          <h2 className="search__section">최근</h2>
          {recent.map((r) => (
            <div key={r.id} className="search-row">
              <button className="search-row__main" onClick={() => handlePick(r)}>
                <Icon name="clock" size={22} />
                <div className="search-row__body">
                  <b>{highlight(r.name, q)}</b>
                  <span>{shortAddress(r.address)}</span>
                </div>
                <Badge tone="mint-soft">{r.count > 1 ? `${r.count}회 방문` : '최근'}</Badge>
              </button>
              <button className="search-row__remove" onClick={() => removeRecent(r.id)} aria-label={`${r.name} 최근 기록 지우기`}>
                <Icon name="close" size={12} strokeWidth={2.4} />
              </button>
            </div>
          ))}
        </section>
      )}

      {placeRows.length > 0 && (
        <section>
          <h2 className="search__section">장소</h2>
          {placeRows.map((p) => (
            <div key={p.id} className="search-row">
              <button className="search-row__main" onClick={() => handlePick(p)}>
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
        <p className="search__empty">천안 지역에서 '{q}'에 맞는 장소가 없어요.</p>
      )}
      {error && <p className="search__empty search__empty--error">{error}</p>}
    </main>
  )
}
