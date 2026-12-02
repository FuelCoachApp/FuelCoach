// [프레임] 메인 (홈 탭)  |  주소: /main
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon, ListRow, TabBar, UnderlineTabs } from '../../components/ui'
import { LocateButton } from '../../components/drive/DriveParts'
import { MapView } from '../../components/map/MapView'
import { mockFavoritePlaces, mockRecentPlaces } from '../../mocks/data'
import './MainScreen.css'

type HomeTab = 'favorites' | 'recent'
type SheetSnap = 'collapsed' | 'half' | 'expanded'

const TABBAR_HEIGHT = 84
const DEFAULT_HEADER_HEIGHT = 68
const DEFAULT_HALF_HEIGHT = 302
const TOP_CLEARANCE = 74
const DRAG_THRESHOLD = 6
const FLICK_VELOCITY = 0.35

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export function MainScreen() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<HomeTab>('favorites')
  const [coachVoiceOn, setCoachVoiceOn] = useState(true)
  const [snap, setSnap] = useState<SheetSnap>('half')
  const [dragHeight, setDragHeight] = useState<number | null>(null)
  const [screenHeight, setScreenHeight] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844,
  )
  const [headerHeight, setHeaderHeight] = useState(DEFAULT_HEADER_HEIGHT)

  const screenRef = useRef<HTMLElement>(null)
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

  const list = tab === 'favorites' ? mockFavoritePlaces : mockRecentPlaces

  useEffect(() => {
    const screenEl = screenRef.current
    const headerEl = headerRef.current
    const updateSizes = () => {
      if (screenEl) setScreenHeight(screenEl.clientHeight)
      if (headerEl) setHeaderHeight(headerEl.offsetHeight)
    }
    updateSizes()
    const ro = new ResizeObserver(updateSizes)
    if (screenEl) ro.observe(screenEl)
    if (headerEl) ro.observe(headerEl)
    return () => ro.disconnect()
  }, [])

  const availableHeight = Math.max(260, screenHeight - TABBAR_HEIGHT)
  const collapsedHeight = Math.max(56, headerHeight)
  const halfHeight = Math.max(
    collapsedHeight + 80,
    Math.min(DEFAULT_HALF_HEIGHT, Math.round(availableHeight * 0.52)),
  )
  const expandedHeight = Math.max(halfHeight + 60, availableHeight - TOP_CLEARANCE)

  const snapHeights: Record<SheetSnap, number> = {
    collapsed: collapsedHeight,
    half: halfHeight,
    expanded: expandedHeight,
  }

  const panelHeight = dragHeight ?? snapHeights[snap]
  const isDragging = dragHeight !== null
  const hideLocate = availableHeight - panelHeight < 185

  const handleToggleSnap = () => {
    setSnap((prev) => (prev === 'collapsed' ? 'half' : prev === 'expanded' ? 'half' : 'collapsed'))
  }

  const handleTabChange = (nextTab: HomeTab) => {
    setTab(nextTab)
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

  // TODO(기능): 목적지 검색 화면 열기
  const handleSearch = () => navigate('/search')
  // TODO(기능): 목적지 없이 안심주행 시작 (GPS 권한 확인 → 주행 화면)
  const handleSafeDrive = () => navigate('/drive/safe')
  // TODO(확인 필요): 디자인의 빈 민트 버튼 — 코칭 음성 켜기/끄기로 가정했어요. 아이콘·기능 정해지면 바꿔주세요
  const handleToggleCoachVoice = () => setCoachVoiceOn((v) => !v)
  // TODO(기능): 지도를 내 위치로 이동 (카카오 지도 setCenter)
  const handleLocate = () => {}
  // TODO(기능): 고른 장소를 목적지로 넘기기
  const handleOpenPlace = (_id: string) => navigate('/route')

  return (
    <main ref={screenRef} className="screen screen--map">
      <MapView myLocation>
        <span className="map-dot" style={{ left: '49.5%', top: '39%' }} aria-label="내 위치" />
      </MapView>

      <div className="map-top" style={{ right: 8 }}>
        <button className="map-search" onClick={handleSearch}>
          <Icon name="search" size={20} />
          어디로 갈까요?
        </button>
        <div className="map-side">
          <button className="square-btn square-btn--outline" onClick={handleSafeDrive} aria-label="안심주행 시작">
            <Icon name="navigate" size={24} strokeWidth={2.4} />
          </button>
          <button
            className={`square-btn ${coachVoiceOn ? 'square-btn--mint' : 'square-btn--off'}`}
            onClick={handleToggleCoachVoice}
            aria-pressed={coachVoiceOn}
            aria-label="코칭 음성"
          />
        </div>
      </div>

      <LocateButton
        onClick={handleLocate}
        style={{
          right: 18,
          bottom: `calc(var(--tabbar-h) + env(safe-area-inset-bottom) + ${Math.round(panelHeight) + 14}px)`,
          opacity: hideLocate ? 0 : 1,
          pointerEvents: hideLocate ? 'none' : 'auto',
          transition: isDragging ? 'opacity 0.15s' : 'bottom 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.15s',
        }}
      />

      <section
        ref={panelRef}
        className={`home-panel ${isDragging ? 'home-panel--dragging' : ''} ${snap === 'expanded' ? 'home-panel--expanded' : ''}`}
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
            aria-label={snap === 'collapsed' ? '하단 패널 펼치기' : '하단 패널 접기'}
            aria-expanded={snap !== 'collapsed'}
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
          {list.map((p) => (
            <ListRow
              key={p.id}
              leading={<span className="star-tile">{tab === 'favorites' ? <Icon name="star" size={16} /> : <Icon name="pin" size={16} />}</span>}
              title={p.name}
              sub={p.detail}
              chevron
              onClick={() => handleOpenPlace(p.id)}
            />
          ))}
          {tab === 'favorites' && (
            <button className="add-row" onClick={() => navigate('/favorites')}>
              <span className="add-row__icon"><Icon name="plus" size={16} /></span>
              즐겨찾기 추가
            </button>
          )}
        </div>
      </section>

      <TabBar />
    </main>
  )
}
