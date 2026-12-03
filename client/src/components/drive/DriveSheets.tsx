// 주행 화면 세부설정(☰) 시트와 경로 변경 시트
import { useEffect, useRef, useState } from 'react'
import { BottomSheet, Button, Icon, Slider, Toggle } from '../ui'
import { updateVoice, voiceSettings } from '../../lib/voice'
import { appSettings, updateAppSettings } from '../../lib/appSettings'
import { fetchRoute, type RouteQuery, type RouteResult } from '../../hooks/useRoute'
import { formatArrival, formatDistance, type LngLat } from '../../lib/geo'
import type { RouteOptions } from '../../lib/driveSession'
import './drive-sheets.css'

/* =========================================================
   세부설정: 코칭 음성 · 길안내 음성 · 경로 변경 · 주행 종료
   ========================================================= */
type MenuProps = {
  onClose: () => void
  /** 없으면 '경로 변경' 버튼을 숨겨요 */
  onChangeRoute?: () => void
  onEnd: () => void
}

export function DriveMenuSheet({ onClose, onChangeRoute, onEnd }: MenuProps) {
  const v = voiceSettings.useValue()
  const northUp = appSettings.useValue().driveNorthUp
  const [confirmEnd, setConfirmEnd] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  // 실수로 누르지 않게 두 번 눌러야 끝나요
  const handleEnd = () => {
    if (confirmEnd) return onEnd()
    setConfirmEnd(true)
    timer.current = setTimeout(() => setConfirmEnd(false), 3000)
  }

  return (
    <BottomSheet backdrop onClose={onClose} label="주행 세부설정">
      <h2 className="sheet__title">주행 세부설정</h2>

      <section className="dm-group" aria-label="코칭 소리">
        <div className="setting-row dm-row">
          <div>
            <div className="setting-row__title">코칭 음성</div>
            <div className="setting-row__sub">탄력주행 안내 · 꺼도 화면 알림은 보여요</div>
          </div>
          <Toggle checked={v.coachOn} onChange={(on) => updateVoice({ coachOn: on })} label="코칭 음성" />
        </div>
        <div className={v.coachOn ? '' : 'dm-dim'}>
          <Slider label="코칭 음성 볼륨" value={v.coachVol} onChange={(n) => updateVoice({ coachVol: n })} />
        </div>
      </section>

      <section className="dm-group" aria-label="길안내 음성">
        <div className="setting-row dm-row">
          <div>
            <div className="setting-row__title">길안내 음성</div>
            <div className="setting-row__sub">회전 · 남은 거리 안내</div>
          </div>
          <Toggle checked={v.guideOn} onChange={(on) => updateVoice({ guideOn: on })} label="길안내 음성" />
        </div>
        <div className={v.guideOn ? '' : 'dm-dim'}>
          <Slider label="길안내 볼륨" value={v.guideVol} onChange={(n) => updateVoice({ guideVol: n })} />
        </div>
      </section>

      <section className="dm-group" aria-label="지도 방향">
        <div className="setting-row dm-row">
          <div>
            <div className="setting-row__title">진행 방향으로 지도 돌리기</div>
            <div className="setting-row__sub">끄면 북쪽이 위 · 지도 글자가 똑바로 보여요</div>
          </div>
          <Toggle checked={!northUp} onChange={(on) => updateAppSettings({ driveNorthUp: !on })} label="진행 방향으로 지도 돌리기" />
        </div>
      </section>

      <div className="dm-actions">
        {onChangeRoute && (
          <Button leading={<Icon name="swap" size={18} />} onClick={onChangeRoute} style={{ flex: 1 }}>
            경로 변경
          </Button>
        )}
        <Button variant="secondary" onClick={handleEnd} className={confirmEnd ? 'dm-end--confirm' : ''} style={{ flex: 1 }}>
          {confirmEnd ? '한 번 더 누르면 종료' : '주행 종료'}
        </Button>
      </div>
    </BottomSheet>
  )
}

/* =========================================================
   경로 변경: 지금 위치에서 다른 경로를 찾아 비교해요
   ========================================================= */
