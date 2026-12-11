// 주행 화면 전용 부품: 길안내 카드, 코칭 카드, 속도 표지판, 하단 바 등
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { updateVoice, voiceSettings } from '../../lib/voice'
import { Icon, type IconName } from '../ui'
import type { Maneuver } from '../../mocks/data'
import { formatDistance, splitDuration } from '../../lib/geo'
import { createStore } from '../../lib/store'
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
// 그림만 보고 바로 알 수 있게: 지하차도 · 고가도로는 옆에서 본 모양(내려가는 길 · 올라가는 길),
// 갈림길은 Y자에서 갈 쪽만 진하게, 회전교차로는 원을 도는 길까지 진하게 그려요. 헷갈릴 만한 것은 아래에 글자도 붙여요.
const r1 = (n: number) => Math.round(n * 10) / 10
const rad = (deg: number) => (deg * Math.PI) / 180
/** 12시가 위, 시계 방향 각도(도)에서 반지름 r 인 점 */
const at = (cx: number, cy: number, r: number, deg: number) => [r1(cx + r * Math.sin(rad(deg))), r1(cy - r * Math.cos(rad(deg)))] as const
/** 끝점 (tx, ty)에서 deg 방향으로 가는 화살표의 화살촉 */
function arrowHead(tx: number, ty: number, deg: number, len = 4.8, spread = 40) {
  const [ax, ay] = at(tx, ty, len, deg + 180 - spread)
  const [bx, by] = at(tx, ty, len, deg + 180 + spread)
  return `M${ax} ${ay}L${tx} ${ty}L${bx} ${by}`
}
const mirror = (side: 'left' | 'right') => (side === 'left' ? 'scale(-1 1) translate(-24 0)' : undefined)
const FAINT = { opacity: 0.35 }

/** n시 방향 화살표: 아래에서 올라와 가운데에서 그 각도로 꺾여요 (6시는 U턴 그림) */
function clockBody(h: number): ReactNode {
  const deg = h * 30
  const [cx, cy] = [12, 12.5]
  const [tx, ty] = at(cx, cy, 10, deg)
  return <path d={`M12 22.5V${cy}L${tx} ${ty}${arrowHead(tx, ty, deg, 5)}`} />
}

/** 회전교차로 · 로터리: 원(흐리게) + 아래로 들어와서 원을 따라 돌다가(진하게) n시 쪽으로 나가는 화살표.
 *  우리나라는 반시계 방향으로 돌아요 (아래 → 오른쪽 → 위 → 왼쪽). 6시는 거의 한 바퀴 돌아 왼쪽 아래로 나가요 */
function rotaryBody(h: number): ReactNode {
  const [cx, cy, r] = [12, 12, 4]
  const exit = h === 6 ? 210 : h * 30
  const enter = h === 6 ? 160 : 180
  const sweep = (((enter - exit) % 360) + 360) % 360 || 360 // 반시계로 도는 각도
  const [ex, ey] = at(cx, cy, r, enter)
  const [xx, xy] = at(cx, cy, r, exit)
  const [tx, ty] = at(cx, cy, 10.5, exit)
  return (
    <>
      <circle cx={cx} cy={cy} r={r} style={FAINT} />
      <path d={`M${ex} 22.5V${ey}A${r} ${r} 0 ${sweep > 180 ? 1 : 0} 0 ${xx} ${xy}L${tx} ${ty}${arrowHead(tx, ty, exit, 4.8)}`} />
    </>
  )
}

/**
 * 지하차도 · 고가도로 진입 / 옆길: 운전석에서 앞을 본 도로 그림 (티맵처럼, 색이 정해진 작은 풍경)
 *   지하차도 = 위로 가로지르는 찻길(차가 다니는 다리) 밑으로 내려가는 본선, 고가도로 = 땅보다 높이 올라가는 오르막(오른쪽 옆면이 보여요)
 *   오른쪽은 땅 높이로 쭉 가는 옆길. 흰 화살표(진한 테두리)가 가는 길로 — 옆길이면 본선 앞에서 오른쪽으로 휘어 빠져요.
 */
