// [프레임] 도착  |  주소: /drive/arrive — 10초 뒤 리포트로 자동 이동
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BottomSheet, Button, Icon } from '../../components/ui'
import { getLastKnownLocation, MapView } from '../../components/map/MapView'
import { useCountdown } from '../../hooks/useCountdown'
import { appSettings } from '../../lib/appSettings'
import { mockDestination, mockTrip, mockTripSummary } from '../../mocks/data'
import { driveSession } from '../../lib/driveSession'
import { formatArrival, formatDistance } from '../../lib/geo'
import './ArriveScreen.css'
import { requestMotionAccess } from '../../lib/motion'

const AUTO_SECONDS = 10

/** 남은 초를 보여주는 작은 원형 타이머 */
function CountdownRing({ left, total }: { left: number; total: number }) {
  const r = 11
  const c = 2 * Math.PI * r
  return (
    <svg className="ring" width="28" height="28" viewBox="0 0 28 28" aria-label={`${left}초 뒤 이동`}>
      <circle cx="14" cy="14" r={r} fill="none" stroke="var(--muted)" strokeWidth="2.5" />
      <circle
        cx="14" cy="14" r={r} fill="none" stroke="var(--text)" strokeWidth="2.5"
        strokeDasharray={c} strokeDashoffset={c * (1 - left / total)} strokeLinecap="round"
        transform="rotate(-90 14 14)" style={{ transition: 'stroke-dashoffset 1s linear' }}
      />
      <text x="14" y="18.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--text)">{left}</text>
    </svg>
  )
}

export function ArriveScreen() {
  const navigate = useNavigate()
  // 방금 끝난 주행 요약 (주행 화면이 남겨 둔 값). 없으면(이 화면만 바로 열면) 목업
  const { destination, summary } = driveSession.useValue()
  const destName = summary?.destName ?? mockDestination.name
  const destArea = summary ? destination.area : mockDestination.area
  const arrivedAt = summary ? formatArrival(0, new Date(summary.arrivedAt)) : mockDestination.arrive
  const duration = summary ? `${Math.max(1, Math.round(summary.durationS / 60))}분` : mockTripSummary.duration
  const distance = summary ? formatDistance(summary.distanceM) : mockTripSummary.distance
  // 서버가 계산하면 채워져요 (저장 중이면 '계산 중', 모의 주행은 기록을 안 해서 '모의 주행', 저장 실패면 '저장 실패')
  const saving = !summary
    ? mockTripSummary.saving
    : summary.savedWon !== undefined
      ? `${summary.savedWon.toLocaleString('ko-KR')}원`
      : summary.saveState === 'sim'
        ? '모의 주행'
        : summary.saveState === 'failed'
          ? '저장 실패'
          : '계산 중'
  // TODO(데이터): 절감 금액은 주행 기록 계산(서버)이 생기면 바꾸기
  // TODO(기능): 설정의 '도착하면 리포트로 자동 이동'이 꺼져 있으면 타이머를 돌리지 않기
  const goReport = () => navigate('/report')
  // 설정 '도착하면 리포트로 자동 이동'이 꺼져 있으면 타이머를 멈춰요
  const autoReport = appSettings.useValue().autoReport
  const timer = useCountdown(AUTO_SECONDS, autoReport, goReport)

  // TODO(기능): 주행 기록 저장 API 호출 후 리포트로 이동
  const handleEnd = () => goReport()
  // TODO(기능): 안심주행 모드로 이어서 주행
  const handleContinue = () => {
    requestMotionAccess() // 아이폰: 폰 센서 허용은 버튼을 누른 순간에만 물을 수 있어요
    navigate('/drive/safe')
  }

  // 지도: 목적지에 핀, 실제 주행이면 GPS 내 위치 점(계속 따라가요), 모의 주행이면 끝난 자리에 모의 차
  //   처음 화면은 주행이 끝난 자리 → 마지막으로 확인된 내 위치 → 목적지 순서로 잡아요
  const sim = summary?.saveState === 'sim'
  const destLngLat = summary ? destination.lngLat : mockTrip.destination
  const startAt = summary?.endPos ?? getLastKnownLocation() ?? destLngLat
  // 하단 시트가 가리는 높이 — 내 위치를 시트 위 보이는 영역 가운데에 맞추려고요
  const screenRef = useRef<HTMLElement>(null)
  const [sheetH, setSheetH] = useState(330)
  useEffect(() => {
    const el = screenRef.current?.querySelector<HTMLElement>('.sheet')
    if (!el) return
    const update = () => setSheetH(Math.round(el.getBoundingClientRect().height))
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return (
    <main ref={screenRef} className="screen screen--map">
      <MapView
        center={startAt}
        level={3}
        pin={destLngLat}
        myLocation={!sim}
        vehicle={sim && summary?.endPos ? { pos: summary.endPos, heading: null } : null}
        locateBottomOffset={sheetH}
      >
        {/* 지도를 못 불러올 때만 보이는 그림 (실제 지도에서는 CSS 로 숨겨요) */}
        <span className="map-pin" style={{ left: '50%', top: '30%', color: 'var(--blue)' }}>
          <Icon name="pin" size={36} strokeWidth={2.2} />
        </span>
      </MapView>
      <BottomSheet flat handle={false} label="도착">
        <div className="arrive-head">
          <span className="arrive-head__icon"><Icon name="check" size={22} strokeWidth={3} /></span>
          <div>
            <h2>목적지에 도착했어요</h2>
            <p>
              <b>{destName}</b> {destArea} · {arrivedAt}
            </p>
          </div>
        </div>
        <div className="stat-tiles">
          <div className="stat-tile"><span>주행 시간</span><b>{duration}</b></div>
          <div className="stat-tile"><span>거리</span><b>{distance}</b></div>
          <div className="stat-tile"><span>절감금액 (추정)</span><b>{saving}</b></div>
        </div>
        <p className="hint" style={{ margin: '16px 0 14px' }}>
          안전한 곳에 멈춘 뒤 확인하세요.{autoReport ? ' 10초 뒤 리포트로 넘어가요.' : ''}
        </p>
        <Button onClick={handleEnd} trailing={autoReport ? <CountdownRing left={timer.left} total={AUTO_SECONDS} /> : undefined}>주행 종료</Button>
        <Button variant="secondary" onClick={handleContinue} style={{ marginTop: 10 }}>계속 주행하기</Button>
      </BottomSheet>
    </main>
  )
}
