// 지도. 카카오 지도를 띄우고, 키가 없거나 불러오기에 실패하면 예전처럼 도로 모양 그림을 보여 줘요.
// 이 컴포넌트 안만 바꾸면 모든 화면에 적용돼요.
//
// 좌표는 서버와 똑같이 [경도, 위도] 순서로 받아요. (카카오 LatLng은 위도가 먼저라 안에서 바꿔 줘요)
import { CoachWaveCanvas } from './CoachWaveCanvas'
import { MapLaneChip, type MapLane } from './MapLaneChip'
import { MapTurnSign, type MapTurn } from './MapTurnSign'
import { MapCarOverlay } from './MapCarOverlay'
import { darken } from '../../lib/coachWave'
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { themeStore } from '../../lib/theme'
import { loadKakaoMap } from '../../lib/kakaoMap'
import { Icon } from '../ui/Icon'
import { MapEmphasis, type Emphasis } from './MapEmphasis'
import { createPositionFilter } from '../../lib/positionFilter'
import { continuousDeg } from '../../lib/geo'
import './map.css'

/* eslint-disable @typescript-eslint/no-explicit-any */

export type LngLat = [number, number]
export type LocateState = 'idle' | 'locating' | 'tracking' | 'error'
export type { Emphasis }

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

export function saveLastKnownLocation(coords: LngLat) {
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
  /** 코칭 지점 종류: CAMERA, BUMP, DROWSY_REST, CURVE, SIGNAL, SCHOOL_ZONE, DOWNHILL, UPHILL */
  type?: string
  label?: string
  /** 단속카메라 제한속도 — 지도에 제한속도 표지(빨간 원 + 숫자)로 그려요 */
  limitKmh?: number | null
}

export type MapRoutePoint = {
  x: number
  y: number
  kind: 'start' | 'via' | 'end'
  label?: string
}

/** 출발·경유·도착 마커 아이콘 — Icon.tsx 의 pin · flag 와 같은 모양 (마커는 HTML 글자로 넣어야 해서 svg 글자로 둬요) */
const RPOINT_ICON: Record<MapRoutePoint['kind'], string> = {
  start: '<path d="M12 21c-5-6-6.5-8.5-6.5-11.5a6.5 6.5 0 0 1 13 0C18.5 12.5 17 15 12 21z" /><circle cx="12" cy="9.5" r="2.2" />',
  via: '<path d="M12 21c-5-6-6.5-8.5-6.5-11.5a6.5 6.5 0 0 1 13 0C18.5 12.5 17 15 12 21z" /><circle cx="12" cy="9.5" r="2.2" />',
  end: '<path d="M6 21V4M6 4h11l-2.5 4L17 12H6" />',
}
const RPOINT_TEXT: Record<MapRoutePoint['kind'], string> = { start: '출발', via: '경유', end: '도착' }