const SCENE = { sky: '#eef1f4', ground: '#5a6168', road: '#3d4349', wall: '#c4cad0', wall2: '#9aa2aa', hole: '#15191d', out: '#1d2a33' }
function RoadScene({ kind, take, side, size }: { kind: 'underpass' | 'overpass'; take: 'main' | 'side'; side: 'left' | 'right'; size: number }) {
  const c = SCENE
  const over = kind === 'overpass'
  const path =
    take === 'side'
      ? over
        ? 'M14 48V42C14 36 35 37 35 30V28'
        : 'M15 48V40C15 32 34 33 34 25V22'
      : over
        ? 'M14.5 48C14.5 36 16 22 16 14'
        : 'M15 48V31'
  const [hx, hy] = take === 'side' ? (over ? [35, 20] : [34, 13]) : over ? [16, 5] : [15, 22]
  const head = `M${hx} ${hy}L${hx - 7} ${hy + 9}H${hx + 7}Z`
  const dash = { stroke: '#fff', strokeDasharray: '3 2.6' }
  return (
    <svg className="road-scene" width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <g transform={side === 'left' ? 'translate(48 0) scale(-1 1)' : undefined}>
        <rect width="48" height="48" fill={c.sky} />
        {over ? (
          <>
            {/* 낮은 땅 + 오른쪽 옆길 */}
            <path d="M0 48V27H48V48Z" fill={c.ground} />
            <path d="M25 48H48V38L37 27H31Z" fill={c.road} />
            <path d="M38.5 47 34 28" strokeWidth={1.3} {...dash} />
            {/* 다리 아래 기둥 + 오르막 오른쪽 옆면 + 오르막 본선 */}
            <path d="M19.5 14V27M24 14V27" stroke={c.wall2} strokeWidth={2.6} />
            <path d="M25 48 22.5 6H26L27.5 27 26.5 48Z" fill={c.wall} />
            <path d="M22.5 6H26" stroke={c.wall2} strokeWidth={1.5} />
            <path d="M0 48H25L22.5 6H9Z" fill={c.road} />
            <path d="M0 22 9 6V9L0 28Z" fill={c.wall} />
            <path d="M12.5 47 15.4 8" strokeWidth={1.2} opacity={0.8} {...dash} />
          </>
        ) : (
          <>
            {/* 땅 + 오른쪽 옆길 */}
            <path d="M0 48V19H48V48Z" fill={c.ground} />
            <path d="M26 48H48V34L36 19H31Z" fill={c.road} />
            <path d="M38 47 33.6 20" strokeWidth={1.3} {...dash} />
            {/* 지하차도: 위로 가로지르는 찻길(다리 + 차) 밑 어두운 입구로, 옹벽 사이로 내려가는 본선 (터널과 달리 산 · 굴이 아니라 찻길 밑) */}
            <path d="M0 48H25L22.5 24H7.5Z" fill={c.road} />
            <path d="M0 28 7.5 24V25.5L0 40Z" fill={c.wall} />
            <path d="M25.5 48 22.5 24H25L29.5 48Z" fill={c.wall} />
            <path d="M5 24.5H25V18H5Z" fill={c.hole} />
            <path d="M0 12H31V18H0Z" fill={c.wall} />
            <path d="M0 12H31" stroke={c.wall2} strokeWidth={1.6} />
            <path d="M0 15H31" stroke={c.wall2} strokeWidth={0.8} strokeDasharray="2.5 2" />
            <path d="M17 12V9.4C17 8.6 17.6 8 18.4 8H20.3L21.8 6.4H25.2L26.6 8H27.4C28.2 8 28.8 8.6 28.8 9.4V12Z" fill={c.wall2} />
            <path d="M12.5 47 14.6 26" strokeWidth={1.2} opacity={0.8} {...dash} />
          </>
        )}
        {/* 흰 화살표 + 진한 테두리 */}
        <path d={path} stroke={c.out} strokeWidth={9} strokeLinejoin="round" />
        <path d={head} fill={c.out} stroke={c.out} strokeWidth={3.5} strokeLinejoin="round" />
        <path d={path} stroke="#fff" strokeWidth={5.4} strokeLinejoin="round" />
        <path d={head} fill="#fff" />
      </g>
    </svg>
  )
}

