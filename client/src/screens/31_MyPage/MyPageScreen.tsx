// [프레임] 나의 정보 (나의 정보 탭)  |  주소: /my
// 닉네임 · 누적 기록 · 내 차 · 유가 기준이 모두 실시간으로 반영돼요 (다른 화면에서 바꿔도 바로).
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BottomSheet, Button, Icon, TabBar, TextField, type IconName } from '../../components/ui'
import { ApiError, checkNickname, getUser, maskEmail, refreshMe, updateProfile } from '../../lib/auth'
import { validate } from '../../lib/validate'
import { fuelLabel, makerModelLabel, refreshVehicles, useVehicles, vehicleToll, vehicleTypeLabel } from '../../lib/vehicles'
import { kmLabel, literLabel, refreshTripSummary, useTripSummary, wonLabel } from '../../lib/trips'
import {
  latestFuelPrices, PRICE_FUEL_LABEL, priceFuelOf, refreshFuelPrices, saveFuelPrice, syncManualFuelPrice, useManualFuelPrice,
  type PriceFuel,
} from '../../lib/fuelPrice'
import './MyPageScreen.css'

const MENU: { icon: IconName; label: string; path: string; state?: unknown }[] = [
  { icon: 'gear', label: '설정', path: '/settings' },
  { icon: 'star', label: '즐겨찾기 관리', path: '/favorites' },
  // 가이드를 다 보거나 뒤로 가면 다시 나의 정보로 돌아와요
  { icon: 'clock', label: '사용 가이드 다시 보기', path: '/guide/1', state: { from: '/my' } },
  { icon: 'bars', label: '공지사항', path: '/notices' },
  { icon: 'message', label: '건의하기', path: '/my/feedback' },
]

/* ---------------- 프로필(닉네임) 수정 시트 ---------------- */
function ProfileSheet({ current, onDone, onClose }: { current: string; onDone: (nickname: string) => void; onClose: () => void }) {
  const [nickname, setNickname] = useState(current)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const trimmed = nickname.trim()

  const handleSave = async () => {
    const msg = validate.nickname(trimmed)
    if (msg) return setError(msg)
    if (trimmed === current) return onClose()
    setSaving(true)
    setError(null)
    try {
      if (!(await checkNickname(trimmed))) {
        setError('이미 쓰고 있는 닉네임이에요.')
        return
      }
      const user = await updateProfile({ nickname: trimmed })
      onDone(user.nickname)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '저장하지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <BottomSheet backdrop onClose={onClose} label="프로필 수정">
      <h2 className="sheet__title">프로필 수정</h2>
      <p className="sheet__desc">앱에서 보이는 이름이에요. 다른 사람과 겹칠 수 없어요.</p>
      <div style={{ marginTop: 18 }}>
        <TextField
          label="닉네임"
          value={nickname}
          onChange={(v) => {
            setNickname(v.slice(0, 20))
            setError(null)
          }}
          placeholder="2~20자"
          status={error ? 'error' : 'default'}
          help={error ?? `${trimmed.length}/20`}
        />
      </div>
      <div className="mp-sheet__actions">
        <Button variant="secondary" onClick={onClose} style={{ flex: 1 }}>취소</Button>
        <Button onClick={handleSave} loading={saving} disabled={!trimmed} style={{ flex: 2 }}>저장</Button>
      </div>
    </BottomSheet>
  )
}

/* ---------------- 연비 계산 · 유가 기준 시트 ---------------- */
function FuelPriceSheet({ fuel, onClose }: { fuel: PriceFuel; onClose: () => void }) {
  const manualWon = useManualFuelPrice()
  const latest = latestFuelPrices.useValue()
  const [mode, setMode] = useState<'auto' | 'manual'>(manualWon ? 'manual' : 'auto')
  const [manual, setManual] = useState(String(manualWon ?? latest[fuel].won))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const won = Number(manual.replace(/[^\d]/g, ''))
  const manualOk = won >= 500 && won <= 5000
  const auto = latest[fuel]

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      await saveFuelPrice(mode === 'manual' ? won : null)
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <BottomSheet backdrop onClose={onClose} label="유가 기준">
      <h2 className="sheet__title">연비 계산 · 유가 기준</h2>
      <p className="sheet__desc">아낀 연료(L)에 이 가격을 곱해서 절감 금액을 계산해요. ({PRICE_FUEL_LABEL[fuel]} 기준)</p>

      <button className={`mp-price-opt ${mode === 'auto' ? 'mp-price-opt--on' : ''}`} onClick={() => setMode('auto')} aria-pressed={mode === 'auto'}>
        <div>
          <b>전국 평균 (자동)</b>
          <span>{auto.source === 'opinet' ? `오피넷 ${auto.date} 기준` : '오피넷 연결 전 · 기본값'}</span>
        </div>
        <span className="mp-price-opt__won">{auto.won.toLocaleString('ko-KR')}원/L</span>
      </button>

      <button className={`mp-price-opt ${mode === 'manual' ? 'mp-price-opt--on' : ''}`} onClick={() => setMode('manual')} aria-pressed={mode === 'manual'}>
        <div>
          <b>직접 입력</b>
          <span>자주 가는 주유소 가격으로 계산해요</span>
        </div>
      </button>
      {mode === 'manual' && (
        <div style={{ marginTop: 10 }}>
          <TextField
            label="1L 가격 (원)"
            value={manual}
            onChange={(v) => setManual(v.replace(/[^\d]/g, '').slice(0, 4))}
            placeholder="예: 1650"
            status={manual && !manualOk ? 'error' : 'default'}
            help={manual && !manualOk ? '500 ~ 5,000원 사이로 입력해 주세요.' : undefined}
          />
        </div>
      )}
      {error && <p className="field__help field__help--error" style={{ marginTop: 10 }} role="alert">{error}</p>}

      <Button onClick={handleSave} loading={saving} disabled={mode === 'manual' && !manualOk} style={{ marginTop: 20 }}>저장</Button>
    </BottomSheet>
  )
}