type Candidate = {
  id: 'current' | 'free' | 'fast'
  name: string
  options: RouteOptions
  route: RouteResult | null
  state: 'loading' | 'ok' | 'error'
  error?: string
}

type RouteChangeProps = {
  /** 지금 위치 (없으면 찾을 수 없어요) */
  from: LngLat | null
  destination: LngLat
  /** 지금 경로의 남은 거리·시간 */
  current: { remainingM: number; remainingS: number; toll: number }
  /** 차량 정보 (연료·하이패스·차종) */
  base: RouteQuery
  onPick: (route: RouteResult, options: RouteOptions) => void
  onClose: () => void
}

export function RouteChangeSheet({ from, destination, current, base, onPick, onClose }: RouteChangeProps) {
  const [selected, setSelected] = useState<Candidate['id']>('current')
  const [cands, setCands] = useState<Candidate[]>([
    { id: 'current', name: '현재 경로', options: { priority: 'RECOMMEND', avoid: [] }, route: null, state: 'ok' },
    { id: 'free', name: '무료 도로', options: { priority: 'RECOMMEND', avoid: ['toll'] }, route: null, state: 'loading' },
    { id: 'fast', name: '시간 우선', options: { priority: 'TIME', avoid: [] }, route: null, state: 'loading' },
  ])

  useEffect(() => {
    if (!from) return
    const ctrl = new AbortController()
    for (const c of cands) {
      if (c.id === 'current') continue
      fetchRoute(from, destination, { ...base, ...c.options }, ctrl.signal)
        .then((route) => setCands((list) => list.map((x) => (x.id === c.id ? { ...x, route, state: 'ok' } : x))))
        .catch((err: Error) => {
          if (err.name === 'AbortError') return
          setCands((list) => list.map((x) => (x.id === c.id ? { ...x, state: 'error', error: err.message } : x)))
        })
    }
    return () => ctrl.abort()
    // 시트를 열 때 한 번만 찾아요
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const picked = cands.find((c) => c.id === selected)
  const handleChange = () => {
    if (!picked || picked.id === 'current' || !picked.route) return onClose()
    onPick(picked.route, picked.options)
  }

  return (
    <BottomSheet backdrop onClose={onClose} label="다른 경로">
      <h2 className="sheet__title">다른 경로</h2>
      <p className="sheet__desc">지금 위치에서 갈 수 있는 경로예요</p>
      {!from && <p className="hint" style={{ marginTop: 10 }}>현재 위치를 아직 못 받아서 다른 경로를 찾을 수 없어요.</p>}
      <div role="radiogroup" style={{ marginTop: 14 }}>
        {cands.map((c) => {
          const on = c.id === selected
          const isCurrent = c.id === 'current'
          const sec = isCurrent ? current.remainingS : c.route?.duration ?? 0
          const dist = isCurrent ? current.remainingM : c.route?.distance ?? 0
          const toll = isCurrent ? current.toll : c.route?.toll ?? 0
          const ready = isCurrent || (c.state === 'ok' && c.route)
          return (
            <button
              key={c.id}
              role="radio"
              aria-checked={on}
              disabled={!ready}
              className={`option-card route-option ${on ? 'route-option--on' : ''}`}
              onClick={() => setSelected(c.id)}
            >
              <div className="option-card__body">
                <div className="route-option__name">{c.name}</div>
                {ready ? (
                  <>
                    <div className="route-option__arrive">{formatArrival(sec)} 도착</div>
                    <div className="option-card__sub">
                      {formatDistance(dist)} · 통행료 {toll.toLocaleString('ko-KR')}원
                    </div>
                  </>
                ) : (
                  <div className="option-card__sub">{c.state === 'error' ? `못 찾았어요 · ${c.error}` : '경로를 찾는 중…'}</div>
                )}
              </div>
              {!isCurrent && ready && <Icon name="chevron" size={20} />}
            </button>
          )
        })}
      </div>
      <Button style={{ marginTop: 24 }} onClick={handleChange} disabled={!picked || (picked.id !== 'current' && !picked.route)}>
        {selected === 'current' ? '지금 경로 유지' : '이 경로로 변경'}
      </Button>
    </BottomSheet>
  )
}