/** 길안내 카드 네모 안 그림 */
export function GuideGlyph({ glyph, size = 36 }: { glyph: Glyph; size?: number }) {
  // 큰 네모(흰 바탕)에서는 지하차도 · 고가도로를 도로 그림으로 (작은 '다음' 칸은 아래 선 그림)
  if (size >= 28 && (glyph.k === 'underpass' || glyph.k === 'overpass'))
    return <RoadScene kind={glyph.k} take="main" side="right" size={size + 8} />
  if (size >= 28 && glyph.k === 'side') return <RoadScene kind={glyph.via} take="side" side={glyph.side} size={size + 8} />
  if (glyph.k === 'turn') return <Icon name={TURN_ICON[glyph.turn as Exclude<Turn, 'ic'>] ?? 'arrowUp'} size={Math.round(size * 0.85)} strokeWidth={2.6} />
  let body: ReactNode
  let label: string | null = null
  switch (glyph.k) {
    case 'clock':
      if (!glyph.rotary && glyph.h === 6) return <Icon name="uturn" size={Math.round(size * 0.85)} strokeWidth={2.6} />
      body = glyph.rotary ? rotaryBody(glyph.h) : clockBody(glyph.h)
      break
    case 'branch':
      // 본선(흐리게)에서 한쪽으로 빠지는 화살표 + IC · JC · 출구 · 입구
      label = glyph.label
      body = (
        <g transform={mirror(glyph.side)}>
          <path d="M8 21.5V2.5" style={FAINT} />
          <path d="M8 21.5v-6c0-1.6.7-3 1.8-4L17 4M11.5 3.5H17.5V9.5" />
        </g>
      )
      break
    case 'overpass':
      // 옆에서 본 고가도로: 다리 위로 올라가는 길 (기둥 + 땅)
      label = '고가'
      body = (
        <>
          <path d="M1.5 21.5h21M10.5 13v8.5M15.5 8.5v13" style={FAINT} />
          <path d="M1.5 18.5h3c4.5 0 5.5-12 11-12h6" />
          <path d={arrowHead(21.5, 6.5, 90, 5)} />
        </>
      )
      break
    case 'underpass':
      // 옆에서 본 지하차도: 땅(위 선) 밑으로 내려가는 길
      label = '지하'
      body = (
        <>
          <path d="M1.5 5.5h21M9 5.5l2.5 3.5M13.5 5.5 16 9M18 5.5l2.5 3.5" style={FAINT} />
          <path d="M1.5 5.5h3c4.5 0 5.5 13 11 13h6" />
          <path d={arrowHead(21.5, 18.5, 90, 5)} />
        </>
      )
      break
    case 'side':
      // 고가도로 · 지하차도로 들어가지 않고 옆길(아래 일반 도로)로
      label = '옆길'
      body = (
        <g transform={mirror(glyph.side)}>
          <path d="M8 21.5V2.5" strokeDasharray="2.5 3" style={FAINT} />
          <path d="M8 21.5v-6c0-1.6.7-3 1.8-4L17 4M11.5 3.5H17.5V9.5" />
        </g>
      )
      break
    case 'keep':
      // Y자 갈림길에서 갈 쪽(진하게)으로
      body = (
        <g transform={mirror(glyph.side)}>
          <path d="M12 13.5 6 7.5V2.5" style={FAINT} />
          <path d="M12 22V13.5l6-6V2.5M14.6 5.6 18 2.2l3.4 3.4" />
        </g>
      )
      break
    case 'merge':
      // 두 길이 하나로: 내가 가는 길(진하게)이 옆 길(흐리게)과 합쳐져서 위로
      label = '합류'
      body = (
        <>
          <path d="M19 21.5c0-4.5-2.5-6.5-7-9" style={FAINT} />
          <path d="M5 21.5c0-4.5 2.5-6.5 7-9V3M8.5 6.5 12 3l3.5 3.5" />
        </>
      )
      break
    case 'ferry':
      label = '페리'
      body = (
        <>
          <path d="M3.5 13.5h17l-2.6 5.5H6.1z" />
          <path d="M7 13.5V9h10v4.5M12 9V5" />
        </>
      )
      break
  }
  return (
    <span className={`guide-glyph ${label ? 'guide-glyph--label' : ''}`}>
      <svg width={label ? size - 10 : size} height={label ? size - 10 : size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {body}
      </svg>
      {label && <b className="guide-glyph__label">{label}</b>}
    </span>
  )
}

/* ---------------- 길안내 카드 (화면 맨 위) ---------------- */
type Lane = LaneArrow
const LANE_ICON: Record<Exclude<Lane, 'none'>, IconName> = {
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
  /** 차로 안내 — 길찾기가 실제 차로 정보를 주지 않아서, 지어낸 차로 없이 도는 방향 화살표 하나 + '오른쪽 차로로' (lib/guidance laneHint) */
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
                  <GuideGlyph glyph={nextGlyph} size={20} />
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
              {l !== 'none' && <Icon name={LANE_ICON[l]} size={18} strokeWidth={2.4} />}
            </span>
          ))}
          {laneText && <span className="nav-card__lane-text">{laneText}</span>}
        </div>
      )}
    </section>
  )
}

