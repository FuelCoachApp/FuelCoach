// [프레임] 경로 추천  |  주소: /route
// 위: 출발·경유·도착 / 가운데: 지도(경로 색 = 원활·서행·정체, 실시간 주변 주유소) / 아래: 경로 3개 + 안내 시작
import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Icon } from '../../components/ui'
import {
  getLastKnownLocation,
  MapView,
  type LngLat,
  type MapGasStation,
  type MapRoutePoint,
} from '../../components/map/MapView'
import { mockGasPrices, mockRouteOptions, mockRoutePoints, mockTrip } from '../../mocks/data'
import { useRouteOptions, type RouteOptionId, type RouteResult } from '../../hooks/useRoute'
import { apiFetch } from '../../lib/auth'
import { optionToRouteParams, type FavoriteRouteOption, type RouteWaypoint } from '../../lib/favorites'
import { shortAddress } from '../../lib/recentSearch'
import { getActiveRoute, setActiveRoute, subscribeActiveRoute } from '../../lib/routeSelection'
import { toDriveVehicle, updateDriveSession } from '../../lib/driveSession'
import { getDefaultVehicle, refreshVehicles, useVehicles, vehicleCarType } from '../../lib/vehicles'
import './RouteRecommendScreen.css'
import { requestMotionAccess } from '../../lib/motion'

const ROUTE_DRAG_THRESHOLD = 6
const ROUTE_FLICK_VELOCITY = 0.35
const DEFAULT_AVG_FUEL_WON = 1853 // 휘발유 참고 유가 (원/L) — 오피넷 전국 평균 2026-12-04 기준
const DEFAULT_KM_PER_L = 13.5 // 평균 연비 (km/L)
const MAX_WAYPOINTS = 3
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

const FALLBACK_DEST = {
  name: mockRoutePoints.end,
  address: '충남 천안시 동남구',
  x: mockTrip.destination[0],
  y: mockTrip.destination[1],
}

const OPTION_META: { id: RouteOptionId; label: string }[] = [
  { id: 'rec', label: '추천' },
  { id: 'fast', label: '최소 시간' },
  { id: 'short', label: '최단 거리' },
]

function formatArrivalTime(durationSec: number): string {
  const eta = new Date(Date.now() + durationSec * 1000)
  const h24 = eta.getHours()
  const period = h24 < 12 ? '오전' : '오후'
  const h12 = h24 % 12 || 12
  const m = String(eta.getMinutes()).padStart(2, '0')
  return `${period} ${h12}:${m} 도착`
}

function formatRouteCard(id: RouteOptionId, label: string, route: RouteResult | undefined, avgFuelWon: number, loading: boolean) {
  if (!route) {
    const fallback = mockRouteOptions.find((o) => o.id === id)
    if (loading) {
      return {
        id,
        label,
        arrive: '경로 계산 중...',
        detail: '실시간 교통 정보를 불러오고 있어요',
        fuelLabel: '기름값 -',
        tollLabel: '통행료 -',
      }
    }
    const [fallbackFuel = '0', fallbackToll = '0'] = (fallback?.costSub ?? '0 + 0').split('+').map((s) => s.trim())
    return {
      id,
      label,
      arrive: fallback?.arrive ?? '도착 예정',
      detail: fallback?.detail ?? '경로 정보를 불러오지 못했어요',
      fuelLabel: `기름값 ${fallbackFuel}원`,
      tollLabel: `통행료 ${fallbackToll}원`,
    }
  }
  const minutes = Math.max(1, Math.round(route.duration / 60))
  const km = (route.distance / 1000).toFixed(1)
  const fuelWon = Math.max(10, Math.round(((route.distance / 1000) / DEFAULT_KM_PER_L) * avgFuelWon / 10) * 10)
  const tollWon = Math.max(0, Math.round(route.toll || 0))
  return {
    id,
    label,
    arrive: formatArrivalTime(route.duration),
    detail: `${minutes}분 · ${km}km · 코칭 ${route.coachingPoints.length}곳`,
    fuelLabel: `기름값 ${fuelWon.toLocaleString()}원`,
    tollLabel: `통행료 ${tollWon.toLocaleString()}원`,
  }
}

