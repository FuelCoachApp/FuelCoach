// [프레임] 메인 (홈 탭)  |  주소: /main
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon, ListRow, TabBar, UnderlineTabs } from '../../components/ui'
import { LocateButton } from '../../components/drive/DriveParts'
import { getLastKnownLocation, MapView, type LngLat, type LocateState } from '../../components/map/MapView'
import {
  formatRoutePath,
  routeOptionLabel,
  routeParamsToOption,
  useFavorites,
  type FavoritePlace,
  type FavoriteRoute,
} from '../../lib/favorites'
import { apiFetch } from '../../lib/auth'
import { shortAddress, useRecentPlaces, type RecentPlace } from '../../lib/recentSearch'
import { formatDistanceLabel, setActiveRoute } from '../../lib/routeSelection'
import { updateVoice, voiceSettings } from '../../lib/voice'
import './MainScreen.css'
import { DriveScreen, preloadWhenIdle, RouteRecommendScreen, SearchScreen } from '../lazyScreens'
import { requestMotionAccess } from '../../lib/motion'

type HomeTab = 'favorites' | 'recent'
type SheetSnap = 'collapsed' | 'half' | 'expanded'
type InspectedPlace = {
  id: string
  name: string
  category: string
  categoryDetail?: string
  address: string
  phone?: string
  placeUrl?: string
  x: number
  y: number
  distance?: number
}
type MapInspectState = {
  x: number
  y: number
  loading: boolean
  error?: string
  places: InspectedPlace[]
  selectedIdx: number
}

