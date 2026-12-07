// 주행 화면 전용 부품: 길안내 카드, 코칭 카드, 속도 표지판, 하단 바 등
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { updateVoice, voiceSettings } from '../../lib/voice'
import { Icon, type IconName } from '../ui'
import type { Maneuver } from '../../mocks/data'
import { formatDistance } from '../../lib/geo'
import type { Glyph, HighwayStop, LaneArrow, Turn } from '../../lib/guidance'
import './drive.css'

/** 위·아래로 미는 동작을 감지해요. 손가락이 카드 밖으로 나가도 끝까지 따라가요 */
function useVerticalSwipe(direction: 'up' | 'down', threshold: number, onSwipe?: () => void) {
  const startY = useRef<number | null>(null)
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      startY.current = e.clientY
      // 안쪽 버튼은 원래대로 눌리도록 버튼이 아닐 때만 포인터를 붙잡아요
      if (!(e.target as HTMLElement).closest('button')) e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (startY.current === null) return
      const moved = direction === 'up' ? startY.current - e.clientY : e.clientY - startY.current
      startY.current = null
      if (moved > threshold) onSwipe?.()
    },
    onPointerCancel: () => (startY.current = null),
  }
}

/* ---------------- 길안내 그림 (안내 종류마다 다른 그림) ---------------- */
const r1 = (n: number) => Math.round(n * 10) / 10
/** 시계 방향(1~12시) 끝점과 화살촉 — 12시가 위, 시계 방향으로 30도씩 */
function clockArrow(cx: number, cy: number, from: number, len: number, h: number, deg?: number) {
  const a = ((deg ?? h * 30) * Math.PI) / 180
  const sx = cx + from * Math.sin(a)
  const sy = cy - from * Math.cos(a)
  const tx = cx + len * Math.sin(a)
  const ty = cy - len * Math.cos(a)
  const head = (da: number) => {
    const b = a + Math.PI + da
    return `${r1(tx + 4.6 * Math.sin(b))} ${r1(ty - 4.6 * Math.cos(b))}`
  }
  return { start: `${r1(sx)} ${r1(sy)}`, tip: `${r1(tx)} ${r1(ty)}`, head: `M${head(-0.7)} L${r1(tx)} ${r1(ty)} L${head(0.7)}` }
}
const mirror = (side: 'left' | 'right') => (side === 'left' ? 'scale(-1 1) translate(-24 0)' : undefined)
const FAINT = { opacity: 0.4 }