/* ---------------- 프레임 ---------------- */
export function MyPageScreen() {
  const navigate = useNavigate()
  const [me, setMe] = useState(getUser)
  const [sheet, setSheet] = useState<'profile' | 'price' | null>(null)
  const { list: vehicles, loaded: vehiclesLoaded } = useVehicles()
  const { summary } = useTripSummary()
  const manualWon = useManualFuelPrice()
  const latest = latestFuelPrices.useValue()

  // 화면을 열 때마다 서버 값으로 맞춰요 (바뀐 값은 저장소를 통해 바로 반영)
  useEffect(() => {
    refreshMe()
      .then((u) => {
        if (!u) return
        setMe(u)
        syncManualFuelPrice(u.fuelPriceWon)
      })
      .catch(() => {})
    refreshVehicles()
    refreshTripSummary()
    refreshFuelPrices()
  }, [])

  const nickname = me?.nickname ?? ''
  const car = vehicles.find((v) => v.isDefault) ?? vehicles[0] ?? null
  const priceFuel = priceFuelOf(car)
  const priceWon = manualWon ?? latest[priceFuel].won
  const priceLabel = `${PRICE_FUEL_LABEL[priceFuel]} ${priceWon.toLocaleString('ko-KR')}원/L${manualWon ? ' (직접)' : ''}`

  return (
    <main className="screen screen--padded screen--with-tabbar mypage">
      <div className="screen__body">
        <h1 className="page-title" style={{ margin: '18px 0 14px' }}>나의 정보</h1>

        <section className="mp-card mp-profile">
          <span className="mp-avatar">{nickname.slice(0, 1) || '?'}</span>
          <div>
            <div className="mp-profile__name">
              {nickname || '이름 없음'}
              <button className="mp-edit" onClick={() => setSheet('profile')}>
                <Icon name="pencil" size={12} strokeWidth={2.4} /> 수정
              </button>
            </div>
            <p>{maskEmail(me?.email)}</p>
          </div>
        </section>

        <section className="mp-stats" aria-label="누적 기록">
          <div><span>누적 주행</span><b>{kmLabel(summary.distanceM)}</b></div>
          <div><span>절감 금액</span><b className="mp-mint">{wonLabel(summary.savedWon)}</b></div>
          <div><span>절감 연료</span><b className="mp-mint">{literLabel(summary.savedL)}</b></div>
        </section>

        <section className="mp-card mp-car">
          <div className="mp-car__head">
            <b>내 차</b>
            <button onClick={() => navigate('/car/manage')}>수정 ›</button>
          </div>
          {car ? (
            <dl>
              <div><dt>차종</dt><dd>{vehicleTypeLabel(car)}</dd></div>
              <div><dt>제조사 · 모델</dt><dd>{makerModelLabel(car) || '-'}</dd></div>
              <div><dt>연료</dt><dd>{fuelLabel(car)}</dd></div>
              <div><dt>통행료 기준</dt><dd>{vehicleToll(car).label}</dd></div>
            </dl>
          ) : (
            <div className="mp-car__empty">
              {vehiclesLoaded ? '아직 등록한 차가 없어요.' : '불러오는 중…'}
              {vehiclesLoaded && (
                <div>
                  <button onClick={() => navigate('/car/add')}>+ 내 차 등록하기</button>
                </div>
              )}
            </div>
          )}
        </section>

        <nav className="mp-card mp-menu" aria-label="메뉴">
          {[...MENU, ...(me?.role === 'admin' ? [{ icon: 'shield' as IconName, label: '관리자 화면', path: '/admin', state: undefined }] : [])].map((m) => (
            <button key={m.path} onClick={() => navigate(m.path, m.state ? { state: m.state } : undefined)}>
              <Icon name={m.icon} size={18} />
              <span>{m.label}</span>
              <Icon name="chevron" size={18} />
            </button>
          ))}
        </nav>

        <button className="mp-card mp-fuel" onClick={() => setSheet('price')}>
          <div>
            <span className="mp-mint">연비 계산</span>
            <b>유가 기준</b>
            <p>절감 금액 계산에 쓰여요</p>
          </div>
          <strong>{priceLabel} ›</strong>
        </button>
      </div>
      <TabBar />

      {sheet === 'profile' && (
        <ProfileSheet
          current={nickname}
          onDone={(n) => {
            setMe((u) => (u ? { ...u, nickname: n } : u))
            setSheet(null)
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'price' && <FuelPriceSheet fuel={priceFuel} onClose={() => setSheet(null)} />}
    </main>
  )
}
