// [프레임] 안심주행  |  주소: /drive/safe — 목적지 없이 코칭만 받으며 달리는 모드
//   (컴퓨터에서 확인: /drive/safe?sim=1 → 모의 주행)
//
// 주행 화면과 같은 방식으로 움직여요
//   - 시작하면 넓게 보여 준 뒤 내 차를 따라가는 화면으로 자동 전환
//   - 내 위치·속도를 실시간으로 반영
//   - 진행 방향 앞쪽 코칭 지점에 가까워지면 주행 화면과 똑같은 코칭 카드가 떠요
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Button, Icon, IconTile } from '../../components/ui'
import { BumpChip, CameraReportButton, CoachingCard, LocateButton, MutedBar, NavArrow, SearchFab, SimSpeedControl, SimTripBar, SpeedSign, useCoachVoice } from '../../components/drive/DriveParts'
import { PlaceSearch } from '../../components/search/PlaceSearch'
import { shortAddress, type Place } from '../../lib/recentSearch'
import { simOrigin } from '../../lib/simTrip'
import { updateDriveSession } from '../../lib/driveSession'
import { type Emphasis } from '../../components/map/MapView'
import { DriveMap } from '../../components/map/DriveMap'
import { useRoute } from '../../hooks/useRoute'
import { liveStatusText, simSpeed, useLivePosition } from '../../hooks/useLivePosition'
import { useNearbyCoaching } from '../../hooks/useNearbyCoaching'
import { angleDiff, bearingDeg, distanceM } from '../../lib/geo'
import { alertText, nextHint, pickAlerts, upcomingCamera } from '../../lib/coaching'
import { stopSpeaking, voiceSettings } from '../../lib/voice'
import { mockTrip } from '../../mocks/data'
import { MIN_TRIP_M, type NewTrip } from '../../lib/trips'
import { useTripRecorder } from '../../lib/activeTrip'
import { getDefaultVehicle, refreshVehicles } from '../../lib/vehicles'
import { appSettings } from '../../lib/appSettings'
import { useWakeLock } from '../../hooks/useWakeLock'
import { useTripMeter } from '../../hooks/useTripMeter'
import { useCoachingLog } from '../../hooks/useCoachingLog'
import { useMotionSensors } from '../../hooks/useMotionSensors'
import { useSlopeCoach } from '../../hooks/useSlopeCoach'
import { useCameraFlash } from '../../hooks/useCameraFlash'
import { useCameraVoice } from '../../hooks/useCameraVoice'
import { fetchOsmMaxspeed } from '../../lib/osmMaxspeed'
import { addCameraReport, camerasNear, loadNationwideCameras } from '../../lib/cameras'
import '../12_Drive/DriveScreen.css'
import './SafeDriveScreen.css'

const INTRO_MS = 1500 // 넓게 보기 → 따라가기
const AHEAD_DEG = 35 // 진행 방향에서 이 각도 안에 있어야 '앞'으로 봐요

