// [프레임] 출발 시간 비교 시트  |  주소: /drive/departure
// 경로 추천(/route)에서 고른 목적지 · 경유지 · 경로 옵션으로, 지금 · 15분 · 30분 · 1시간 · 1시간 반 · 2시간 뒤 출발했을 때
// 걸리는 시간을 비교해요. 지금은 실시간 교통, 나중 시각은 카카오 '미래 운행 정보' 예상 교통으로 계산해요 (서버 /api/directions/departures).
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BottomSheet, Button } from '../../components/ui'
import { getLastKnownLocation, MapView, type LngLat } from '../../components/map/MapView'
import { mockTrip } from '../../mocks/data'
import { apiFetch } from '../../lib/auth'
import { optionToRouteParams } from '../../lib/favorites'
import { getActiveRoute } from '../../lib/routeSelection'
import { toDriveVehicle, updateDriveSession } from '../../lib/driveSession'
import { getDefaultVehicle, vehicleCarType } from '../../lib/vehicles'
import './DepartureTimeScreen.css'
import { requestMotionAccess } from '../../lib/motion'

const OFFSETS = [0, 15, 30, 60, 90, 120] // 지금부터 몇 분 뒤 출발
const BAR_MIN_PX = 36
const BAR_MAX_PX = 104

type Departure = { offsetMin: number; departAt: string; duration?: number; distance?: number; toll?: number; error?: string }