function formatStationDist(m: number) {
  return m < 1000 ? `${Math.round(m)}m` : `${(m / 1000).toFixed(1)}km`
}

/** 서버로 보낼 경로 점 수 (경로 모양은 충분히 남기고 요청은 작게) */
const GAS_PATH_POINTS = 400
/** 경로 점을 고르게 골라 max 개 이하로 (처음 · 끝 점은 꼭 넣어요) */
function thinPath(path: LngLat[], max: number): LngLat[] {
  if (path.length <= max) return path
  const step = (path.length - 1) / (max - 1)
  return Array.from({ length: max }, (_, i) => path[Math.round(i * step)])
}

type StationFuel = 'GASOLINE' | 'DIESEL' | 'LPG'
const FUEL_LABEL: Record<StationFuel, string> = { GASOLINE: '휘발유', DIESEL: '경유', LPG: 'LPG' }

/** 주유소 가격을 볼 연료: 내 차 연료 (하이브리드는 쓰는 연료, 차가 없으면 휘발유) */
function stationFuel(car: { fuel: string; hybridFuel: string | null } | null): StationFuel {
  const f = (car?.fuel === 'HYBRID' ? car.hybridFuel ?? 'gasoline' : car?.fuel ?? 'GASOLINE').toUpperCase()
  return f === 'DIESEL' || f === 'LPG' ? f : 'GASOLINE'
}