export function SafeDriveScreen() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const sim = params.get('sim') === '1'
  const voice = voiceSettings.useValue()
  const coach = useCoachVoice()

  // 모의 주행은 고른 출발지에서 목업 경로 끝 쪽으로 달려요 (실제 주행은 GPS)
  const simStart = simOrigin.useValue()
  const [simRestart, setSimRestart] = useState(0)
  const { route: simRoute } = useRoute(sim ? simStart.lngLat : undefined, sim ? mockTrip.destination : undefined)
  const simKmh = simSpeed.useValue().kmh
  const live = useLivePosition({ mode: sim ? 'sim' : 'gps', simPath: simRoute?.path, simSpeedKmh: simKmh, simRestart })
  // 설정 '주행 중 화면 켜두기'
  useWakeLock(appSettings.useValue().keepScreenOn)

  /* ---------- 주행 기록 (끝낼 때 서버에 저장) ---------- */
  const startedAt = useRef(Date.now())
  const { traveled, maxKmh, hardAccel } = useTripMeter(live)
  useEffect(() => {
    refreshVehicles()
  }, [])
  const nearby = useNearbyCoaching(live.pos)
  // 전국 단속카메라 파일이 있으면 받아 둬요 (다음 위치부터 반영)
  useEffect(() => {
    void loadNationwideCameras()
  }, [])

  /* ---------- 진행 방향 앞쪽 코칭 지점 ---------- */
  const upcoming = useMemo(() => {
    if (!live.pos || live.heading === null) return []
    const here = live.pos
    const heading = live.heading
    // 단속카메라는 서버 DB 대신 앱에 넣은 천안시 공공데이터(lib/cameras.ts) — 반경 2km
    return [...nearby.points.filter((p) => p.type !== 'CAMERA'), ...camerasNear(here, 2000)]
      .map((p) => ({ point: p, distM: distanceM(here, [p.x, p.y]), dir: bearingDeg(here, [p.x, p.y]) }))
      .filter((u) => angleDiff(u.dir, heading) <= AHEAD_DEG || u.distM < 25)
      // 찍는 방향이 정해진 카메라(직접 추가한 것)는 그 방향으로 달릴 때만
      .filter((u) => u.point.attrs?.heading === undefined || angleDiff(heading, u.point.attrs.heading) <= (u.point.attrs.headingTol ?? 60))
      .map(({ point, distM }) => ({ point, distM }))
  }, [live.pos, live.heading, nearby.points])
  const latchedCoach = useRef(new Map<string, number>()).current // 한 번 시작한 코칭은 지나칠 때까지
  const { active, next } = pickAlerts(upcoming, live.speedKmh, latchedCoach)
  const coachingLog = useCoachingLog(upcoming, live.speedKmh)
  const [dismissedId, setDismissedId] = useState<string | null>(null)
  // 폰 센서: 지금 내리막이면 '발을 떼고 관성으로' (안심주행은 경로가 없어서 지도 고도 대신 센서로 재요) · 급회전 횟수
  const motion = useMotionSensors(live, !sim)
  const slopeAlert = useSlopeCoach(motion.gradePct, live.speedKmh, true)
  const coachAlert =
    active && active.point.id !== dismissedId
      ? { ...alertText(active.point, active.distM), id: active.point.id }
      : slopeAlert && slopeAlert.id !== dismissedId
        ? slopeAlert
        : null
  const aheadCamera = upcomingCamera(upcoming)
  // 지금 안내 중인 단속카메라 (주행 화면과 같은 기준: 진행 방향 앞 1km 안 가장 가까운 것) — 지도에는 이것만 제한속도 표지로
  const shownCam = upcoming.filter((u) => u.point.type === 'CAMERA' && u.distM > -15 && u.distM < 1000).sort((a, b) => a.distM - b.distM)[0]?.point ?? null
  // 제한속도가 공공데이터에 비어 있으면 OSM 도로 제한속도로 채워요 (주행 화면과 같아요 · 과속 깜빡임에도 쓰여요)
  const [limitTick, setLimitTick] = useState(0)
  const fillId = shownCam && !shownCam.attrs?.limitKmh && !shownCam.attrs?.limitTried ? shownCam.id : null
  useEffect(() => {
    if (!fillId || !shownCam || live.heading === null) return
    const cam = shownCam
    cam.attrs = { ...cam.attrs, limitTried: true }
    fetchOsmMaxspeed([cam.x, cam.y], live.heading).then((v) => {
      if (!v) return
      cam.attrs = { ...cam.attrs, limitKmh: v, limitSrc: 'osm' }
      setLimitTick((t) => t + 1)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillId])
  const mapMarkers = useMemo(
    () =>
      [...nearby.points.filter((p) => p.type !== 'CAMERA'), ...(shownCam ? [shownCam] : [])]
        .map((p) => ({ x: p.x, y: p.y, type: p.type, limitKmh: Number(p.attrs?.limitKmh) || null })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nearby.points, shownCam?.id, limitTick],
  )

  // '안심주행 끝'을 안 누르고 끝내도(앱 닫기 · 뒤로 가기 · 화면 꺼짐) 여기까지의 기록이 남아요 (lib/activeTrip.ts)
  const snapshotTrip = (endedAt = Date.now()): NewTrip => ({
    startedAt: startedAt.current,
    endedAt,
    vehicleId: getDefaultVehicle()?.id,
    destLabel: '안심주행',
    distanceM: Math.round(traveled.current),
    durationS: Math.round((endedAt - startedAt.current) / 1000),
    maxKmh: maxKmh.current,
    hardAccel: hardAccel.current,
    sharpTurn: motion.tracker.sharpTurns,
    coachingEvents: coachingLog.current,
  })
  const recorder = useTripRecorder(!sim, () => snapshotTrip())

  /* ---------- 강조 · 음성 (주행 화면과 같아요) ---------- */
  // 안심주행은 안내 음성을 모두 꺼요 (단속카메라 음성 · 코칭 음성 · 띵 소리) — 화면 표시와 깜빡임만
  useEffect(() => stopSpeaking(), []) // 길안내에서 넘어올 때 읽던 음성도 멈춰요
  useCameraVoice(upcoming, live.speedKmh, false, voice.guideVol)
  const [pulse, setPulse] = useState<Emphasis>('none')
  const [pulseKey, setPulseKey] = useState(0)
  // 단속카메라 빨간 깜빡임 (주행 화면과 같아요: 카메라 600m 안에서 제한속도를 넘을 때만)
  const overspeed = useCameraFlash(upcoming, live.displayKmh)
  const alertId = coachAlert?.id ?? null
  // 같은 지점은 1분 안에 다시 울리지 않아요 (알림이 잠깐 꺼졌다 켜져도 반복하지 않게)
  const announced = useRef(new Map<string, number>())
  useEffect(() => {
    if (!coachAlert) return
    const now = Date.now()
    if (now - (announced.current.get(coachAlert.id) ?? -Infinity) < 60_000) return
    announced.current.set(coachAlert.id, now)
    if (coachAlert.style === 'chip') return
    // 단속카메라는 제한속도를 넘을 때만 빨갛게 깜빡여요 (아래 overspeed). 나머지 코칭은 초록으로 한 번
    if (active?.point.type !== 'CAMERA') {
      setPulse('coach')
      setPulseKey((k) => k + 1)
    }
    const t = setTimeout(() => setPulse('none'), 2600)
    return () => {
      clearTimeout(t)
      setPulse('none')
    }
    // 알림이 새로 뜰 때만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertId])

  /* ---------- 지도 화면: 넓게 → 따라가기 ---------- */
  const [camera, setCamera] = useState<'intro' | 'follow' | 'free'>('intro')
  const hasPos = !!live.pos
  useEffect(() => {
    if (camera !== 'intro' || !hasPos) return
    const t = setTimeout(() => setCamera('follow'), INTRO_MS)
    return () => clearTimeout(t)
  }, [camera, hasPos])

  /* ---------- 버튼 ---------- */
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const handleLocate = async () => {
    setCamera('follow')
    const here = await live.refresh()
    setToast(here ? '현재 위치를 새로 받았어요' : '위치를 받지 못했어요')
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2000)
  }
  const showToast = (text: string) => {
    setToast(text)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2200)
  }
  // 🔍 · 목적지 설정: 장소를 고르면 지금 자리에서 길안내(주행 화면)로 넘어가요
  const [picker, setPicker] = useState<null | 'dest' | 'origin'>(null)
  const handleSetDestination = () => setPicker('dest')
  const handlePickPlace = (place: Place) => {
    const at: [number, number] = [place.x, place.y]
    if (picker === 'origin') {
      simOrigin.set({ name: place.name, lngLat: at })
      setSimRestart((n) => n + 1)
      setCamera('intro')
      setPicker(null)
      return
    }
    // 여기까지 달린 안심주행은 따로 기록으로 남기고, 길안내를 새로 시작해요
    stopSpeaking()
    saveSoFar()
    updateDriveSession({
      destination: { name: place.name, area: shortAddress(place.address), lngLat: at },
      vehicle: null,
      options: { priority: 'RECOMMEND', avoid: [] },
      summary: null,
    })
    navigate(sim ? '/drive?sim=1' : '/drive', { replace: true, state: live.pos ? { from: live.pos } : null })
  }
  // 주행 기록 저장(안심주행) → 리포트. 저장이 끝나면 나의 정보 · 리포트 수치가 바로 바뀌어요
  const handleEnd = () => {
    stopSpeaking()
    saveSoFar()
    navigate('/report')
  }
  function saveSoFar() {
    // 모의 주행(?sim=1)은 확인용이라 기록·점수에 넣지 않아요
    // 거의 안 움직였으면 기록·에코 점수를 남기지 않아요
    if (!sim && traveled.current >= MIN_TRIP_M) void recorder.finalSave(snapshotTrip())
  }

  /* ---------- 화면 배치 ---------- */
  const top = (px: number) => `calc(var(--safe-top) + ${px}px)`
  const slotTop = 80
  const cardShown = coachAlert?.style === 'card'
  const chipShown = coachAlert?.style === 'chip'
  const mutedShown = !coach.on && !coachAlert
  const speedTop = slotTop + (cardShown ? 112 : chipShown || mutedShown ? 58 : 0)

  const liveText = liveStatusText(live.status)
  const status = liveText
    ? { text: liveText, warn: live.status !== 'locating' && live.status !== 'waiting-path', simLink: !sim && import.meta.env.DEV && live.status !== 'locating' }
    : toast
      ? { text: toast }
      : nearby.error
        ? { text: `코칭 지점을 못 불러왔어요 · ${nearby.error}`, warn: true }
        : sim
          ? { text: '모의 주행 중 · 기록에 남지 않아요' }
          : null

  return (
    <main className="screen screen--map">
      <DriveMap
        emphasis={overspeed ? 'camera' : cardShown && active?.point.type !== 'CAMERA' ? 'coach-hold' : pulse}
        emphasisKey={pulseKey}
        markers={mapMarkers}
        fitRoute={false}
        follow={camera !== 'free' && live.pos ? { center: live.pos, level: camera === 'intro' ? 5 : 2 } : null}
        driveView={camera === 'intro' ? null : { anchorY: 0.64, bearing: camera === 'follow' ? (live.heading ?? 0) : null }}
        // 내 위치 화살표는 주행 화면과 같은 모양 (흰 화살표 + 보라 테두리)
        vehicle={live.pos ? { pos: live.pos, heading: live.heading } : null}
        onUserDrag={() => setCamera('free')}
      >
        {/* 그림 지도(카카오 키 없을 때)용 화살표 */}
        <span className="map-arrow" style={{ left: '50%', bottom: 140 }}>
          <NavArrow />
        </span>
      </DriveMap>

      <div className="safe-top">
        <div className="safe-card">
          <IconTile name="shield" size={40} bg="var(--green-card)" />
          <b>안심주행 중</b>
          {!coachAlert && next && <span className="safe-next">{nextHint(next.point, next.distM)}</span>}
        </div>
      </div>

      {cardShown && coachAlert && (
        <CoachingCard
          distance={coachAlert.distance}
          target={coachAlert.target}
          message={coachAlert.message}
          badge={'badge' in coachAlert ? coachAlert.badge : undefined}
          nextHint={next ? nextHint(next.point, next.distM) : null}
          onSwipeUp={() => {
            coach.mute()
            setDismissedId(coachAlert.id)
          }}
          style={{ top: top(slotTop) }}
        />
      )}
      {chipShown && coachAlert && (
        <div className="bump-chip--live" style={{ top: top(slotTop) }}>
          <BumpChip>띵 · {coachAlert.distance} {coachAlert.target}</BumpChip>
        </div>
      )}
      {mutedShown && (
        <div className="drive-muted" style={{ top: top(slotTop) }}>
          <MutedBar onPullDown={coach.unmute} />
        </div>
      )}

      {live.pos && (
        <div style={{ position: 'absolute', left: 0, top: top(speedTop) }}>
          <SpeedSign limit={aheadCamera?.limit} camera={!!aheadCamera} current={live.displayKmh} large />
        </div>
      )}

      <SearchFab onClick={handleSetDestination} style={{ left: 14, bottom: 'calc(104px + env(safe-area-inset-bottom))' }} />
      <LocateButton onClick={handleLocate} style={{ right: 14, bottom: 'calc(104px + env(safe-area-inset-bottom))' }} />
      <CameraReportButton
        onClick={() => {
          if (!live.pos) return showToast('위치를 아직 못 받았어요')
          addCameraReport(live.pos, live.heading)
          showToast('여기 단속카메라를 기록했어요 · 설정에서 제한속도를 넣어 주세요')
        }}
        style={{ right: 14, bottom: 'calc(158px + env(safe-area-inset-bottom))' }}
      />
      {sim && (
        <>
          <SimSpeedControl value={simKmh} onChange={(kmh) => simSpeed.set({ kmh })} style={{ bottom: 'calc(160px + env(safe-area-inset-bottom))' }} />
          <SimTripBar origin={simStart.name} onOrigin={() => setPicker('origin')} style={{ right: 'auto', bottom: 'calc(212px + env(safe-area-inset-bottom))' }} />
        </>
      )}

      {status && (
        <div className={`drive-status ${status.warn ? 'drive-status--warn' : ''}`} style={{ bottom: `calc(${sim ? 258 : 170}px + env(safe-area-inset-bottom))` }} role="status">
          {status.text}
          {'simLink' in status && status.simLink && <Link to="/drive/safe?sim=1" replace>모의 주행으로 보기</Link>}
        </div>
      )}

      {picker && (
        <PlaceSearch
          overlay
          placeholder={picker === 'origin' ? '모의 주행 출발지 검색' : '어디로 갈까요? 목적지 검색'}
          label={picker === 'origin' ? '출발지 검색' : '목적지 검색'}
          onPick={handlePickPlace}
          onBack={() => setPicker(null)}
        />
      )}
      <footer className="safe-bar">
        <Button variant="outline" leading={<Icon name="search" size={18} strokeWidth={2.4} />} onClick={handleSetDestination} style={{ flex: 1 }}>
          목적지 설정
        </Button>
        <Button variant="secondary" onClick={handleEnd} style={{ width: 92 }}>
          주행 종료
        </Button>
      </footer>
    </main>
  )
}