function clock(d: Date) {
  const h = d.getHours()
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`
}
const offsetLabel = (m: number) => (m === 0 ? '지금' : m < 60 ? `${m}분 뒤` : m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분 뒤` : `${m / 60}시간 뒤`)
const offsetShort = (m: number) => (m === 0 ? '지금' : m < 60 ? `+${m}분` : m % 60 ? `+${(m / 60).toFixed(1)}h` : `+${m / 60}h`)
const minutesOf = (sec: number) => Math.max(1, Math.round(sec / 60))
function formatMinutes(min: number) {
  if (min < 60) return `${min}분`
  return min % 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min / 60}시간`
}

export function DepartureTimeScreen() {
  const navigate = useNavigate()
  const [active] = useState(() => getActiveRoute())
  const [origin] = useState<LngLat>(() =>
    active?.origin ? [active.origin.x, active.origin.y] : (getLastKnownLocation() ?? mockTrip.origin),
  )
  const [list, setList] = useState<Departure[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState(0)

  const option = active?.option ?? 'rec'
  const waypointCoords = useMemo(
    () => (active?.waypoints ?? []).filter((w) => Number.isFinite(w.x) && Number.isFinite(w.y)).map((w): LngLat => [w.x as number, w.y as number]),
    [active],
  )

  useEffect(() => {
    if (!active) {
      setLoading(false)
      setError('목적지를 먼저 골라 주세요.')
      return
    }
    const ctrl = new AbortController()
    const { priority, avoid } = optionToRouteParams(option)
    const qs = new URLSearchParams({
      origin: origin.join(','),
      destination: `${active.dest.x},${active.dest.y}`,
      priority,
      offsets: OFFSETS.join(','),
    })
    if (waypointCoords.length) qs.set('waypoints', waypointCoords.map((w) => w.join(',')).join('|'))
    if (avoid.length) qs.set('avoid', avoid.join(','))
    const carType = vehicleCarType(getDefaultVehicle())
    if (carType !== 1) qs.set('carType', String(carType))
    setLoading(true)
    setError(null)
    apiFetch(`/api/directions/departures?${qs}`, { signal: ctrl.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.message || `서버 오류 (HTTP ${res.status})`)
        setList((body as { departures: Departure[] }).departures ?? [])
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return
        setError(err.message === 'Failed to fetch' ? '서버에 연결하지 못했어요. 잠시 뒤 다시 열어 주세요.' : err.message)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
    return () => ctrl.abort()
  }, [active, origin, option, waypointCoords])

  const ok = list.filter((d): d is Departure & { duration: number } => typeof d.duration === 'number')
  const mins = ok.map((d) => minutesOf(d.duration))
  const fastest = mins.length ? Math.min(...mins) : 0
  const slowest = mins.length ? Math.max(...mins) : 0
  const nowMin = ok.find((d) => d.offsetMin === 0)
  const barPx = (min: number) =>
    slowest === fastest ? (BAR_MIN_PX + BAR_MAX_PX) / 2 : BAR_MIN_PX + ((min - fastest) / (slowest - fastest)) * (BAR_MAX_PX - BAR_MIN_PX)
  const best = ok.find((d) => minutesOf(d.duration) === fastest)
  const pick = ok.find((d) => d.offsetMin === selected)

  // 지금 출발: 고른 목적지 · 경유지 · 경로 옵션으로 바로 주행 (경로 추천의 [안내 시작]과 같아요)
  const handleStart = () => {
    if (!active) return navigate('/search')
    requestMotionAccess() // 아이폰: 주행 중 폰 센서(내리막 · 급회전)는 버튼을 누른 이 순간에만 허용을 물을 수 있어요
    const { priority, avoid } = optionToRouteParams(option)
    updateDriveSession({
      destination: { name: active.dest.name, area: active.dest.address ?? '', lngLat: [active.dest.x, active.dest.y] },
      options: { priority, avoid, waypoints: waypointCoords },
      vehicle: toDriveVehicle(getDefaultVehicle()),
      summary: null,
    })
    navigate('/drive')
  }

  const compareText = (() => {
    if (!pick || !nowMin || pick.offsetMin === 0) return null
    const diff = minutesOf(nowMin.duration) - minutesOf(pick.duration)
    if (diff > 0) return `지금보다 ${diff}분 덜 걸려요`
    if (diff < 0) return `지금보다 ${-diff}분 더 걸려요`
    return '지금과 비슷해요'
  })()

  return (
    <main className="screen screen--map">
      <MapView />
      <BottomSheet backdrop onClose={() => navigate(-1)} label="출발 시간 비교" className="depart-sheet">
        <div className="depart-head">
          <h2 className="sheet__title">언제 출발할까요?</h2>
          <p className="sheet__desc">
            {active ? `${active.dest.name} · 출발 시간별 예상 소요 시간` : '목적지를 먼저 골라 주세요'}
          </p>

          {loading && <p className="depart-status">출발 시간별 교통을 계산하고 있어요…</p>}
          {!loading && error && <p className="depart-status depart-status--error">{error}</p>}

          {!loading && !error && ok.length > 0 && (
            /* 출발 시간별 소요 시간 막대그래프 — 가장 빠른 시간을 민트로 강조 */
            <div className="bars" role="img" aria-label="출발 시간별 예상 소요 시간">
              {list.map((d) => {
                const min = typeof d.duration === 'number' ? minutesOf(d.duration) : null
                return (
                  <button key={d.offsetMin} type="button" className="bars__item" onClick={() => min !== null && setSelected(d.offsetMin)}>
                    <span>{min !== null ? formatMinutes(min) : '-'}</span>
                    <span
                      className={`bars__bar ${min === fastest ? 'bars__bar--on' : ''} ${d.offsetMin === selected ? 'bars__bar--sel' : ''}`}
                      style={{ height: min !== null ? barPx(min) : 4 }}
                    />
                    <span>{offsetShort(d.offsetMin)}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {!loading && !error && ok.length > 0 && (
          <div role="radiogroup" className="depart-list" data-sheet-scroll>
            {ok.map((d) => {
              const on = d.offsetMin === selected
              const depart = new Date(d.departAt)
              const arrive = new Date(depart.getTime() + d.duration * 1000)
              const min = minutesOf(d.duration)
              return (
                <button key={d.offsetMin} role="radio" aria-checked={on} className={`option-card depart-row ${on ? 'option-card--on' : ''}`} onClick={() => setSelected(d.offsetMin)}>
                  <div>
                    <b>{offsetLabel(d.offsetMin)}</b>
                    <small>{clock(depart)} 출발</small>
                  </div>
                  <div>
                    <b>{clock(arrive)} 도착</b>
                    <small>
                      {formatMinutes(min)}
                      {typeof d.distance === 'number' ? ` · ${(d.distance / 1000).toFixed(1)}km` : ''}
                      {d.toll ? ` · 통행료 ${d.toll.toLocaleString()}원` : ''}
                    </small>
                  </div>
                  <span className="depart-row__saving">{min === fastest && slowest > fastest ? '가장 빨라요' : ''}</span>
                </button>
              )
            })}
          </div>
        )}

        <div className="depart-foot">
          {!loading && !error && ok.length > 0 && (
            <p className="depart-status">
              {pick && pick.offsetMin !== 0 && compareText
                ? `${offsetLabel(pick.offsetMin)} 출발하면 ${compareText}.`
                : best && nowMin && best.offsetMin !== 0 && minutesOf(nowMin.duration) - fastest > 0
                  ? `${offsetLabel(best.offsetMin)} 출발하면 ${minutesOf(nowMin.duration) - fastest}분 덜 걸려요.`
                  : '지금 출발하는 게 가장 빨라요.'}
              {' '}나중 시간은 교통 예측이라 실제와 조금 다를 수 있어요.
            </p>
          )}
          <div className="depart-foot__btn">
            <Button variant="primary" onClick={handleStart} disabled={!active}>
              지금 안내 시작
            </Button>
          </div>
        </div>
      </BottomSheet>
    </main>
  )
}