/* ---------------- 차로 안내 (화면 가운데 아래, 티맵처럼) ---------------- */
/** 위 길안내 카드의 차로 그림을 하단 바 바로 위 가운데에도 크게 보여 줘요 (운전 중 시선이 닿는 곳) */
export function LaneBar({ lanes, active, distance }: { lanes: readonly Lane[]; active: number[]; distance?: string }) {
  if (!lanes.length) return null
  return (
    <div className="lane-bar" role="img" aria-label={`차로 안내${distance ? ` · ${distance} 앞` : ''}`}>
      {distance && <span className="lane-bar__dist">{distance}</span>}
      {lanes.map((l, i) => (
        <span key={i} className={`lane-bar__lane ${active.includes(i) ? 'lane-bar__lane--on' : ''}`}>
          {l !== 'none' && <Icon name={LANE_ICON[l]} size={22} strokeWidth={2.6} />}
        </span>
      ))}
    </div>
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

/** 도착 시각: '오후 3:42' — '오전 · 오후'는 숫자의 반 크기로 */
function ArriveText({ text }: { text: string }) {
  const m = text.match(/^(오전|오후)\s*(.+)$/)
  if (!m) return <>{text}</>
  return (
    <>
      <span className="drive-bar__ampm">{m[1]}</span>
      {m[2]}
    </>
  )
}

/** 남은 시간: '1시간 37분' (1시간 안 되면 '37분') — 숫자는 크게, 시간 · 분은 작게 */
function DurationText({ seconds }: { seconds?: number | null }) {
  if (seconds == null) return <>--분</>
  const { h, m } = splitDuration(seconds)
  return (
    <>
      {h > 0 && (
        <>
          {h}
          <small>시간</small>{' '}
        </>
      )}
      {m}
      <small>분</small>
    </>
  )
}

/* ---------------- 주행 하단 바 ---------------- */
const SWAP_MS = 5000 // 목적지 ↔ 현재 위치 바꾸는 간격
/** 아래 시간 칸: 도착 예정 시각('오후 3:38') ↔ 남은 시간('02:25 소요'). 누를 때마다 바뀌고, 고른 쪽을 기억해요 */
export const etaView = createStore<{ mode: 'arrive' | 'left' }>('soz.etaView', { mode: 'arrive' })
type BottomBarProps = {
  destName: string
  destArea: string
  /** 지금 달리는 도로 이름 (모르면 목적지만 보여요) */
  hereName?: string | null
  hereArea?: string | null
  arrive: string
  /** 남은 시간(초) — 시간 칸을 누르면 '02:25 소요'로 보여요. 모르면 '--:--' */
  remainS?: number | null
  remainKm: number | string
  onRefresh?: () => void
  onMenu?: () => void
}
export function DriveBottomBar({ destName, destArea, hereName, hereArea, arrive, remainS, remainKm, onRefresh, onMenu }: BottomBarProps) {
  const etaMode = etaView.useValue().mode
  const toggleEta = () => etaView.set((v) => ({ mode: v.mode === 'arrive' ? 'left' : 'arrive' }))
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
        <button
          type="button"
          className="drive-bar__eta"
          onClick={toggleEta}
          aria-label={etaMode === 'arrive' ? '도착 예정 시각 (누르면 남은 시간)' : '남은 시간 (누르면 도착 예정 시각)'}
        >
          <b key={etaMode} className="drive-bar__time">
            {etaMode === 'arrive' ? (
              <ArriveText text={arrive} />
            ) : (
              <DurationText seconds={remainS} />
            )}
          </b>
          <span>{remainKm}km</span>
        </button>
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