const TABBAR_HEIGHT = 84
const DEFAULT_HEADER_HEIGHT = 68
const DEFAULT_HALF_HEIGHT = 302
const TOP_CLEARANCE = 74
const DRAG_THRESHOLD = 6
const FLICK_VELOCITY = 0.35
const MAP_REST_MS = 1000 // 지도가 이만큼 안 움직이면 하단 패널을 원래 자리로

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export function MainScreen() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<HomeTab>('favorites')
  // 코칭 음성 켜짐/꺼짐 — 주행 화면 · 세부설정 · 설정 화면과 같은 값 (브라우저에 저장)
  const coachVoiceOn = voiceSettings.useValue().coachOn
  const [snap, setSnap] = useState<SheetSnap>('half')
  // 지도를 움직이는 동안 true — 패널을 잠깐 내려요 (snap 은 그대로 두어서 멈추면 원래 자리로 돌아와요)
  const [mapMoving, setMapMoving] = useState(false)
  const mapRestTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(mapRestTimer.current), [])
  // 메인에서 곧 갈 화면(검색 · 경로 추천 · 주행) 코드를 쉬는 틈에 미리 받아 둬요 — 주행 시작할 때 기다리지 않게
  useEffect(() => preloadWhenIdle(SearchScreen, RouteRecommendScreen, DriveScreen), [])
  const [dragHeight, setDragHeight] = useState<number | null>(null)
  const [screenHeight, setScreenHeight] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844,
  )
  const [headerHeight, setHeaderHeight] = useState(DEFAULT_HEADER_HEIGHT)
  const [topClearance, setTopClearance] = useState(TOP_CLEARANCE)
  const [tabbarHeight, setTabbarHeight] = useState(TABBAR_HEIGHT)
  const [locateTrigger, setLocateTrigger] = useState(0)
  const [locateState, setLocateState] = useState<LocateState>('idle')
  const [myCoords, setMyCoords] = useState<LngLat | null>(getLastKnownLocation)
  // 지도에서 가게·건물을 클릭했을 때 띄우는 장소 정보 카드 상태
  const [inspect, setInspect] = useState<MapInspectState | null>(null)
  const inspectCtrl = useRef<AbortController | null>(null)
  useEffect(() => () => inspectCtrl.current?.abort(), [])

  const { home: homePlace, allPlaces: favoritePlaces, routes: favoriteRoutes } = useFavorites()
  const { recent: recentPlaces, addRecent, removeRecent } = useRecentPlaces()

  const screenRef = useRef<HTMLElement>(null)
  const searchBarRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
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

  useEffect(() => {
    const screenEl = screenRef.current
    const headerEl = headerRef.current
    const searchEl = searchBarRef.current
    const updateSizes = () => {
      if (screenEl) {
        setScreenHeight(screenEl.clientHeight)
        const tabEl = screenEl.querySelector('.tabbar') as HTMLElement | null
        if (tabEl) setTabbarHeight(tabEl.offsetHeight || TABBAR_HEIGHT)
        if (searchEl) {
          const sRect = screenEl.getBoundingClientRect()
          const bRect = searchEl.getBoundingClientRect()
          setTopClearance(Math.max(TOP_CLEARANCE, Math.ceil(bRect.bottom - sRect.top) + 14))
        }
      }
      if (headerEl) setHeaderHeight(headerEl.offsetHeight)
    }
    updateSizes()
    const ro = new ResizeObserver(updateSizes)
    if (screenEl) ro.observe(screenEl)
    if (headerEl) ro.observe(headerEl)
    if (searchEl) ro.observe(searchEl)
    return () => ro.disconnect()
  }, [])

  const availableHeight = Math.max(260, screenHeight - tabbarHeight)
  const collapsedHeight = Math.max(56, headerHeight)
  const halfHeight = Math.max(
    collapsedHeight + 80,
    Math.min(DEFAULT_HALF_HEIGHT, Math.round(availableHeight * 0.52)),
  )
  const expandedHeight = Math.max(halfHeight + 60, availableHeight - topClearance)

  const snapHeights: Record<SheetSnap, number> = {
    collapsed: collapsedHeight,
    half: halfHeight,
    expanded: expandedHeight,
  }

  const shownSnap: SheetSnap = mapMoving ? 'collapsed' : snap
  const panelHeight = dragHeight ?? snapHeights[shownSnap]
  const isDragging = dragHeight !== null
  const hideLocate = availableHeight - panelHeight < 185

  const handleMapMove = () => {
    setMapMoving(true)
    window.clearTimeout(mapRestTimer.current)
    mapRestTimer.current = window.setTimeout(() => setMapMoving(false), MAP_REST_MS)
  }
  const endMapMove = () => {
    window.clearTimeout(mapRestTimer.current)
    setMapMoving(false)
  }

  const handleToggleSnap = () => {
    // 지도 때문에 내려가 있을 때 손잡이를 누르면 바로 올려요
    if (mapMoving) {
      endMapMove()
      if (snap === 'collapsed') setSnap('half')
      return
    }
    setSnap((prev) => (prev === 'collapsed' ? 'half' : prev === 'expanded' ? 'half' : 'collapsed'))
  }

  const handleTabChange = (nextTab: HomeTab) => {
    setTab(nextTab)
    endMapMove()
    if (snap === 'collapsed') setSnap('half')
  }

  const handlePointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const target = e.target as HTMLElement
    const startedOnHandle = Boolean(target.closest('.home-panel__handle'))
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startHeight: panelHeight,
      startTime: performance.now(),
      startedOnHandle,
      dragging: false,
    }
  }

  const handlePointerMove = (e: PointerEvent<HTMLElement>) => {
    const state = dragRef.current
    if (!state || state.pointerId !== e.pointerId) return

    const dx = e.clientX - state.startX
    const dy = state.startY - e.clientY // 위로 드래그할수록 양수

    if (!state.dragging) {
      if (Math.abs(dy) < DRAG_THRESHOLD) return
      if (!state.startedOnHandle && Math.abs(dx) > Math.abs(dy)) {
        dragRef.current = null
        return
      }
      // 펼쳐진 상태에서 목록이 스크롤 가능하면 목록 스크롤을 우선해요 (손잡이 드래그 제외)
      const bodyEl = bodyRef.current
      if (!state.startedOnHandle && bodyEl && snap === 'expanded') {
        const canScroll = bodyEl.scrollHeight > bodyEl.clientHeight + 1
        if (canScroll && (bodyEl.scrollTop > 0 || dy > 0)) {
          dragRef.current = null
          return
        }
      }
      state.dragging = true
      // 내려가 있는 패널을 직접 끌면 그 자리부터 사용자가 정해요
      if (mapMoving) {
        setSnap('collapsed')
        endMapMove()
      }
      suppressClickRef.current = true
      panelRef.current?.setPointerCapture(e.pointerId)
    }

    setDragHeight(clamp(state.startHeight + dy, collapsedHeight, expandedHeight))
  }

  const finishDrag = (e: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const state = dragRef.current
    if (!state || state.pointerId !== e.pointerId) return
    dragRef.current = null

    if (panelRef.current?.hasPointerCapture(e.pointerId)) {
      panelRef.current.releasePointerCapture(e.pointerId)
    }

    if (!state.dragging) return

    if (cancelled) {
      setDragHeight(null)
      return
    }

    const dy = state.startY - e.clientY
    const elapsed = Math.max(1, performance.now() - state.startTime)
    const velocity = dy / elapsed
    const endHeight = clamp(state.startHeight + dy, collapsedHeight, expandedHeight)

    const order: SheetSnap[] = ['collapsed', 'half', 'expanded']
    const currentIndex = order.indexOf(snap)
    let nextSnap: SheetSnap

    if (velocity > FLICK_VELOCITY || dy > 56) {
      nextSnap = endHeight > (halfHeight + expandedHeight) / 2
        ? 'expanded'
        : order[Math.min(order.length - 1, currentIndex + 1)]
    } else if (velocity < -FLICK_VELOCITY || dy < -56) {
      nextSnap = endHeight < (collapsedHeight + halfHeight) / 2
        ? 'collapsed'
        : order[Math.max(0, currentIndex - 1)]
    } else {
      nextSnap = order.reduce((closest, key) =>
        Math.abs(snapHeights[key] - endHeight) < Math.abs(snapHeights[closest] - endHeight)
          ? key
          : closest,
      )
    }

    setSnap(nextSnap)
    setDragHeight(null)
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 0)
  }

  const handleClickCapture = (e: MouseEvent<HTMLElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault()
      e.stopPropagation()
      suppressClickRef.current = false
    }
  }

  // 목적지 검색 화면 열기
  const handleSearch = () => navigate('/search')
  // 안심주행 시작
  const handleSafeDrive = () => {
    requestMotionAccess() // 아이폰: 폰 센서(내리막 · 급회전) 허용은 버튼을 누른 순간에만 물을 수 있어요
    navigate('/drive/safe')
  }
  // 코칭 음성 켜기/끄기
  const handleToggleCoachVoice = () => updateVoice({ coachOn: !coachVoiceOn })
  // 지도를 실시간 내 위치로 이동·추적
  const handleLocate = () => {
    endMapMove()
    setInspect(null)
    setLocateTrigger((n) => n + 1)
  }

  // 지도 위 가게·건물 탭 → 해당 위치의 가게/건물 정보 조회
  const handleMapClick = ([x, y]: LngLat) => {
    inspectCtrl.current?.abort()
    const ctrl = new AbortController()
    inspectCtrl.current = ctrl
    endMapMove()
    setInspect({ x, y, loading: true, places: [], selectedIdx: 0 })
    apiFetch(`/api/places/inspect?x=${x}&y=${y}`, { signal: ctrl.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.message || `장소 정보를 불러오지 못했어요. (HTTP ${res.status})`)
        const primary = body.primary as InspectedPlace | undefined
        const others = (Array.isArray(body.others) ? body.others : []) as InspectedPlace[]
        const places = primary ? [primary, ...others] : others
        setInspect((cur) => (cur ? { ...cur, loading: false, places, selectedIdx: 0 } : null))
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return
        setInspect((cur) => (cur ? { ...cur, loading: false, error: err.message || '장소 정보를 불러오지 못했어요.' } : null))
      })
  }

  const handleCloseInspect = () => {
    inspectCtrl.current?.abort()
    setInspect(null)
  }

  const handleRouteToInspected = (place: InspectedPlace) => {
    addRecent({ id: place.id, name: place.name, address: place.address, x: place.x, y: place.y })
    setActiveRoute({
      dest: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
      waypoints: [],
      option: 'rec',
    })
    navigate('/route')
  }

  const handleSaveInspected = (place: InspectedPlace) => {
    navigate('/places/new', {
      state: {
        pickedPlace: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
      },
    })
  }

  const handleOpenFavoritePlace = (place: FavoritePlace) => {
    addRecent({ id: place.id, name: place.name, address: place.address, x: place.x, y: place.y })
    setActiveRoute({
      dest: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
      waypoints: [],
      option: 'rec',
    })
    navigate('/route')
  }

  // 등록한 집으로 경로 추천 안내 (아직 집이 없으면 집 등록 화면으로)
  const handleGoHome = () => {
    if (homePlace) {
      handleOpenFavoritePlace(homePlace)
      return
    }
    navigate('/places/new', { state: { presetKind: 'home' } })
  }

  const handleOpenFavoriteRoute = (route: FavoriteRoute) => {
    if (Number.isFinite(route.dest.x) && Number.isFinite(route.dest.y)) {
      addRecent({
        id: `route-${route.id}`,
        name: route.dest.name,
        address: route.dest.address || '',
        x: route.dest.x!,
        y: route.dest.y!,
      })
      setActiveRoute({
        dest: {
          name: route.dest.name,
          address: route.dest.address,
          x: route.dest.x!,
          y: route.dest.y!,
        },
        waypoints: route.waypoints,
        option: routeParamsToOption(route.priority, route.avoid),
      })
    }
    navigate('/route')
  }

  const handleOpenRecent = (place: RecentPlace) => {
    addRecent(place)
    setActiveRoute({
      dest: { id: place.id, name: place.name, address: place.address, x: place.x, y: place.y },
      waypoints: [],
      option: 'rec',
    })
    navigate('/route')
  }

  const placeSub = (address: string, x?: number, y?: number, extra?: string) => {
    // 지금 위치에서 직선거리예요 (실제 길 거리는 경로 추천 화면에서 나와요 — 그래서 숫자가 달라요)
    const line = formatDistanceLabel(myCoords, x, y)
    const dist = line ? `직선 ${line}` : ''
    const addr = shortAddress(address)
    return [dist, addr, extra].filter(Boolean).join(' · ') || '천안'
  }

  const hasFavorites = favoritePlaces.length > 0 || favoriteRoutes.length > 0
  const selectedInspected = inspect?.places[inspect.selectedIdx] ?? null
  const inspectPin: LngLat | null = inspect
    ? [selectedInspected?.x ?? inspect.x, selectedInspected?.y ?? inspect.y]
    : null

  return (
    <main ref={screenRef} className="screen screen--map">
      <MapView
        myLocation
        pin={inspectPin}
        locateTrigger={locateTrigger}
        locateBottomOffset={Math.round(inspect ? 210 : panelHeight) + TABBAR_HEIGHT}
        onLocationChange={setMyCoords}
        onLocateStateChange={setLocateState}
        onUserMove={handleMapMove}
        onMapClick={handleMapClick}
      >
        <span className="map-dot" style={{ left: '49.5%', top: '39%' }} aria-label="내 위치" />
      </MapView>

      <div className="map-top home-top">
        <div className="home-top__main">
          <button ref={searchBarRef} className="map-search" onClick={handleSearch}>
            <Icon name="search" size={20} />
            어디로 갈까요?
          </button>
          <button
            type="button"
            className="home-shortcut"
            onClick={handleGoHome}
            aria-label={homePlace ? '집으로 경로 추천' : '집 등록하기'}
          >
            <Icon name="home" size={16} strokeWidth={2.2} />
            <span>집</span>
          </button>
        </div>
        <div className="map-side">
          <button className="square-btn square-btn--outline" onClick={handleSafeDrive} aria-label="안심주행 시작">
            <Icon name="navigate" size={24} strokeWidth={2.4} />
          </button>
          <button
            className={`square-btn square-btn--voice ${coachVoiceOn ? 'square-btn--outline' : 'square-btn--off'}`}
            onClick={handleToggleCoachVoice}
            aria-pressed={coachVoiceOn}
            aria-label={coachVoiceOn ? '코칭 음성 켜짐 (누르면 꺼요)' : '코칭 음성 꺼짐 (누르면 켜요)'}
          >
            {/* 앱 로고(잎). 꺼지면 회색으로 흐리게 */}
            <img className="square-btn__logo" src="/logo-leaf.png" alt="" width={22} height={22} />
            <small>{coachVoiceOn ? '코칭' : '꺼짐'}</small>
          </button>
        </div>
      </div>

      <LocateButton
        onClick={handleLocate}
        state={locateState}
        style={{
          right: 18,
          bottom: `calc(var(--tabbar-h) + env(safe-area-inset-bottom) + ${Math.round(inspect ? 196 : panelHeight) + 14}px)`,
          opacity: hideLocate && !inspect ? 0 : 1,
          pointerEvents: hideLocate && !inspect ? 'none' : 'auto',
          transition: isDragging ? 'opacity 0.15s' : 'bottom 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.15s',
        }}
      />

      {inspect && (
        <section className="place-inspect" role="region" aria-label="선택한 장소 정보">
          <div className="place-inspect__head">
            <div className="place-inspect__title-wrap">
              {selectedInspected?.category && (
                <span className="place-inspect__cat">{selectedInspected.category}</span>
              )}
              <strong className="place-inspect__name">
                {inspect.loading ? '장소 정보를 찾는 중…' : selectedInspected?.name ?? '선택한 위치'}
              </strong>
            </div>
            <button type="button" className="place-inspect__close" onClick={handleCloseInspect} aria-label="장소 정보 닫기">
              <Icon name="close" size={16} strokeWidth={2.4} />
            </button>
          </div>

          {inspect.error ? (
            <p className="place-inspect__meta">{inspect.error}</p>
          ) : selectedInspected ? (
            <>
              <p className="place-inspect__meta">
                {placeSub(selectedInspected.address, selectedInspected.x, selectedInspected.y)}
              </p>
              {selectedInspected.phone && (
                <a className="place-inspect__phone" href={`tel:${selectedInspected.phone}`}>
                  {selectedInspected.phone}
                </a>
              )}
              {inspect.places.length > 1 && (
                <div className="place-inspect__others" role="tablist" aria-label="이 건물 다른 가게">
                  {inspect.places.map((p, idx) => (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={idx === inspect.selectedIdx}
                      className={`place-inspect__chip ${idx === inspect.selectedIdx ? 'place-inspect__chip--on' : ''}`}
                      onClick={() => setInspect((cur) => (cur ? { ...cur, selectedIdx: idx } : null))}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="place-inspect__actions">
                <button type="button" className="place-inspect__btn place-inspect__btn--sub" onClick={() => handleSaveInspected(selectedInspected)}>
                  <Icon name="star" size={15} />
                  즐겨찾기
                </button>
                <button type="button" className="place-inspect__btn place-inspect__btn--primary" onClick={() => handleRouteToInspected(selectedInspected)}>
                  <Icon name="navigate" size={15} strokeWidth={2.4} />
                  경로 안내
                </button>
              </div>
            </>
          ) : (
            <p className="place-inspect__meta">주변 가게와 건물 주소를 확인하고 있어요.</p>
          )}
        </section>
      )}

      {!inspect && (
      <section
        ref={panelRef}
        className={`home-panel ${isDragging ? 'home-panel--dragging' : ''} ${shownSnap === 'expanded' ? 'home-panel--expanded' : ''}`}
        style={{ height: panelHeight }}
        aria-label="즐겨찾기와 최근 목적지"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        onClickCapture={handleClickCapture}
      >
        <div ref={headerRef} className="home-panel__header">
          <button
            type="button"
            className="home-panel__handle"
            onClick={handleToggleSnap}
            aria-label={shownSnap === 'collapsed' ? '하단 패널 펼치기' : '하단 패널 접기'}
            aria-expanded={shownSnap !== 'collapsed'}
          >
            <span className="sheet__handle" aria-hidden />
          </button>
          <UnderlineTabs
            value={tab}
            onChange={handleTabChange}
            options={[
              { value: 'favorites', label: '즐겨찾기' },
              { value: 'recent', label: '최근 목적지' },
            ]}
          />
        </div>

        <div ref={bodyRef} className="home-panel__body">
          {tab === 'favorites' ? (
            <>
              <button className="add-row" onClick={() => navigate('/favorites')}>
                <span className="add-row__icon"><Icon name="plus" size={16} /></span>
                즐겨찾기 추가 · 관리
              </button>
              {favoritePlaces.map((p) => (
                <ListRow
                  key={`place-${p.id}`}
                  leading={
                    // 집은 주소 글자색, 즐겨찾기(별)는 노란색 그대로
                    <span className={`star-tile${p.kind === 'HOME' ? ' star-tile--muted' : ''}`}>
                      <Icon name={p.kind === 'HOME' ? 'home' : 'star'} size={16} />
                    </span>
                  }
                  title={p.name}
                  sub={placeSub(p.address, p.x, p.y)}
                  chevron
                  onClick={() => handleOpenFavoritePlace(p)}
                />
              ))}
              {favoriteRoutes.map((r) => (
                <ListRow
                  key={`route-${r.id}`}
                  leading={
                    <span className="star-tile">
                      <Icon name="navigate" size={16} />
                    </span>
                  }
                  title={r.name}
                  sub={`${formatRoutePath(r)} · ${routeOptionLabel(r.priority, r.avoid)}`}
                  chevron
                  onClick={() => handleOpenFavoriteRoute(r)}
                />
              ))}
              {!hasFavorites && (
                <p className="home-panel__empty">저장된 즐겨찾기가 아직 없어요.</p>
              )}
            </>
          ) : recentPlaces.length > 0 ? (
            recentPlaces.map((r) => (
              <div key={r.id} className="home-recent-row">
                <ListRow
                  leading={<span className="star-tile star-tile--muted"><Icon name="pin" size={16} /></span>}
                  title={r.name}
                  sub={placeSub(r.address, r.x, r.y, r.count > 1 ? `${r.count}회 방문` : undefined)}
                  onClick={() => handleOpenRecent(r)}
                />
                <button
                  type="button"
                  className="home-recent-row__remove"
                  onClick={() => removeRecent(r.id)}
                  aria-label={`${r.name} 최근 목적지 삭제`}
                >
                  <Icon name="close" size={14} strokeWidth={2.4} />
                </button>
              </div>
            ))
          ) : (
            <p className="home-panel__empty">
              최근 목적지가 아직 없어요.
              <br />
              위 검색창에서 목적지를 찾아보세요.
            </p>
          )}
        </div>
      </section>
      )}

      <TabBar />
    </main>
  )
}