function escapeText(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** 출발 = 민트 동그라미, 도착 = 파란 위치 핀 (글자 없이 그림만, 경로선 맨 앞 · 맨 끝에) */
const START_PIN_SVG =
  '<svg class="map-rpoint__pin" width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">' +
  '<path d="M16 29.5C9.5 21.6 7 17.6 7 13.4a9 9 0 0 1 18 0c0 4.2-2.5 8.2-9 16.1z" fill="#fff" stroke="#3779D9" stroke-width="3.4" stroke-linejoin="round" />' +
  '<circle cx="16" cy="13.2" r="4.1" fill="#3779D9" /><circle cx="16" cy="13.2" r="1.3" fill="#fff" /></svg>'
const END_RING_SVG =
  '<svg class="map-rpoint__ring" width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">' +
  '<circle cx="11" cy="11" r="10.5" fill="#62C4B4" /><circle cx="11" cy="11" r="7" fill="#fff" /><circle cx="11" cy="11" r="4.6" fill="#62C4B4" /></svg>'

/** 출발·경유·도착 마커 안쪽 HTML — 카카오 지도 · 티맵 지도가 같이 써요 */
/** 출발 · 도착 표시는 경로선 맨 앞 · 맨 끝 점에 딱 붙여요 (경로가 없으면 원래 좌표) */
export function routeEndOf(rp: MapRoutePoint, path: LngLat[] | null | undefined): LngLat {
  if (path && path.length > 1) {
    const end = rp.kind === 'start' ? path[0] : rp.kind === 'end' ? path[path.length - 1] : null
    // 경로 끝이 그 지점과 멀면(경유지를 막 넣어서 아직 예전 경로 — 예전 도착지가 지금 경유지) 경로 끝이 아니라 그 지점에 그려요
    //   (경유지 자리에 도착 핀이 같이 뜨던 것)
    if (end) {
      const dx = (end[0] - rp.x) * 88_000
      const dy = (end[1] - rp.y) * 111_000
      if (Math.hypot(dx, dy) <= 300) return end
    }
  }
  return [rp.x, rp.y]
}

/** 지도 위 가격표 한 개 (주유소 가격 · 하이패스 통행료) */
export function priceTagHtml(t: { label: string; kind?: 'hipass' }) {
  return t.kind === 'hipass'
    ? `<div class="map-price map-price--hipass"><b>하이패스</b> ${escapeText(t.label)}</div>`
    : `<div class="map-price">${escapeText(t.label)}</div>`
}

export function routePointHtml(rp: MapRoutePoint) {
  if (rp.kind === 'start') return END_RING_SVG
  if (rp.kind === 'end') return START_PIN_SVG
  const svg = `<svg class="map-rpoint__icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${RPOINT_ICON[rp.kind]}</svg>`
  return `${svg}<span>${escapeText(rp.label ?? RPOINT_TEXT[rp.kind])}</span>`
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
  /** 경로를 따라 찾았을 때: 출발에서 경로를 따라 몇 m 지점 (distance 는 경로선에서 떨어진 거리) */
  alongM?: number
  /** 경로선 바로 옆(150m 안)이라 돌아가지 않아도 되는 곳 (고속도로 휴게소 등) */
  onWay?: boolean
  /** 실제 판매가격 (원/L, 오피넷). 없으면 가격을 모르는 목록이에요 */
  price?: number
  /** 주유소가 이 가격을 알린 시각 (ISO) */
  priceAt?: string | null
  carWash?: boolean
  /** false 면 주소 · 전화를 아직 안 받았어요 (카드에 띄울 때 /gas-stations/detail/:id 로 받아요) */
  detailed?: boolean
}

export type MapViewProps = {
  /** 주행 화면 강조 효과: coach = 코칭(초록), guide = 길안내(빨강) */
  /** 화면 가장자리에서 스며드는 강조: coach 초록(코칭), camera 빨강(단속카메라), guide 빨강(회전 직전) */
  emphasis?: Emphasis
  /** 숫자가 바뀌면 같은 색 강조라도 처음부터 다시 퍼지게 해요 (알림이 새로 뜰 때마다) */
  emphasisKey?: number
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
  /** 고정 핀 [경도, 위도] — 지도에 꽂혀 있어서 지도를 움직이면 같이 움직여요 (장소 등록: 검색으로 고른 위치) */
  pin?: LngLat | null
  /** 지도를 움직일 때마다 가운데 좌표 [경도, 위도] 를 알려 줘요 */
  onCenterChange?: (center: LngLat) => void
  /** 경로가 바뀌면 경로 전체가 보이게 화면을 맞출지 (기본 true). 주행 중 따라가기에서는 false */
  fitRoute?: boolean
  /** 따라가기: 이 좌표가 바뀔 때마다 지도를 부드럽게 옮겨요 (주행 중 내 차 위치) */
  /** pitch: 주행 중 기울기(도) — 없으면 설정값 (티맵 지도만) */
  follow?: { center: LngLat; level?: number; pitch?: number } | null
  /** 내 차 화살표 (heading: 진행 방향, 0 = 북쪽) */
  vehicle?: { pos: LngLat; heading: number | null; tone?: 'lavender' | 'mint' } | null
  /** 사람이 지도를 손으로 끌기 시작하면 (따라가기를 잠깐 멈출 때) */
  onUserDrag?: () => void
  /** 사람이 지도를 움직이는 동안 계속 불러요 (끌기 · 휠 확대 · 두 손가락 확대). 자동 이동에는 안 불러요 */
  onUserMove?: () => void
  /** 지도 위 빈 자리나 가게·건물을 클릭했을 때 [경도, 위도] 를 알려 줘요 */
  onMapClick?: (coords: LngLat) => void
  /**
   * 주행 화면 보기 (티맵·카카오내비처럼)
   *  - anchorY: 내 차가 놓일 화면 높이 비율 (0.7 = 화면 아래쪽). 지도 가운데가 이 지점에 와요.
   *  - bearing: 진행 방향(도). 주면 지도를 돌려서 진행 방향이 항상 위로 오고, 내 차 화살표는 화면에 고정돼요.
   *             null 이면 북쪽이 위 (지도를 손으로 끌어 둘러볼 때)
   * 카카오 지도 JS는 회전 기능이 없어서, 화면보다 큰 지도 판을 CSS로 돌리는 방식이에요.
   */
  /**
   * 주행 보기. bearing: 위로 둘 방향(도) — 내 차는 화면에 고정되고 지도가 돌아요.
   * null 이면 지금 돌아간 각도를 그대로 둬요(손으로 움직이는 중).
   */
  driveView?: { anchorY: number; bearing: number | null } | null
  /** 코칭 구간 (경로를 잘라 낸 선들) — 경로색보다 밝게 칠하고 밝은 띠가 앞으로 흘러가요 (lib/coachWave) */
  coachSections?: LngLat[][] | null
  /** 교차로 차로 안내 (도는 지점 옆에 차로 그림) */
  mapLane?: MapLane | null
  /** 지도 위 작은 가격표 (경로 앞 주유소 '휘 1,597') */
  /** 지도 위 가격표 — 주유소 가격 · kind 'hipass' 는 톨게이트 하이패스 통행료 ('하이패스 북수원TG 4,400원') */
  priceTags?: { id: string; x: number; y: number; label: string; kind?: 'hipass' }[] | null
  /** 지나온 거리(m) — 경로선의 이만큼을 회색으로 */
  traveledM?: number | null
  /** 회전 직전 지도 위 큰 화살표 */
  mapTurn?: MapTurn | null
  /** 지도 위에 얹을 것. 버튼 같은 건 그대로 보이고,
   *  그림 지도 전용 표시물(.map-route .map-arrow .map-dot .map-pin .route__stage)은 실제 지도에서 숨겨요 (map.css) */
  children?: ReactNode
}

export const DEFAULT_CENTER: LngLat = [127.1464, 36.8101] // 천안역 근처
export const MARKER_LABEL: Record<string, string> = {
  CAMERA: '단속',
  BUMP: '방지턱',
  DROWSY_REST: '쉼터',
  CURVE: '급커브',
  SIGNAL: '신호',
  SCHOOL_ZONE: '스쿨존',
  DOWNHILL: '내리막길',
  CRUISE: '정속 주행',
  LIMIT: '제한속도',
}
/** 코칭 지점 표시물 HTML: 단속카메라는 제한속도 표지(빨간 원 + 숫자, 모르면 카메라 그림), 나머지는 이름표 */
export function markerHTML(m: MapMarker) {
  if (m.type === 'CAMERA') {
    const n = Number(m.limitKmh) || null
    const inner = n
      ? `<b class="map-limit__num${String(n).length >= 3 ? ' map-limit__num--3' : ''}">${n}</b>`
      : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h3l2-3h8l2 3h3v11H3z"/><circle cx="12" cy="13" r="3.5"/></svg>'
    return `<div class="map-limit" role="img" aria-label="${n ? `단속카메라 제한속도 ${n}` : '단속카메라'}">${inner}</div>`
  }
  const text = (m.label ?? MARKER_LABEL[m.type ?? ''] ?? '코칭').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  return `<div class="map-marker map-marker--${(m.type ?? 'etc').toLowerCase().replace(/[^a-z_]/g, '')}">${text}</div>`
}
// 화면 위·아래 카드에 경로가 가리지 않도록 여백(px): 위, 오른쪽, 아래, 왼쪽
export const ROUTE_PADDING: [number, number, number, number] = [190, 48, 230, 48]
const MINT = '#2CC7B4'
/** 경로 선 색: 지금 테마의 강조색(--mint)을 따라가요 */
export function routeColor() {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--mint').trim()
  return /^#[0-9a-f]{6}$/i.test(v) ? v : MINT
}
/** 정체 색: 서행 노랑 · 지체 주황 · 정체·사고 빨강 · 원활은 테마색 (주행 지도 경로선 · 진행 막대) */
export function trafficColor(state?: number) {
  if (state === 3) return '#F2C14E' // 서행 (노랑)
  if (state === 2) return '#F58A38' // 지체 (주황)
  if (state === 1 || state === 6) return '#F0605D' // 정체·사고 (빨강)
  return routeColor() // 원활(4) · 정보없음(0) = 테마색
}

type MapState = 'loading' | 'ready' | 'fallback'

export function MapView({
  emphasis = 'none', emphasisKey = 0, dimmed, parks, plain, center, level = 4, path, altPaths, routePoints, markers, gasStations,
  selectedGasStationId, onGasStationClick, roads, traffic, fitPadding = ROUTE_PADDING,
  myLocation, locateTrigger = 0, locateBottomOffset = 0, onLocationChange, onLocateStateChange, centerPin, pin, onCenterChange,
  fitRoute = true, follow, vehicle, onUserDrag, onUserMove, onMapClick, driveView, children, coachSections, mapLane, traveledM, mapTurn, priceTags,
}: MapViewProps) {
  const boxRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  // 테마(바탕·강조색)가 바뀌면 경로 선을 다시 그려요
  const theme = themeStore.useValue()
  const themeKey = `${theme.mode}|${theme.base}|${theme.accent}`
  const [rootSize, setRootSize] = useState<[number, number]>([0, 0])
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const update = () => setRootSize([el.clientWidth, el.clientHeight])
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // 회전 각도는 359° → 1° 처럼 넘어갈 때 한 바퀴 돌지 않게 이어서 계산해요
  const bearingRef = useRef(0)
  if (driveView) {
    // 손으로 지도를 움직이는 동안(null)은 돌아간 각도를 그대로 둬요 — 갑자기 북쪽으로 돌면 손가락과 어긋나요
    const target = driveView.bearing ?? bearingRef.current
    const diff = ((((target - bearingRef.current) % 360) + 540) % 360) - 180
    bearingRef.current += diff
  }
  const bearing = bearingRef.current
  const headingUp = !!driveView && driveView.bearing !== null
  const mapRef = useRef<any>(null)
  const meOverlayRef = useRef<any>(null)
  const myPosRef = useRef<LngLat | null>(getLastKnownLocation())
  // GPS 흔들림 · 튀는 값 거르기 (lib/positionFilter.ts)
  const posFilterRef = useRef(createPositionFilter())
  /** GPS 값 → 다듬은 [경도, 위도] (튀는 값이면 null) */
  const smooth = (pos: GeolocationPosition) =>
    posFilterRef.current.push({
      lng: pos.coords.longitude, lat: pos.coords.latitude, accuracy: pos.coords.accuracy, speed: pos.coords.speed, t: pos.timestamp || Date.now(),
    })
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
  const onUserDragRef = useRef(onUserDrag)
  onUserDragRef.current = onUserDrag
  const onUserMoveRef = useRef(onUserMove)
  onUserMoveRef.current = onUserMove
  const onMapClickRef = useRef(onMapClick)
  onMapClickRef.current = onMapClick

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
        // 하단 시트가 가리는 화면이면 처음 위치도 보이는 영역 가운데로 (도착 화면처럼 center 를 줄 때)
        if (center && locateBottomOffsetRef.current > 0) moveMapTo(x, y, false)
        kakao.maps.event.addListener(map, 'idle', () => {
          const c = map.getCenter()
          onCenterChangeRef.current?.([c.getLng(), c.getLat()])
        })
        kakao.maps.event.addListener(map, 'click', (e: any) => {
          const ll = e?.latLng
          if (!ll) return
          onMapClickRef.current?.([ll.getLng(), ll.getLat()])
        })
        kakao.maps.event.addListener(map, 'dragstart', () => {
          if (followingRef.current) {
            followingRef.current = false
            onLocateStateChangeRef.current?.('idle')
          }
          onUserDragRef.current?.()
          onUserMoveRef.current?.()
        })
        kakao.maps.event.addListener(map, 'drag', () => onUserMoveRef.current?.())
        kakao.maps.event.addListener(map, 'dragend', () => onUserMoveRef.current?.())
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

  // 1-1) 손으로 확대·축소하는 것도 '지도 움직임'으로 알려요
  //      (카카오 확대 이벤트는 코드로 바꿀 때도 나와서, 휠과 두 손가락을 직접 봐요)
  useEffect(() => {
    const box = boxRef.current
    if (state !== 'ready' || !box) return
    const onWheel = () => onUserMoveRef.current?.()
    const onTouch = (e: TouchEvent) => {
      if (e.touches.length >= 2) onUserMoveRef.current?.()
    }
    const opts = { capture: true, passive: true }
    box.addEventListener('wheel', onWheel, opts)
    box.addEventListener('touchmove', onTouch, opts)
    return () => {
      box.removeEventListener('wheel', onWheel, opts)
      box.removeEventListener('touchmove', onTouch, opts)
    }
  }, [state])

  // 1-2) 외부에서 center prop 이 바뀌면 지도를 그 위치로 옮겨요 (예: 장소 등록 검색 선택)
  const centerKey = center ? `${center[0]},${center[1]}` : ''
  useEffect(() => {
    if (state !== 'ready' || !center || !centerKey || centerKey === lastCenterPropRef.current) return
    lastCenterPropRef.current = centerKey
    followingRef.current = false
    moveMapTo(center[0], center[1], true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, centerKey])

  // 2) 화면 크기가 바뀌면 지도 다시 맞추기 (시트가 열리고 닫힐 때, 주행 보기로 지도 판이 커질 때 등)
  //    따라가는 중이면 크기가 바뀐 뒤 내 차가 정확히 기준점에 오도록 다시 맞춰요
  //    (실제 GPS로 멈춰 있으면 위치가 안 바뀌어서, 여기서 안 맞추면 어긋난 채로 남아요)
  const followRef = useRef(follow)
  followRef.current = follow
  // 따라가는 중에 손으로 확대·축소하면 그 수준을 계속 써요 (앱이 정한 수준이 바뀌면 다시 앱 수준으로)
  const userLevelRef = useRef<number | null>(null)
  const followLevel = () => userLevelRef.current ?? followRef.current?.level
  useEffect(() => {
    if (state !== 'ready' || !boxRef.current) return
    const ro = new ResizeObserver(() => {
      const map = mapRef.current
      if (!map) return
      map.relayout()
      const f = followRef.current
      if (f) {
        const lv = followLevel()
        if (lv && map.getLevel() !== lv) map.setLevel(lv)
        map.setCenter(new window.kakao.maps.LatLng(f.center[1], f.center[0]))
      }
    })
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
      // 연속 중복 좌표를 제거해 SVG 외곽선 모서리가 깨지거나 겹치지 않게 정리해요
      const cleanIdx: number[] = [0]
      for (let i = 1; i < path.length; i++) {
        const prev = path[cleanIdx[cleanIdx.length - 1]]
        if (Math.abs(path[i][0] - prev[0]) > 1e-6 || Math.abs(path[i][1] - prev[1]) > 1e-6) cleanIdx.push(i)
      }
      if (cleanIdx[cleanIdx.length - 1] !== path.length - 1) cleanIdx.push(path.length - 1)
      const points = path.map(([x, y]) => new kakao.maps.LatLng(y, x))
      const cleanPts = cleanIdx.map((i) => points[i])
      // 바깥 테두리: 경로선 색보다 어두운 같은 계열 색 (티맵처럼)
      const casing = new kakao.maps.Polyline({ path: cleanPts, strokeWeight: 12, strokeColor: darken(routeColor(), 0.38), strokeOpacity: 1, zIndex: 2 })
      casing.setMap(map)
      drawn.push(casing)

      // 같은 정체 색으로 이어지는 도로 구간을 하나로 합쳐 이음새 깨짐을 줄여요
      let pieces: { pts: any[]; color: string }[]
      if (traffic && roads?.length) {
        const segColors: string[] = new Array(path.length - 1).fill(routeColor())
        for (const r of roads) {
          for (let i = r.from; i < Math.min(r.to, segColors.length); i++) segColors[i] = trafficColor(r.trafficState)
        }
        pieces = []
        let runStart = 0
        let curColor = segColors[0]
        for (let i = 1; i < segColors.length; i++) {
          if (segColors[i] !== curColor) {
            pieces.push({ pts: points.slice(runStart, i + 1), color: curColor })
            runStart = i
            curColor = segColors[i]
          }
        }
        pieces.push({ pts: points.slice(runStart), color: curColor })
      } else {
        pieces = [{ pts: cleanPts, color: routeColor() }]
      }
      for (const piece of pieces) {
        if (piece.pts.length < 2) continue
        const line = new kakao.maps.Polyline({ path: piece.pts, strokeWeight: 8, strokeColor: piece.color, strokeOpacity: 1, zIndex: 3 })
        line.setMap(map)
        drawn.push(line)
      }
    }

    for (const rp of routePoints ?? []) {
      const el = document.createElement('div')
      el.className = `map-rpoint map-rpoint--${rp.kind}`
      el.innerHTML = routePointHtml(rp)
      const [px, py] = routeEndOf(rp, path)
      const overlay = new kakao.maps.CustomOverlay({
        position: new kakao.maps.LatLng(py, px),
        content: el,
        xAnchor: 0.5,
        // 도착 핀은 뾰족한 끝이 경로선 끝에, 출발 동그라미는 가운데가 경로선 시작에
        yAnchor: rp.kind === 'end' ? 0.97 : rp.kind === 'start' ? 0.5 : 1.15,
        zIndex: 5,
      })
      overlay.setMap(map)
      drawn.push(overlay)
    }

    for (const t of priceTags ?? []) {
      const wrap = document.createElement('div')
      wrap.innerHTML = priceTagHtml(t)
      const el = wrap.firstElementChild as HTMLElement
      const overlay = new kakao.maps.CustomOverlay({ position: new kakao.maps.LatLng(t.y, t.x), content: el, xAnchor: 0.5, yAnchor: 1.2, zIndex: 4 })
      overlay.setMap(map)
      drawn.push(overlay)
    }
    for (const m of markers ?? []) {
      if (m.type === 'UPHILL') continue
      const wrap = document.createElement('div')
      wrap.innerHTML = markerHTML(m)
      const el = wrap.firstElementChild as HTMLElement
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
  }, [state, path, altPaths, routePoints, markers, roads, traffic, themeKey, priceTags])

  // 3-1) 코칭 구간 물결: 지도 위 캔버스에 그려요 (CoachWaveCanvas). 좌표 → 지도 판 안 화면 위치
  const projectWave = (p: LngLat) => {
    const map = mapRef.current
    const kakao = window.kakao
    if (!map || !kakao?.maps || typeof map.getProjection !== 'function') return null
    const pt = map.getProjection().containerPointFromCoords(new kakao.maps.LatLng(p[1], p[0]))
    return pt ? { x: pt.x, y: pt.y } : null
  }

  // 3-0) 고정 핀: 그 좌표에 꽂아 둬요 (화면 가운데 핀(centerPin)과 달리 지도를 움직여도 위치가 안 바뀌어요)
  const pinKey = pin ? `${pin[0]},${pin[1]}` : ''
  useEffect(() => {
    const map = mapRef.current
    const kakao = window.kakao
    if (state !== 'ready' || !map || !kakao?.maps || !pin) return
    const el = document.createElement('div')
    el.className = 'map-place-pin'
    el.innerHTML =
      '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 21c-5-6-6.5-8.5-6.5-11.5a6.5 6.5 0 0 1 13 0C18.5 12.5 17 15 12 21z"/><circle cx="12" cy="9.5" r="2.2"/></svg>'
    const overlay = new kakao.maps.CustomOverlay({
      position: new kakao.maps.LatLng(pin[1], pin[0]),
      content: el,
      xAnchor: 0.5,
      yAnchor: 0.96, // 핀 끝이 그 좌표를 가리키게
      zIndex: 6,
    })
    overlay.setMap(map)
    return () => overlay.setMap(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, pinKey])

  // 3-1) 경로 전체가 보이게 화면 맞추기 (경로가 바뀌었거나, 따라가기에서 전체 보기로 돌아올 때)
  useEffect(() => {
    const map = mapRef.current
    if (state !== 'ready' || !map || !fitRoute || !path || path.length < 2) return
    const { kakao } = window
    const bounds = new kakao.maps.LatLngBounds()
    path.forEach(([x, y]) => bounds.extend(new kakao.maps.LatLng(y, x)))
    map.setBounds(bounds, ...fitPadding)
    // fitPadding 은 숫자 4개라 내용으로 비교해요
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, path, fitRoute, fitPadding.join(',')])

  // 3-2) 내 차 화살표 — 한 번 만들고 위치·방향만 바꿔요
  const vehicleRef = useRef<{ overlay: any; el: HTMLDivElement } | null>(null)
  const vehicleDeg = useRef<number | null>(null) // 화면에 돌려 둔 내 차 각도 (이어지게 — continuousDeg)
  const vx = vehicle?.pos[0]
  const vy = vehicle?.pos[1]
  const vHeading = vehicle?.heading ?? 0
  const vTone = vehicle?.tone ?? 'lavender'
  useEffect(() => {
    const map = mapRef.current
    if (state !== 'ready' || !map || vx === undefined || vy === undefined) return
    const { kakao } = window
    const here = new kakao.maps.LatLng(vy, vx)
    if (!vehicleRef.current) {
      const el = document.createElement('div')
      el.className = 'map-car'
      el.setAttribute('aria-label', '내 차 위치')
      const overlay = new kakao.maps.CustomOverlay({ position: here, content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 5 })
      overlay.setMap(map)
      vehicleRef.current = { overlay, el }
    }
    const { overlay, el } = vehicleRef.current
    el.className = `map-car map-car--${vTone}`
    vehicleDeg.current = continuousDeg(vehicleDeg.current, vHeading) // 350° → 10° 를 한 바퀴 거꾸로 돌지 않게
    el.style.setProperty('--heading', `${vehicleDeg.current}deg`)
    overlay.setPosition(here)
  }, [state, vx, vy, vHeading, vTone])
  useEffect(
    () => () => {
      vehicleRef.current?.overlay.setMap(null)
      vehicleRef.current = null
    },
    [],
  )

  // 3-3) 따라가기 — 내 차가 움직이면 지도도 같이 움직여요
  const fx = follow?.center[0]
  const fy = follow?.center[1]
  const fLevel = follow?.level
  useEffect(() => {
    userLevelRef.current = null
  }, [fLevel])
  useEffect(() => {
    const map = mapRef.current
    if (state !== 'ready' || !map || fx === undefined || fy === undefined) return
    const { kakao } = window
    const here = new kakao.maps.LatLng(fy, fx)
    const lv = followLevel()
    if (lv && map.getLevel() !== lv) {
      // 확대 애니메이션은 쓰지 않아요. 주행 보기로 바뀔 때는 지도 판 크기도 같이 바뀌는데,
      // 애니메이션 도중에 크기가 바뀌면 카카오 지도가 멈추고 그림이 깨져요
      map.setLevel(lv)
      map.setCenter(here)
    } else {
      map.panTo(here)
    }
  }, [state, fx, fy, fLevel])

  // 3-4) 주변 주유소 마커 그리기 (실시간 토글·선택 반영)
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
      // 가격을 알면 가격(가장 싼 곳은 '최저'), 모르면 거리
      const cheapest = station.price != null && gasStations.every((s) => s.price == null || s.price >= station.price!)
      if (station.price != null) btn.classList.add('map-gas--priced')
      if (cheapest) btn.classList.add('map-gas--cheapest')
      btn.setAttribute('aria-label', station.price != null ? `${station.name} ${station.price}원 주유소 정보 보기` : `${station.name} 주유소 정보 보기`)
      btn.innerHTML =
        station.price != null
          ? `<span class="map-gas__icon">⛽</span><span class="map-gas__text">${escapeText(shortBrand)}</span><span class="map-gas__price">${station.price.toLocaleString('ko-KR')}</span>${cheapest ? '<span class="map-gas__best">최저</span>' : station.onWay ? '<span class="map-gas__best map-gas__way">가는 길</span>' : ''}`
          : `<span class="map-gas__icon">⛽</span><span class="map-gas__text">${escapeText(shortBrand)}</span><span class="map-gas__dist">${distText}</span>`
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
        const here = smooth(pos)
        if (!here) return
        const [lng, lat] = here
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
        const here = smooth(pos)
        if (!here) return
        const [lng, lat] = here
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

  // 6) 주행 보기에서 손으로 지도 움직이기 · 확대/축소
  //    지도 판을 CSS로 돌려 두면 카카오 지도는 그걸 몰라서, 끌면 손가락과 다른 방향으로 움직여요.
  //    그래서 주행 보기에서는 카카오 기본 조작을 끄고 직접 계산해요 (돌린 각도만큼 되돌려서 이동).
  const driving = !!driveView
  const zoomAt = (map: any, next: number) => {
    const lv = Math.max(1, Math.min(14, next))
    if (lv === map.getLevel()) return
    const f = followRef.current
    const { kakao } = window
    // 따라가는 중이면 내 차를 기준으로 확대해서 내 차가 제자리에 있어요
    if (followingRef.current && f) map.setLevel(lv, { anchor: new kakao.maps.LatLng(f.center[1], f.center[0]) })
    else map.setLevel(lv)
    userLevelRef.current = lv
  }
  useEffect(() => {
    const map = mapRef.current
    const root = rootRef.current
    if (state !== 'ready' || !map || !root || !driving) return
    map.setDraggable?.(false)
    map.setZoomable?.(false)
    const pts = new Map<number, { x: number; y: number }>()
    let dragging = false
    // 조금씩 더하면 반올림 오차가 쌓여서, 항상 끌기 시작점을 기준으로 계산해요
    let start: { x: number; y: number } | null = null
    let startCenter: any = null
    let pinch: { d: number; level: number } | null = null
    const dist = () => {
      const [a, b] = [...pts.values()]
      return Math.hypot(a.x - b.x, a.y - b.y)
    }
    const panBy = (dx: number, dy: number) => {
      const { kakao } = window
      const rad = (bearingRef.current * Math.PI) / 180
      // 화면에서 움직인 만큼을 돌아간 지도 판 기준으로 바꿔요
      const ux = dx * Math.cos(rad) - dy * Math.sin(rad)
      const uy = dx * Math.sin(rad) + dy * Math.cos(rad)
      const proj = map.getProjection()
      const c = proj.containerPointFromCoords(startCenter)
      map.setCenter(proj.coordsFromContainerPoint(new kakao.maps.Point(c.x - ux, c.y - uy)))
    }
    const onDown = (e: PointerEvent) => {
      if (e.button > 0) return
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pts.size === 1) start = { x: e.clientX, y: e.clientY }
      if (pts.size === 2) pinch = { d: dist(), level: map.getLevel() }
    }
    const onMove = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return
      const cur = { x: e.clientX, y: e.clientY }
      pts.set(e.pointerId, cur)
      if (pts.size >= 2 && pinch) {
        // 두 손가락: 벌린 만큼 확대 (2배마다 한 단계)
        const step = Math.round(Math.log2(dist() / Math.max(1, pinch.d)))
        zoomAt(map, pinch.level - step)
        return
      }
      if (!dragging && start && Math.hypot(cur.x - start.x, cur.y - start.y) > 6) {
        dragging = true
        map.setCenter(map.getCenter()) // 따라가던 움직임을 멈추고 여기서부터
        startCenter = map.getCenter()
        followingRef.current = false
        onUserDragRef.current?.()
      }
      if (dragging && start) {
        panBy(cur.x - start.x, cur.y - start.y)
        onUserMoveRef.current?.()
      }
    }
    const onUp = (e: PointerEvent) => {
      pts.delete(e.pointerId)
      if (pts.size < 2) pinch = null
      // 두 손가락 중 하나만 떼면 남은 손가락 자리에서 새로 끌기 시작
      dragging = false
      start = pts.size === 1 ? { ...[...pts.values()][0] } : null
    }
    let wheelAt = 0
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const now = Date.now()
      if (now - wheelAt < 220 || Math.abs(e.deltaY) < 2) return
      wheelAt = now
      zoomAt(map, map.getLevel() + (e.deltaY > 0 ? 1 : -1))
    }
    root.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    root.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      root.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      root.removeEventListener('wheel', onWheel)
      map.setDraggable?.(true)
      map.setZoomable?.(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, driving])

  const real = state !== 'fallback'

  // 주행 보기: 돌려도 모서리가 비지 않게 화면보다 큰 정사각형 판을 내 차 위치(anchor) 중심으로 깔아요
  let driveBoxStyle: CSSProperties | undefined
  if (driveView && rootSize[0] > 0) {
    const [w, h] = rootSize
    const ay = driveView.anchorY
    const r = Math.ceil(Math.hypot(w / 2, Math.max(ay, 1 - ay) * h))
    driveBoxStyle = {
      inset: 'auto',
      left: w / 2 - r,
      top: ay * h - r,
      width: r * 2,
      height: r * 2,
      transform: `rotate(${-bearing}deg)`,
    }
  }

  return (
    <div
      ref={rootRef}
      className={`map ${real ? 'map--real' : ''} ${driveView ? 'map--drive' : ''} ${headingUp ? 'map--heading-up' : ''}`}
      style={driveView ? ({ '--map-bearing': `${bearing}deg` } as CSSProperties) : undefined}
      aria-label="지도"
    >
      {real ? (
        <>
          <div ref={boxRef} className="map__kakao" style={driveBoxStyle} />
          {/* 지도 판과 같은 크기 · 같은 회전으로 겹쳐서, 지도 판 기준 좌표가 그대로 맞아요 */}
          {/* 주행 화면: 코칭 물결 + 진행 방향 화살표 */}
          {state === 'ready' && driveView && (coachSections?.length || path) ? (
            <CoachWaveCanvas
              sections={coachSections}
              routePath={path}
              project={projectWave}
              color={routeColor()}
              style={driveBoxStyle}
              traveledM={traveledM}
              carAt={headingUp && vehicle ? { fx: 0.5, fy: 0.5 } : null}
              avoidPoints={[
                ...(markers ?? []).filter((m) => m.type !== 'UPHILL').map((m): LngLat => [m.x, m.y]),
                ...(routePoints ?? []).map((rp): LngLat => [rp.x, rp.y]),
                ...(priceTags ?? []).map((t): LngLat => [t.x, t.y]),
              ]}
            />
          ) : null}
          {state === 'ready' && driveView && mapLane ? (
            <div className="map__lane-layer" style={driveBoxStyle}>
              <MapLaneChip lane={mapLane} project={projectWave} bearing={bearing} />
            </div>
          ) : null}
          {state === 'ready' && driveView && !headingUp && vehicle ? (
            <div className="map__lane-layer" style={driveBoxStyle}>
              <MapCarOverlay at={vehicle.pos} heading={vehicle.heading ?? 0} tone={vehicle.tone ?? 'lavender'} project={projectWave} />
            </div>
          ) : null}
          {state === 'ready' && driveView && mapTurn ? (
            <div className="map__lane-layer" style={driveBoxStyle}>
              <MapTurnSign turn={mapTurn} project={projectWave} bearing={bearing} />
            </div>
          ) : null}
        </>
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
      {real && headingUp && driveView && vehicle && (
        // 진행 방향이 위로 고정된 화면: 내 차 화살표는 화면에 고정
        <span className={`map-car map-car--fixed map-car--${vehicle.tone ?? 'lavender'}`} style={{ top: `${driveView.anchorY * 100}%` }} aria-label="내 차 위치" />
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
      <MapEmphasis emphasis={emphasis} emphasisKey={emphasisKey} />
      {dimmed && <div className="map__dim" />}
    </div>
  )
}
