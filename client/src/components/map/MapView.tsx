// 지도. 카카오 지도를 띄우고, 키가 없거나 불러오기에 실패하면 예전처럼 도로 모양 그림을 보여 줘요.
// 이 컴포넌트 안만 바꾸면 모든 화면에 적용돼요.
//
// 좌표는 서버와 똑같이 [경도, 위도] 순서로 받아요. (카카오 LatLng은 위도가 먼저라 안에서 바꿔 줘요)
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { loadKakaoMap } from '../../lib/kakaoMap'
import { Icon } from '../ui/Icon'
import './map.css'

/* eslint-disable @typescript-eslint/no-explicit-any */

export type LngLat = [number, number]
export type LocateState = 'idle' | 'locating' | 'tracking' | 'error'

const LAST_LOC_KEY = 'soz.lastLocation'

/** 마지막으로 확인된 내 위치 [경도, 위도] (세션 동안 다른 화면에서도 바로 써요) */
export function getLastKnownLocation(): LngLat | null {
  try {
    const raw = sessionStorage.getItem(LAST_LOC_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length === 2 && Number.isFinite(parsed[0]) && Number.isFinite(parsed[1])) {
      return [parsed[0], parsed[1]]
    }
  } catch {
    /* 저장소 접근 불가 */
  }
  return null
}

function saveLastKnownLocation(coords: LngLat) {
  try {
    sessionStorage.setItem(LAST_LOC_KEY, JSON.stringify(coords))
  } catch {
    /* 저장소 접근 불가 */
  }
}

function geolocationErrorMessage(code: number) {
  if (code === 1) return '위치 권한이 거부됐어요. 브라우저 설정에서 위치 권한을 허용해 주세요.'
  if (code === 2) return '현재 위치를 확인할 수 없어요. GPS나 네트워크를 확인해 주세요.'
  if (code === 3) return '위치 확인 시간이 초과됐어요. 잠시 후 다시 눌러 주세요.'
  return '현재 위치를 불러오지 못했어요.'
}

export type RouteRoad = {
  from: number // path 에서 이 도로가 시작하는 위치
  to: number
  /** 0 정보없음, 1 정체, 2 지체, 3 서행, 4 원활, 6 사고 통제 */
  trafficState?: number
}

export type MapMarker = {
  x: number // 경도
  y: number // 위도
  /** 코칭 지점 종류: CAMERA, BUMP, DROWSY_REST, CURVE, SIGNAL, SCHOOL_ZONE */
  type?: string
  label?: string
}

export type MapRoutePoint = {
  x: number
  y: number
  kind: 'start' | 'via' | 'end'
  label?: string
}

export type MapGasStation = {
  id: string
  name: string
  brand: string
  isLpg?: boolean
  address: string
  phone?: string
  x: number
  y: number
  distance: number
  placeUrl?: string
}

type Props = {
  /** 주행 화면 강조 효과: coach = 코칭(초록), guide = 길안내(빨강) */
  emphasis?: 'none' | 'coach' | 'guide'
  /** 시트가 위에 올라와 있을 때 지도를 어둡게 */
  dimmed?: boolean
  /** 공원(초록 사각형) 표시 — 그림 지도에서만 */
  parks?: boolean
  /** 실제 지도 없이 바탕색만 (도착 화면) */
  plain?: boolean
  /** 지도 중심 [경도, 위도]. 없으면 천안역 근처 */
  center?: LngLat
  /** 확대 수준 (작을수록 가까이). 기본 4 */
  level?: number
  /** 경로선 [[경도, 위도], ...] — 서버 /api/directions 의 path */
  path?: LngLat[]
  /** 선택되지 않은 대안 경로선 (선택 경로 아래에 흐리게 표시해 비교하기 좋게 해요) */
  altPaths?: LngLat[][]
  /** 출발·경유·도착 마커 */
  routePoints?: MapRoutePoint[]
  /** 경로 위 코칭 지점 — 서버 /api/directions 의 coachingPoints */
  markers?: MapMarker[]
  /** 실시간 주변 주유소 마커 */
  gasStations?: MapGasStation[]
  /** 선택된 주유소 ID */
  selectedGasStationId?: string | null
  /** 주유소 마커 클릭 콜백 */
  onGasStationClick?: (station: MapGasStation) => void
  /** 도로별 구간 — 서버 /api/directions 의 roads (traffic 과 같이 쓰면 정체 색으로 칠해요) */
  roads?: RouteRoad[]
  /** 경로선을 원활(민트)·서행(노랑)·정체(빨강) 색으로 */
  traffic?: boolean
  /** 경로에 화면을 맞출 때 여백 [위, 오른쪽, 아래, 왼쪽] px. 기본은 주행 화면 기준 */
  fitPadding?: [number, number, number, number]
  /** 내 위치를 찾아서 가운데로 옮기고 점으로 표시 (실시간 추적) */
  myLocation?: boolean
  /** 숫자가 올라갈 때마다 실시간 내 위치로 이동하고 따라가기 모드를 켜요 (내 위치 버튼용) */
  locateTrigger?: number
  /** 하단 시트가 지도를 가리는 높이(px). 주면 보이는 영역 가운데로 내 위치를 맞춰요 */
  locateBottomOffset?: number
  /** 실시간 내 위치가 바뀔 때마다 [경도, 위도]를 알려 줘요 */
  onLocationChange?: (coords: LngLat) => void
  /** 내 위치 버튼 상태 변화 (idle · locating · tracking · error) */
  onLocateStateChange?: (state: LocateState, errorMessage?: string) => void
  /** 화면 가운데 핀 (장소 등록처럼 지도 중심을 고를 때) */
  centerPin?: boolean
  /** 지도를 움직일 때마다 가운데 좌표 [경도, 위도] 를 알려 줘요 */
  onCenterChange?: (center: LngLat) => void
  /** 지도 위에 얹을 것. 버튼 같은 건 그대로 보이고,
   *  그림 지도 전용 표시물(.map-route .map-arrow .map-dot .map-pin .route__stage)은 실제 지도에서 숨겨요 (map.css) */
  children?: ReactNode
}

