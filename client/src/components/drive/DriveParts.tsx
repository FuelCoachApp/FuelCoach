// 주행 화면 전용 부품: 길안내 카드, 코칭 카드, 속도 표지판, 하단 바 등
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { updateVoice, voiceSettings } from '../../lib/voice'
import { Icon, type IconName } from '../ui'
import { SheetIcon, type SheetIconName } from './guideIcons'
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

/** 팀 아이콘 시트에 있는 그림이면 그 이름 (없으면 null → 아래 예전 그림) */
function sheetNameOf(glyph: Glyph): SheetIconName | null {
  switch (glyph.k) {
    case 'turn': {
      const m: Partial<Record<Turn, SheetIconName>> = {
        straight: 'straight', left: 'left', right: 'right', uturn: 'uturn', 'bear-left': 'bearLeft', 'bear-right': 'bearRight',
        arrive: 'arrive', toll: 'toll', rest: 'rest', ic: 'ic',
      }
      return m[glyph.turn] ?? null
    }
    case 'underpass':
      return 'underpass'
    case 'overpass':
      return 'overpass'
    case 'side':
      return 'side'
    case 'keep':
      return glyph.side === 'right' ? 'keepRight' : 'keepLeft'
    case 'merge':
      return 'merge'
    case 'ferry':
      return 'ferry'
    case 'branch': {
      const R = glyph.side === 'right'
      if (glyph.label === 'JC') return R ? 'jcRight' : 'jcLeft'
      if (glyph.label === 'IC') return R ? 'icRight' : 'icLeft'
      if (glyph.io === 'in' || glyph.label === '입구') return R ? 'entryRight' : 'entryLeft'
      return R ? 'exitRight' : 'exitLeft'
    }
    case 'clock':
      if (!glyph.rotary && glyph.h === 6) return 'uturn'
      return glyph.rotary && glyph.h === 1 ? 'rotary1' : null
  }
  return null
}

/** 길안내 카드 네모 안 그림 */
export function GuideGlyph({ glyph, size = 36 }: { glyph: Glyph; size?: number }) {
  // 팀 아이콘 시트에 있는 그림이 먼저 (큰 네모는 칸 그대로, 작은 줄은 그림만 크게)
  const sheet = sheetNameOf(glyph)
  if (sheet) return <SheetIcon name={sheet} size={size >= 27 ? size + 12 : size + 2} tight={size < 27} />
  // 큰 네모(흰 바탕)에서는 지하차도 · 고가도로를 도로 그림으로 (작은 '다음' 칸은 아래 선 그림)
  if (size >= 28 && (glyph.k === 'underpass' || glyph.k === 'overpass'))
    return <RoadScene kind={glyph.k} take="main" side="right" size={size + 8} />
  if (size >= 28 && glyph.k === 'side') return <RoadScene kind={glyph.via} take="side" side={glyph.side} size={size + 8} />
  // 도착: 파란 핀 + '도착' (티맵처럼)
  if (glyph.k === 'turn' && glyph.turn === 'arrive' && size >= 28)
    return (
      <span className="guide-arrive" aria-label="도착">
        <svg width={size - 6} height={size - 6} viewBox="0 0 32 32" aria-hidden="true">
          <path d="M16 30C9 21.6 6 17.4 6 12.6a10 10 0 0 1 20 0c0 4.8-3 9-10 17.4z" fill="#3779D9" />
        </svg>
        <b>도착</b>
      </span>
    )
  if (glyph.k === 'turn') return <Icon name={TURN_ICON[glyph.turn as Exclude<Turn, 'ic'>] ?? 'arrowUp'} size={Math.round(size * 0.85)} strokeWidth={2.6} />
  let body: ReactNode
  let label: string | null = null
  let shield: 'IN' | 'OUT' | null = null
  switch (glyph.k) {
    case 'clock':
      if (!glyph.rotary && glyph.h === 6) return <Icon name="uturn" size={Math.round(size * 0.85)} strokeWidth={2.6} />
      body = glyph.rotary ? rotaryBody(glyph.h) : clockBody(glyph.h)
      break
    case 'branch':
      // 본선(흐리게)에서 한쪽으로 빠지는 화살표 + IC · JC · 출구 · 입구 (고속도로 출입구는 IN · OUT 방패 표지)
      label = glyph.label
      if (glyph.io && glyph.label !== 'JC') shield = glyph.io === 'in' ? 'IN' : 'OUT'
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
      {shield && size >= 28 ? (
        <svg className="guide-glyph__shield" width="26" height="22" viewBox="0 0 34 30" aria-label={shield}>
          <path d="M2 4Q17 0 32 4V16Q32 25 17 29Q2 25 2 16Z" fill={shield === 'IN' ? '#2C4FA8' : '#2C4FA8'} stroke="#fff" strokeWidth="2" />
          <path d="M3.5 5Q17 1.6 30.5 5V9H3.5Z" fill="#D8343A" />
          <text x="17" y="22" textAnchor="middle" fontSize={shield === 'IN' ? 12 : 10} fontWeight="900" fill="#fff">{shield}</text>
        </svg>
      ) : (
        label && <b className="guide-glyph__label">{label}</b>
      )}
    </span>
  )
}