/** 길안내 카드 네모 안 그림 */
export function GuideGlyph({ glyph, size = 30 }: { glyph: Glyph; size?: number }) {
  if (glyph.k === 'turn') return <Icon name={TURN_ICON[glyph.turn as Exclude<Turn, 'ic'>] ?? 'arrowUp'} size={size} strokeWidth={2.6} />
  let body: ReactNode
  let label: string | null = null
  switch (glyph.k) {
    case 'clock': {
      if (!glyph.rotary) {
        if (glyph.h === 6) return <Icon name="uturn" size={size} strokeWidth={2.6} />
        const c = clockArrow(12, 12, 0, 8.5, glyph.h)
        body = <path d={`M12 21.5V12L${c.tip}${c.head}`} />
      } else {
        // 회전 원(반지름 4) + 들어가는 길(아래) + 나가는 길(시계 방향).
        // 6시(되돌아가기)는 들어오는 길을 조금 오른쪽, 나가는 길을 조금 왼쪽으로 벌려서 겹치지 않게
        const back = glyph.h === 6
        const inn = clockArrow(12, 10.5, 4, 11, 6, back ? 158 : 180)
        const c = clockArrow(12, 10.5, 4, 10.5, glyph.h, back ? 205 : undefined)
        body = (
          <>
            <circle cx="12" cy="10.5" r="4" style={FAINT} />
            <path d={`M${inn.tip}L${inn.start}M${c.start}L${c.tip}${c.head}`} />
          </>
        )
      }
      break
    }
    case 'branch':
      // 본선(흐리게) + 갈라지는 화살표. 왼쪽은 좌우를 뒤집어요
      label = glyph.label
      body = (
        <g transform={mirror(glyph.side)}>
          <path d="M8 20V3" style={FAINT} />
          <path d="M8 20v-5.5c0-1.4.6-2.7 1.6-3.7L15.5 5M10.5 4.5h5.5V10" />
        </g>
      )
      break
    case 'overpass':
      // 가로지르는 도로(끊김) 위로 지나가는 화살표
      body = (
        <>
          <path d="M3 10h5.5M15.5 10H21M3 15h5.5M15.5 15H21" style={FAINT} />
          <path d="M12 21V4M8 8l4-4 4 4" />
        </>
      )
      break
    case 'underpass':
      // 가로지르는 도로(이어짐) 밑으로 지나가는 화살표
      body = (
        <>
          <path d="M3 10h18M3 15h18" style={FAINT} />
          <path d="M12 21v-4M12 8V3.5M8 7.5l4-4 4 4" />
        </>
      )
      break
    case 'side':
      // 고가도로 · 지하차도 본선(점선) 옆으로 빠지는 길
      body = (
        <g transform={mirror(glyph.side)}>
          <path d="M8 20V3" strokeDasharray="2.5 2.5" style={FAINT} />
          <path d="M8 20v-5.5c0-1.4.6-2.7 1.6-3.7L15.5 5M10.5 4.5h5.5V10" />
        </g>
      )
      break
    case 'keep':
      // 두 갈래 중 한쪽으로 직진
      body = (
        <g transform={mirror(glyph.side)}>
          <path d="M8 20v-9c0-2 1-3 3-4.5M8 11c0-2-1-3-3-4.5" style={FAINT} />
          <path d="M15.5 20V4.5M12 8l3.5-3.5L19 8" />
        </g>
      )
      break
    case 'merge':
      // 옆길이 본선으로 합쳐져요
      body = (
        <>
          <path d="M6 21c0-4 2.6-6.6 7.6-9.4" style={FAINT} />
          <path d="M14 21V4M10.5 7.5 14 4l3.5 3.5" />
        </>
      )
      break
    case 'ferry':
      body = (
        <>
          <path d="M3.5 13.5h17l-2.6 5.5H6.1z" />
          <path d="M7 13.5V9h10v4.5M12 9V5" />
          <path d="M3 21.5c1.5 0 1.5-.8 3-.8s1.5.8 3 .8 1.5-.8 3-.8 1.5.8 3 .8 1.5-.8 3-.8 1.5.8 3 .8" style={FAINT} />
        </>
      )
      break
  }
  return (
    <span className={`guide-glyph ${label ? 'guide-glyph--label' : ''}`}>
      <svg width={label ? size - 4 : size} height={label ? size - 4 : size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {body}
      </svg>
      {label && <b className="guide-glyph__label">{label}</b>}
    </span>
  )
}

/* ---------------- 길안내 카드 (화면 맨 위) ---------------- */
type Lane = LaneArrow
const LANE_ICON: Record<Lane, IconName> = {
  up: 'arrowUp',
  left: 'turnLeft',
  right: 'turnRight',
  uturn: 'uturn',
  'bear-left': 'bearLeft',
  'bear-right': 'bearRight',
  'up-left': 'straightLeft',
  'up-right': 'straightRight',
}
type NavCardProps = {
  maneuver: Maneuver | Turn
  title: string
  toll?: string
  distance: string
  /** '다음' 칸 (우회전 1.2km). 없으면 숨겨요 */
  next?: string | null
  /** 차로 안내 그림 — 길찾기가 실제 차로 정보를 주지 않아서, 도는 방향으로 왼쪽 · 오른쪽 차로만 밝게 해요 (lib/guidance laneHint) */
  lanes?: readonly Lane[]
  activeLanes?: number[]
  /** 그림 옆 글자: '오른쪽 차로로' */
  laneText?: string | null
  /** 안내 종류별 그림 (없으면 maneuver 의 기본 화살표) */
  glyph?: Glyph
  /** '다음' 칸 그림 */
  nextGlyph?: Glyph | null
}
const TURN_ICON: Record<Exclude<Maneuver | Turn, 'ic'>, IconName> = {
  right: 'turnRight',
  left: 'turnLeft',
  straight: 'arrowUp',
  uturn: 'uturn',
  arrive: 'flag',
  'bear-left': 'bearLeft',
  'bear-right': 'bearRight',
  rotary: 'roundabout',
  toll: 'toll',
  rest: 'rest',
  waypoint: 'pin',
}
export function NavCard({ maneuver, title, toll, distance, next, lanes = [], activeLanes = [], laneText, glyph, nextGlyph }: NavCardProps) {
  return (
    <section className={`nav-card nav-card--${maneuver}`} aria-label="길안내">
      <div className="nav-card__main">
        <div className="nav-card__tile">
          {glyph ? (
            <GuideGlyph glyph={glyph} />
          ) : maneuver === 'ic' ? (
            <span className="nav-card__ic">IC</span>
          ) : (
            <Icon name={TURN_ICON[maneuver]} size={28} strokeWidth={2.6} />
          )}
        </div>
        <div className="nav-card__text">
          <div className="nav-card__title">
            {title}
            {toll && <span className="nav-card__toll">{toll}</span>}
          </div>
          <div className="nav-card__distance">{distance}</div>
        </div>
        {next && (
          <div className="nav-card__next">
            <span>다음</span>
            <b>
              {nextGlyph && (
                <span className="nav-card__next-glyph">
                  <GuideGlyph glyph={nextGlyph} size={18} />
                </span>
              )}
              {next}
            </b>
          </div>
        )}
      </div>
      {lanes.length > 0 && (
        <div className="nav-card__lanes" role="img" aria-label={laneText ? `차로 안내: ${laneText} 이동` : '차로 안내'}>
          {lanes.map((l, i) => (
            <span key={i} className={`lane ${activeLanes.includes(i) ? 'lane--on' : ''}`}>
              <Icon name={LANE_ICON[l]} size={18} strokeWidth={2.4} />
            </span>
          ))}
          {laneText && <span className="nav-card__lane-text">{laneText}</span>}
        </div>
      )}
    </section>
  )
}

/* ---------------- 고속도로 모드: 앞으로 나올 IC · JC · 휴게소 · 톨게이트 ---------------- */
const STOP_BADGE: Record<HighwayStop['kind'], string> = { ic: 'IC', jc: 'JC', toll: '요금', rest: '휴' }
export function HighwayStops({ stops }: { stops: HighwayStop[] }) {
  if (!stops.length) return null
  // 먼 것이 위, 가까운 것이 아래 (티맵처럼 앞길을 아래에서 위로 읽어요)
  return (
    <section className="hw-stops" aria-label="앞으로 나올 고속도로 시설">
      {[...stops].reverse().map((s) => (
        <div key={s.key} className={`hw-stop hw-stop--${s.kind}`}>
          <span className="hw-stop__badge">{s.kind === 'rest' ? <Icon name="rest" size={14} strokeWidth={2.4} /> : STOP_BADGE[s.kind]}</span>
          <span className="hw-stop__name">{s.name}</span>
          <b className="hw-stop__dist">{formatDistance(s.distM)}</b>
        </div>
      ))}
    </section>
  )
}

/* ---------------- 코칭 카드 (주행 화면용, 위로 밀면 음소거) ---------------- */
type CoachingCardProps = {
  distance: string
  target: string
  message: string
  nextHint?: string | null
  /** 위로 스와이프했을 때 호출 → 코칭 음성 끄기 */
  onSwipeUp?: () => void
  style?: CSSProperties
}
export function CoachingCard({ distance, target, message, nextHint, onSwipeUp, style }: CoachingCardProps) {
  const swipe = useVerticalSwipe('up', 40, onSwipeUp)
  return (
    <section className="coach-card" aria-label="탄력주행 코칭 (위로 밀면 음성 끄기)" aria-live="polite" style={style} {...swipe}>
      <div className="coach-card__top">
        <span className="coach-card__badge">탄력주행 코칭</span>
        {nextHint && <span className="coach-card__badge">{nextHint}</span>}
      </div>
      <div className="coach-card__distance">
        {distance}
        <small>{target}</small>
      </div>
      <div className="coach-card__message">{message}</div>
    </section>
  )
}

/* ---------------- 코칭 알림 (정리표·주행 공용) ---------------- */
export type CoachingKind = 'camera' | 'toll' | 'curve' | 'congestion' | 'signal'
const KIND_ICON: Record<CoachingKind, IconName> = {
  camera: 'camera',
  toll: 'toll',
  curve: 'curve',
  congestion: 'congestion',
  signal: 'signal',
}
export function CoachingAlert({ kind, value, label, message }: { kind: CoachingKind; value: string; label: string; message: string }) {
  return (
    <div className="coach-alert">
      <span className="coach-alert__icon"><Icon name={KIND_ICON[kind]} size={24} /></span>
      <div>
        <div className="coach-alert__value">
          {value}
          <small>{label}</small>
        </div>
        <div className="coach-alert__message">{message}</div>
      </div>
    </div>
  )
}

export function StartHint({ children }: { children: ReactNode }) {
  return (
    <div className="start-hint">
      <Icon name="sound" size={16} />
      <span>{children}</span>
    </div>
  )
}

export function BumpChip({ children, live }: { children: ReactNode; live?: boolean }) {
  return (
    <div className={`bump-chip ${live ? 'bump-chip--live' : ''}`} role={live ? 'status' : undefined}>
      <Icon name="bump" size={18} />
      {children}
    </div>
  )
}

/** 코칭 음성을 끈 상태. 아래로 당기면 다시 켜져요 */
export function MutedBar({ onPullDown }: { onPullDown?: () => void }) {
  const swipe = useVerticalSwipe('down', 30, onPullDown)
  return (
    <div className="muted-bar" role="status" {...swipe}>
      <Icon name="mute" size={18} />
      <span>코칭 음성 꺼짐 · 화면 알림만 보여요</span>
      <button className="muted-bar__action" onClick={onPullDown}>
        <Icon name="chevronDown" size={14} strokeWidth={2.6} />
        당겨서 켜기
      </button>
    </div>
  )
}

/* ---------------- 속도 표지판 ---------------- */
/** limit 이 없으면(모르는 구간) 제한속도 표지판은 숨기고 현재 속도만 보여요 */
export function SpeedSign({ limit, current, large, camera }: { limit?: number | null; current: number; large?: boolean; camera?: boolean }) {
  // 제한속도와 같으면 괜찮고, 1이라도 넘으면 초과
  const over = !!limit && current > limit
  return (
    <div className="speed">
      {limit ? (
        <div className="speed__limit" aria-label={`단속 제한속도 ${limit}`}>{limit}</div>
      ) : camera ? (
        // 앞에 단속카메라가 있는데 제한속도 정보가 없을 때
        <div className="speed__limit speed__limit--unknown" aria-label="앞에 단속카메라">단속</div>
      ) : null}
      <div
        className={`speed__current ${large ? 'speed__current--lg' : ''} ${over ? 'speed__current--over' : ''}`}
        aria-label={`현재 속도 ${current}km/h${over ? ' (제한속도 초과)' : ''}`}
      >
        {current}
      </div>
    </div>
  )
}

/* ---------------- 하이패스 요금 표시 ---------------- */
export function HipassChip({ label, fee }: { label: string; fee: string }) {
  return (
    <div className="hipass">
      <b>하이패스</b> {label} {fee}
    </div>
  )
}

/* ---------------- 주행 하단 바 ---------------- */
const SWAP_MS = 5000 // 목적지 ↔ 현재 위치 바꾸는 간격
type BottomBarProps = {
  destName: string
  destArea: string
  /** 지금 달리는 도로 이름 (모르면 목적지만 보여요) */
  hereName?: string | null
  hereArea?: string | null
  arrive: string
  remainKm: number | string
  onRefresh?: () => void
  onMenu?: () => void
}
export function DriveBottomBar({ destName, destArea, hereName, hereArea, arrive, remainKm, onRefresh, onMenu }: BottomBarProps) {
  // 5초마다 목적지 ↔ 현재 위치를 번갈아 보여요
  const [showHere, setShowHere] = useState(false)
  //   (이름이 바뀔 때마다 처음부터 세지 않게 '이름이 있는지'만 봐요 — 고속도로에선 이름이 자주 바뀌어요)
  const hasHere = !!hereName
  useEffect(() => {
    if (!hasHere) return setShowHere(false)
    const t = setInterval(() => setShowHere((v) => !v), SWAP_MS)
    return () => clearInterval(t)
  }, [hasHere])
  const here = showHere && !!hereName

  // 누를 때마다 아이콘이 딱 한 바퀴 돌아요 (새로고침이 끝날 때까지 계속 돌지 않아요 — 누르는 즉시 바뀌니까요)
  const [spin, setSpin] = useState(0)
  const handleRefresh = () => {
    setSpin((n) => n + 1)
    onRefresh?.()
  }

  return (
    <footer className="drive-bar">
      <button
        key={spin}
        className={`drive-bar__btn ${spin ? 'drive-bar__btn--spin' : ''}`}
        onClick={handleRefresh}
        aria-label="현재 위치 새로고침"
      >
        <Icon name="refresh" size={28} strokeWidth={2.2} />
      </button>
      <div className="drive-bar__center">
        <div key={here ? 'here' : 'dest'} className="drive-bar__dest drive-bar__dest--swap" aria-live="off">
          {here ? (
            <>
              <span className="drive-bar__tag">현위치</span>
              {hereName} {hereArea && <small>{hereArea}</small>}
            </>
          ) : (
            <>
              {hereName && <span className="drive-bar__tag">목적지</span>}
              {destName} <small>{destArea}</small>
            </>
          )}
        </div>
        <div className="drive-bar__eta">
          {arrive}
          <span>{remainKm}km</span>
        </div>
      </div>
      {onMenu ? (
        <button className="drive-bar__btn" onClick={onMenu} aria-label="주행 세부설정">
          <Icon name="menu" size={28} strokeWidth={2.2} />
        </button>
      ) : (
        <span className="drive-bar__btn" />
      )}
    </footer>
  )
}

/* ---------------- 내 위치 버튼 ---------------- */
/** 주행 중 목적지 바꾸기 (왼쪽 아래 돋보기) */
export function SearchFab({ onClick, style }: { onClick?: () => void; style?: CSSProperties }) {
  return (
    <button type="button" className="locate-btn search-fab" onClick={onClick} aria-label="목적지 바꾸기" style={style}>
      <Icon name="search" size={22} strokeWidth={2.3} />
    </button>
  )
}

/** 모의 주행: 출발지 · 목적지 따로 고르기 */
export function SimTripBar({
  origin, destination, onOrigin, onDestination, style,
}: { origin: string; destination?: string; onOrigin: () => void; onDestination?: () => void; style?: CSSProperties }) {
  return (
    <div className="sim-trip" style={style} role="group" aria-label="모의 주행 출발지·목적지">
      <button type="button" onClick={onOrigin} aria-label={`모의 출발지 바꾸기 (지금: ${origin})`}>
        <span>출발</span>
        <b>{origin}</b>
      </button>
      {onDestination && (
        <button type="button" onClick={onDestination} aria-label={`모의 목적지 바꾸기 (지금: ${destination})`}>
          <span>도착</span>
          <b>{destination}</b>
        </button>
      )}
    </div>
  )
}

export function LocateButton({
  onClick,
  style,
  state = 'idle',
}: {
  onClick?: () => void
  style?: CSSProperties
  state?: 'idle' | 'locating' | 'tracking' | 'error'
}) {
  return (
    <button
      type="button"
      className={`locate-btn ${state !== 'idle' ? `locate-btn--${state}` : ''}`}
      onClick={onClick}
      aria-label="현재 위치로 이동"
      aria-pressed={state === 'tracking'}
      style={style}
    >
      <Icon name="locate" size={22} />
    </button>
  )
}

/* ---------------- 주행 방향 화살표 ---------------- */
export function NavArrow({ tone = 'lavender' }: { tone?: 'lavender' | 'mint' }) {
  return tone === 'mint' ? (
    <svg width="34" height="40" viewBox="0 0 34 40" aria-hidden>
      <path d="M17 0 34 40 17 31 0 40Z" fill="var(--mint)" />
    </svg>
  ) : (
    <svg width="40" height="46" viewBox="0 0 40 46" aria-hidden>
      <path d="M20 2 37 43 20 34 3 43Z" fill="#fff" stroke="var(--lavender)" strokeWidth="3" strokeLinejoin="round" />
    </svg>
  )
}

/** 코칭 음성 켜고 끄기 상태 (스와이프·버튼·세부설정·설정 화면이 같은 값을 써요) */
export function useCoachVoice() {
  const v = voiceSettings.useValue()
  return { on: v.coachOn, mute: () => updateVoice({ coachOn: false }), unmute: () => updateVoice({ coachOn: true }) }
}

/* ---------------- 모의 주행 속도 조절 (컴퓨터 확인용, ?sim=1 일 때만) ---------------- */
const SIM_STEP = 10
const SIM_MAX = 150
export function SimSpeedControl({
  value, onChange, style, label = '모의 속도', min = 0, step = SIM_STEP,
}: { value: number; onChange: (kmh: number) => void; style?: CSSProperties; label?: string; min?: number; step?: number }) {
  const set = (v: number) => onChange(Math.max(min, Math.min(SIM_MAX, v)))
  return (
    <div className="sim-speed" style={style} role="group" aria-label={label}>
      <button onClick={() => set(value - step)} disabled={value <= min} aria-label={`${label} ${step}km/h 내리기`}>−</button>
      <div className="sim-speed__value">
        <span>{label}</span>
        <b>{value}<small>km/h</small></b>
      </div>
      <button onClick={() => set(value + step)} disabled={value >= SIM_MAX} aria-label={`${label} ${step}km/h 올리기`}>+</button>
    </div>
  )
}