const DEFAULT_CENTER: LngLat = [127.1464, 36.8101] // 천안역 근처
const MARKER_LABEL: Record<string, string> = {
  CAMERA: '단속',
  BUMP: '방지턱',
  DROWSY_REST: '쉼터',
  CURVE: '급커브',
  SIGNAL: '신호',
  SCHOOL_ZONE: '스쿨존',
}
// 화면 위·아래 카드에 경로가 가리지 않도록 여백(px): 위, 오른쪽, 아래, 왼쪽
const ROUTE_PADDING: [number, number, number, number] = [190, 48, 230, 48]
const MINT = '#2CC7B4'
function trafficColor(state?: number) {
  if (state === 3) return '#F2C14E' // 서행
  if (state === 1 || state === 2 || state === 6) return '#F0605D' // 정체·지체·사고
  return MINT // 원활·정보없음
}

type MapState = 'loading' | 'ready' | 'fallback'

export function MapView({
  emphasis = 'none', dimmed, parks, plain, center, level = 4, path, altPaths, routePoints, markers, gasStations,
  selectedGasStationId, onGasStationClick, roads, traffic, fitPadding = ROUTE_PADDING,
  myLocation, locateTrigger = 0, locateBottomOffset = 0, onLocationChange, onLocateStateChange, centerPin, onCenterChange, children,
}: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<any>(null)
  const meOverlayRef = useRef<any>(null)
  const myPosRef = useRef<LngLat | null>(getLastKnownLocation())
  const followingRef = useRef(false)
  const hasInitialCenteredRef = useRef(false)
  const lastCenterPropRef = useRef<string>(center ? center.join(',') : '')
  const toastTimerRef = useRef<number | null>(null)
  const [state, setState] = useState<MapState>(plain ? 'fallback' : 'loading')
  const [reason, setReason] = useState('')
  const [locateToast, setLocateToast] = useState<string | null>(null)

  const onCenterChangeRef = useRef(onCenterChange)
  onCenterChangeRef.current = onCenterChange
  const onLocationChangeRef = useRef(onLocationChange)
  onLocationChangeRef.current = onLocationChange
  const onLocateStateChangeRef = useRef(onLocateStateChange)
  onLocateStateChangeRef.current = onLocateStateChange
  const onGasStationClickRef = useRef(onGasStationClick)
  onGasStationClickRef.current = onGasStationClick
  const locateBottomOffsetRef = useRef(locateBottomOffset)
  locateBottomOffsetRef.current = locateBottomOffset
  const hasPathRef = useRef(Boolean(path && path.length > 1))
  hasPathRef.current = Boolean(path && path.length > 1)

  const showLocateToast = (msg: string) => {
    setLocateToast(msg)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setLocateToast(null), 3500)
  }

  const moveMapTo = (lng: number, lat: number, smooth: boolean, ensureZoom = false) => {
    const map = mapRef.current
    const kakao = window.kakao
    if (!map || !kakao?.maps) return
    if (ensureZoom && typeof map.getLevel === 'function' && map.getLevel() > 5) {
      map.setLevel(level)
    }
    const here = new kakao.maps.LatLng(lat, lng)
    const offset = locateBottomOffsetRef.current
    if (offset > 0 && typeof map.getProjection === 'function') {
      try {
        const proj = map.getProjection()
        const pt = proj.containerPointFromCoords(here)
        if (pt) {
          const shifted = proj.coordsFromContainerPoint(new kakao.maps.Point(pt.x, pt.y + offset / 2))
          if (shifted) {
            if (smooth) map.panTo(shifted)
            else map.setCenter(shifted)
            return
          }
        }
      } catch {
        /* 투영 계산 실패 시 기본 중심으로 이동 */
      }
    }
    if (smooth) map.panTo(here)
    else map.setCenter(here)
  }

  const upsertMeMarker = (lng: number, lat: number) => {
    const coords: LngLat = [lng, lat]
    myPosRef.current = coords
    saveLastKnownLocation(coords)
    onLocationChangeRef.current?.(coords)

    const map = mapRef.current
    const kakao = window.kakao
    if (!map || !kakao?.maps) return
    const here = new kakao.maps.LatLng(lat, lng)
    if (meOverlayRef.current) {
      meOverlayRef.current.setPosition(here)
      if (!meOverlayRef.current.getMap()) meOverlayRef.current.setMap(map)
      return
    }
    const el = document.createElement('div')
    el.className = 'map-me'
    el.setAttribute('aria-label', '내 위치')
    const overlay = new kakao.maps.CustomOverlay({ position: here, content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 4 })
    overlay.setMap(map)
    meOverlayRef.current = overlay
  }

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    }
  }, [])

  // 1) 지도 만들기
  useEffect(() => {
    if (plain) return
    let cancelled = false
    loadKakaoMap()
      .then((kakao) => {
        if (cancelled || !boxRef.current) return
        const [x, y] = center ?? myPosRef.current ?? DEFAULT_CENTER
        const map = new kakao.maps.Map(boxRef.current, { center: new kakao.maps.LatLng(y, x), level })
        mapRef.current = map
        kakao.maps.event.addListener(map, 'idle', () => {
          const c = map.getCenter()
          onCenterChangeRef.current?.([c.getLng(), c.getLat()])
        })
        kakao.maps.event.addListener(map, 'dragstart', () => {
          if (followingRef.current) {
            followingRef.current = false
            onLocateStateChangeRef.current?.('idle')
          }
        })
        setState('ready')
      })
      .catch((err: Error) => {
        if (cancelled) return
        setReason(err.message)
        setState('fallback')
      })
    return () => {
      cancelled = true
      meOverlayRef.current?.setMap(null)
      meOverlayRef.current = null
      mapRef.current = null
    }
    // center·level 은 처음 만들 때만 써요. 이후 이동은 아래 효과들이 맡아요.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plain])

  // 1-2) 외부에서 center prop 이 바뀌면 지도를 그 위치로 옮겨요 (예: 장소 등록 검색 선택)
  const centerKey = center ? `${center[0]},${center[1]}` : ''
  useEffect(() => {
    if (state !== 'ready' || !center || !centerKey || centerKey === lastCenterPropRef.current) return
    lastCenterPropRef.current = centerKey
    followingRef.current = false
    moveMapTo(center[0], center[1], true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, centerKey])

  // 2) 화면 크기가 바뀌면 지도 다시 맞추기 (시트가 열리고 닫힐 때 등)
  useEffect(() => {
    if (state !== 'ready' || !boxRef.current) return
    const ro = new ResizeObserver(() => mapRef.current?.relayout())
    ro.observe(boxRef.current)
    return () => ro.disconnect()
  }, [state])

  // 3) 경로선(대안 경로 + 선택 경로) · 출발/경유/도착 · 코칭 지점 그리기
  useEffect(() => {
    const map = mapRef.current
    if (state !== 'ready' || !map) return
    const { kakao } = window
    const drawn: any[] = []

    // 선택되지 않은 대안 경로를 아래쪽에 흐리게 그려 경로 전환 차이를 바로 보여 줘요
    for (const alt of altPaths ?? []) {
      if (!alt || alt.length < 2) continue
      const altPts = alt.map(([x, y]) => new kakao.maps.LatLng(y, x))
      const altLine = new kakao.maps.Polyline({
        path: altPts,
        strokeWeight: 6,
        strokeColor: '#8CA3B8',
        strokeOpacity: 0.42,
        zIndex: 1,
      })
      altLine.setMap(map)
      drawn.push(altLine)
    }

    if (path && path.length > 1) {
      const points = path.map(([x, y]) => new kakao.maps.LatLng(y, x))
      const casing = new kakao.maps.Polyline({ path: points, strokeWeight: 11, strokeColor: '#15212C', strokeOpacity: 0.9, zIndex: 2 })
      casing.setMap(map)
      drawn.push(casing)

      const pieces =
        traffic && roads?.length
          ? roads.map((r) => ({ pts: points.slice(r.from, r.to + 1), color: trafficColor(r.trafficState) }))
          : [{ pts: points, color: MINT }]
      for (const piece of pieces) {
        if (piece.pts.length < 2) continue
        const line = new kakao.maps.Polyline({ path: piece.pts, strokeWeight: 7, strokeColor: piece.color, strokeOpacity: 1, zIndex: 3 })
        line.setMap(map)
        drawn.push(line)
      }

      const bounds = new kakao.maps.LatLngBounds()
      points.forEach((p: any) => bounds.extend(p))
      map.setBounds(bounds, ...fitPadding)
    }

    for (const rp of routePoints ?? []) {
      const el = document.createElement('div')
      el.className = `map-rpoint map-rpoint--${rp.kind}`
      el.textContent = rp.label ?? (rp.kind === 'start' ? '출발' : rp.kind === 'via' ? '경유' : '도착')
      const overlay = new kakao.maps.CustomOverlay({
        position: new kakao.maps.LatLng(rp.y, rp.x),
        content: el,
        xAnchor: 0.5,
        yAnchor: 1.15,
        zIndex: 5,
      })
      overlay.setMap(map)
      drawn.push(overlay)
    }

    for (const m of markers ?? []) {
      const el = document.createElement('div')
      el.className = `map-marker map-marker--${(m.type ?? 'etc').toLowerCase()}`
      el.textContent = m.label ?? MARKER_LABEL[m.type ?? ''] ?? '코칭'
      const overlay = new kakao.maps.CustomOverlay({
        position: new kakao.maps.LatLng(m.y, m.x),
        content: el,
        xAnchor: 0.5,
        yAnchor: 0.5,
        zIndex: 4,
      })
      overlay.setMap(map)
      drawn.push(overlay)
    }

    return () => drawn.forEach((o) => o.setMap(null))
    // fitPadding 은 숫자 4개라 내용으로 비교해요
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, path, altPaths, routePoints, markers, roads, traffic, fitPadding.join(',')])

  // 3-2) 주변 주유소 마커 그리기 (실시간 토글·선택 반영)
  useEffect(() => {
    const map = mapRef.current
    if (state !== 'ready' || !map || !gasStations?.length) return
    const { kakao } = window
    const overlays: any[] = []

    for (const station of gasStations) {
      const btn = document.createElement('button')
      btn.type = 'button'
      const isSelected = station.id === selectedGasStationId
      btn.className = `map-gas ${isSelected ? 'map-gas--on' : ''}`
      btn.setAttribute('aria-label', `${station.name} 주유소 정보 보기`)
      const shortBrand = station.brand.replace(/에너지|칼텍스|오일뱅크|주유소/g, '') || '주유'
      const distText = station.distance < 1000 ? `${station.distance}m` : `${(station.distance / 1000).toFixed(1)}km`
      btn.innerHTML = `<span class="map-gas__icon">⛽</span><span class="map-gas__text">${shortBrand}</span><span class="map-gas__dist">${distText}</span>`
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        onGasStationClickRef.current?.(station)
      })
      const overlay = new kakao.maps.CustomOverlay({
        position: new kakao.maps.LatLng(station.y, station.x),
        content: btn,
        xAnchor: 0.5,
        yAnchor: 1.05,
        zIndex: isSelected ? 8 : 6,
        clickable: true,
      })
      overlay.setMap(map)
      overlays.push(overlay)
    }

    return () => overlays.forEach((o) => o.setMap(null))
  }, [state, gasStations, selectedGasStationId])

  // 4) 실시간 내 위치 추적 (watchPosition)
  const shouldWatch = !plain && (Boolean(myLocation) || locateTrigger > 0)
  useEffect(() => {
    if (!shouldWatch || !navigator.geolocation) return
    let cancelled = false

    // 세션에 최근 위치가 있으면 지도가 준비되자마자 점을 먼저 찍어 둬요
    if (state === 'ready' && myPosRef.current) {
      const [lng, lat] = myPosRef.current
      upsertMeMarker(lng, lat)
      if (!hasInitialCenteredRef.current && myLocation && !hasPathRef.current) {
        hasInitialCenteredRef.current = true
        followingRef.current = true
        moveMapTo(lng, lat, false)
        onLocateStateChangeRef.current?.('tracking')
      }
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (cancelled) return
        const lng = pos.coords.longitude
        const lat = pos.coords.latitude
        upsertMeMarker(lng, lat)
        if (!hasInitialCenteredRef.current && myLocation && !hasPathRef.current) {
          hasInitialCenteredRef.current = true
          followingRef.current = true
          moveMapTo(lng, lat, false)
          onLocateStateChangeRef.current?.('tracking')
        } else if (followingRef.current) {
          moveMapTo(lng, lat, true)
          onLocateStateChangeRef.current?.('tracking')
        }
      },
      () => {
        // 초기 자동 조회 실패는 조용히 넘기고, 버튼 눌렀을 때만 안내해요
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
    )
    return () => {
      cancelled = true
      navigator.geolocation.clearWatch(watchId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, shouldWatch, myLocation])

  // 5) 내 위치 버튼 클릭 (locateTrigger가 증가할 때마다 실행)
  useEffect(() => {
    if (locateTrigger <= 0 || plain) return
    setLocateToast(null)
    if (!navigator.geolocation) {
      const msg = '이 브라우저에서는 위치 기능을 지원하지 않아요.'
      onLocateStateChangeRef.current?.('error', msg)
      showLocateToast(msg)
      return
    }

    let cancelled = false
    followingRef.current = true

    // 이미 알고 있는 위치가 있으면 즉시 이동해 반응 지연을 없애요
    if (myPosRef.current) {
      const [lng, lat] = myPosRef.current
      upsertMeMarker(lng, lat)
      moveMapTo(lng, lat, true, true)
      onLocateStateChangeRef.current?.('tracking')
    } else {
      onLocateStateChangeRef.current?.('locating')
    }

    // 최신 실시간 GPS 좌표로 한 번 더 정확히 맞춰요
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (cancelled) return
        const lng = pos.coords.longitude
        const lat = pos.coords.latitude
        hasInitialCenteredRef.current = true
        upsertMeMarker(lng, lat)
        if (followingRef.current) {
          moveMapTo(lng, lat, true, true)
          onLocateStateChangeRef.current?.('tracking')
        }
      },
      (err) => {
        if (cancelled) return
        const msg = geolocationErrorMessage(err.code)
        // 권한 거부이거나 캐시된 위치조차 없으면 오류를 바로 알려 줘요
        if (err.code === 1 || !myPosRef.current) {
          followingRef.current = false
          onLocateStateChangeRef.current?.('error', msg)
          showLocateToast(msg)
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 3000 },
    )

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locateTrigger, state, plain])

  const real = state !== 'fallback'

  return (
    <div className={`map ${real ? 'map--real' : ''}`} aria-label="지도">
      {real ? (
        <div ref={boxRef} className="map__kakao" />
      ) : (
        <>
          <svg className="map__svg" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" aria-hidden>
            <rect width="390" height="844" fill="var(--map-bg)" />
            {!plain && (
              <>
                {[56, 197, 325].map((x) => (
                  <rect key={x} x={x - 8} y={0} width={16} height={844} fill="var(--map-road)" />
                ))}
                {[158, 367, 567, 727].map((y) => (
                  <rect key={y} x={0} y={y - 8} width={390} height={16} fill="var(--map-road)" />
                ))}
                <path d="M17 425 L189 180" stroke="var(--map-road)" strokeWidth="16" />
              </>
            )}
            {parks && !plain && <rect x="225" y="399" width="85" height="64" rx="8" fill="var(--map-park)" />}
          </svg>
          {!plain && import.meta.env.DEV && (
            <div className="map__notice">
              {reason === 'NO_KEY'
                ? '카카오 지도 키 없음 · client/.env 의 VITE_KAKAO_JS_KEY 확인'
                : '카카오 지도 불러오기 실패 · 키, 도메인 등록, 카카오맵 사용 설정 확인'}
            </div>
          )}
        </>
      )}
      {children}
      {locateToast && (
        <div className="map__toast" role="status" aria-live="polite">
          {locateToast}
        </div>
      )}
      {real && centerPin && (
        <span className="map-center-pin" aria-hidden>
          <Icon name="pin" size={40} strokeWidth={2.2} className="map-pin__icon" />
        </span>
      )}
      {emphasis !== 'none' && <div className={`map__emphasis map__emphasis--${emphasis}`} />}
      {dimmed && <div className="map__dim" />}
    </div>
  )
}