/* ---------------- 길안내 카드 (화면 맨 위) ---------------- */
type Lane = LaneArrow
const LANE_SHEET: Record<Exclude<Lane, 'none'>, SheetIconName> = {
  up: 'laneStraight',
  left: 'laneLeft',
  right: 'laneRight',
  uturn: 'laneUturn',
  'bear-left': 'laneBearLeft',
  'bear-right': 'laneBearRight',
  'up-left': 'laneStraightLeft',
  'up-right': 'laneStraightRight',
}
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
  /** 아래 줄: 그다음 안내들 */
  followers?: NavFollower[]
  /** 안내 종류별 그림 (없으면 maneuver 의 기본 화살표) */
  glyph?: Glyph
  /** 따라갈 노면 색깔 유도선 — 카드에 색 띠 + 가야 할 차로 칸을 이 색으로 */
  guideLine?: { name: string; color: string } | null
  /** 카드 색 바꾸기: hipass 하늘빛 파랑 · arrive 짙은 파랑 · waypoint 보라 */
  variant?: 'hipass' | 'arrive' | 'waypoint'
  /** 카드 오른쪽 아래 차로 칸 (Frame 39) — 가야 할 차로는 초록(유도선이 있으면 그 색), 나머지 회색 */
  lanes?: { lanes: readonly Lane[]; active: number[]; hipass?: boolean } | null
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
/** 길안내 카드 아래 줄: 그다음 안내들 (그림 + 앞 안내에서 몇 m), 코칭 지점이면 잎 표시 */
export type NavFollower = { glyph: Glyph; distance: string; leaf?: boolean }

export function NavCard({ maneuver, title, toll, distance, followers = [], glyph, variant, guideLine, lanes }: NavCardProps) {
  return (
    <section
      className={`nav-card nc nav-card--${maneuver} ${variant ? `nav-card--v-${variant}` : ''}`}
      style={guideLine ? ({ '--lane-on': guideLine.color } as CSSProperties) : undefined}
      aria-label="길안내"
    >
      <div className="nc__head">
        <div className="nc__tile">
          {glyph ? (
            <GuideGlyph glyph={glyph} size={27} />
          ) : maneuver === 'ic' ? (
            <span className="nav-card__ic">IC</span>
          ) : (
            <Icon name={TURN_ICON[maneuver]} size={24} strokeWidth={2.6} />
          )}
        </div>
        <div className="nc__text">
          <div className="nc__distance">{distance}</div>
          <div className="nc__title">
            {title}
            {toll && <span className="nav-card__toll">{toll}</span>}
          </div>
        </div>
      </div>
      {(followers.length > 0 || !!lanes?.lanes.length) && (
        <div className="nc__body">
          <div className="nc__rows">
            {followers.map((f, i) => (
              <div key={i} className="nc__row">
                <span className="nc__leaf" aria-label={f.leaf ? '탄력주행 코칭 지점' : undefined}>
                  {f.leaf && (
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 19c0-9 6-14 15-14 0 9-5 15-14 15" />
                      <path d="M5 19 13 11" />
                    </svg>
                  )}
                </span>
                <span className="nc__row-glyph">
                  <GuideGlyph glyph={f.glyph} size={22} />
                </span>
                <b>{f.distance}</b>
              </div>
            ))}
          </div>
          {lanes && <LaneTiles lanes={lanes.lanes} active={lanes.active} hipass={lanes.hipass} />}
        </div>
      )}
      {guideLine && (
        <div className="nav-card__guideline" aria-label={`${guideLine.name} 유도선을 따라가세요`}>
          <span className="nav-card__guideline-bar" style={{ background: guideLine.color }} />
          <b>{guideLine.name} 유도선</b> 따라가세요
        </div>
      )}
    </section>
  )
}

