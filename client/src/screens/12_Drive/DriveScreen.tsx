// [프레임] 주행 (기본)  |  주소: /drive   (컴퓨터에서 확인: /drive?sim=1 → 모의 주행)
//
// 실제 내비처럼 움직여요
//   1) 안내 시작 → 경로 전체를 2.5초 보여 준 뒤, 내 차를 따라가는 주행 화면으로 자동 전환
//   2) 내 위치를 실시간으로 받아서(GPS) 지도·남은 거리·도착 시각·속도를 계속 바꿔요
//   3) 회전 안내와 코칭 알림은 그 지점에 가까워졌을 때만 떠요 (지나가면 사라져요)
//   4) 경로에서 벗어나면 지금 위치에서 다시 찾아요
//
// 이 화면을 바탕으로 쓰는 프레임: 코칭 강조(13) · 길안내 강조(14) · 다른 경로(15) · 세부설정(16)
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { FASTER_CHECK_MS, FASTER_MIN_REMAIN_S, fasterBy } from '../../lib/fasterRoute'
import { apiFetch } from '../../lib/auth'
import { guideLineFor } from '../../lib/colorGuide'
import { hipassLaneInfo, isClosedToll } from '../../lib/hipassLanes'
import { fetchOsmMaxspeed } from '../../lib/osmMaxspeed'
import { camerasVersion, cheonanCameras, loadNationwideCameras, roadKey, subscribeCameras } from '../../lib/cameras'
import { currentRoadLanes, estimatedLaneHint, fetchOsmLanes, laneDataVersion, laneHintFromArrows, subscribeLaneData } from '../../lib/osmLanes'
import { junctionKind, junctionScene, junctionShowM } from '../../lib/junctionView'
import { JunctionView } from '../../components/drive/JunctionView'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  BumpChip, CoachingCard, DriveBottomBar, HighwayStops, LocateButton, HazardSign, ExitPanel, type HazardKind, LaneStrip, MutedBar, NavArrow, NavCard, SearchFab, SimSpeedControl, SimTripBar, SpeedSign, useCoachVoice,
} from '../../components/drive/DriveParts'
import { DriveMenuSheet, RouteChangeSheet } from '../../components/drive/DriveSheets'
import { trafficColor, type Emphasis, type MapRoutePoint } from '../../components/map/MapView'
import { DriveMap } from '../../components/map/DriveMap'
import { fetchRoute, useRoute, type RouteQuery } from '../../hooks/useRoute'
import { liveStatusText, simSpeed, useLivePosition } from '../../hooks/useLivePosition'
import { angleDiff, bearingDeg, cumulative, formatArrival, formatDistance, pointAlong, projectOnPath, type LngLat } from '../../lib/geo'
import { alertDistance, alertText, approachGradePct, cameraOnRoute, COACH_TARGET_KMH, nextHint, pickAlerts, spokenDistance, upcomingCamera, type CoachPoint } from '../../lib/coaching'
import { slicePath } from '../../lib/coachWave'
import {
  CHAIN_M, destinationSide, guideShort, guideTitle, guideVoice, guidesOnPath, highwayStops, isExpressway, laneShowM, nextGuides, onApproachRoad, type LaneArrow, type LaneHint, roadNameAt, startStraightVoice, straightTarget, straightVoice,
  nearM, stageSayM, voiceStages, voiceTrigger, withDirection, type GuideOnPath,
} from '../../lib/guidance'
import { useGuideRegions, useHereName } from '../../lib/guideDirection'
import { driveSession, toDriveVehicle, updateDriveSession, type RouteOptions } from '../../lib/driveSession'
import { useVehicles } from '../../lib/vehicles'
import { MIN_TRIP_M, type NewTrip } from '../../lib/trips'
import { useTripRecorder } from '../../lib/activeTrip'
import { appSettings } from '../../lib/appSettings'
import { useAutoCamera } from '../../hooks/useAutoCamera'
import { useLimitDrops } from '../../hooks/useLimitDrops'
import { useWakeLock } from '../../hooks/useWakeLock'
import { useTripMeter } from '../../hooks/useTripMeter'
import { useCoachingLog } from '../../hooks/useCoachingLog'
import { useCameraReport } from '../../hooks/useCameraReport'
import { useMotionSensors } from '../../hooks/useMotionSensors'
import { useSlopeCoach } from '../../hooks/useSlopeCoach'
import { useCameraFlash } from '../../hooks/useCameraFlash'
import { useCameraVoice } from '../../hooks/useCameraVoice'
import { ding, prefetchSpeech, speak, stopSpeaking, voiceSettings } from '../../lib/voice'
import { PlaceSearch } from '../../components/search/PlaceSearch'
import { Button } from '../../components/ui'
import { shortAddress, type Place } from '../../lib/recentSearch'
import { simOrigin } from '../../lib/simTrip'
import './DriveScreen.css'

export type DriveSheet = 'menu' | 'routes' | null

export type DriveScreenProps = {
  /** 디자인 확인용으로 지도 강조를 계속 켜 둘 때 (13·14번 프레임) */
  emphasis?: Emphasis
  /** 처음부터 열어 둘 시트 (15·16번 프레임) */
  initialSheet?: DriveSheet
}

const RETURN_MS = 3000 // 지도를 손으로 움직인 뒤 이만큼 더 안 만지면 내 위치로 돌아와요
const OVERVIEW_MS = 2500 // 경로 전체 보기 → 주행 화면 전환까지
const FOLLOW_LEVEL = 2 // 주행 화면 확대 수준 (작을수록 가까이)
const SNAP_M = 20 // 경로선에서 이 거리 안이면 내 차를 경로선 위에 보여 줘요
const CAR_ANCHOR_Y = 0.7 // 주행 화면에서 내 차가 놓일 높이 (화면 아래쪽 70%)
const ARRIVE_M = 30 // 이 거리 안이면 도착
const OFF_ROUTE_M = 35 // 경로선에서 이만큼 벗어나면 재탐색 후보 (GPS가 부정확하면 정확도 × 1.5 까지 넉넉히)
const OFF_ROUTE_MAX_M = 70 // 정확도가 아무리 나빠도 이만큼 벗어나면 재탐색 후보
const OFF_HEADING_M = 18 // 이만큼만 벗어나도 경로와 다른 방향으로 달리면 재탐색 후보
const OFF_HEADING_DEG = 50 // '다른 방향'으로 볼 각도 차이
const OFF_FIXES = 3 // 이런 GPS 위치가 연달아 몇 번 오면 재탐색
const REROUTE_GAP_MS = 6000 // 재탐색끼리 최소 간격 (새 경로를 받은 뒤부터)
const TURN_WINDOW_M = 10 // 지도를 돌릴 방향을 내 차 앞뒤 몇 m 사이로 볼지 (작을수록 모퉁이에 딱 맞춰 돌아요)
const STRAIGHT_WINDOW_M = 25 // 근처(40m)에 회전 안내가 없으면 더 넓게 봐요 — 경로선의 자잘한 꺾임에 화살표가 좌우로 흔들리지 않게
const TURN_NEAR_M = 40
const HEADING_BACK_RESET_M = 30 // 방향 재는 위치가 이보다 크게 뒤로 가면(재탐색 · 새 경로) 그 위치로 다시 잡아요
const STRAIGHT_VOICE_M = 2500 // 다음 안내가 이만큼 넘게 멀면 '○○로를 따라 몇 킬로미터 직진입니다'
/** 효과음 '띵'끼리 최소 간격(ms) */
const DING_GAP_MS = 4_000
/** 덜 중요한 코칭은 화면 카드만 띄우고 소리는 빼요 */
const SILENT_COACH_TYPES = new Set(['SIGNAL', 'CRUISE', 'DROWSY_REST'])
/** 직진 신호 교차로 음성: 이 속도 이상일 때만 · 이 거리 안에 회전 안내가 있으면 도는 교차로로 봐요 */
const SIGNAL_VOICE_MIN_KMH = 50
const SIGNAL_TURN_NEAR_M = 50
const END_COUNTDOWN_S = 5 // 주행 종료를 누르고 실제로 끝나기까지
const TRAFFIC_REFRESH_MS = 90_000 // 주행 중 실시간 정체 구간(경로선 색) 자동 갱신 간격 (90초)
const DR_AFTER_MS = 2500 // 정확한 GPS 가 이만큼 안 오면 터널 · 지하차도로 보고 위치를 이어 가요
const DR_MAX_MS = 180_000 // 이보다 오래 못 받으면 추정을 멈춰요
const DR_MAX_M = 5000 // 추정으로 이만큼 넘게 가지 않아요
const DR_MIN_MPS = 15 / 3.6 // 이보다 느리면(정체 · 정차) 추정하지 않아요
const DR_BAD_ACCURACY_M = 60 // 이보다 거친 위치는 '받은 것'으로 안 쳐요
const START_CONGESTION_SKIP_M = 100 // 경로 처음 이만큼 안에서 시작하는 서행 · 정체 구간은 코칭하지 않아요


/* ---------- 경로에서 감속 지점 만들기 (코칭용) ----------
 * 길안내 · 교통 정보에서 '차가 느려져야 하는 곳'을 코칭 지점으로 바꿔요. 지도 표시(markers)에는 안 넣어요 (길안내가 이미 보여 줘서)
 *   좌 · 우회전, n시 방향(거의 직진인 11 · 12 · 1시 빼고) → TURN / 유턴 → UTURN / 회전교차로 → ROTARY
 *   고속도로 · 도시고속도로 출구 → RAMP / 톨게이트 → TOLL / 목적지 → ARRIVE  (모두 시속 30km 맞추기)
 *   교통 정보 서행(3) → 시속 30km, 지체 · 정체 · 사고(2 · 1 · 6) → 시속 20km 로 맞추는 CONGESTION (구간이 시작되는 곳) */
/** 차로를 바꾸거나 돌 일이 없는 그냥 직진 안내 (직진 화살표 · 12시 방향) */
function isPlainStraight(g: GuideOnPath) {
  if (g.group === 'facility' || g.group === 'end') return false
  if (g.glyph.k === 'turn') return g.glyph.turn === 'straight'
  if (g.glyph.k === 'clock') return !g.glyph.rotary && g.glyph.h === 12
  return false
}

const COACH_PRIORITY: Record<string, number> = {
  CAMERA: 10,
  SCHOOL_ZONE: 9,
  TOLL: 8,
  ARRIVE: 8,
  UTURN: 7,
  ROTARY: 7,
  RAMP: 7,
  TURN: 6,
  CONGESTION: 6,
  CURVE: 5,
  DOWNHILL: 4,
  BUMP: 3,
  SIGNAL: 2,
  DROWSY_REST: 1,
  CRUISE: 1,
}
const COACH_DEDUPE_M = 70 // 한 교차로/지점에 겹친 코칭(예: 신호등+회전+커브)은 가장 중요한 하나만 남겨요

/** 경로 위 70m 안에 겹친 코칭 지점 중 우선순위가 높은 하나만 남겨 정확도를 높여요 (단속카메라는 항상 유지) */
function dedupeCoachPoints(sorted: (CoachPoint & { alongM: number })[]) {
  const out: (CoachPoint & { alongM: number })[] = []
  for (const p of sorted) {
    const prev = out[out.length - 1]
    if (!prev || p.alongM - prev.alongM >= COACH_DEDUPE_M || (prev.type === 'CAMERA' && p.type === 'CAMERA')) {
      out.push(p)
      continue
    }
    if (p.type === 'CAMERA' && prev.type !== 'CAMERA') {
      out[out.length - 1] = p
      continue
    }
    if (prev.type === 'CAMERA') continue
    if ((COACH_PRIORITY[p.type] ?? 0) > (COACH_PRIORITY[prev.type] ?? 0)) {
      out[out.length - 1] = p
    }
  }
  return out
}

function slowdownPoints(
  guides: GuideOnPath[],
  route: { path: LngLat[]; roads?: { from: number; to: number; trafficState?: number }[] },
  cum: number[],
  hipass = true,
) {
  const out: (CoachPoint & { alongM: number })[] = []
  for (const g of guides) {
    let type: string | null = null
    let label = `앞 ${g.word}`
    let targetKmh = COACH_TARGET_KMH
    const t = g.type
    if (g.turn === 'left' || g.turn === 'right') {
      type = 'TURN'
      targetKmh = 25
    } else if (g.turn === 'uturn') {
      type = 'UTURN'
      targetKmh = 15
    } else if (g.glyph.k === 'clock' && g.glyph.rotary) {
      type = 'ROTARY'
      label = '앞 회전교차로'
      targetKmh = 20
    } else if (g.glyph.k === 'clock' && ![11, 12, 1].includes(g.glyph.h)) {
      type = 'TURN'
      targetKmh = 25
    } else if ((t >= 7 && t <= 9) || (t >= 42 && t <= 44)) {
      type = 'RAMP'
      label = g.name ? `앞 ${g.name} 출구` : '앞 출구'
      targetKmh = 45
    } else if (g.turn === 'toll') {
      type = 'TOLL'
      label = '앞 톨게이트'
      targetKmh = hipass ? 30 : 10
    } else if (g.turn === 'arrive') {
      type = 'ARRIVE'
      label = '앞 목적지'
      targetKmh = 15
    }
    if (!type) continue
    // 같은 곳(요금소 + 톨게이트처럼 겹친 안내)은 하나만
    if (out.some((p) => p.type === type && Math.abs(p.alongM - g.alongM) < 80)) continue
    out.push({ id: `guide:${type}:${Math.round(g.alongM)}`, type, x: g.x, y: g.y, alongM: g.alongM, attrs: { label, targetKmh } })
  }
  const roads = route.roads ?? []
  const slowOf = (s?: number) => (s === 3 ? 35 : s === 2 ? 25 : s === 1 || s === 6 ? 15 : null)
  roads.forEach((r, i) => {
    const target = slowOf(r.trafficState)
    if (!target || slowOf(roads[i - 1]?.trafficState)) return // 느린 구간이 시작되는 곳만
    // 출발하는 길(경로 처음 100m 안)이 이미 느린 구간이면 빼요 — 이미 그 안에 있어서 '0m 앞 정체 구간'만 떠요
    if ((cum[r.from] ?? 0) < START_CONGESTION_SKIP_M) return
    const [x, y] = route.path[r.from] ?? route.path[0]
    const label = target === 35 ? '앞 서행 구간' : target === 25 ? '앞 지체 구간' : '앞 정체 구간'
    out.push({ id: `traffic:${r.from}`, type: 'CONGESTION', x, y, alongM: cum[r.from] ?? 0, attrs: { label, targetKmh: target } })
  })
  return out
}