/** '12.05 17:51 기준 · ' (가격을 알린 시각) */
function priceAtText(iso?: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} 기준 · `
}

/** 전국 평균보다 몇 원 싼지 · 비싼지 */
function PriceDiff({ price, avg }: { price: number; avg: number }) {
  const diff = Math.round(avg - price)
  if (Math.abs(diff) < 1) return <span className="route__gas-diff">전국 평균과 같아요</span>
  return (
    <span className={`route__gas-diff ${diff > 0 ? 'route__gas-diff--cheap' : ''}`}>
      전국 평균보다 {Math.abs(diff).toLocaleString()}원 {diff > 0 ? '싸요' : '비싸요'}
    </span>
  )
}

/** children: 위에 덮을 시트 (경로 즐겨찾기 프레임에서 사용) */
// 가로로 든 폰 (RouteRecommendScreen.css 와 같은 조건): 목록이 오른쪽에 고정돼서 접거나 끌지 않아요
const LANDSCAPE_PHONE = '(orientation: landscape) and (max-height: 500px)'
const isLandscapePhone = () => window.matchMedia(LANDSCAPE_PHONE).matches

export function RouteRecommendScreen({ children }: { children?: ReactNode }) {
  const navigate = useNavigate()
  const [activeSelection, setActiveSelection] = useState(() => getActiveRoute())
  const originPlace = activeSelection?.origin ?? null
  const dest = activeSelection?.dest ?? FALLBACK_DEST
  const [selected, setSelected] = useState<FavoriteRouteOption>(() => activeSelection?.option ?? 'rec')
  const [waypoints, setWaypoints] = useState<RouteWaypoint[]>(() => activeSelection?.waypoints ?? [])
  const [myOrigin] = useState<LngLat>(() => getLastKnownLocation() ?? mockTrip.origin)
  const origin = useMemo<LngLat>(
    () => (originPlace ? [originPlace.x, originPlace.y] : myOrigin),
    [originPlace, myOrigin],
  )

  // 실시간 주변 주유소 상태
  const [showGas, setShowGas] = useState(false)
  const [gasStations, setGasStations] = useState<MapGasStation[]>([])
  const [selectedGasId, setSelectedGasId] = useState<string | null>(null)
  const [gasLoading, setGasLoading] = useState(false)
  const [gasError, setGasError] = useState<string | null>(null)
  const [avgFuelWon, setAvgFuelWon] = useState(DEFAULT_AVG_FUEL_WON)
  // 주유소별 실제 가격을 받았는지 (오피넷) · 내 차 연료의 전국 평균 (주유소 카드 비교용)
  const [gasPriced, setGasPriced] = useState(false)
  const [gasAvgWon, setGasAvgWon] = useState<number | null>(null)

  const [collapsed, setCollapsed] = useState(false)
  const [dragHeight, setDragHeight] = useState<number | null>(null)
  const [screenHeight, setScreenHeight] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844,
  )
  const [handleHeight, setHandleHeight] = useState(29)
  const [contentHeight, setContentHeight] = useState(0)

  const screenRef = useRef<HTMLElement>(null)
  const sheetRef = useRef<HTMLElement>(null)
  const handleRef = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const suppressClickRef = useRef(false)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    startHeight: number
    startTime: number
    startedOnHandle: boolean
    dragging: boolean
  } | null>(null)

  // 검색 화면(/search)에서 경유지를 고르고 돌아오면 즉시 반영해요
  // 안내 시작 때 쓸 본인 차량을 미리 받아 둬요
  useEffect(() => {
    refreshVehicles()
  }, [])

  useEffect(() => {
    const syncSelection = () => {
      const latest = getActiveRoute()
      if (!latest) return
      setActiveSelection(latest)
      setWaypoints(latest.waypoints ?? [])
      if (latest.option) setSelected(latest.option)
    }
    syncSelection()
    return subscribeActiveRoute(syncSelection)
  }, [])

  const waypointCoords = useMemo(
    () =>
      waypoints
        .filter((w): w is RouteWaypoint & { x: number; y: number } => Number.isFinite(w.x) && Number.isFinite(w.y))
        .map((w): LngLat => [w.x, w.y]),
    [waypoints],
  )

  // 추천·최소시간·최단거리(+무료도로) 경로를 병렬로 불러와 카드 선택 시 지도에 즉시 전환해요
  // 통행료는 본인 차량 차종 기준 (경차는 50% 할인)
  const { list: myCars } = useVehicles()
  const myCar = myCars.find((v) => v.isDefault) ?? myCars[0] ?? null
  const { routes, error: routeError, loading: routeLoading } = useRouteOptions(
    origin,
    [dest.x, dest.y],
    waypointCoords,
    selected === 'free',
    vehicleCarType(myCar),
  )

  const activeRoute = routes[selected] ?? routes.rec ?? routes.fast ?? routes.short ?? null

  // 선택되지 않은 대안 경로들 (지도 아래에 흐리게 표시)
  const altPaths = useMemo(() => {
    const list: LngLat[][] = []
    for (const [id, r] of Object.entries(routes)) {
      if (id === selected || !r?.path?.length) continue
      list.push(r.path)
    }
    return list
  }, [routes, selected])

  // 출발·경유·도착 마커
  const routePoints = useMemo<MapRoutePoint[]>(() => {
    const pts: MapRoutePoint[] = [
      { x: origin[0], y: origin[1], kind: 'start', label: '출발' },
      ...waypoints
        .filter((w): w is RouteWaypoint & { x: number; y: number } => Number.isFinite(w.x) && Number.isFinite(w.y))
        .map((w, idx): MapRoutePoint => ({ x: w.x, y: w.y, kind: 'via', label: waypoints.length > 1 ? `경유 ${idx + 1}` : '경유' })),
      { x: dest.x, y: dest.y, kind: 'end', label: '도착' },
    ]
    return pts
  }, [origin, waypoints, dest.x, dest.y])

  // 주변 주유소는 지금 고른 경로 전체를 따라 찾아요 (경로선 1km 안 · 싼 순, 서버가 경로 위 여러 지점에서 찾아 합쳐요)
  //   예전엔 경로 한가운데 한 점 주변만 찾아서, 긴 경로면 중간 지역(예: 천안→서울이면 오산·동탄) 주유소만 나왔어요
  //   경로를 아직 못 받았으면 출발지 주변에서 찾아요
  const gasPath = useMemo(() => (activeRoute?.path?.length ? thinPath(activeRoute.path, GAS_PATH_POINTS) : null), [activeRoute])
  const gasCenterKey = gasPath
    ? `route:${gasPath.length}:${gasPath[0].join(',')}:${gasPath[gasPath.length - 1].join(',')}:${activeRoute?.distance ?? 0}`
    : `${origin[0].toFixed(4)},${origin[1].toFixed(4)}`
  // 주유소 가격은 내 차 연료로 (하이브리드는 쓰는 연료로, 차가 없으면 휘발유)
  const gasFuel = stationFuel(myCar)

  // 주변 주유소 ON 일 때 실시간 조회
  useEffect(() => {
    if (!showGas) {
      setGasStations([])
      setSelectedGasId(null)
      setGasError(null)
      setGasLoading(false)
      return
    }
    const ctrl = new AbortController()
    setGasLoading(true)
    setGasError(null)
    const request = gasPath
      ? apiFetch('/api/places/gas-stations/route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: gasPath, fuel: gasFuel }),
          signal: ctrl.signal,
        })
      : apiFetch(`/api/places/gas-stations?x=${origin[0]}&y=${origin[1]}&radius=3500&fuel=${gasFuel}`, { signal: ctrl.signal })
    request
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.message || `주유소 정보를 불러오지 못했어요. (HTTP ${res.status})`)
        const list = (body as { stations?: MapGasStation[]; avgFuelWon?: number }).stations ?? []
        setGasStations(list)
        setGasPriced(body.priced === true)
        setGasAvgWon(typeof body.avgFuelWon === 'number' ? body.avgFuelWon : null)
        // 경로 카드 기름값은 지금처럼 휘발유 평균으로 계산해요
        if (typeof body.avgFuelWon === 'number' && gasFuel === 'GASOLINE') setAvgFuelWon(body.avgFuelWon)
        setSelectedGasId((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0]?.id ?? null))
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return
        setGasStations([])
        setSelectedGasId(null)
        setGasError(err.message === 'Failed to fetch' ? '서버에 연결하지 못했어요.' : err.message)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setGasLoading(false)
      })
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showGas, gasCenterKey, gasFuel])

  const selectedStation = gasStations.find((s) => s.id === selectedGasId) ?? null

  // 카드에 띄운 주유소의 주소 · 전화 · 가격 시각은 그때 한 곳만 받아요 (오피넷 하루 호출 수 아끼기)
  //   한 번 물어본 주유소는 다시 묻지 않아요 (실패해도 — 카드는 주소 없이 가격만 보여 줘요)
  const detailAsked = useRef(new Set<string>())
  const [detailLoading, setDetailLoading] = useState<string | null>(null)
  useEffect(() => {
    const st = selectedStation
    if (!showGas || !gasPriced || !st || st.detailed !== false || detailAsked.current.has(st.id)) return
    detailAsked.current.add(st.id)
    setDetailLoading(st.id)
    apiFetch(`/api/places/gas-stations/detail/${encodeURIComponent(st.id)}?fuel=${gasFuel}`)
      .then(async (res) => {
        if (!res.ok) return
        const d = (await res.json().catch(() => null)) as Partial<MapGasStation> | null
        if (!d) return
        setGasStations((list) =>
          list.map((s) =>
            s.id === st.id ? { ...s, address: d.address ?? s.address, phone: d.phone ?? s.phone, priceAt: d.priceAt ?? s.priceAt, carWash: d.carWash ?? s.carWash, detailed: true } : s,
          ),
        )
      })
      .catch(() => {})
      .finally(() => setDetailLoading((id) => (id === st.id ? null : id)))
    // 고른 주유소가 바뀔 때만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showGas, gasPriced, selectedStation?.id, selectedStation?.detailed])

  useEffect(() => {
    const screenEl = screenRef.current
    const handleEl = handleRef.current
    const bodyEl = bodyRef.current
    const updateSizes = () => {
      if (screenEl) setScreenHeight(screenEl.clientHeight)
      if (isLandscapePhone()) return // 시트 높이는 세로에서만 재요
      if (handleEl) setHandleHeight(handleEl.offsetHeight)
      const lastEl = bodyEl?.lastElementChild
      if (handleEl && bodyEl && lastEl) {
        // scrollHeight 는 늘어난 시트 높이보다 작아지지 않아서(가로 → 세로로 돌릴 때), 마지막 버튼 끝까지를 직접 재요
        const inner = lastEl.getBoundingClientRect().bottom - bodyEl.getBoundingClientRect().top + bodyEl.scrollTop
        const padding = parseFloat(getComputedStyle(bodyEl).paddingBottom) || 0
        setContentHeight(handleEl.offsetHeight + Math.ceil(inner + padding))
      }
    }
    updateSizes()
    const ro = new ResizeObserver(updateSizes)
    if (screenEl) ro.observe(screenEl)
    if (handleEl) ro.observe(handleEl)
    if (bodyEl) ro.observe(bodyEl)
    return () => ro.disconnect()
  }, [])

  const collapsedHeight = Math.max(44, handleHeight + 12)
  const maxOpenHeight = Math.max(collapsedHeight + 120, Math.round(screenHeight * 0.72))
  const openHeight = contentHeight > 0 ? Math.min(contentHeight, maxOpenHeight) : maxOpenHeight
  const sheetHeight = dragHeight ?? (collapsed ? collapsedHeight : openHeight)
  const isDragging = dragHeight !== null

  const handleToggleSheet = () => setCollapsed((v) => !v)

  const handleSheetPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const target = e.target as HTMLElement
    if (isLandscapePhone()) return
    const startedOnHandle = Boolean(target.closest('.route__sheet-handle'))
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startHeight: sheetHeight,
      startTime: performance.now(),
      startedOnHandle,
      dragging: false,
    }
  }

  const handleSheetPointerMove = (e: PointerEvent<HTMLElement>) => {
    const state = dragRef.current
    if (!state || state.pointerId !== e.pointerId) return

    const dx = e.clientX - state.startX
    const dy = state.startY - e.clientY // 위로 드래그할수록 양수

    if (!state.dragging) {
      if (Math.abs(dy) < ROUTE_DRAG_THRESHOLD) return
      if (!state.startedOnHandle && Math.abs(dx) > Math.abs(dy)) {
        dragRef.current = null
        return
      }
      const bodyEl = bodyRef.current
      if (!state.startedOnHandle && !collapsed && bodyEl) {
        const canScroll = bodyEl.scrollHeight > bodyEl.clientHeight + 1
        if (canScroll && (bodyEl.scrollTop > 0 || dy > 0)) {
          dragRef.current = null
          return
        }
      }
      state.dragging = true
      suppressClickRef.current = true
      sheetRef.current?.setPointerCapture(e.pointerId)
    }

    setDragHeight(clamp(state.startHeight + dy, collapsedHeight, openHeight))
  }

  const finishSheetDrag = (e: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const state = dragRef.current
    if (!state || state.pointerId !== e.pointerId) return
    dragRef.current = null

    if (sheetRef.current?.hasPointerCapture(e.pointerId)) {
      sheetRef.current.releasePointerCapture(e.pointerId)
    }

    if (!state.dragging) return

    if (cancelled) {
      setDragHeight(null)
      return
    }

    const dy = state.startY - e.clientY
    const elapsed = Math.max(1, performance.now() - state.startTime)
    const velocity = dy / elapsed
    const endHeight = clamp(state.startHeight + dy, collapsedHeight, openHeight)

    if (velocity < -ROUTE_FLICK_VELOCITY || (!collapsed && dy < -48)) {
      setCollapsed(true)
    } else if (velocity > ROUTE_FLICK_VELOCITY || (collapsed && dy > 48)) {
      setCollapsed(false)
    } else {
      setCollapsed(endHeight < (collapsedHeight + openHeight) / 2)
    }

    setDragHeight(null)
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 0)
  }

  const handleSheetClickCapture = (e: MouseEvent<HTMLElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault()
      e.stopPropagation()
      suppressClickRef.current = false
    }
  }

  const handlePickOrigin = () => {
    setActiveRoute({ origin: originPlace, dest, waypoints, option: selected })
    navigate('/search', { state: { mode: 'pick-origin' } })
  }

  const handleResetOrigin = () => {
    setActiveRoute({ origin: null, dest, waypoints, option: selected })
  }

  const handlePickDest = () => {
    setActiveRoute({ origin: originPlace, dest, waypoints, option: selected })
    navigate('/search', { state: { mode: 'pick-dest' } })
  }

  const handleAddVia = () => {
    if (waypoints.length >= MAX_WAYPOINTS) return
    setActiveRoute({ origin: originPlace, dest, waypoints, option: selected })
    navigate('/search', { state: { mode: 'pick-via' } })
  }

  const handleAddStationAsVia = (station: MapGasStation) => {
    if (waypoints.length >= MAX_WAYPOINTS) return
    const nextWaypoints: RouteWaypoint[] = [
      ...waypoints.filter((w) => w.name !== station.name),
      { name: station.name, address: station.address, x: station.x, y: station.y },
    ].slice(0, MAX_WAYPOINTS)
    setWaypoints(nextWaypoints)
    setActiveRoute({ origin: originPlace, dest, waypoints: nextWaypoints, option: selected })
  }

  const handleRemoveVia = (idx: number) => {
    const next = waypoints.filter((_, i) => i !== idx)
    setWaypoints(next)
    setActiveRoute({ origin: originPlace, dest, waypoints: next, option: selected })
  }

  const handleOpenFavoriteSheet = () => {
    setActiveRoute({ origin: originPlace, dest, waypoints, option: selected })
    navigate('/route/favorite')
  }

  const handleSelectOption = (opt: FavoriteRouteOption) => {
    setSelected(opt)
    setActiveRoute({ origin: originPlace, dest, waypoints, option: opt })
  }

  const handleToggleGas = () => setShowGas((v) => !v)

  const handleCycleStation = () => {
    if (gasStations.length <= 1) return
    const idx = gasStations.findIndex((s) => s.id === selectedGasId)
    const next = gasStations[(idx + 1) % gasStations.length]
    setSelectedGasId(next.id)
  }

  // 고른 목적지 · 경유지 · 경로 옵션 + 본인 차량을 이번 주행 정보에 넣고 → 바로 주행
  const handleStart = () => {
    requestMotionAccess() // 아이폰: 주행 중 폰 센서(내리막 · 급회전)는 버튼을 누른 이 순간에만 허용을 물을 수 있어요
    setActiveRoute({ origin: originPlace, dest, waypoints, option: selected })
    const routeParams = optionToRouteParams(selected)
    updateDriveSession({
      destination: { name: dest.name, area: dest.address ?? '', lngLat: [dest.x, dest.y] },
      options: { priority: routeParams.priority, avoid: routeParams.avoid, waypoints: waypointCoords },
      vehicle: toDriveVehicle(getDefaultVehicle()),
      summary: null,
    })
    navigate('/drive', originPlace ? { state: { from: [originPlace.x, originPlace.y] as LngLat } } : undefined)
  }

  const displayedOptions = selected === 'free'
    ? [...OPTION_META, { id: 'free' as RouteOptionId, label: '무료 도로' }]
    : OPTION_META

  const routeCards = displayedOptions.map((meta) =>
    formatRouteCard(meta.id, meta.label, routes[meta.id], avgFuelWon, routeLoading),
  )

  return (
    <main ref={screenRef} className="screen screen--map route">
      <div className="route__top">
        <button className="route__square" onClick={() => navigate(-1)} aria-label="뒤로 가기">
          <Icon name="back" size={22} strokeWidth={2.4} />
        </button>
        <div className="route__points">
          <div className="route__point">
            <button type="button" className="route__point-btn" onClick={handlePickOrigin} aria-label="출발지 변경">
              <span className="route__dot route__dot--start" />
              <span className="route__point-text">{originPlace ? originPlace.name : mockRoutePoints.start}</span>
            </button>
            {originPlace && (
              <button type="button" className="route__remove" onClick={handleResetOrigin} aria-label="출발지 내 위치로 초기화">
                <Icon name="close" size={14} strokeWidth={2.4} />
              </button>
            )}
          </div>
          {waypoints.map((w, i) => (
            <div key={`${w.name}-${i}`} className="route__point">
              <span className="route__dot route__dot--via" />
              <span className="route__point-text">{w.name} (경유)</span>
              <button type="button" className="route__remove" onClick={() => handleRemoveVia(i)} aria-label="경유지 빼기">
                <Icon name="close" size={14} strokeWidth={2.4} />
              </button>
            </div>
          ))}
          <div className="route__point">
            <button type="button" className="route__point-btn" onClick={handlePickDest} aria-label="도착지 변경">
              <span className="route__dot route__dot--end" />
              <span className="route__point-text">{dest.name}</span>
            </button>
          </div>
        </div>
        <button className="route__square route__save" onClick={handleOpenFavoriteSheet} aria-label="이 경로 즐겨찾기">
          <Icon name="star" size={22} />
          <span>저장</span>
        </button>
      </div>

      <div className="route__sub">
        <button
          type="button"
          className="route__add"
          onClick={handleAddVia}
          disabled={waypoints.length >= MAX_WAYPOINTS}
        >
          {waypoints.length >= MAX_WAYPOINTS ? '경유지 최대 3곳' : '+ 경유지 추가'}
        </button>
        <div className="route__legend" aria-label="경로 색 안내">
          <span className="route__legend--smooth">원활</span>
          <span className="route__legend--slow">서행</span>
          <span className="route__legend--jam">정체</span>
        </div>
      </div>

      <div className="route__map">
        {/* 코칭 지점(정속 주행 · 단속카메라 등)은 경로 추천 지도에 표시하지 않아요 — 경로 전체에 겹쳐서 길이 안 보였어요 */}
        <MapView
          path={activeRoute?.path}
          altPaths={altPaths}
          routePoints={routePoints}
          roads={activeRoute?.roads}
          traffic
          gasStations={showGas ? gasStations : undefined}
          selectedGasStationId={selectedGasId}
          onGasStationClick={(station) => setSelectedGasId(station.id)}
          fitPadding={[56, 28, 28, 28]}
        >
          {/* 그림 지도용 표시물 — 실제 지도가 뜨면 숨겨지고, 위 path·roads 로 그려요 */}
          <div className="route__stage">
            <svg viewBox="0 0 390 166" width="390" height="166" aria-hidden>
              <path d="M59 175V140H189" stroke="var(--mint)" strokeWidth="5" fill="none" />
              <path d="M189 140V102" stroke="var(--amber)" strokeWidth="5" />
              <path d="M189 104V69H251" stroke="var(--red)" strokeWidth="5" fill="none" />
              <path d="M249 69H321V28" stroke="var(--mint)" strokeWidth="5" fill="none" />
              <circle cx="189" cy="140" r="8" fill="var(--bg)" stroke="var(--text)" strokeWidth="3" />
            </svg>
            <span className="route__pin"><Icon name="pin" size={26} strokeWidth={2.4} /></span>
            {showGas && gasStations.length === 0 && mockGasPrices.map((g, i) => (
              <span key={g.id} className={`route__gas route__gas--${i}`}>
                <Icon name="fuel" size={14} strokeWidth={2.2} />
                {g.price}
              </span>
            ))}
          </div>
          {routeError && <div className="map__notice">경로를 못 불러왔어요 · {routeError}</div>}
          <button
            type="button"
            className={`route__gas-toggle ${showGas ? '' : 'route__gas-toggle--off'}`}
            onClick={handleToggleGas}
            aria-pressed={showGas}
          >
            <Icon name="fuel" size={17} />
            {gasLoading
              ? '주변 주유소 찾는 중...'
              : showGas
                ? `주변 주유소 ON${gasPriced ? ' · 싼 곳 + 가는 길' : ''} (${gasStations.length})`
                : '주변 주유소 OFF'}
          </button>

          {showGas && gasError && (
            <div className="route__gas-card route__gas-card--empty" role="status">
              <span>{gasError}</span>
            </div>
          )}

          {showGas && !gasLoading && !gasError && gasStations.length === 0 && (
            <div className="route__gas-card route__gas-card--empty" role="status">
              <span>{gasPath ? '경로 1km 안에 주유소가 없어요.' : '주변 3.5km 안에 주유소가 없어요.'}</span>
            </div>
          )}

          {showGas && selectedStation && (
            <div className="route__gas-card" role="region" aria-label="선택한 주변 주유소 정보">
              <div className="route__gas-card-head">
                <span className="route__gas-brand">{selectedStation.brand}</span>
                {selectedStation.isLpg && <span className="route__gas-tag">LPG</span>}
                {selectedStation.onWay && <span className="route__gas-tag">가는 길</span>}
                <span className="route__gas-dist">
                  {selectedStation.alongM != null
                    ? `출발 ${formatStationDist(selectedStation.alongM)} 지점 · 경로에서 ${formatStationDist(selectedStation.distance)}`
                    : formatStationDist(selectedStation.distance)}
                </span>
                <button
                  type="button"
                  className="route__gas-close"
                  onClick={() => setSelectedGasId(null)}
                  aria-label="주유소 정보 닫기"
                >
                  <Icon name="close" size={14} strokeWidth={2.4} />
                </button>
              </div>
              <b className="route__gas-name">{selectedStation.name}</b>
              {selectedStation.price != null && (
                <div className="route__gas-price">
                  <span className="route__gas-price-label">{FUEL_LABEL[gasFuel]}</span>
                  <b>{selectedStation.price.toLocaleString()}원</b>
                  <span className="route__gas-price-unit">/L</span>
                  {gasAvgWon != null && <PriceDiff price={selectedStation.price} avg={gasAvgWon} />}
                  {gasStations[0]?.id === selectedStation.id && <span className="route__gas-tag route__gas-tag--best">주변 최저</span>}
                </div>
              )}
              <p className="route__gas-meta">
                {shortAddress(selectedStation.address) || (detailLoading === selectedStation.id ? '주소 불러오는 중…' : '주소 정보 없음')}
                {selectedStation.phone ? ` · ${selectedStation.phone}` : ''}
              </p>
              <div className="route__gas-foot">
                <span className="route__gas-avg">
                  {selectedStation.price != null
                    ? `${priceAtText(selectedStation.priceAt)}오피넷`
                    : `평균 ${FUEL_LABEL[gasFuel]} 약 ${(gasAvgWon ?? avgFuelWon).toLocaleString()}원/L`}
                </span>
                <div className="route__gas-actions">
                  {gasStations.length > 1 && (
                    <button type="button" className="route__gas-btn" onClick={handleCycleStation}>
                      다음 ({gasStations.findIndex((s) => s.id === selectedStation.id) + 1}/{gasStations.length})
                    </button>
                  )}
                  <button
                    type="button"
                    className="route__gas-btn route__gas-btn--mint"
                    disabled={waypoints.length >= MAX_WAYPOINTS}
                    onClick={() => handleAddStationAsVia(selectedStation)}
                  >
                    + 경유지
                  </button>
                </div>
              </div>
            </div>
          )}
        </MapView>
      </div>

      <section
        ref={sheetRef}
        className={`route__sheet ${isDragging ? 'route__sheet--dragging' : ''} ${collapsed ? 'route__sheet--collapsed' : ''}`}
        style={contentHeight > 0 || isDragging || collapsed ? { height: sheetHeight } : undefined}
        aria-label="추천 경로"
        onPointerDown={handleSheetPointerDown}
        onPointerMove={handleSheetPointerMove}
        onPointerUp={(e) => finishSheetDrag(e, false)}
        onPointerCancel={(e) => finishSheetDrag(e, true)}
        onClickCapture={handleSheetClickCapture}
      >
        <button
          ref={handleRef}
          type="button"
          className="route__sheet-handle"
          onClick={handleToggleSheet}
          aria-label={collapsed ? '추천 경로 시트 펼치기' : '추천 경로 시트 접기'}
          aria-expanded={!collapsed}
        >
          <span className="sheet__handle" aria-hidden />
        </button>
        <div ref={bodyRef} className="route__sheet-body">
          <button
            className="route__compare"
            onClick={() => {
              // 출발 시간 비교도 지금 고른 목적지 · 경유지 · 경로 옵션으로 계산해요
              setActiveRoute({ dest, waypoints, option: selected })
              navigate('/drive/departure')
            }}
          >
            <Icon name="clock" size={17} />
            출발 시간 비교
          </button>
          <div className="route__cols">
            <span>경로 · 도착 예정</span>
            <span>기름값 · 통행료</span>
          </div>
          <div role="radiogroup">
            {routeCards.map((o) => {
              const on = o.id === selected
              return (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`route-opt ${on ? 'route-opt--on' : ''}`}
                  onClick={() => handleSelectOption(o.id)}
                >
                  <div>
                    <div className="route-opt__title">
                      <small>{o.label}</small>
                      {o.arrive}
                    </div>
                    <div className="route-opt__detail">{o.detail}</div>
                  </div>
                  <div className="route-opt__cost">
                    <b>{o.fuelLabel}</b>
                    <b>{o.tollLabel}</b>
                  </div>
                </button>
              )
            })}
          </div>
          <Button onClick={handleStart} style={{ marginTop: 14 }}>안내 시작</Button>
        </div>
      </section>

      {children}
    </main>
  )
}