/* ---------------- 차로 칸 (Frame 39): 길안내 카드 오른쪽 아래 · 화면 가운데 아래 같은 모양 ---------------- */
/** 차로마다 둥근 네모 칸: 가야 할 차로는 초록(--lane-on, 노면 유도선 색), 나머지 회색. 회전 앞이 아니면(갈 차로 없음) 모두 회색 */
/** hipass: 톨게이트 하이패스 차로 — 화살표 대신 차로 번호(1 · 2 · 3 …), 하이패스 차로는 파란색 */
export function LaneTiles({ lanes, active, big, hipass }: { lanes: readonly Lane[]; active: number[]; big?: boolean; hipass?: boolean }) {
  if (!lanes.length) return null
  const label = hipass ? `톨게이트 차로 ${lanes.length}개${active.length ? ` · 하이패스 ${active.map((i) => i + 1).join(', ')}차로` : ''}` : `차로 ${lanes.length}개${active.length ? ` · ${active.map((i) => i + 1).join(', ')}차로로` : ''}`
  return (
    <span className={`lane-tiles ${big ? 'lane-tiles--big' : ''} ${hipass ? 'lane-tiles--hipass' : ''}`} role="img" aria-label={label}>
      {lanes.map((l, i) => (
        <span key={i} className={`lane-tiles__lane ${active.includes(i) ? 'lane-tiles__lane--on' : ''}`}>
          {hipass ? <b className="lane-tiles__num">{i + 1}</b> : <SheetIcon name={LANE_SHEET[l === 'none' ? 'up' : l]} size={big ? 22 : 17} tight />}
        </span>
      ))}
    </span>
  )
}

/* ---------------- 차로 띠 (화면 가운데 아래 — Frame 39 차로 칸과 같은 모양) ---------------- */
/**
 * 길안내 카드는 깔끔하게 두고, 차로는 그 아래 검은 띠에 티맵처럼 늘 보여 줘요 (lib/osmLanes)
 *   [↑ ┊ ↑ ┊ ↑ ┊ ↱]  차로마다 화살표, 차로 사이 점선, 가야 할 차로 화살표만 밝은 연두(노면 색깔 유도선이 있으면 그 색)
 *   회전 600m(고속도로 1.2km) 앞부터 갈 차로를 켜고 '1차로로', 그 밖에는 지금 달리는 길의 차로만
 */