export function DriveScreen({ emphasis: forcedEmphasis = 'none', initialSheet = null }: DriveScreenProps) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const sim = params.get('sim') === '1'
  // 안심주행에서 목적지를 정하고 넘어왔으면 그 자리에서 이어서 달려요
  const handoffFrom = (useLocation().state as { from?: LngLat } | null)?.from
  const simStart = simOrigin.useValue()
  const session = driveSession.useValue()
  const voice = voiceSettings.useValue()
  const coach = useCoachVoice()
  const dest = session.destination
  // 이번 주행 차: 경로 추천에서 넣어 준 본인 차량 (없으면 지금 본인 차량)
  const defaultVehicle = useVehicles().list.find((v) => v.isDefault) ?? null
  const vehicle = useMemo(() => session.vehicle ?? toDriveVehicle(defaultVehicle), [session.vehicle, defaultVehicle])
  // 설정 '주행 중 화면 켜두기'
  useWakeLock(appSettings.useValue().keepScreenOn)

  /* ---------- 길찾기 요청 (처음 · 재탐색 때만 바뀌어요) ---------- */
  const optsRef = useRef<RouteOptions>(session.options)
  // heading: 재탐색 때 차가 달리던 방향 — 그 방향 차로에서 출발하는 길을 찾아요 (왔던 길로 되돌아가라고 하지 않게)
  const [req, setReq] = useState<{ origin?: LngLat; heading?: number; nonce: number }>({ origin: sim ? (handoffFrom ?? simStart.lngLat) : undefined, nonce: 0 })
  const query: RouteQuery = useMemo(
    () => ({
      ...(vehicle ? { fuel: vehicle.fuel, hipass: vehicle.hipass, carType: vehicle.carType } : {}),
      ...optsRef.current,
      ...(req.heading != null ? { heading: req.heading } : {}),
    }),
    // 요청이 바뀔 때만 옵션을 다시 읽어요
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [req, vehicle],
  )
  const { route, error: routeError, loading: routeLoading, setRoute } = useRoute(req.origin, dest.lngLat, query, req.nonce)
  const reroute = (from: LngLat, heading?: number | null) =>
    setReq((r) => ({ origin: from, heading: heading ?? undefined, nonce: r.nonce + 1 }))

  /* ---------- 실시간 내 위치 ---------- */
  const simKmh = simSpeed.useValue().kmh
  const [simRestart, setSimRestart] = useState(0)
  const live = useLivePosition({ mode: sim ? 'sim' : 'gps', simPath: route?.path, simSpeedKmh: simKmh, simRestart })
  // 실제 주행: GPS를 처음 받으면 그 자리를 출발지로 길찾기
  useEffect(() => {
    if (!req.origin && live.pos) setReq((r) => ({ ...r, origin: live.pos! }))
  }, [req.origin, live.pos])

  // 전국 단속카메라 (public/data/cameras.json 이 있으면 — lib/cameras)
  useEffect(() => {
    void loadNationwideCameras()
  }, [])
  const camsVer = useSyncExternalStore(subscribeCameras, camerasVersion)

  /* ---------- 경로 위 거리 계산 ---------- */
  const geo = useMemo(() => {
    if (!route || route.path.length < 2) return null
    const cum = cumulative(route.path)
    // 부지 · 단지 안 길(이름 없는 길)에서는 회전 안내를 하지 않아요 — 다른 내비처럼 경로선만 (도착 · 경유지 안내는 그대로)
    //   이름 있는 길에서 부지로 들어가는 회전(정문으로 좌회전 등)은 안내하고, 들어온 뒤 안쪽 회전만 빼요
    const roadsAll = route.roads ?? []
    const hasNames = roadsAll.some((r) => (r.name ?? '').trim())
    const allGuides = guidesOnPath(route.guides ?? [], route.path, cum, roadsAll)
    // 오른쪽 고속도로 시설 목록 (휴게소 포함)
    const stopGuides = allGuides.filter((g) => g.turn === 'rest' || !isPlainStraight(g))
    const guides = allGuides.filter(
      (g) =>
        !(hasNames && g.group === 'turn' && g.alongM > 20 && !roadNameAt(roadsAll, cum, g.alongM - 15)) &&
        // 그냥 직진(직진 · 12시 방향)은 따로 나누지 않고 다음 진짜 안내까지 '몇 km 직진'으로 묶어요
        //   휴게소에서는 한 번 끊어요: '휴게소까지 직진' → 휴게소 → '다음 안내까지 직진' (고가 · 지하차도 진입, 합류, 페리, 톨게이트도 그대로)
        !isPlainStraight(g),
    )
    // 도는 교차로 (단속카메라가 직진 차 카메라인지 볼 때 써요)
    const turns = guides.filter((g) => ['left', 'right', 'uturn', 'bear-left', 'bear-right'].includes(g.turn))
    const points: (CoachPoint & { alongM: number })[] = []
    // 단속카메라는 서버 DB 대신 앱에 넣은 천안시 공공데이터(lib/cameras.ts)를 써요. 경로 둘레(약 150m) 안의 것만 경로에 올려 봐요
    const xs = route.path.map((q) => q[0])
    const ys = route.path.map((q) => q[1])
    const [x0, x1, y0, y1] = [Math.min(...xs) - 0.002, Math.max(...xs) + 0.002, Math.min(...ys) - 0.0015, Math.max(...ys) + 0.0015]
    const cams = cheonanCameras().filter((c) => c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1)
    const source = [...(route.coachingPoints ?? []).filter((p) => p.type !== 'CAMERA'), ...cams.map((c) => ({ ...c, alongM: 0 }))]
    for (const p of source) {
      const proj = projectOnPath(route.path, cum, [p.x, p.y])
      // 단속카메라는 내 경로를 달리는 차를 찍는 것만 (좌회전할 때 직진 차 카메라 · 옆길 카메라는 빼요)
      if (p.type === 'CAMERA') {
        // 내 경로 카메라인지: 데이터의 도로 이름(도로노선명)과 그 자리 길안내 도로 이름을 맞춰 봐요
        //   - 이름이 같으면: 공공데이터 좌표가 교차로 모퉁이 · 분리도로 건너편에 찍혀 있어도(100m 안) 내 길 카메라
        //     (예: 천안대로 두정역 부근 카메라는 데이터 좌표가 경로선에서 66m)
        //   - 이름이 둘 다 있는데 다르면: 25m 안이어도 옆길(교차로 다른 방향 · 골목) 카메라 → 빼요
        //   - 이름을 모르면(번호 국도 · 이름 없는 길): 예전처럼 25m 안만
        // 찍는 방향이 정해진 카메라(직접 추가 · 데이터 지명으로 계산)는 그 방향으로 달릴 때만
        const camHeading = (p.attrs as CoachPoint['attrs'])?.heading
        if (camHeading !== undefined && proj && angleDiff(pointAlong(route.path, cum, proj.alongM).heading, camHeading) > ((p.attrs as CoachPoint['attrs'])?.headingTol ?? 60)) continue
        const camRoad = roadKey(p.attrs?.road as string | undefined)
        let max = 25
        if (camRoad && proj) {
          const near = [-40, -20, 0, 20, 40].map((d) => roadKey(roadNameAt(roadsAll, cum, Math.max(0, proj.alongM + d)))).filter(Boolean)
          if (near.includes(camRoad)) max = 100
          else if (near.length && roadKey(roadNameAt(roadsAll, cum, proj.alongM))) continue
        }
        if (!cameraOnRoute([p.x, p.y], proj, turns, route.path, cum, max)) continue
      }
      points.push({
        ...p,
        // 단속카메라는 지도에 경로선 바로 위(가장 가까운 점)에 그려요 — 공공데이터 좌표는 길가 · 교차로 모퉁이에 찍혀 있어서
        ...(p.type === 'CAMERA' && proj ? { x: proj.point[0], y: proj.point[1] } : {}),
        id: String(p.id),
        // 모의 주행도 단속카메라 제한속도는 실제 데이터 값 그대로
        attrs: p.attrs as CoachPoint['attrs'],
        alongM: proj?.alongM ?? p.alongM,
      })
    }
    // 지점마다 다가가는 길(앞 250m)의 경사 → 오르막이면 발 떼는 거리를 짧게 (lib/coaching.ts coastDistanceM)
    const rawCoachPoints = [...points, ...slowdownPoints(guides, route, cum, vehicle?.hipass ?? true)]
      .map((p) => {
        const g = approachGradePct(route.elevation, p.alongM)
        return g === undefined ? p : { ...p, attrs: { ...p.attrs, approachGradePct: g } }
      })
      .sort((a, b) => a.alongM - b.alongM)
    const coachPoints = dedupeCoachPoints(rawCoachPoints)
    return { cum, total: cum[cum.length - 1], guides, stopGuides, points, coachPoints }
    // camsVer: 전국 단속카메라 파일을 다 받으면 경로 위 카메라를 다시 골라요
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, camsVer, vehicle?.hipass])

  /* ---------- 구간단속 (티맵처럼 구간 평균 속도) ----------
     경로 위 '구간단속 시점' 카메라와 그 뒤 60km 안의 첫 '구간단속 종점' 카메라를 한 구간으로 묶어요.
     시점을 지나면 지난 거리 ÷ 걸린 시간으로 평균 속도를 재서 표지 아래 보여 주고, 제한속도를 넘으면 빨갛게 · 음성으로 알려요 */
  const sections = useMemo(() => {
    if (!geo) return []
    const cams = geo.points.filter((p) => p.type === 'CAMERA')
    const out: { key: string; startM: number; endM: number; limit: number | null }[] = []
    for (const s0 of cams) {
      if (s0.attrs?.enforcement !== '구간단속 시점') continue
      // 짝을 아는 시점(전국 데이터)은 그 종점까지만 — 경로에 그 종점이 없으면(구간 중간에 빠지면) 구간이 아니에요
      const pairEnd = s0.attrs?.sectionEnd
      const e = pairEnd
        ? cams.find((c) => c.id === pairEnd && c.alongM > s0.alongM + 300)
        : cams.find((c) => c.attrs?.enforcement === '구간단속 종점' && c.alongM > s0.alongM + 300 && c.alongM - s0.alongM < 60_000)
      if (!e) continue
      out.push({ key: `${s0.id}>${e.id}`, startM: s0.alongM, endM: e.alongM, limit: (s0.attrs?.limitKmh as number | undefined) ?? (e.attrs?.limitKmh as number | undefined) ?? null })
    }
    return out
  }, [geo])

  // 출발 · 도착 표시 (아이콘 + 글자) — 처음 출발한 곳과 목적지
  //   출발 아이콘은 처음 받은 경로의 시작점에 고정해요. 재탐색 · 경로 변경으로 새 경로가 와도 지금 위치로 옮겨 가지 않아요
  //   (모의 주행 출발지를 바꿨을 때만 새 경로의 시작점으로 다시 잡아요 — skip: 그 전 경로는 건너뛰기)
  const [start, setStart] = useState<{ at: LngLat | null; skip: unknown }>({ at: null, skip: null })
  useEffect(() => {
    if (route && route.path.length >= 2 && !start.at && route !== start.skip) setStart({ at: route.path[0], skip: null })
  }, [route, start])
  const routePoints = useMemo<MapRoutePoint[] | undefined>(() => {
    if (!route || route.path.length < 2) return undefined
    const [sx, sy] = start.at ?? route.path[0]
    const [ex, ey] = dest.lngLat
    return [
      { x: sx, y: sy, kind: 'start' },
      { x: ex, y: ey, kind: 'end' },
    ]
  }, [route, start.at, dest.lngLat])

  // 경로 위 내 자리: 직전 자리 근처에서 먼저 찾아요 — U턴 경로처럼 가는 줄 · 오는 줄이 겹치면 경로 전체에서 가장 가까운 점이
  //   반대편 줄로 왔다 갔다 해서 지도 · 내 차가 빙글빙글 돌았어요 (경로가 바뀌면 처음부터)
  const lastAlong = useRef<{ path: LngLat[]; alongM: number } | null>(null)
  const nearHint = route && lastAlong.current?.path === route.path ? { alongM: lastAlong.current.alongM } : undefined
  const gpsProg = geo && route && live.pos ? projectOnPath(route.path, geo.cum, live.pos, nearHint) : null
  if (route && gpsProg) lastAlong.current = { path: route.path, alongM: gpsProg.alongM }
  /* ---------- 터널 · 지하차도: GPS 가 끊기면 경로를 따라 마지막 속도로 이어 가요 (실제 주행) ----------
     정확한 위치(정확도 60m 안)가 DR_AFTER_MS 넘게 안 오면, 마지막으로 경로 위에 있던 자리에서 그때 속도로 경로선을 따라 움직여요.
     GPS 가 다시 잡히면 그 위치로 바로 돌아가요. 3분 · 5km 넘게 못 받으면 멈춰요 (그동안 재탐색도 안 해요) */
  const lastFix = useRef<{ t: number; alongM: number; mps: number } | null>(null)
  useEffect(() => {
    if (sim || !gpsProg || !live.pos) return
    if ((live.accuracyM ?? 10) > DR_BAD_ACCURACY_M) return // 거친 위치는 '받은 것'으로 안 쳐요
    lastFix.current = gpsProg.offsetM <= SNAP_M ? { t: Date.now(), alongM: gpsProg.alongM, mps: live.speedKmh / 3.6 } : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.pos])
  const [drTick, setDrTick] = useState(0)
  useEffect(() => {
    if (sim || !route) return
    const id = window.setInterval(() => setDrTick((n) => n + 1), 1000)
    return () => window.clearInterval(id)
  }, [sim, route])
  const dr = (() => {
    void drTick
    const f = lastFix.current
    if (sim || !f || !geo || !route || f.mps < DR_MIN_MPS) return null
    const gap = Date.now() - f.t
    if (gap < DR_AFTER_MS || gap > DR_MAX_MS) return null
    const alongM = Math.min(geo.total - ARRIVE_M * 2, f.alongM + f.mps * (gap / 1000))
    if (alongM - f.alongM > DR_MAX_M || alongM <= f.alongM) return null
    const point = pointAlong(route.path, geo.cum, alongM).point
    let index = 0
    while (index + 1 < geo.cum.length - 1 && geo.cum[index + 1] < alongM) index++
    return { alongM, offsetM: 0, index, point }
  })()
  const prog = dr ?? gpsProg
  // 방향을 잴 '경로 위 위치'는 앞으로만 가요
  //   천천히 갈 때 GPS 가 앞뒤로 몇 m씩 흔들리면, 경로선 꺾이는 점을 넘나들며 지도 · 화살표가 좌우로 왔다 갔다 했어요
  const headingAlong = useRef(0)
  if (prog && (prog.alongM > headingAlong.current || headingAlong.current - prog.alongM > HEADING_BACK_RESET_M)) {
    headingAlong.current = prog.alongM
  }
  // 지도를 돌릴 방향: 경로 위에 있으면 경로 방향(GPS 흔들림 없이 부드럽게), 아니면 GPS 진행 방향
  //   회전 안내 40m 안: 내 차 '앞뒤 10m' 사이 방향 → 모퉁이에 닿을 때 돌기 시작해서 지나면서 다 돌아요
  //   그 밖(직진 구간): 앞뒤 25m 사이 방향 → 경로선의 자잘한 꺾임(차로 · 교차로 근처)에 흔들리지 않아요
  const hAlong = headingAlong.current
  const nearTurn = !!geo && geo.guides.some((g) => g.turn !== 'straight' && g.turn !== 'rest' && Math.abs(g.alongM - hAlong) < TURN_NEAR_M)
  const headingWin = nearTurn ? TURN_WINDOW_M : STRAIGHT_WINDOW_M
  const mapBearing =
    prog && route && geo && prog.offsetM < 30 && geo.total - hAlong > 5
      ? bearingDeg(
          pointAlong(route.path, geo.cum, Math.max(0, hAlong - headingWin)).point,
          pointAlong(route.path, geo.cum, Math.min(geo.total, hAlong + headingWin)).point,
        )
      : live.heading
  // 화면에 보일 내 차 위치: 경로선에서 SNAP_M 안쪽이면 경로선 위로 붙여요 (내비처럼 — GPS가 몇 m 흔들려도 차가 도로 위에 있어요)
  //   멀리 벗어나면 GPS 위치 그대로 (경로 이탈 · 재탐색 판단은 늘 GPS 위치로 해요)
  const onRoute = !!prog && prog.offsetM <= SNAP_M
  const shownPos = onRoute ? prog!.point : live.pos
  const shownHeading = onRoute && mapBearing !== null ? mapBearing : live.heading
  const myAlong = prog?.alongM ?? 0
  // 남은 거리 · 시간
  //   지도 선(점과 점 사이를 이은 길이)으로는 '얼마나 왔는지 비율'만 재고, 거리 숫자는 카카오가 알려준 도로 거리(route.distance)에 곱해요.
  //   → 경로 추천 카드 · 출발 음성("목적지까지 ○킬로미터")과 화면 아래 남은 km 가 같은 기준이 돼요 (예전엔 선 길이라서 조금씩 달랐어요)
  const lineLeftM = geo ? Math.max(0, geo.total - myAlong) : 0 // 도착 판단은 지도 선 기준 그대로
  const leftRatio = geo && geo.total > 0 ? lineLeftM / geo.total : 0
  const remainingM = route ? route.distance * leftRatio : 0
  const remainingS = route ? route.duration * leftRatio : 0

  /* ---------- 코칭 알림 (그 지점에 가까워졌을 때만) ---------- */
  // 감속해야 하는 모든 곳: 서버 지점(카메라 · 어린이보호구역 · 급커브 · 신호등 …) + 경로에서 만든 지점(회전 · 회전교차로 · 출구 · 톨게이트 · 목적지 · 정체 시작)
  // + 제한속도가 낮아지는 곳 (차로 타일의 도로 제한속도로 앞 2km 를 읽어요 — hooks/useLimitDrops)
  const limitDrops = useLimitDrops(route?.path, geo?.cum, geo?.coachPoints, myAlong)
  const coachPts = useMemo(
    () => (!geo ? [] : limitDrops.length ? [...geo.coachPoints, ...limitDrops].sort((a, b) => a.alongM - b.alongM) : geo.coachPoints),
    [geo, limitDrops],
  )
  const upcoming = geo && prog ? coachPts.map((p) => ({ point: p, distM: p.alongM - myAlong })) : []
  // 단속카메라 제한속도가 공공데이터에 비어 있으면 1.5km 앞에서 OSM 도로 제한속도로 채워요 (OSM 에도 없으면 '단속' 그대로)
  const [limitTick, setLimitTick] = useState(0)
  const camsNoLimit = upcoming.filter((u) => u.point.type === 'CAMERA' && !u.point.attrs?.limitKmh && !u.point.attrs?.limitTried && u.distM > 0 && u.distM < 1500)
  const camsNoLimitKey = camsNoLimit.map((u) => u.point.id).join(',')
  useEffect(() => {
    if (!camsNoLimit.length || !route || !geo) return
    for (const { point } of camsNoLimit) {
      point.attrs = { ...point.attrs, limitTried: true }
      const { heading } = pointAlong(route.path, geo.cum, point.alongM)
      fetchOsmMaxspeed([point.x, point.y], heading).then((v) => {
        if (!v) return
        point.attrs = { ...point.attrs, limitKmh: v, limitSrc: 'osm' }
        setLimitTick((t) => t + 1)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camsNoLimitKey])
  // 지도 위 코칭 지점: 단속카메라는 지금 안내 중인 것(앞 1km 안 가장 가까운 것, 위 제한속도 표지와 같은 카메라)만 제한속도 표지로
  const shownCamId = upcoming.filter((u) => u.point.type === 'CAMERA' && u.distM > -15 && u.distM < 1000).sort((a, b) => a.distM - b.distM)[0]?.point.id ?? null
  const mapMarkers = useMemo(
    () =>
      geo ? [
        ...geo.points
          .filter((p) => p.type !== 'CAMERA' || p.id === shownCamId)
          .map((p) => ({ x: p.x, y: p.y, type: p.type, limitKmh: Number(p.attrs?.limitKmh) || null })),
        ...limitDrops.map((p) => ({ x: p.x, y: p.y, type: p.type, label: `제한 ${p.attrs?.toKmh}` })),
      ] : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [geo, limitTick, shownCamId, limitDrops],
  )
  const coachingLog = useCoachingLog(upcoming, live.speedKmh)
  const latchedCoach = useRef(new Map<string, number>()).current
  const { active, next } = pickAlerts(upcoming, live.speedKmh, latchedCoach)
  const [dismissedId, setDismissedId] = useState<string | null>(null)
  // 폰 센서: 지금 내리막이면 '발을 떼고 관성으로' (지도 고도로 찾은 내리막이 근처에 있으면 그 코칭으로 충분해서 안 해요) · 급회전 횟수
  const motion = useMotionSensors(live, !sim)
  const mapDownhillNear = !!geo && geo.coachPoints.some((p) => p.type === 'DOWNHILL' && Math.abs(p.alongM - myAlong) < 800)
  // 경로 고도를 받았으면 내리막은 지도(고도) 코칭으로 해요 — 폰 센서는 고도를 못 받은 길에서만 (센서가 오르막을 내리막으로 잘못 잴 수 있어서)
  const slopeAlert = useSlopeCoach(motion.gradePct, live.speedKmh, !mapDownhillNear && !route?.slopeSource)
  const coachAlert =
    active && active.point.id !== dismissedId
      ? { ...alertText(active.point, active.distM), id: active.point.id }
      : slopeAlert && slopeAlert.id !== dismissedId
        ? slopeAlert
        : null

  /* ---------- 코칭 구간 물결 (지도 경로선) ----------
   * 발을 떼면 좋은 곳(코칭 알림 거리) ~ 코칭 지점 사이 경로를 밝게 칠하고 밝은 띠가 앞으로 흘러가요
   * 앞 1.5km 안의 감속 지점(단속카메라 · 회전 · 회전교차로 · 정체 …) 가까운 3곳 (졸음쉼터 · 방지턱은 빼요)
   * 내 위치가 아니라 고정된 구간이라 매번 다시 그리지 않아요 (속도는 20km 단위로만 반영) */
  const speedBucket = Math.round(live.speedKmh / 20) * 20
  const waveIds = geo && prog
    ? coachPts
        .filter((p) => p.type !== 'DROWSY_REST' && p.type !== 'BUMP' && p.alongM - myAlong > -10 && p.alongM - myAlong < 1500)
        .slice(0, 3)
        .map((p) => p.id)
        .join(',')
    : ''
  const coachSections = useMemo(() => {
    if (!geo || !route || !waveIds) return null
    const ids = new Set(waveIds.split(','))
    return coachPts
      .filter((p) => ids.has(p.id))
      .map((p) => slicePath(route.path, geo.cum, p.alongM - alertDistance(p, speedBucket), p.alongM))
      .filter((pts) => pts.length >= 2)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waveIds, speedBucket, route])

  /* ---------- 회전 안내 ---------- */
  const { next: rawGuide, after: rawAfter } = geo && prog ? nextGuides(geo.guides, myAlong) : { next: null, after: null }
  const guideDist = rawGuide ? rawGuide.alongM - myAlong : 0
  // 방면을 모르면 돌고 나서 가는 쪽 동 이름 ('신부동 방면')
  const regionOf = useGuideRegions([rawGuide, rawAfter], guideDist, route?.path, geo?.cum)
  const guide = withDirection(rawGuide, regionOf(rawGuide))
  const afterGuide = withDirection(rawAfter, regionOf(rawAfter))
  // 차로 안내 (lib/osmLanes, 오픈스트리트맵 차로 데이터 — 천안 시내는 앱에 넣어 둔 파일)
  //   회전 600m · 고속도로 1.2km 앞부터: 갈 차로 (화살표 데이터가 있으면 정확하게, 차로 수만 있으면 '맨 왼쪽 · 맨 오른쪽 차로' 추정)
  //   그 밖에는: 지금 달리는 도로의 이 방향 차로 수를 계속 보여 줘요
  const laneKey = guide && geo && route ? `${guide.alongM.toFixed(0)}:${guide.turn}:${route.path.length}` : ''
  const laneNear = !!guide && guideDist <= 1500
  const [osmLane, setOsmLane] = useState<{ key: string; hint: LaneHint | null } | null>(null)
  useEffect(() => {
    if (!laneKey || !laneNear || !guide || !geo || !route) return
    let live = true
    fetchOsmLanes(guide, route.path, geo.cum).then((hint) => live && setOsmLane({ key: laneKey, hint }))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laneKey, laneNear])
  // 차로 정보가 없는 곳은 차로 안내(카드 차로 줄 · 차로 음성)를 하지 않고 위 회전 안내만 해요
  // 그 교차로로 들어가는 길 위에 올라섰을 때만 (도로 이름이 바뀌거나 꺾이는 지점을 아직 안 지났으면 미리 띄우지 않아요 — onApproachRoad)
  const approach =
    !!guide &&
    !!geo &&
    !!route &&
    guideDist > 0 &&
    guideDist <= 1500 &&
    onApproachRoad(route.path, geo.cum, myAlong, guide.alongM, {
      currentHeading: shownHeading ?? null,
      roads: route.roads,
    })
  const laneRaw = guide && approach && osmLane?.key === laneKey ? osmLane.hint : null
  // 지금 달리는 도로의 차로 수 (약 10m · 10° 움직일 때마다, 근처 차로 타일을 새로 받았을 때 다시 찾아요)
  const lanesVer = useSyncExternalStore(subscribeLaneData, laneDataVersion)
  const laneRoadKey = shownPos && shownHeading !== null && shownHeading !== undefined ? `${shownPos[0].toFixed(4)},${shownPos[1].toFixed(4)},${Math.round(shownHeading / 10)}` : ''
  // 고가도로 · 지하차도 옆길(카카오 안내 16 · 17)로 들어선 뒤 다음 안내까지: 본선 옆 측도라서 공식 링크를 넓게 찾지 않아요
  //   (넓게 찾으면 옆 본선 차로 수를 집어요)
  const onSideRoad = !!geo && geo.guides.some((g, i) => (g.type === 16 || g.type === 17) && g.alongM <= myAlong && (geo.guides[i + 1]?.alongM ?? Infinity) > myAlong)
  const roadLanesNow = useMemo(
    () => (laneRoadKey && shownPos ? currentRoadLanes(shownPos, shownHeading ?? null, { wideOfficialM: onSideRoad ? 0 : 20 }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lanesVer, laneRoadKey, onSideRoad],
  )
  // 교차로 안 · 링크가 끊긴 곳에서 잠깐(30m) 데이터를 못 찾으면 바로 1차로로 바꾸지 않고 직전 차로를 이어서 보여 줘요
  //   (방향이 30° 넘게 바뀌면 — 돌았으면 — 바로 새 길로)
  const lastRoad = useRef<{ v: NonNullable<typeof roadLanesNow>; at: number; heading: number } | null>(null)
  let roadLanes = roadLanesNow
  if (roadLanesNow && !roadLanesNow.assumed) lastRoad.current = { v: roadLanesNow, at: myAlong, heading: shownHeading ?? 0 }
  else if (
    roadLanesNow &&
    lastRoad.current &&
    myAlong - lastRoad.current.at < 30 &&
    myAlong >= lastRoad.current.at - 5 &&
    angleDiff(shownHeading ?? 0, lastRoad.current.heading) < 30
  )
    roadLanes = lastRoad.current.v
  // 3D 진입로 그림: 고속도로 출구 · 입구 · 분기점(700m 앞) · 갈림길(350m 앞) — 경로선 · 차로 데이터로 그린 갈림 모양 (lib/junctionView)
  const jvKind = guide ? junctionKind(guide) : null
  const jvScene = useMemo(() => {
    if (!guide || !jvKind || !route || !geo) return null
    const roadName = roadNameAt(route.roads ?? [], geo.cum, Math.max(0, guide.alongM - 60))
    const lanesAt = (pos: LngLat, heading: number) => {
      const r = currentRoadLanes(pos, heading)
      return r && !r.assumed ? { count: r.count, arrows: r.arrows } : null
    }
    return junctionScene(guide, route.path, geo.cum, lanesAt, roadName)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guide?.alongM, guide?.type, guide?.direction, jvKind, route, geo, lanesVer])
  // 톨게이트 하이패스 차로 번호: 고속도로로 들어가는지(입구) 나오는지(출구) 앞뒤 도로 이름으로 정해요
  const tollGate = useMemo(() => {
    if (!guide || guide.turn !== 'toll' || !route || !geo) return null
    const roads = route.roads ?? []
    // 톨게이트 앞뒤 80m 만 보면 IC 램프 · 이름 없는 구간에 걸려 입구 · 출구를 못 정했어요 (북수원 등) → 앞 300m · 뒤 1km 까지 봐요
    //   요금소가 있는 건 한국도로공사 고속도로라서 도시고속 · 고속화도로(과천봉담 등)는 고속도로로 치지 않아요
    //   (북수원처럼 도시고속화도로에서 바로 영동고속도로로 들어가면 앞뒤가 다 '고속'이라 입구 · 출구를 못 정했어요)
    const tollRoad = (n: string) => /고속도로|고속국도/.test(n) && !/도시고속|고속화|순환/.test(n)
    const hwyAt = (m: number) => m >= 0 && m <= geo.total && tollRoad(roadNameAt(roads, geo.cum, m))
    const range = (from: number, to: number) => Array.from({ length: Math.floor((to - from) / 40) + 1 }, (_, i) => from + i * 40)
    const before = range(40, 300).some((d) => hwyAt(guide.alongM - d))
    const after = range(40, 1000).some((d) => hwyAt(guide.alongM + d))
    let way: '입구' | '출구' | null = !before && after ? '입구' : before && !after ? '출구' : null
    // 도로 이름으로 못 정하면 톨게이트 다음 안내로: 고속도로 JC · IC · 휴게소면 들어가는 길(입구), 시내 회전이면 나오는 길(출구)
    //   톨게이트 바로 뒤 램프에서 좌 · 우로 갈라지는 안내가 먼저 나올 수 있어서(북수원: 톨게이트 → 좌회전 680m → 신갈JC 11km)
    //   다음 안내 4개 안에 고속도로 JC · IC · 휴게소가 있으면 입구, 없으면 출구
    if (!way) {
      const nextGs = geo.guides.filter((g) => g.alongM > guide.alongM + 30 && g.turn !== 'toll').slice(0, 4)
      if (nextGs.some((g) => g.group === 'highway' || g.turn === 'rest')) way = '입구'
      else if (nextGs.length) way = '출구'
    }
    const later = geo.guides.filter((g) => g.alongM > guide.alongM).slice(0, 4)
    const hints = [guide.guidance ?? '', guide.direction ?? '', ...later.flatMap((g) => [g.name ?? '', g.direction ?? '', g.guidance ?? '']), dest.name ?? '']
    return { way, info: hipassLaneInfo(guide.name, way, hints) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guide?.x, guide?.y, guide?.turn, route, geo])
  const hipassInfo = tollGate?.info ?? null
  // 폐쇄식 톨게이트 입구는 통행권만 받고(하이패스는 그냥 지나가고) 돈은 나갈 때 내요 → 입구에선 통행료를 안 보여요
  //   (한국도로공사 차로 데이터에서 입구 · 출구로 나뉜 곳 = 폐쇄식, '부산' · '서울'처럼 방향으로 나뉜 곳 = 개방식이라 지날 때마다 내요)
  const tollAtEntry = !!guide && tollGate?.way === '입구' && isClosedToll(guide.name)
  const hipassLanes = hipassInfo?.lanes ?? null
  // 톨게이트 차로 그림: 전체 차로를 회색으로, 하이패스 차로만 초록 (한국도로공사 영업소 차로 데이터 — 1번이 왼쪽)
  //   음성은 톨게이트 안내 문장에서 이미 '하이패스 1, 2차로를 이용하세요'라고 읽어서 차로 음성은 따로 안 붙여요
  const tollLane: LaneHint | null = (() => {
    if (!hipassInfo || hipassInfo.total < 2 || hipassInfo.total > 12) return null
    const active = hipassInfo.lanes.filter((n) => n >= 1 && n <= hipassInfo.total).map((n) => n - 1)
    if (!active.length) return null
    const mid = active.reduce((a, b) => a + b, 0) / active.length
    return {
      side: mid < (hipassInfo.total - 1) / 2 ? 'left' : 'right',
      lanes: Array.from({ length: hipassInfo.total }, () => 'up' as const),
      active,
      text: `하이패스 ${active.map((i) => i + 1).join(', ')}차로`,
      voice: '',
      count: hipassInfo.total,
    }
  })()
  // 교차로 바로 앞에서 공식 도로 데이터를 못 찾아 차로 수를 1로 짐작했는데, 지금 달리는 같은 길(교차로로 이어지는 길)은
  //   차로 수를 알면 그 수로 다시 그려요 (예: 4차로 길에서 옆길로 빠질 때 1 · 2 · 3차로는 회색, 4차로만 초록)
  //   그래도 1차로뿐이면 고를 차로가 없어서 차로 안내를 하지 않아요 (칸 하나만 덩그러니 뜨던 것)
  // 지하차도 · 고가차로 진입(14 · 15)과 옆길(16 · 17): 진입로 그림과 같은 차로 수로 — 안쪽(왼쪽) 차로가 지하차도 · 고가, 바깥쪽(오른쪽)이 옆길
  const gradeLane: LaneHint | null = (() => {
    const g = jvScene?.grade
    if (!g || !jvScene) return null
    const { main, go } = jvScene.lanes
    if (main < 2) return null
    const idx = g.route ? Array.from({ length: go }, (_, i) => i) : Array.from({ length: go }, (_, i) => main - go + i)
    const what = g.into === 'under' ? '지하차도' : '고가차로'
    const nums = idx.map((i) => i + 1).join(', ')
    return {
      side: g.route ? 'left' : 'right',
      lanes: Array.from({ length: main }, (_, i) => (!g.route && idx.includes(i) ? 'bear-right' : 'up')),
      active: idx,
      text: `${nums}차로로`,
      voice: g.route ? `${what}는 ${nums}차로를 이용하세요.` : `${what} 옆길은 ${go === 1 ? '맨 오른쪽 차로' : `${nums}차로`}를 이용하세요.`,
      count: main,
    }
  })()
  // 고속도로 출구 · 입구 · 분기점 · 갈림길: 진입로 그림과 같은 차로 수로 (갈 차로가 2개면 2개 다 초록)
  //   출구 · 입구 · 분기점: 본선 차로 + 갈 차로(감속차로)를 갈 쪽 끝에 붙여서 — 500m 안에서만 (그 전엔 갈 쪽 끝 본선 차로)
  //   갈림길: 한 길이 둘로 나뉘어서 갈 쪽 차로들 — 갈 길 차로 수를 데이터에서 찾았을 때만 (짐작이면 끝 차로 하나)
  const sceneLane: LaneHint | null = (() => {
    if (!jvScene || jvScene.grade || !guide) return null
    const { main, go, goKnown } = jvScene.lanes
    const right = jvScene.side === 'right'
    const sideWord = right ? '오른쪽' : '왼쪽'
    const bear = right ? ('bear-right' as const) : ('bear-left' as const)
    if (jvScene.kind === 'fork') {
      if (!goKnown || main < 2 || go >= main) return null
      const idx = Array.from({ length: go }, (_, i) => (right ? main - go + i : i))
      return {
        side: right ? 'right' : 'left',
        lanes: Array.from({ length: main }, (_, i) => (idx.includes(i) ? bear : 'up')),
        active: idx,
        text: `${idx.map((i) => i + 1).join(', ')}차로로`,
        voice: go === 1 ? `맨 ${sideWord} 차로로 이동하세요.` : `${sideWord} ${go}개 차로로 이동하세요.`,
        count: main,
      }
    }
    if (guideDist > 500 || main + go > 10) return null
    const total = main + go
    const idx = Array.from({ length: go }, (_, i) => (right ? main + i : i))
    return {
      side: right ? 'right' : 'left',
      lanes: Array.from({ length: total }, (_, i) => (idx.includes(i) ? bear : 'up')),
      active: idx,
      text: `${idx.map((i) => i + 1).join(', ')}차로로`,
      voice: '',
      count: total,
    }
  })()
  const laneFor = (() => {
    if (gradeLane) return gradeLane
    // 화살표 데이터(정확)가 없을 때만 진입로 그림 차로로
    if (sceneLane && (!laneRaw || laneRaw.estimated)) return sceneLane
    if (guide?.turn === 'toll') return approach ? tollLane : null
    if (!laneRaw || !guide) return laneRaw
    let h = laneRaw
    // 교차로 추정 상태인데 현재 접근 도로에 실제 OSM 노면 화살표(직진+좌회전 등)가 있으면 그 화살표를 우선 써요
    if (h.estimated && roadLanes?.arrows?.length) {
      const fromRoad = laneHintFromArrows(roadLanes.arrows, guide.turn)
      if (fromRoad) h = fromRoad
    }
    // 교차로 바로 앞에서 차로 수를 못 찾아 1차로로 짐작했을 때만 현재 같은 도로 차로 수로 보완해요
    if (h.estimated && h.lanes.length < 2 && roadLanes && !roadLanes.assumed && roadLanes.count >= 2) {
      h = estimatedLaneHint(roadLanes.count, guide.turn, { sharedThrough: h.sharedThrough }) ?? h
    }
    return h.lanes.length >= 2 ? h : null
  })()
  const showLaneM = guide ? laneShowM(guide, live.speedKmh) : 0
  const lane = guide && approach && guideDist > 0 && guideDist <= showLaneM ? laneFor : null
  // 차로 표시 — 티맵 · 카카오내비처럼 끊기지 않고 늘 (차로 데이터가 있는 길이면)
  //   1) 회전 · 분기 안내 앞(시내 300~500m · 고속도로 1~1.2km, 접근 도로 진입 후): 갈 차로를 초록색으로
  //      한 번 띄운 회전 차로는 그 지점을 20m 지날 때까지 붙잡아 둬요 — 교차로 바로 앞에서 지금 길이 회전 전용 차로(1차로)로
  //      바뀌어 차로 그림이 사라지거나, 안내가 3m 앞에서 다음 것으로 넘어가 꺾는 중에 사라지던 것
  //   2) 그 밖에는 지금 달리는 길의 차로: 노면 화살표 데이터가 있으면 직진할 수 있는 차로를, 차로 수만 알면 모든 차로를 초록으로
  //      교차로 안 · 링크가 짧게 끊긴 곳(40m 안)은 직전 차로를 이어서 보여 주고, 차로 수가 바뀌면 15m 이어질 때 바꿔요 (깜빡이지 않게)
  //   회전 안내 앞인데 그 회전 차로를 모르면 직진 차로를 잘못 켜지 않도록 보여 주지 않아요
  const fillLanes = (ls: readonly LaneArrow[]) => ls.map((l) => (l === 'none' ? 'up' : l))
  const turnHeld = useRef<{ path: LngLat[] | null; key: string; atM: number; hint: LaneHint; hipass: boolean } | null>(null)
  if (lane && guide) turnHeld.current = { path: route?.path ?? null, key: laneKey, atM: guide.alongM, hint: lane, hipass: guide.turn === 'toll' && lane === tollLane }
  if (turnHeld.current && (turnHeld.current.path !== (route?.path ?? null) || myAlong > turnHeld.current.atM + 20 || turnHeld.current.atM - myAlong > 1500))
    turnHeld.current = null
  // 같은 안내인데 잠깐 못 찾았거나(회전 전용 차로 · 속도가 줄어 보여 줄 거리가 짧아짐) · 안내가 다음 것으로 넘어갔는데 아직 그 지점을 안 지났으면 붙잡은 그림
  const heldTurn = !lane && turnHeld.current && (turnHeld.current.key === laneKey || myAlong >= turnHeld.current.atM - 10) ? turnHeld.current : null
  const turnLanes = lane
    ? { lanes: fillLanes(lane.lanes), active: lane.active, text: lane.text, hipass: guide?.turn === 'toll' && lane === tollLane }
    : heldTurn
      ? { lanes: fillLanes(heldTurn.hint.lanes), active: heldTurn.hint.active, text: heldTurn.hint.text, hipass: heldTurn.hipass }
      : null
  const turnAhead = !!guide && (guide.group === 'turn' || guide.group === 'highway') && guide.turn !== 'straight' && guideDist > 0 && guideDist <= showLaneM && approach
  // 지금 길 차로 (2차로 넘는 것만 — 1차로는 고를 차로가 없어요)
  const roadGood = roadLanes && !roadLanes.assumed && Math.max(roadLanes.count, roadLanes.arrows?.length ?? 0) >= 2 && Math.max(roadLanes.count, roadLanes.arrows?.length ?? 0) <= 10 ? roadLanes : null
  const roadShown = useRef<{ v: NonNullable<typeof roadLanes>; atM: number; heading: number } | null>(null)
  const roadPending = useRef<{ v: NonNullable<typeof roadLanes>; atM: number } | null>(null)
  const sameRoadLanes = (x: NonNullable<typeof roadLanes>, y: NonNullable<typeof roadLanes>) => x.count === y.count && (x.arrows ?? []).join() === (y.arrows ?? []).join()
  {
    const held = roadShown.current
    const turned = held && angleDiff(shownHeading ?? 0, held.heading) >= 30
    const away = held && (myAlong - held.atM > 40 || myAlong < held.atM - 30)
    if (roadGood) {
      if (!held || turned || away || sameRoadLanes(held.v, roadGood)) {
        roadShown.current = { v: roadGood, atM: myAlong, heading: shownHeading ?? 0 }
        roadPending.current = null
      } else if (!roadPending.current || !sameRoadLanes(roadPending.current.v, roadGood)) {
        roadPending.current = { v: roadGood, atM: myAlong }
      } else if (myAlong - roadPending.current.atM >= 15) {
        roadShown.current = { v: roadGood, atM: myAlong, heading: shownHeading ?? 0 }
        roadPending.current = null
      }
    } else if (held && (turned || away)) {
      roadShown.current = null
      roadPending.current = null
    }
  }
  // 회전 · 출구 안내 앞인데 그 차로 데이터가 없을 때도 끊지 않아요 (고속도로 출구 · 입구 · 분기점 1.2km 앞, 로터리, 하이패스 정보 없는 톨게이트 …)
  //   출구 · 입구 · 분기점 · 갈림길: 빠지는 쪽 끝 차로를 초록으로 (안내 종류에 방향이 없으면 경로선이 꺾이는 쪽, 그것도 모르면 추천 없이)
  //   그 밖에는 지금 길 차로를 회색으로만 (직진 차로를 잘못 켜지 않게)
  const branchSide = (() => {
    if (!guide || !route || !geo || !turnAhead) return null
    const gl = guide.glyph
    const typed = gl.k === 'branch' || gl.k === 'keep' || gl.k === 'side' ? gl.side : guide.turn === 'bear-left' ? 'left' : guide.turn === 'bear-right' ? 'right' : null
    if (typed && ![7, 10, 42, 45].includes(guide.type)) return typed
    if (!typed) return null
    const total = geo.total
    const at = (m: number) => pointAlong(route.path, geo.cum, Math.max(0, Math.min(total, m))).point
    const turn = ((bearingDeg(at(guide.alongM + 20), at(guide.alongM + 150)) - bearingDeg(at(guide.alongM - 80), at(guide.alongM - 10)) + 540) % 360) - 180
    return Math.abs(turn) >= 8 ? (turn > 0 ? 'right' : 'left') : null
  })()
  const unknownTurnLanes = (() => {
    const r = roadShown.current?.v
    if (turnLanes || !turnAhead || !r) return null
    const n = r.arrows && r.arrows.length >= 2 ? r.arrows.length : r.count
    if (branchSide) {
      const h = estimatedLaneHint(n, branchSide === 'right' ? 'bear-right' : 'bear-left')
      if (h) return { lanes: fillLanes(h.lanes), active: h.active, text: null }
    }
    return { lanes: r.arrows && r.arrows.length >= 2 ? fillLanes(r.arrows) : Array.from({ length: n }, () => 'up' as const), active: [] as number[], text: null }
  })()
  const cruiseLanes = (() => {
    const r = roadShown.current?.v
    if (turnLanes || turnAhead || !r) return null
    if (r.arrows && r.arrows.length >= 2) {
      const ls = fillLanes(r.arrows)
      const straight = ls.flatMap((l, i) => (l === 'up' || l === 'up-left' || l === 'up-right' ? [i] : []))
      return { lanes: ls, active: straight.length ? straight : ls.map((_, i) => i), text: null }
    }
    return { lanes: Array.from({ length: r.count }, () => 'up' as const), active: Array.from({ length: r.count }, (_, i) => i), text: null }
  })()
  const cardLanes = turnLanes ?? unknownTurnLanes ?? cruiseLanes
  // 고속도로 출구 · 분기점 노면 색깔 유도선 (2km 앞부터, 한국도로공사 데이터에 있을 때만)
  const guideLine = guide && guideDist <= 2000 ? guideLineFor(guide) : null
  const jvShowM = jvKind ? junctionShowM(jvKind) : 0
  const junction = jvScene && guideDist <= jvShowM && guideDist > -15 && approach ? jvScene : null
  // 차로 그림은 길안내 카드 아래 차로 띠 하나만 (지도 위 교차로 옆 차로 그림은 겹쳐서 뺐어요)
  // 바로 뒤에 이어지는 안내 (200m 안) — '이어서 100미터 앞 좌회전입니다.'
  const chained =
    guide && afterGuide && afterGuide.type !== 0 && afterGuide.alongM - guide.alongM <= CHAIN_M
      ? { guide: afterGuide, gapM: afterGuide.alongM - guide.alongM }
      : null
  // 목적지가 길 왼쪽 · 오른쪽 (도착 직전 안내)
  const destSide = useMemo(() => (route ? destinationSide(route.path, dest.lngLat) : null), [route, dest.lngLat])

  /* ---------- 지도 화면: 경로 전체 → 주행 화면(따라가기) ---------- */
  const [camera, setCamera] = useState<'overview' | 'follow' | 'free' | 'free-overview'>('overview')
  // 손으로 지도를 움직이면 자동 이동을 멈춰요. 경로 전체 보기였으면 그 화면 그대로 둘러봐요
  //   손을 뗀 뒤 RETURN_MS 동안 더 만지지 않으면 내 위치(따라가기)로 돌아와요. 손가락을 대고 있는 동안은 기다려요
  const returnTimer = useRef<number | undefined>(undefined)
  const pointers = useRef(new Set<number>())
  const armReturn = () => {
    window.clearTimeout(returnTimer.current)
    if (pointers.current.size > 0) return
    returnTimer.current = window.setTimeout(() => {
      setCamera((c) => (c === 'free' || c === 'free-overview' ? 'follow' : c))
    }, RETURN_MS)
  }
  useEffect(() => () => window.clearTimeout(returnTimer.current), [])
  const lookAround = () => {
    setCamera((c) => (c === 'overview' || c === 'free-overview' ? 'free-overview' : 'free'))
    armReturn()
  }
  // 주행 중 지도를 만지기 시작하면(끌기 · 두 손가락 · 휠) 그 순간 바로 '둘러보기'로 바꿔요.
  //   따라가는 동안 내 차는 화면 한 자리에 고정된 그림이라, 바꾸기 전에 지도가 먼저 움직이면 내 차가 화면을 따라 길에서 벗어나 보였어요.
  //   둘러보기에서는 내 차가 지도 위 실제 자리(길안내 선 위)에 붙어 있어요
  const downAt = useRef(new Map<number, { x: number; y: number }>())
  const touchDown = (e: React.PointerEvent) => {
    pointers.current.add(e.pointerId)
    downAt.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    window.clearTimeout(returnTimer.current)
    if (pointers.current.size >= 2 && cameraRef.current === 'follow') lookAround()
  }
  const touchMove = (e: React.PointerEvent) => {
    const d = downAt.current.get(e.pointerId)
    if (!d || cameraRef.current !== 'follow') return
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) lookAround()
  }
  const touchUp = useRef((e: PointerEvent) => {
    downAt.current.delete(e.pointerId)
    if (!pointers.current.delete(e.pointerId)) return
    if (pointers.current.size === 0 && (cameraRef.current === 'free' || cameraRef.current === 'free-overview')) armReturnRef.current()
  })
  const armReturnRef = useRef(armReturn)
  armReturnRef.current = armReturn
  // 손을 지도 밖에서 떼도 알 수 있게 창 전체에서 들어요
  useEffect(() => {
    const up = (e: PointerEvent) => touchUp.current(e)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [])
  const overview = camera === 'overview' || camera === 'free-overview'
  const cameraRef = useRef(camera)
  cameraRef.current = camera
  const hasRoute = !!route
  useEffect(() => {
    if (camera !== 'overview' || !hasRoute) return
    const t = setTimeout(() => setCamera('follow'), OVERVIEW_MS)
    return () => clearTimeout(t)
  }, [camera, hasRoute])

  /* ---------- 지도 강조 (알림이 뜰 때 천천히 두 번 깜빡) ---------- */
  const [pulse, setPulse] = useState<Emphasis>('none')
  const [pulseKey, setPulseKey] = useState(0)
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const firePulse = (kind: Exclude<Emphasis, 'none'>) => {
    setPulse(kind)
    setPulseKey((k) => k + 1) // 같은 색이 이어져도 매번 처음부터 다시 퍼지게
    if (pulseTimer.current) clearTimeout(pulseTimer.current)
    pulseTimer.current = setTimeout(() => setPulse('none'), 2600)
  }
  useEffect(() => () => {
    if (pulseTimer.current) clearTimeout(pulseTimer.current)
  }, [])

  // 첫 경로를 받으면 "안내를 시작합니다" (재탐색 · 경로 변경 때는 다시 말하지 않아요). 이어서 아래 직진 음성이 첫 안내 지점까지 거리를 한 번 알려요
  //   ⚠ 음성은 이 화면의 효과(useEffect)가 적힌 순서대로 차례에 들어가요. 회전 · 단속카메라 · 코칭 안내보다 먼저 나오도록 이 자리에 둬요
  const startSaid = useRef(false)
  useEffect(() => {
    if (!route || !geo || !prog || startSaid.current) return
    startSaid.current = true
    if (voice.guideOn) speak('안내를 시작합니다', voice.guideVol)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, !!geo, !!prog])

  // 단속카메라 위치는 길안내 음성으로 먼저 알려요 (코칭 음성보다 위에 있어야 같은 순간에 먼저 읽어요)
  useCameraVoice(upcoming, live.speedKmh, voice.guideOn, voice.guideVol)

  // 새 코칭 알림이 뜨는 순간: 강조 + 음성(또는 '띵')
  const alertId = coachAlert?.id ?? null
  // 같은 지점은 1분 안에 다시 울리지 않아요 (알림이 잠깐 꺼졌다 켜져도 반복하지 않게)
  const announced = useRef(new Map<string, number>())
  const lastDingAt = useRef(0)
  useEffect(() => {
    if (!coachAlert) return
    const now = Date.now()
    if (now - (announced.current.get(coachAlert.id) ?? -Infinity) < 60_000) return
    announced.current.set(coachAlert.id, now)
    const playDing = () => {
      if (!voice.coachOn || now - lastDingAt.current < DING_GAP_MS) return
      lastDingAt.current = now
      ding(voice.coachVol)
    }
    if (coachAlert.style === 'chip') {
      playDing()
      return
    }
    const pointType = active?.point.type
    // 단속카메라는 제한속도를 넘을 때만 빨갛게 깜빡여요 (아래 overspeed). 나머지 코칭은 초록으로 한 번
    if (pointType !== 'CAMERA') firePulse('coach')
    // 코칭은 말로 읽지 않고 '띵' 소리 하나만 (화면 깜빡임은 위처럼 그대로)
    //   신호등 · 정속 주행 · 졸음쉼터처럼 덜 중요한 코칭은 카드만 띄우고 소리는 빼요
    // 단, 직진으로 지나는 신호 교차로는 시속 50km 이상일 때 짧게 말로 알려요 (설정 '신호 교차로 음성'으로 끌 수 있어요)
    //   그 교차로에서 돌면(50m 안에 회전 안내) 길안내가 이미 말하니까 빼요
    if (pointType === 'SIGNAL') {
      const sigAlong = myAlong + (active?.distM ?? 0)
      const turnsHere = !!geo && geo.guides.some((g) => g.turn !== 'straight' && g.turn !== 'rest' && Math.abs(g.alongM - sigAlong) < SIGNAL_TURN_NEAR_M)
      if (voice.coachOn && appSettings.get().signalVoice !== false && live.speedKmh >= SIGNAL_VOICE_MIN_KMH && !turnsHere) {
        speak('앞 신호 교차로', voice.coachVol)
      }
      return
    }
    if (pointType && SILENT_COACH_TYPES.has(pointType)) return
    playDing()
    // 알림이 새로 뜰 때만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertId])

  // 길안내 음성 (티맵 · 카카오내비 기준 — 단계는 lib/guidance voiceStages · voiceTrigger)
  //   고속도로 출입구 · JC · 톨게이트 · 휴게소: 2km · 1km · 잠시 후
  //   그 밖의 안내: 미리 한 번(시속 50km 미만 300m · 50~80km 500m · 80km 이상 1km) + 잠시 후
  //   앞 안내에서 '이어서 …'로 이미 말한 안내는 미리 안내를 건너뛰고 '잠시 후'만
  //   - '300미터 앞'은 정말 300m 앞에서 들리게, 소리가 나오기까지 달릴 거리만큼 미리 읽어요
  //   - '잠시 후'는 거리 대신 시간으로 (지금 속도로 약 7초 전)
  //   - 길안내는 코칭 음성 뒤에서 기다리지 않고 먼저 읽어요. 기다리는 사이 이미 지나갔으면 건너뛰어요
  //   - 안내 문장은 그 안내가 다음 차례가 되자마자 미리 받아 둬요 (서버 음성을 기다리느라 늦지 않게)
  //   예) "300미터 앞, 천안대로 방면 우회전입니다. 이어서 100미터 앞 좌회전입니다. 오른쪽 차로로 이동하세요."
  //       "1킬로미터 앞, 천안 톨게이트입니다. 하이패스 차로를 이용하세요."   "잠시 후 목적지 부근입니다."
  const spoken = useRef(new Set<string>())
  const guideKey = guide ? `${guide.x},${guide.y}` : ''
  const guideNow = useRef({ key: '', distM: Infinity, speedKmh: 0 })
  guideNow.current = { key: guideKey, distM: guideDist, speedKmh: live.speedKmh }
  // 이 안내 바로 뒤(300m 안)가 목적지면 — 휴게소 · 주차장 들어가는 '오른쪽 방향' 등 — 카드 이름은 목적지로 ('13km 망향휴게소')
  const arriveRightAfter = !!guide && !!afterGuide && afterGuide.turn === 'arrive' && afterGuide.alongM - guide.alongM <= 300

  const voiceOpts = guide ? { hipass: vehicle?.hipass, hipassLanes, lane: laneFor, then: chained, destSide, guideLine: guideLine?.name ?? null, arriveName: arriveRightAfter ? dest.name : null } : null
  useEffect(() => {
    if (!guide || !voiceOpts || guide.type === 0 || !voice.guideOn) return
    for (const st of new Set([...voiceStages(guide, live.speedKmh), 'near' as const])) prefetchSpeech(guideVoice(guide, stageSayM(st), voiceOpts))
    // 다음 안내가 바뀌거나 '이어서' 안내가 붙을 때만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guideKey, chained?.guide.x, guide?.direction, voice.guideOn])
  useEffect(() => {
    // 재탐색 중에는 벗어난 옛 경로의 안내를 읽지 않아요
    if (!guide || !voiceOpts || !prog || guide.type === 0 || routeLoading) return // 그냥 직진은 읽지 않아요
    const hit = voiceTrigger(guide, guideDist, live.speedKmh)
    if (!hit) return
    const key = `${guideKey}:${hit.stage}`
    if (spoken.current.has(key)) return
    spoken.current.add(key)
    // 바로 앞 안내에서 '이어서 100미터 앞 좌회전입니다'로 이미 말했으면 미리 안내는 건너뛰어요
    if (hit.stage !== 'near' && spoken.current.has(`${guideKey}:mentioned`)) return
    // 시내 안내는 미리 안내를 한 번만: 속도가 바뀌어 500m · 300m 단계가 둘 다 걸려도 두 번 읽지 않아요 (고속도로는 2km · 1km 두 번)
    const isHighway = guide.group === 'highway' || guide.group === 'facility'
    if (hit.stage !== 'near' && !isHighway) {
      if (spoken.current.has(`${guideKey}:advance`)) return
      spoken.current.add(`${guideKey}:advance`)
    }
    if (chained) spoken.current.add(`${chained.guide.x},${chained.guide.y}:mentioned`)
    if (hit.stage === 'near' && guide.turn !== 'arrive') firePulse('guide')
    if (!voice.guideOn) return
    const myKey = guideKey
    const near = hit.stage === 'near'
    speak(guideVoice(guide, hit.sayM, voiceOpts), voice.guideVol, false, {
      front: true,
      // 차례가 왔을 때 아직 이 안내가 다음 안내이고, 미리 안내라면 '잠시 후' 거리까지 오지 않았을 때만 읽어요
      valid: () => {
        const now = guideNow.current
        if (now.key !== myKey) return false
        return near ? now.distM > 5 : now.distM > nearM(now.speedKmh)
      },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guide, Math.round(guideDist / 10)])

  // 긴 직진: 안내 지점을 지났는데 다음 안내가 1.5km 넘게 멀면 "망향휴게소 방면 3.2킬로미터 직진입니다."
  //   주행 시작할 때(첫 번째)는 '안내를 시작합니다' 뒤에 "15킬로미터 앞 망향휴게소 방면 직진입니다."
  const passedKey = rawGuide ? `${rawGuide.x},${rawGuide.y}` : ''
  const firstStraight = useRef(true)
  useEffect(() => {
    if (!passedKey || !route || !geo || !prog || routeLoading || !voice.guideOn) return
    const ahead = geo.guides.find((g) => g.alongM > myAlong + 3 && (g.type !== 0 || g.turn === 'rest'))
    const distM = (ahead?.alongM ?? geo.total) - myAlong
    const first = firstStraight.current
    firstStraight.current = false
    if (distM < STRAIGHT_VOICE_M) return
    const key = `straight:${passedKey}`
    if (spoken.current.has(key)) return
    spoken.current.add(key)
    const road = roadNameAt(route.roads ?? [], geo.cum, myAlong)
    speak(first ? startStraightVoice(distM, road, straightTarget(ahead)) : straightVoice(distM, road, straightTarget(ahead)), voice.guideVol)
    // 다음 안내 지점이 바뀔 때(= 안내 지점을 지났을 때)만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passedKey, !!prog, routeLoading])

  /* ---------- 경로 이탈 → 재탐색 (실제 주행) ----------
     GPS 위치를 받을 때마다 경로선과 비교해요. 이런 위치가 OFF_FIXES 번 연달아 오면 지금 자리 · 달리는 방향으로 다시 찾아요
       - 경로선에서 OFF_ROUTE_M(GPS가 부정확하면 그만큼 더 넉넉히) 넘게 떨어졌을 때
       - 조금(OFF_HEADING_M)만 떨어졌어도 경로와 전혀 다른 방향으로 달리고 있을 때 (갈림길에서 다른 쪽으로 빠진 경우 — 빨리 알아채요)
     (예전엔 50m · 3번이었고, 방향 없이 찾아서 '왔던 길로 되돌아가라'는 경로가 나오기도 했어요) */
  const offCount = useRef(0)
  const lastReroute = useRef(0)
  const rerouting = useRef(false)
  useEffect(() => {
    if (sim || !live.pos || !route || !geo || !prog || routeLoading || finished.current) return
    if (geo.total - prog.alongM < ARRIVE_M * 3) return // 목적지 바로 앞에서는 찾지 않아요
    const acc = live.accuracyM ?? 10
    const limit = Math.max(OFF_ROUTE_M, Math.min(OFF_ROUTE_MAX_M, acc * 1.5))
    const i = Math.min(prog.index, route.path.length - 2)
    const routeDir = bearingDeg(route.path[i], route.path[i + 1])
    const wrongWay =
      live.speedKmh >= 15 && live.heading !== null && prog.offsetM > OFF_HEADING_M && angleDiff(live.heading, routeDir) > OFF_HEADING_DEG
    offCount.current = prog.offsetM > limit || wrongWay ? offCount.current + 1 : 0
    if (offCount.current < OFF_FIXES || Date.now() - lastReroute.current < REROUTE_GAP_MS) return
    offCount.current = 0
    lastReroute.current = Date.now()
    rerouting.current = true
    if (voice.guideOn) speak('경로를 벗어나 새 경로를 찾습니다', voice.guideVol)
    reroute(live.pos, live.speedKmh >= 5 ? live.heading : null)
    // GPS 위치를 새로 받을 때마다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.pos])
  // 새 경로가 오면: 다음 재탐색은 잠깐 쉬고(새 경로에 올라탈 시간), 새 경로의 회전 안내를 처음부터 다시 읽어요
  useEffect(() => {
    if (!rerouting.current || routeLoading) return
    rerouting.current = false
    lastReroute.current = Date.now()
    offCount.current = 0
    spoken.current.clear()
  }, [route, routeLoading])

  /* ---------- 주행 중 더 빠른 길 (티맵처럼, lib/fasterRoute) ----------
     경로를 받은 뒤 5분마다 지금 자리 · 달리는 방향에서 다시 찾아 봐요. 지금 길과 다른 길이고 3분(또는 남은 시간의 10%) 넘게 빠르면 바꾸고 알려요.
     경유지가 있는 경로는 지난 경유지까지 다시 들르게 될 수 있어서 안 해요. 남은 시간이 10분 안이면 안 해요 */
  const lastFasterCheck = useRef(Date.now())
  useEffect(() => {
    lastFasterCheck.current = Date.now()
  }, [route?.path])
  useEffect(() => {
    if (!route || !geo || !live.pos || !onRoute || dr || routeLoading || rerouting.current || finished.current) return
    if (optsRef.current.waypoints?.length) return
    if (Date.now() - lastFasterCheck.current < FASTER_CHECK_MS || remainingS < FASTER_MIN_REMAIN_S) return
    lastFasterCheck.current = Date.now()
    const from = live.pos
    const heading = live.speedKmh >= 5 ? live.heading : null
    const current = { path: route.path, cum: geo.cum, fromAlongM: myAlong, remainingS }
    const base = route
    fetchRoute(from, dest.lngLat, { ...query, heading: heading ?? undefined })
      .then((cand) => {
        if (finished.current) return
        const saved = fasterBy(current, cand)
        if (!saved) return
        // 그사이 다른 경로로 바뀌었으면(재탐색 · 경로 변경) 그대로 둬요
        setRoute((now) => {
          if (now !== base) return now
          rerouting.current = true // 새 경로의 회전 안내를 처음부터 다시 읽게 (재탐색과 같게)
          return cand
        })
        const min = Math.max(1, Math.round(saved / 60))
        showToast(`더 빠른 길로 바꿨어요 · 약 ${min}분 단축`)
        if (voice.guideOn) speak(`더 빠른 길을 찾아 경로를 바꿨습니다. 약 ${min}분 빨라집니다.`, voice.guideVol)
      })
      .catch(() => {}) // 다음 차례에 다시
    // GPS 위치를 새로 받을 때마다 볼지 정해요
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.pos])

  /* ---------- 실시간 정체 구간(경로선 색 · 남은 시간) 90초마다 자동 갱신 ---------- */
  const lastTrafficAt = useRef(Date.now())
  const trafficBusy = useRef(false)
  useEffect(() => {
    lastTrafficAt.current = Date.now()
  }, [route?.path])
  useEffect(() => {
    if (sim || !route || !geo || !live.pos || !onRoute || dr || routeLoading || rerouting.current || finished.current) return
    if (lineLeftM < 200 || trafficBusy.current) return
    if (Date.now() - lastTrafficAt.current < TRAFFIC_REFRESH_MS) return
    lastTrafficAt.current = Date.now()
    trafficBusy.current = true
    const from = live.pos
    const heading = live.speedKmh >= 5 ? live.heading : null
    const basePath = route.path
    const baseCum = geo.cum
    const baseAlong = myAlong
    const ratio = leftRatio
    fetchRoute(from, dest.lngLat, { ...query, heading: heading ?? undefined, trafficOnly: true })
      .then((fresh) => {
        if (finished.current || !fresh.path?.length || !fresh.roads?.length) return
        const freshCum = cumulative(fresh.path)
        setRoute((prev) => {
          if (!prev || prev.path !== basePath) return prev
          let changed = false
          const nextRoads = (prev.roads ?? []).map((r) => {
            if ((baseCum[r.to] ?? 0) < baseAlong - 30) return r
            const midIdx = Math.min(prev.path.length - 1, Math.floor((r.from + r.to) / 2))
            const mid = prev.path[midIdx]
            if (!mid) return r
            const p = projectOnPath(fresh.path, freshCum, mid)
            if (!p || p.offsetM > 35) return r
            const hit = fresh.roads.find((fr) => p.index >= fr.from && p.index <= fr.to)
            if (!hit || hit.trafficState === undefined) return r
            if (hit.trafficState !== r.trafficState || hit.trafficSpeed !== r.trafficSpeed) {
              changed = true
              return { ...r, trafficState: hit.trafficState, trafficSpeed: hit.trafficSpeed }
            }
            return r
          })
          const nextDuration = ratio > 0.05 && fresh.duration > 0 ? Math.round(fresh.duration / ratio) : prev.duration
          if (!changed && Math.abs(nextDuration - prev.duration) < 30) return prev
          return { ...prev, roads: nextRoads, duration: nextDuration }
        })
      })
      .catch(() => {})
      .finally(() => {
        trafficBusy.current = false
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.pos, drTick])

  /* ---------- 주행 기록 · 도착 ---------- */
  const startedAt = useRef(Date.now())
  const { traveled, maxKmh, hardAccel } = useTripMeter(live)
  // '주행 종료'를 안 누르고 끝내도(앱 닫기 · 뒤로 가기 · 화면 꺼짐) 여기까지의 기록이 남아요 (lib/activeTrip.ts)
  const snapshotTrip = (endedAt = Date.now()): NewTrip => ({
    startedAt: startedAt.current,
    endedAt,
    vehicleId: vehicle?.id,
    destLabel: dest.name,
    distanceM: Math.round(traveled.current),
    durationS: Math.round((endedAt - startedAt.current) / 1000),
    maxKmh: maxKmh.current,
    hardAccel: hardAccel.current,
    sharpTurn: motion.tracker.sharpTurns,
    coachingEvents: coachingLog.current,
  })
  const recorder = useTripRecorder(!sim, () => snapshotTrip())

  const finished = useRef(false)
  const finish = (arrived: boolean) => {
    if (finished.current) return
    finished.current = true
    if (!arrived) stopSpeaking()
    const endedAt = Date.now()
    const summary = {
      destName: dest.name,
      distanceM: Math.round(traveled.current),
      durationS: Math.round((endedAt - startedAt.current) / 1000),
      arrivedAt: endedAt,
      arrived,
      endPos: live.pos ?? undefined,
    }
    // 거의 안 움직였으면 기록·에코 점수를 남기지 않아요 (절감 금액은 0원)
    const tooShort = summary.distanceM < MIN_TRIP_M
    // 도착 화면 절감 금액: 너무 짧으면 0원 · 모의 주행이면 '모의 주행' · 실제 주행이면 서버 계산을 기다려요('계산 중')
    updateDriveSession({ summary: tooShort ? { ...summary, savedWon: 0, savedL: 0 } : sim ? { ...summary, saveState: 'sim' } : summary })
    // 주행 기록 저장 → 서버가 절감 연료·금액을 계산 → 도착 화면 · 나의 정보에 바로 반영
    // 모의 주행(?sim=1)은 확인용이라 기록·점수에 넣지 않아요
    if (!sim && !tooShort) recorder.finalSave(snapshotTrip(endedAt)).then((trip) => {
      // 저장에 실패하면 '계산 중'에 머물지 않게 알려요 (리포트 · 누적에도 안 들어가요)
      updateDriveSession({ summary: trip ? { ...summary, savedWon: trip.savedWon, savedL: trip.savedL } : { ...summary, saveState: 'failed' } })
    })
    navigate(arrived ? '/drive/arrive' : '/report', { replace: true })
  }
  // 주행 종료: 5초 세고 끝나요 (그 사이 취소할 수 있어요). 기록은 finish 가 저장해요
  const [endIn, setEndIn] = useState<number | null>(null)
  useEffect(() => {
    if (endIn === null) return
    if (endIn <= 0) return finish(false)
    const t = setTimeout(() => setEndIn((n) => (n === null ? null : n - 1)), 1000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endIn])

  useEffect(() => {
    if (!geo || !prog || lineLeftM > ARRIVE_M) return
    finish(true)
    if (voice.guideOn) speak('안내를 종료합니다', voice.guideVol, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineLeftM <= ARRIVE_M && !!prog])

  /* ---------- 버튼 ---------- */
  const [toast, setToast] = useState<string | null>(null)
  const showToast = (text: string) => {
    setToast(text)
    setTimeout(() => setToast((t) => (t === text ? null : t)), 2200)
  }

  // ↻ 새로고침: 누르는 즉시 지금 위치(GPS는 계속 받고 있어요)로 화면을 맞추고, 지금 위치 · 달리는 방향에서 경로를 다시 찾아요
  //   (예전엔 GPS를 새로 한 번 더 받을 때까지(최대 10초) 기다렸다가 경로를 벗어났을 때만 다시 찾아서, 아이콘이 계속 돌고 늦게 바뀌었어요)
  //   GPS 새로 받기는 뒤에서 따로 해요 — 기다리지 않아요
  const handleRefresh = () => {
    setCamera('follow')
    const here = live.pos
    void live.refresh() // 뒤에서 GPS를 새로 받아 위치를 한 번 더 다듬어요
    if (!here) {
      // 아직 위치가 없으면 위치가 오는 대로 길찾기가 시작돼요 (길찾기가 실패했던 거면 다시)
      if (routeError) setReq((r) => ({ ...r, nonce: r.nonce + 1 }))
      return showToast('현재 위치를 찾는 중이에요')
    }
    if (sim) return showToast('현재 위치로 화면을 맞췄어요')
    lastReroute.current = Date.now()
    rerouting.current = true // 새 경로가 오면 회전 안내를 처음부터 다시 읽어요
    offCount.current = 0
    reroute(here, live.speedKmh >= 5 ? live.heading : null)
    showToast('현재 위치에서 경로를 다시 찾아요')
  }
  const handleLocate = () => setCamera('follow')

  /* ---------- 목적지 바꾸기 (🔍) · 모의 주행 출발지 ---------- */
  const [picker, setPicker] = useState<null | 'dest' | 'origin'>(null)
  const handlePickPlace = (place: Place) => {
    const at: LngLat = [place.x, place.y]
    if (picker === 'origin') {
      // 모의 출발지: 새 출발지에서 처음부터 다시 달려요
      simOrigin.set({ name: place.name, lngLat: at })
      setSimRestart((n) => n + 1)
      setReq((r) => ({ origin: at, nonce: r.nonce + 1 }))
      setStart({ at: null, skip: route }) // 새 출발지에서 온 경로의 시작점으로 출발 아이콘을 다시 잡아요
      showToast(`출발지를 ${place.name}(으)로 바꿨어요`)
    } else {
      // 목적지: 지금 자리에서 새 목적지로 경로를 다시 찾아요 (주행 기록은 이어서)
      updateDriveSession({ destination: { name: place.name, area: shortAddress(place.address), lngLat: at } })
      setReq((r) => ({ origin: live.pos ?? r.origin, nonce: r.nonce + 1 }))
      spoken.current.clear()
      showToast(`목적지를 ${place.name}(으)로 바꿨어요`)
    }
    setPicker(null)
    setCamera('overview')
  }

  const [sheet, setSheet] = useState<DriveSheet>(initialSheet)

  /* ---------- 화면 배치 ----------
     왼쪽 위에 길안내 카드 → 코칭 알림 → 속도계 → 하이패스 순서로 위에서부터 쌓아요.
     카드가 생기거나 길어지면 아래 것들이 그만큼 내려가서 서로 겹치지 않아요 (움직일 때는 부드럽게) */
  const stackRef = useRef<HTMLDivElement>(null)
  useStackSlide(stackRef)
  const signsRef = useRef<HTMLDivElement>(null)
  const junctionRef = useRef<HTMLDivElement>(null)
  useSignsBelowStack(stackRef, signsRef, junctionRef)
  const cardShown = coachAlert && coachAlert.style === 'card'
  const chipShown = coachAlert && coachAlert.style === 'chip'
  const mutedShown = !coach.on && !coachAlert
  // 자동 확대 · 기울기: 회전 · 분기 · 출구 안내가 가까우면 가까이, 빠르면 멀리, 멈추면 가까이 (hooks/useAutoCamera)
  const settingsNow = appSettings.useValue()
  const camTurn = guide && (guide.group === 'turn' || guide.group === 'highway') && guide.turn !== 'straight' ? guide : null
  const autoCamRouteKey = route ? `${route.path.length}:${route.path[0]?.join(',')}:${route.path[route.path.length - 1]?.join(',')}` : ''
  const autoCamRaw = useAutoCamera({
    speedKmh: live.speedKmh,
    basePitch: settingsNow.drivePitch ?? 30,
    turnDistM: camTurn ? guideDist : null,
    turnHighway: camTurn?.group === 'highway',
    myAlongM: prog ? myAlong : null,
    turnAlongM: camTurn ? camTurn.alongM : null,
    routeKey: autoCamRouteKey,
    baseLevel: FOLLOW_LEVEL,
  })
  const autoCam = settingsNow.autoCamera === false ? { level: FOLLOW_LEVEL, pitch: settingsNow.drivePitch ?? 30 } : autoCamRaw
  // 하이패스 차량이 아니어도 보여 줘요 (톨게이트 2km 앞부터)
  const showHipass = !!(route && route.toll > 0 && guide?.turn === 'toll' && guideDist < 2000 && !tollAtEntry)

  /* ---------- 화면 아래 상태 안내 ---------- */
  const liveText = liveStatusText(live.status)
  let status: { text: string; warn?: boolean; simLink?: boolean; sub?: string } | null = null
  if (liveText) status = { text: liveText, warn: live.status !== 'locating' && live.status !== 'waiting-path', simLink: !sim && import.meta.env.DEV && live.status !== 'locating' }
  else if (dr) status = { text: 'GPS 신호가 약해요 · 터널이나 지하차도에서는 위치를 추정해서 안내해요', warn: false }
  else if (routeError) status = { text: `경로를 못 불러왔어요 · ${routeError}`, warn: true }
  else if (routeLoading) status = { text: route ? '경로를 다시 찾는 중이에요…' : '경로를 찾는 중이에요…' }
  else if (toast) status = { text: toast }
  else if (sim) {
    // 모의 주행: 어느 빌드인지 · 지금 길 차로 데이터를 찾았는지 작게 (차로 띠가 안 뜰 때 원인을 바로 알 수 있게)
    const r = roadLanesNow
    const laneInfo = !r ? '차로 데이터 찾는 중' : r.assumed ? `차로 데이터 없음${r.matchM !== undefined ? ` (${r.src === 'moct' ? '공식' : 'OSM'} ${r.matchM}m)` : ' (가까운 공식 도로 없음)'}` : `차로 ${r.count} (${r.src === 'moct' ? '공식' : 'OSM'} ${r.matchM ?? '?'}m)`
    status = { text: '모의 주행 중 · 기록에 남지 않아요', sub: `빌드 ${__BUILD_ID__} · ${laneInfo}` }
  }

  // 단속카메라 빨간 깜빡임 (hooks/useCameraFlash): 카메라 600m 안에서 제한속도를 넘을 때만, 줄일 때까지 계속
  const overspeed = useCameraFlash(upcoming, live.displayKmh)
  const aheadCamera = upcomingCamera(upcoming)
  // 카메라를 지나고 5초 동안 '이 알림 틀렸어요' 버튼 (반대편 카메라인데 울렸을 때 등 — 건의 '정보 수정'으로 보내서 사람이 보고 고쳐요)
  const camReport = useCameraReport(aheadCamera, live.heading, live.pos, sim, showToast)
  const section = sections.find((x) => myAlong >= x.startM && myAlong <= x.endM + 20) ?? null
  const sectionRun = useRef<{ key: string; t0: number; a0: number; warnedAt: number } | null>(null)
  if (section && sectionRun.current?.key !== section.key) sectionRun.current = { key: section.key, t0: Date.now(), a0: myAlong, warnedAt: 0 }
  const sectionAvg =
    section && sectionRun.current && myAlong - sectionRun.current.a0 >= 200
      ? Math.round(((myAlong - sectionRun.current.a0) / Math.max(1, (Date.now() - sectionRun.current.t0) / 1000)) * 3.6)
      : null
  const sectionOver = !!(section?.limit && sectionAvg !== null && sectionAvg > section.limit)
  // 들어갈 때 · 나올 때 · 평균이 제한속도를 넘을 때(30초에 한 번) 음성
  const sectionKey = section?.key ?? null
  const prevSection = useRef<{ key: string | null; avg: number | null }>({ key: null, avg: null })
  useEffect(() => {
    const prev = prevSection.current
    prevSection.current = { key: sectionKey, avg: sectionAvg }
    if (!voice.guideOn) return
    if (sectionKey && prev.key !== sectionKey && section) {
      speak(`구간단속 구간이 시작됩니다. 제한속도 ${section.limit ?? ''}킬로미터, 구간 길이 ${spokenDistance(formatDistance(section.endM - section.startM))}입니다.`, voice.guideVol)
    } else if (!sectionKey && prev.key) {
      speak(`구간단속이 끝났습니다.${prev.avg ? ` 구간 평균 속도는 ${prev.avg}킬로미터였습니다.` : ''}`, voice.guideVol)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionKey])
  useEffect(() => {
    const run = sectionRun.current
    if (!sectionOver || !run || !voice.guideOn || Date.now() - run.warnedAt < 30_000) return
    run.warnedAt = Date.now()
    speak(`구간 평균 속도가 제한속도를 넘었습니다. 속도를 줄여 주세요.`, voice.guideVol)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionOver, sectionAvg])
  // 하단 바에 목적지와 번갈아 보여 줄 현재 위치 이름
  const hereName = useHereName(live.pos)
  // 고속도로 모드: 고속도로를 달리는 중이면 앞으로 나올 IC · JC · 휴게소 · 톨게이트를 오른쪽에 (티맵처럼)
  const onExpressway = !!(geo && route && prog && isExpressway(roadNameAt(route.roads ?? [], geo.cum, myAlong)))
  const hwStops = onExpressway && geo ? highwayStops(geo.stopGuides, myAlong) : []
  // 화면 가장자리 깜빡임: 단속카메라 과속 빨강 > 코칭 카드가 떠 있는 동안 계속 초록 > 한 번 깜빡(회전 직전 등)
  const coaching = !!cardShown && active?.point.type !== 'CAMERA'
  const emphasis = forcedEmphasis !== 'none' ? forcedEmphasis : overspeed ? 'camera' : coaching ? 'coach-hold' : pulse

  /* ---------- 길안내 카드 아래 줄: 그다음 안내 두 개 (앞 안내에서 몇 m) · 코칭 지점이면 잎 ---------- */
  const followers = (() => {
    if (!guide || !geo) return []
    const i = geo.guides.findIndex((g) => g.alongM === guide.alongM)
    const out: { glyph: GuideOnPath['glyph']; distance: string; leaf?: boolean }[] = []
    let prevM = guide.alongM
    for (const g of geo.guides.slice(i + 1, i + 3)) {
      out.push({
        glyph: g.glyph,
        distance: formatDistance(g.alongM - prevM),
        leaf: voice.coachOn && ['left', 'right', 'uturn', 'rotary', 'toll', 'bear-left', 'bear-right'].includes(g.turn),
      })
      prevM = g.alongM
    }
    return out
  })()

  /* ---------- 티맵처럼: 회전 직전 큰 화살표 · 고속도로 출구 패널 · 진행 막대 · 주의 표지 ---------- */
  const following = camera === 'follow'
  const isExit = !!guide && guide.glyph.k === 'branch' && guide.glyph.io === 'out'
  const TURN_DIR: Partial<Record<string, 'left' | 'right' | 'uturn' | 'bear-left' | 'bear-right' | 'straight'>> = {
    left: 'left', right: 'right', uturn: 'uturn', 'bear-left': 'bear-left', 'bear-right': 'bear-right',
  }
  const turnDir = guide ? (isExit ? (guide.glyph.k === 'branch' && guide.glyph.side === 'left' ? 'bear-left' : 'bear-right') : TURN_DIR[guide.turn]) : undefined
  const turnAt = useMemo(
    () => (guide && route && geo ? pointAlong(route.path, geo.cum, guide.alongM).point : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [guide?.alongM, route],
  )
  // 시내 회전은 150m 앞부터, 고속도로 출구는 1km 앞부터 교차로 위에 큰 화살표
  const mapTurn =
    guide && turnDir && turnAt && !overview && guideDist > 0 && guideDist <= (isExit ? 1000 : 150)
      ? { at: turnAt, dir: turnDir, distance: formatDistance(guideDist), exit: isExit }
      : null
  const exitPanel = guide && isExit && guideDist <= 2000 && !overview ? { name: guide.name?.trim() || guideTitle(guide), distance: formatDistance(guideDist) } : null
  const progressSegs = useMemo(() => {
    if (!route || !geo) return []
    const total = geo.cum[geo.cum.length - 1] ?? 0
    const roads = route.roads ?? []
    if (!roads.length) return [{ from: 0, to: total, color: 'var(--mint)' }]
    return roads.map((r) => ({ from: geo.cum[r.from] ?? 0, to: geo.cum[r.to] ?? total, color: [1, 2, 3, 6].includes(r.trafficState ?? 0) ? trafficColor(r.trafficState) : 'var(--mint)' }))
  }, [route, geo])
  const totalM = geo ? geo.cum[geo.cum.length - 1] ?? 0 : 0
  // 주의 표지: 300m 안 가장 가까운 방지턱 · 어린이 보호구역 · 급커브
  const hazard = upcoming
    .filter((u) => (u.point.type === 'BUMP' || u.point.type === 'SCHOOL_ZONE' || u.point.type === 'CURVE') && u.distM > 0 && u.distM <= 300)
    .sort((a, b) => a.distM - b.distM)[0]
  const aheadCamSignal = (() => {
    const cam = upcoming.filter((u) => u.point.type === 'CAMERA' && u.distM > -15 && u.distM < 1000).sort((a, b) => a.distM - b.distM)[0]
    return !!cam && /신호/.test(String(cam.point.attrs?.enforcement ?? ''))
  })()

  /* ---------- 경로 앞 주유소 가격 (티맵처럼 '휘 1,597') — 경로를 받을 때 한 번 찾아 두고, 앞 3km 안 싼 곳 3개만 ---------- */
  const stationFuel: 'GASOLINE' | 'DIESEL' | 'LPG' = vehicle?.fuel === 'DIESEL' || vehicle?.fuel === 'LPG' ? vehicle.fuel : 'GASOLINE'
  const [routeGas, setRouteGas] = useState<{ key: string; list: { id: string; name: string; x: number; y: number; alongM?: number; price?: number }[] } | null>(null)
  const gasKey = route ? `${route.path.length}:${route.path[0]?.join(',')}:${route.path[route.path.length - 1]?.join(',')}:${stationFuel}` : ''
  useEffect(() => {
    if (!gasKey || !route) return
    const ctrl = new AbortController()
    const max = 400
    const step = (route.path.length - 1) / (max - 1)
    const thin = route.path.length <= max ? route.path : Array.from({ length: max }, (_, i) => route.path[Math.round(i * step)])
    apiFetch('/api/places/gas-stations/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: thin, fuel: stationFuel }),
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => body && setRouteGas({ key: gasKey, list: body.stations ?? [] }))
      .catch(() => {})
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gasKey])
  const gasAhead =
    routeGas?.key === gasKey && prog
      ? routeGas.list.filter((g) => g.price && g.alongM != null && g.alongM - myAlong > 0 && g.alongM - myAlong < 3000).sort((a, b) => (a.price ?? 0) - (b.price ?? 0)).slice(0, 3)
      : []
  const gasShort = stationFuel === 'DIESEL' ? '경' : stationFuel === 'LPG' ? 'LPG ' : '휘'
  const gasIds = gasAhead.map((g) => `${g.id}:${g.x},${g.y}:${g.price}`).join(',')
  const gasTags = useMemo(
    () => gasAhead.map((g) => ({ id: g.id, x: g.x, y: g.y, label: `${gasShort} ${g.price!.toLocaleString('ko-KR')}` })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gasIds, gasShort],
  )
  // 하이패스 통행료: 지도의 톨게이트 자리 위에 ('하이패스 북수원TG 4,400원')
  const hipassTagKey = showHipass && guide && route ? `${guide.x},${guide.y}:${guide.name}:${route.toll}` : ''
  const hipassTag = useMemo(() => {
    if (!hipassTagKey || !guide || !route) return null
    const at = geo ? pointAlong(route.path, geo.cum, guide.alongM).point : ([guide.x, guide.y] as LngLat)
    return { id: 'hipass', x: at[0], y: at[1], label: `${guide.name ?? '톨게이트'} ${route.toll.toLocaleString('ko-KR')}원`, kind: 'hipass' as const }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hipassTagKey])
  const priceTags = useMemo(() => (hipassTag ? [...gasTags, hipassTag] : gasTags), [gasTags, hipassTag])


  return (
    <main className="screen screen--map drive-screen">
      {/* 지도 만지는 손가락을 세어서, 다 뗐을 때부터 3초를 재요 (display: contents 라 배치는 그대로) */}
      <div
        style={{ display: 'contents' }}
        onPointerDownCapture={touchDown}
        onPointerMoveCapture={touchMove}
        onWheelCapture={() => cameraRef.current === 'follow' && lookAround()}
      >
      <DriveMap
        emphasis={emphasis}
        emphasisKey={pulseKey}
        path={route?.path}
        routePoints={routePoints}
        markers={mapMarkers}
        fitRoute={camera === 'overview'}
        follow={camera === 'follow' && shownPos ? { center: shownPos, level: autoCam.level, pitch: autoCam.pitch } : null}
        vehicle={shownPos ? { pos: shownPos, heading: shownHeading } : null}
        onUserDrag={lookAround}
        onUserMove={overview || camera === 'free' ? lookAround : undefined}
        driveView={overview ? null : { anchorY: CAR_ANCHOR_Y, bearing: camera === 'follow' ? (mapBearing ?? 0) : null }}
        coachSections={voice.coachOn ? coachSections : null} // 메인 화면 · 세부설정에서 코칭을 끄면 물결도 꺼요
        roads={route?.roads}
        traffic
        traveledM={prog ? myAlong : null}
        mapTurn={mapTurn}
        priceTags={priceTags}
      >
        {/* 그림 지도(카카오 키 없을 때)용 내 차 화살표 */}
        <span className="map-arrow" style={{ left: '50%', bottom: 132 }}>
          <NavArrow />
        </span>
      </DriveMap>
      </div>

      {/* 속도 · 단속카메라 · 주의 표지: 화면 왼쪽 위 한 자리에 고정 — 왼쪽 묶음(길안내 카드 · 차로 띠 · 코칭 카드)이 그보다 길면 그 아래로만 내려가요 */}
        <div className="drive-signs" ref={signsRef}>
          {hazard && (
            <div data-flip="hazard">
              <HazardSign kind={hazard.point.type as HazardKind} distM={hazard.distM} />
            </div>
          )}
          {live.pos && (
            <div data-flip="speed">
              {/* 제한속도 표지는 단속카메라 알림 거리(600m 앞 ~ 지날 때)에서만 — 평소엔 지금 속도만 (도로 제한속도는 안 띄워요) */}
              <SpeedSign
                limit={aheadCamera?.limit ?? null}
                camera={!!aheadCamera}
                current={live.displayKmh}
                speedKmh={live.speedKmh}
                distM={aheadCamera?.distM}
                signal={aheadCamSignal}
              />
            </div>
          )}
          {camReport.target && (
            <button type="button" className="cam-report-btn" onClick={camReport.send} disabled={camReport.sending}>
              이 알림 틀렸어요
            </button>
          )}
          {section && (
            <div className={`section-avg ${sectionOver ? 'section-avg--over' : ''}`} role="status" aria-label="구간단속 평균 속도">
              <span className="section-avg__label">구간단속</span>
              <b>{sectionAvg ?? '-'}</b>
              <span className="section-avg__unit">/{section.limit ?? '?'}</span>
              <span className="section-avg__left">{formatDistance(Math.max(0, section.endM - myAlong))}</span>
            </div>
          )}
        </div>
      <div className="drive-stack" ref={stackRef}>
        {guide && (
          <NavCard
            maneuver={guide.turn}
            variant={
              guide.turn === 'toll' && vehicle?.hipass ? 'hipass' : guide.turn === 'arrive' ? 'arrive' : guide.turn === 'waypoint' ? 'waypoint' : undefined
            }
            title={guide.turn === 'arrive' || arriveRightAfter ? dest.name : guideTitle(guide)}
            toll={guide.turn === 'toll' && route && route.toll > 0 && !tollAtEntry ? `${route.toll.toLocaleString('ko-KR')}원` : undefined}
            distance={formatDistance(guideDist)}
            followers={followers}
            glyph={guide.glyph}
            guideLine={guideLine}
            lanes={cardLanes}
          />
        )}
        <div className="drive-stack__row">
        <div className="drive-stack__side">
          {cardShown && (
            <div data-flip="coach">
              <CoachingCard
                distance={coachAlert.distance}
                target={coachAlert.target}
                message={coachAlert.message}
                badge={'badge' in coachAlert ? coachAlert.badge : undefined}
                nextHint={next ? nextHint(next.point, next.distM) : null}
                liveDistM={active?.point.type === 'CAMERA' ? active.distM : null}
                liveSpeedKmh={live.speedKmh}
                onSwipeUp={() => {
                  coach.mute()
                  setDismissedId(coachAlert.id)
                }}
              />
            </div>
          )}
          {chipShown && (
            <div data-flip="chip" className="bump-chip--live">
              <BumpChip>띵 · {coachAlert.distance} {coachAlert.target}</BumpChip>
            </div>
          )}
          {mutedShown && (
            <div data-flip="muted" className="drive-muted">
              <MutedBar onPullDown={coach.unmute} />
            </div>
          )}
        </div>
        {hwStops.length > 0 && !cardShown && !(junction && !overview) && (
          <div className="drive-stack__hw">
            <HighwayStops stops={hwStops} />
          </div>
        )}
        </div>
      </div>

      {/* 3D 진입로 그림: 길안내 카드 아래 오른쪽, 코칭 카드 옆 (왼쪽 코칭 · 속도 자리는 그대로) */}
      {junction && !overview && (
        <div className="drive-junction" ref={junctionRef}>
          <JunctionView scene={junction} distM={guideDist} showM={jvShowM} lineColor={guideLine?.color} />
        </div>
      )}

      {exitPanel && !junction && <ExitPanel name={exitPanel.name} distance={exitPanel.distance} />}

      {camera === 'overview' && route && (
        <button className="drive-overview-chip" onClick={() => setCamera('follow')}>
          경로 전체 · 잠시 후 주행 화면으로 바뀌어요
        </button>
      )}

      {/* 차로 띠: 카드 아래와 같은 것을 내 위치 밑 화면 가운데 아래에도 */}
      {cardLanes && (
        <LaneStrip lanes={cardLanes.lanes} active={cardLanes.active} text={cardLanes.text} color={guideLine?.color} hipass={'hipass' in cardLanes && cardLanes.hipass} bottom />
      )}
      <SearchFab small onClick={() => setPicker('dest')} style={{ left: 12, bottom: 'calc(104px + env(safe-area-inset-bottom))' }} />
      <LocateButton small onClick={handleLocate} style={{ right: 12, bottom: 'calc(104px + env(safe-area-inset-bottom))' }} />
      {sim && (
        <>
          <SimSpeedControl value={simKmh} onChange={(kmh) => simSpeed.set({ kmh })} style={{ bottom: 'calc(168px + env(safe-area-inset-bottom))' }} />
          <SimTripBar
            origin={handoffFrom && simRestart === 0 ? '안심주행 위치' : simStart.name}
            destination={dest.name}
            onOrigin={() => setPicker('origin')}
            onDestination={() => setPicker('dest')}
            style={{ bottom: 'calc(220px + env(safe-area-inset-bottom))' }}
          />
        </>
      )}

      {status && (
        <div className={`drive-status ${status.warn ? 'drive-status--warn' : ''}`} style={sim ? { bottom: 'calc(266px + env(safe-area-inset-bottom))' } : undefined} role="status">
          {status.text}
          {status.sub && <small className="drive-status__sub">{status.sub}</small>}
          {status.simLink && <Link to="/drive?sim=1" replace>모의 주행으로 보기</Link>}
        </div>
      )}


      <DriveBottomBar
        progress={route && totalM > 0 ? myAlong / totalM : null}
        traffic={totalM > 0 ? progressSegs.filter((g) => g.color !== 'var(--mint)').map((g) => ({ from: g.from / totalM, to: g.to / totalM, color: g.color })) : undefined}
        destName={dest.name}
        destArea={dest.area}
        hereName={hereName?.name}
        hereArea={hereName?.area}
        arrive={route ? formatArrival(remainingS) : '--:--'}
        remainS={route ? remainingS : null}
        remainKm={route ? (remainingM / 1000).toFixed(1) : '-'}
        onRefresh={handleRefresh}
        onMenu={() => setSheet('menu')}
      />

      {picker && (
        <PlaceSearch
          overlay
          placeholder={picker === 'origin' ? '모의 주행 출발지 검색' : '새 목적지 검색'}
          label={picker === 'origin' ? '출발지 검색' : '목적지 검색'}
          pickLabel={picker === 'origin' ? '출발' : '도착'}
          onPick={handlePickPlace}
          onBack={() => setPicker(null)}
        />
      )}

      {sheet === 'menu' && <DriveMenuSheet onClose={() => setSheet(null)} onChangeRoute={() => setSheet('routes')} onEnd={() => {
        setSheet(null)
        setEndIn(END_COUNTDOWN_S)
      }} />}
      {sheet === 'routes' && (
        <RouteChangeSheet
          from={live.pos}
          destination={dest.lngLat}
          current={{ remainingM, remainingS, toll: route?.toll ?? 0 }}
          base={vehicle ? { fuel: vehicle.fuel, hipass: vehicle.hipass, carType: vehicle.carType } : {}}
          onPick={(r, opts) => {
            optsRef.current = opts // 다음 재탐색에도 이 옵션을 써요
            setRoute(r)
            setSheet(null)
            showToast('경로를 바꿨어요')
          }}
          onClose={() => setSheet(null)}
        />
      )}

      {endIn !== null && endIn > 0 && (
        <div className="drive-end" role="alertdialog" aria-label="주행 종료">
          <div className="drive-end__box">
            <div className="drive-end__count" aria-live="assertive">{endIn}</div>
            <div className="drive-end__text">{endIn}초 뒤 주행을 끝낼게요</div>
            <div className="drive-end__sub">지금까지 달린 기록은 저장돼요</div>
            <div className="drive-end__actions">
              <Button variant="secondary" onClick={() => setEndIn(null)} style={{ flex: 1 }}>
                계속 주행
              </Button>
              <Button onClick={() => setEndIn(0)} style={{ flex: 1 }}>
                지금 종료
              </Button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

/** 묶음 안에서 자리가 바뀐 [data-flip] 요소를 원래 자리에서 새 자리로 미끄러지게 해요 (FLIP).
    코칭 카드가 생기거나 길어져서 속도계가 내려갈 때 툭 튀지 않게 */
/**
 * 왼쪽 표지(현재 속도 · 단속카메라 · 주의 표지)가 왼쪽 묶음(길안내 카드 · 차로 띠 · 코칭 카드 · 칩)과 겹치지 않게
 *   평소엔 정해진 자리(CSS) 그대로, 묶음이 그 자리까지 길어졌을 때만 묶음 바로 아래로 내려가요 (--signs-push)
 *   차로 띠가 생기면서 길안내 카드가 두 줄일 때 코칭 카드가 표지를 덮었어요
 */
function useSignsBelowStack(
  stackRef: RefObject<HTMLElement | null>,
  signsRef: RefObject<HTMLElement | null>,
  junctionRef?: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const stack = stackRef.current
    const signs = signsRef.current
    if (!stack || !signs) return
    // 왼쪽 묶음(길안내 카드 · 차로 띠 · 코칭 카드) 아래 → 속도 표지
    // 오른쪽 진입로 그림은 길안내 카드(· 차로 띠) 바로 아래 — 코칭 카드(왼쪽, 폭 200px 까지) 옆이라 코칭 카드와 상관없어요
    let bottom = 0
    let cardBottom = 0
    // offsetTop 은 움직이는 중(transform)이어도 실제 자리라서 흔들리지 않아요
    stack.querySelectorAll<HTMLElement>(':scope > .nav-card, :scope > .lane-strip').forEach((el) => {
      cardBottom = Math.max(cardBottom, el.offsetTop + el.offsetHeight)
    })
    bottom = cardBottom
    stack.querySelectorAll<HTMLElement>('.drive-stack__side > *').forEach((el) => {
      bottom = Math.max(bottom, el.offsetTop + el.offsetHeight)
    })
    const push = bottom > 0 ? `${Math.round(stack.offsetTop + bottom + 10)}px` : '0px'
    if (signs.style.getPropertyValue('--signs-push') !== push) signs.style.setProperty('--signs-push', push)
    const jv = junctionRef?.current
    if (jv && cardBottom > 0) {
      const top = `${Math.round(stack.offsetTop + cardBottom + 8)}px`
      if (jv.style.getPropertyValue('--jv-top') !== top) jv.style.setProperty('--jv-top', top)
    }
  })
}

function useStackSlide(ref: RefObject<HTMLElement | null>) {
  const last = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const now = new Map<string, number>()
    box.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
      const key = el.dataset.flip ?? ''
      const y = el.offsetTop // 움직이는 중이어도 transform 과 상관없는 실제 자리
      now.set(key, y)
      const before = last.current.get(key)
      if (still || before === undefined || Math.abs(before - y) < 1) return
      // 지금 눈에 보이는 자리(움직이는 중이면 그만큼 더해서)에서 출발
      const t = getComputedStyle(el).transform
      const moving = t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0
      el.style.transition = 'none'
      el.style.transform = `translateY(${before - y + moving}px)`
      void el.offsetHeight
      el.style.transition = 'transform 0.25s ease-out'
      el.style.transform = ''
    })
    last.current = now
  })
}