export function LaneStrip({ lanes, active, text, color, bottom, hipass }: { lanes: readonly Lane[]; active: number[]; text?: string | null; color?: string | null; /** 화면 가운데 아래(내 위치 밑)에 한 번 더 */ bottom?: boolean; /** 톨게이트 하이패스 차로 (번호 · 파란색) */ hipass?: boolean }) {
  if (!lanes.length) return null
  return (
    <div
      className={`lane-strip ${active.length ? 'lane-strip--turn' : ''} ${bottom ? 'lane-strip--bottom' : ''}`}
      style={color ? ({ '--lane-on': color } as CSSProperties) : undefined}
      role="img"
      aria-label={text ? `차로 안내: ${text} 이동` : `차로 ${lanes.length}개`}
    >
      <LaneTiles lanes={lanes} active={active} big={bottom} hipass={hipass} />
      {text && !bottom && <b className="lane-strip__text">{text}</b>}
    </div>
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
  // 가까운 것이 위, 먼 것이 아래 (위에서부터 만나는 순서대로)
  return (
    <section className="hw-stops" aria-label="앞으로 나올 고속도로 시설">
      {stops.map((s) => (
        <div key={s.key} className={`hw-stop hw-stop--${s.kind}`}>
          <span className="hw-stop__badge">{s.kind === 'rest' ? <Icon name="rest" size={14} strokeWidth={2.4} /> : STOP_BADGE[s.kind]}</span>
          <span className="hw-stop__name">{s.name}</span>
          <b className="hw-stop__dist">{formatDistance(s.distM)}</b>
        </div>
      ))}
    </section>
  )
}

const round10m = (m: number) => (m < 1000 ? Math.max(0, Math.round(m / 10) * 10) : m)

/** GPS/모의 주행 위치 갱신(0.5~1초) 사이에도 현재 속도를 보간해 20m씩 건너뛰지 않고 10m 단위로 차근차근 줄어들게 해요 */
function useSmoothDistanceM(distM: number | null | undefined, speedKmh = 0): number | null {
  const anchor = useRef<{ base: number; at: number } | null>(null)
  const shownRef = useRef<number | null>(distM != null && distM > 0 ? round10m(distM) : null)
  const [shown, setShown] = useState<number | null>(shownRef.current)
  const speedRef = useRef(speedKmh)
  speedRef.current = speedKmh

  useEffect(() => {
    if (distM == null || !Number.isFinite(distM) || distM <= 0) {
      anchor.current = null
      shownRef.current = null
      setShown(null)
      return
    }
    const now = performance.now()
    anchor.current = { base: distM, at: now }
    const next = round10m(distM)
    // 같은 카메라 접근 중 감속으로 10~20m 정도만 뒤처진 추정치라면 숫자가 거꾸로 튀지 않게 잠깐 유지해요
    if (shownRef.current === null || next < shownRef.current || next - shownRef.current > 20 || speedRef.current < 3) {
      shownRef.current = next
      setShown(next)
    }
  }, [distM])

  const active = distM != null && distM > 0 && distM < 1000 && speedKmh >= 3
  useEffect(() => {
    if (!active) return
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const a = anchor.current
      if (!a) return
      const dt = Math.min(1.5, Math.max(0, (performance.now() - a.at) / 1000))
      const mps = Math.max(0, speedRef.current) / 3.6
      const est = round10m(Math.max(0, a.base - mps * dt))
      if (shownRef.current === null || est < shownRef.current) {
        shownRef.current = est
        setShown(est)
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [active])

  return shown
}

/* ---------------- 코칭 카드 (주행 화면용, 위로 밀면 음소거) ---------------- */
type CoachingCardProps = {
  distance: string
  target: string
  message: string
  nextHint?: string | null
  /** 단속카메라 등 10m 단위 실시간 카운트다운이 필요할 때 넘겨요 */
  liveDistM?: number | null
  liveSpeedKmh?: number
  /** 위로 스와이프했을 때 호출 → 코칭 음성 끄기 */
  onSwipeUp?: () => void
  style?: CSSProperties
  /** 왼쪽 위 이름표 (기본 '탄력주행 코칭', 막힘 없는 길은 '정속 주행 코칭') */
  badge?: string
}
export function CoachingCard({ distance, target, message, nextHint, liveDistM, liveSpeedKmh = 0, onSwipeUp, style, badge = '탄력주행 코칭' }: CoachingCardProps) {
  const swipe = useVerticalSwipe('up', 40, onSwipeUp)
  const smoothM = useSmoothDistanceM(liveDistM, liveSpeedKmh)
  const shownDistance = smoothM != null ? formatDistance(smoothM) : distance
  return (
    <section className="coach-card" aria-label={`${badge} (위로 밀면 음성 끄기)`} aria-live="polite" style={style} {...swipe}>
      <div className="coach-card__top">
        <span className="coach-card__badge">{badge}</span>
        {nextHint && (
          <span className="coach-card__badge">
            {/^다음/.test(nextHint) ? (
              <>
                <small className="coach-card__badge-pre">다음 ·</small> {nextHint.replace(/^다음\s*[·:]?\s*/, '')}
              </>
            ) : (
              nextHint
            )}
          </span>
        )}
      </div>
      <div className="coach-card__distance" style={smoothM != null ? { fontVariantNumeric: 'tabular-nums' } : undefined}>
        {shownDistance}
        <small>{target}</small>
      </div>
      {/* 무엇을 할지(발을 떼세요 …)는 음성으로 들려줘요 — 카드는 거리 · 대상만 크게 */}
      <span className="sr-only">{message}</span>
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
export function SpeedSign({
  limit,
  current,
  speedKmh,
  large,
  camera,
  distM,
  signal,
}: {
  limit?: number | null
  current: number
  /** 실제 GPS 속도(km/h) — 단속카메라 남은 거리를 10m 단위로 부드럽게 카운트다운할 때 써요 */
  speedKmh?: number
  large?: boolean
  camera?: boolean
  /** 카메라까지 남은 거리 — 표지 아래 빨간 칸 (티맵처럼, 10m 단위) */
  distM?: number | null
  /** 신호 · 과속 겸용 카메라: 표지 위에 신호등 */
  signal?: boolean
}) {
  // 제한속도와 같으면 괜찮고, 1이라도 넘으면 초과
  const over = !!limit && current > limit
  // 제한속도 표지 (피그마 Frame 40): 흰 원 + 빨간 테두리, 오른쪽 아래로 빠져나온 빨간 꼬리 칸에 남은 거리 (10m 단위)
  const smoothDist = useSmoothDistanceM(distM, speedKmh ?? current)
  const showDist = smoothDist != null && smoothDist > 0
  const distText = showDist ? formatDistance(smoothDist) : ''
  const sign =
    limit || camera ? (
      <svg
        className="speed__svg"
        width={showDist ? 98 : 64}
        height="64"
        viewBox={showDist ? '0 0 194 127' : '0 0 127 127'}
        role="img"
        aria-label={limit ? `${camera ? '단속 ' : ''}제한속도 ${limit}${signal ? ' · 신호 단속' : ''}${showDist ? ` · ${distText} 앞` : ''}` : '앞에 단속카메라'}
      >
        {showDist && <path d="M111.058 88.5654H194V126.522H66.0723L89.5449 111.058L103.326 101.921L111.058 88.5654Z" fill="#FF0000" />}
        <circle cx="63.2609" cy="63.2609" r="58.3406" fill="#fff" stroke="#FF0000" strokeWidth="9.84059" />
        <text x="63.26" y="63.26" dy={limit ? '0.36em' : '0.36em'} textAnchor="middle" fontSize={limit ? (String(limit).length >= 3 ? 46 : 54) : 30} fontWeight="900" fill="#000" letterSpacing="-1">
          {limit ?? '단속'}
        </text>
        {showDist && (
          <text x="149" y="108" dy="0.36em" textAnchor="middle" fontSize="23" fontWeight="800" fill="#fff" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {distText}
          </text>
        )}
      </svg>
    ) : null
  return (
    <div className="speed">
      {sign && (
        <div className="speed__sign">
          {signal && (
            <span className="speed__signal" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
          {sign}
        </div>
      )}
      <div
        className={`speed__current ${large ? 'speed__current--lg' : ''} ${over ? 'speed__current--over' : ''}`}
        aria-label={`현재 속도 ${current}km/h${over ? ' (제한속도 초과)' : ''}`}
      >
        {current}
      </div>
    </div>
  )
}

/* ---------------- 주의 표지 (방지턱 · 어린이 보호구역 · 급커브) — 삼각 표지 + 남은 거리 (티맵처럼) ---------------- */
export type HazardKind = 'BUMP' | 'SCHOOL_ZONE' | 'CURVE'
const HAZARD_NAME: Record<HazardKind, string> = { BUMP: '과속방지턱', SCHOOL_ZONE: '어린이 보호구역', CURVE: '급커브' }
export function HazardSign({ kind, distM }: { kind: HazardKind; distM: number }) {
  return (
    <div className="hazard" aria-label={`${HAZARD_NAME[kind]} ${formatDistance(distM)} 앞`}>
      <svg width="66" height="59" viewBox="0 0 58 52" aria-hidden="true">
        <path d="M29 3 55 48H3Z" fill="#FFD43B" stroke="#E03131" strokeWidth="5" strokeLinejoin="round" />
        {kind === 'BUMP' && <path d="M13 40H45M18 40C18 31 40 31 40 40" stroke="#15191D" strokeWidth="3.4" fill="none" strokeLinecap="round" />}
        {kind === 'CURVE' && <path d="M24.5 42V35C24.5 30 32 30 32 25V19.5M29 22 32 18.5 35 22" stroke="#15191D" strokeWidth="3.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        {kind === 'SCHOOL_ZONE' && (
          <g fill="#15191D">
            <circle cx="24" cy="21" r="3.2" />
            <circle cx="34" cy="23" r="2.8" />
            <path d="M21 26h6l2 8-2 8h-3l1.5-7-3-1zM32 27h5l1 7-2 7h-3l1-6-2-2z" />
          </g>
        )}
      </svg>
      <span className="speed__dist">{formatDistance(distM)}</span>
    </div>
  )
}

/* ---------------- 오른쪽 세로 진행 막대 — 출발(아래) → 도착(위), 정체 색 + 지금 내 위치 (티맵처럼) ---------------- */
export function RouteProgress({ along, total, segs }: { along: number; total: number; segs: { from: number; to: number; color: string }[] }) {
  if (!(total > 0)) return null
  const pct = (m: number) => `${Math.max(0, Math.min(100, (m / total) * 100))}%`
  return (
    <div className="route-progress" role="img" aria-label={`경로 ${Math.round((along / total) * 100)}% 지남`}>
      {segs.map((s, i) => (
        <span key={i} className="route-progress__seg" style={{ bottom: pct(s.from), height: `calc(${pct(s.to - s.from)} + 1px)`, background: s.color }} />
      ))}
      <span className="route-progress__done" style={{ height: pct(along) }} />
      <span className="route-progress__flag" />
      <span className="route-progress__me" style={{ bottom: pct(along) }} />
    </div>
  )
}

/* ---------------- 고속도로 출구 패널 — 오른쪽에 'OO IC 961m EXIT' (티맵처럼) ---------------- */
export function ExitPanel({ name, distance }: { name: string; distance: string }) {
  return (
    <div className="exit-panel" aria-label={`${name} 출구 ${distance}`}>
      <div className="exit-panel__top">
        <span className="exit-panel__name">{name}</span>
        <span className="exit-panel__badge">EXIT</span>
      </div>
      <b className="exit-panel__dist">{distance}</b>
    </div>
  )
}

/* ---------------- 음성 명령 버튼 (티맵 마이크처럼) — 브라우저 음성 인식(Web Speech)이 없으면 숨겨요 ---------------- */
type Recog = { lang: string; interimResults: boolean; maxAlternatives: number; start: () => void; stop: () => void; onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null }
export function VoiceCommandButton({ onText, onError, style }: { onText: (text: string) => void; onError?: (msg: string) => void; style?: CSSProperties }) {
  const Ctor = typeof window !== 'undefined' ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) : null
  const [on, setOn] = useState(false)
  const recRef = useRef<Recog | null>(null)
  useEffect(() => () => recRef.current?.stop(), [])
  if (!Ctor) return null
  const start = () => {
    if (on) {
      recRef.current?.stop()
      return
    }
    const rec: Recog = new Ctor()
    rec.lang = 'ko-KR'
    rec.interimResults = false
    rec.maxAlternatives = 1
    rec.onresult = (e) => {
      const text = String(e.results?.[0]?.[0]?.transcript ?? '').trim()
      if (text) onText(text)
    }
    rec.onerror = (e) => {
      const err = String(e?.error ?? '')
      if (err === 'not-allowed' || err === 'service-not-allowed') onError?.('마이크 권한을 허용해 주세요.')
      else if (err !== 'no-speech' && err !== 'aborted') onError?.('음성을 알아듣지 못했어요.')
    }
    rec.onend = () => setOn(false)
    recRef.current = rec
    try {
      rec.start()
      setOn(true)
    } catch {
      setOn(false)
    }
  }
  return (
    <button type="button" className={`voice-btn ${on ? 'voice-btn--on' : ''}`} onClick={start} style={style} aria-label={on ? '듣는 중 · 누르면 멈춰요' : '음성 명령'}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
      </svg>
    </button>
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
  /** 목적지 이름만 보여요 (주소 같은 세부 위치는 안 보여요) */
  destName: string
  destArea?: string
  /** 지금 있는 곳 — 달리는 도로 이름이나 동네 이름 하나만 보여요 (모르면 목적지만 보여요) */
  hereName?: string | null
  hereArea?: string | null
  arrive: string
  /** 남은 시간(초) — 시간 칸을 누르면 '02:25 소요'로 보여요. 모르면 '--:--' */
  remainS?: number | null
  remainKm: number | string
  onRefresh?: () => void
  onMenu?: () => void
  /** 경로 진행률 0~1 — 카드 위 진행선 (지나온 길 회색 · 남은 길 보라) */
  progress?: number | null
  /** 진행선 위 혼잡 구간 (0~1 비율, 서행 노랑 · 정체 빨강 …) */
  traffic?: { from: number; to: number; color: string }[]
}
export function DriveBottomBar({ destName, hereName, arrive, remainS, remainKm, onRefresh, onMenu, progress, traffic }: BottomBarProps) {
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

  // 도착 시각: '오후' 작게 + '09:43' 크게 (피그마 Frame 41)
  const arriveAt = remainS != null ? new Date(Date.now() + remainS * 1000) : null
  const ampm = arriveAt ? (arriveAt.getHours() < 12 ? '오전' : '오후') : null
  const clock = arriveAt ? `${String(arriveAt.getHours() % 12 || 12).padStart(2, '0')}:${String(arriveAt.getMinutes()).padStart(2, '0')}` : arrive
  const leftText = remainS != null ? durationShort(remainS) : '--분'
  const placeTag = here || hereName ? '현위치' : '목적지'
  const placeName = hereName || destName
  const pct = progress != null && Number.isFinite(progress) ? Math.min(100, Math.max(0, progress * 100)) : null

  // 아래 카드 (피그마 Frame 41): 위에 경로 진행선, 왼쪽 새로고침 · 오른쪽 메뉴, 가운데 현위치 + 도착 시각 · 남은 거리
  //   시각을 누르면 도착 시각 ↔ 남은 시간
  return (
    <footer className="drive-card">
      {pct !== null && (
        <div className="drive-card__progress" role="progressbar" aria-label="경로 진행" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          {traffic?.map((t, i) => (
            <i key={i} className="drive-card__seg" style={{ left: `${t.from * 100}%`, width: `calc(${(t.to - t.from) * 100}% + 1px)`, background: t.color }} />
          ))}
          <i className="drive-card__done" style={{ width: `${pct}%` }} />
          <i className="drive-card__knob" style={{ left: `${pct}%` }} />
        </div>
      )}
      <div className="drive-card__row">
        <button
          key={spin}
          className={`drive-card__btn ${spin ? 'drive-bar__btn--spin' : ''}`}
          onClick={handleRefresh}
          aria-label="현재 위치 새로고침"
        >
          <Icon name="refresh" size={24} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          className="drive-card__center"
          onClick={toggleEta}
          aria-label={etaMode === 'arrive' ? `도착 ${ampm ?? ''} ${clock} · ${remainKm}km (누르면 남은 시간)` : `남은 시간 ${leftText} · ${remainKm}km (누르면 도착 시각)`}
        >
          {placeName && (
            <span className="drive-card__place">
              <b>{placeTag}</b> {placeName}
            </span>
          )}
          <span className="drive-card__nums">
            <strong key={etaMode} className="drive-card__time">
              {etaMode === 'arrive' ? (
                <>
                  {ampm && <small>{ampm}</small>}
                  {clock}
                </>
              ) : (
                <DurationText seconds={remainS} />
              )}
            </strong>
            <strong className="drive-card__km">{remainKm}km</strong>
          </span>
        </button>
        {onMenu ? (
          <button className="drive-card__btn" onClick={onMenu} aria-label="주행 세부설정">
            <Icon name="menu" size={24} strokeWidth={2.2} />
          </button>
        ) : (
          <span className="drive-card__btn" />
        )}
      </div>
    </footer>
  )
}

/** '12분' · '1시간 37분' */
function durationShort(seconds: number) {
  const { h, m } = splitDuration(seconds)
  return h > 0 ? `${h}시간 ${m}분` : `${m}분`
}

/* ---------------- 내 위치 버튼 ---------------- */
/** 주행 중 목적지 바꾸기 (왼쪽 아래 돋보기) */
export function SearchFab({ onClick, style, small }: { onClick?: () => void; style?: CSSProperties; /** 주행 화면: 왼쪽 아래 새로고침 · 메뉴와 같은 40px */ small?: boolean }) {
  return (
    <button type="button" className={`locate-btn search-fab ${small ? 'locate-btn--sm' : ''}`} onClick={onClick} aria-label="목적지 바꾸기" style={style}>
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
  small,
}: {
  onClick?: () => void
  style?: CSSProperties
  state?: 'idle' | 'locating' | 'tracking' | 'error'
  /** 주행 화면: 왼쪽 아래 새로고침 · 메뉴와 같은 40px */
  small?: boolean
}) {
  return (
    <button
      type="button"
      className={`locate-btn ${small ? 'locate-btn--sm' : ''} ${state !== 'idle' ? `locate-btn--${state}` : ''}`}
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
