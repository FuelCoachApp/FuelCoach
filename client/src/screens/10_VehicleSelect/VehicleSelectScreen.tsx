// [프레임] 차량 선택 시트  |  주소: /drive/vehicle — 안내 시작 전에 어떤 차로 운전할지 골라요
// '임시 차량으로 운전'을 누르면 차종·연료·하이패스만 받아서 이번 주행에만 써요 (기록은 내 차와 따로).
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, BottomSheet, Button, ChoiceChips, Icon, IconTile, TextField, Toggle } from '../../components/ui'
import { MapView } from '../../components/map/MapView'
import { mockVehicles, VEHICLE_TYPES, type VehicleType } from '../../mocks/data'
import { driveSession, updateDriveSession, type DriveVehicle, type Fuel } from '../../lib/driveSession'
import './VehicleSelectScreen.css'

const TEMP_ID = 'temp'

const FUEL_OPTIONS: { value: Fuel; label: string }[] = [
  { value: 'GASOLINE', label: '휘발유' },
  { value: 'DIESEL', label: '경유' },
  { value: 'LPG', label: 'LPG' },
  { value: 'HYBRID', label: '하이브리드' },
]
const FUEL_LABEL = Object.fromEntries(FUEL_OPTIONS.map((f) => [f.value, f.label])) as Record<Fuel, string>
const TYPE_LABEL = Object.fromEntries(VEHICLE_TYPES.map((t) => [t.value, t.label])) as Record<VehicleType, string>
/** 차종 → 카카오 길찾기 차종 (통행료 계산용): 경차 7, 승합 2, 나머지 1 */
const CAR_TYPE: Record<VehicleType, number> = { sedan: 1, suv: 1, compact: 7, van: 2 }

const myVehicles: DriveVehicle[] = mockVehicles.map((v) => ({
  id: v.id,
  name: v.name,
  spec: v.spec,
  fuel: v.fuel,
  hipass: v.hipass,
  carType: v.carType,
}))

/* ---------------- 임시 차량 정보 시트 ---------------- */
type TempForm = { name: string; type: VehicleType; fuel: Fuel; hipass: boolean }

function TempVehicleSheet({ initial, onDone, onClose }: { initial: TempForm; onDone: (f: TempForm) => void; onClose: () => void }) {
  const [form, setForm] = useState<TempForm>(initial)
  const set = <K extends keyof TempForm>(k: K, v: TempForm[K]) => setForm((f) => ({ ...f, [k]: v }))
  return (
    <BottomSheet backdrop onClose={onClose} label="임시 차량 정보">
      <h2 className="sheet__title">임시 차량 정보</h2>
      <p className="sheet__desc">렌트카 · 다른 사람 차는 이번 주행에만 쓰고, 기록은 내 차와 따로 저장해요.</p>

      <div style={{ marginTop: 16 }}>
        <TextField label="이름 (선택)" placeholder="예: 렌트카 K5" value={form.name} onChange={(v) => set('name', v.slice(0, 20))} />
      </div>

      <p className="field-label">차종</p>
      <ChoiceChips options={VEHICLE_TYPES} value={form.type} onChange={(v) => set('type', v)} />

      <p className="field-label" style={{ marginTop: 16 }}>연료</p>
      <ChoiceChips fit nowrap options={FUEL_OPTIONS} value={form.fuel} onChange={(v) => set('fuel', v)} />
      <p className="hint" style={{ marginTop: 8 }}>전기차는 아직 지원하지 않아요</p>

      <div className="setting-row" style={{ marginTop: 10 }}>
        <div>
          <div className="setting-row__title">하이패스</div>
          <div className="setting-row__sub">통행료 안내 · 하이패스 차로 코칭에 써요</div>
        </div>
        <Toggle checked={form.hipass} onChange={(v) => set('hipass', v)} label="하이패스" />
      </div>

      <Button style={{ marginTop: 18 }} onClick={() => onDone(form)}>이 차로 정하기</Button>
    </BottomSheet>
  )
}

/* ---------------- 차량 선택 ---------------- */
export function VehicleSelectScreen() {
  const navigate = useNavigate()
  const session = driveSession.useValue()
  const temp = session.tempVehicle
  // 기본값은 본인 차량
  const [selected, setSelected] = useState(
    session.vehicle?.temp && temp ? TEMP_ID : mockVehicles.find((v) => v.mine)?.id ?? mockVehicles[0].id,
  )
  const [tempOpen, setTempOpen] = useState(false)
  const [tempForm, setTempForm] = useState<TempForm>({ name: '', type: 'sedan', fuel: 'GASOLINE', hipass: false })

  const handleTempDone = (f: TempForm) => {
    setTempForm(f)
    const v: DriveVehicle = {
      id: TEMP_ID,
      name: f.name.trim() || '임시 차량',
      spec: `${TYPE_LABEL[f.type]} · ${FUEL_LABEL[f.fuel]}${f.hipass ? ' · 하이패스' : ''}`,
      fuel: f.fuel,
      hipass: f.hipass,
      carType: CAR_TYPE[f.type],
      temp: true,
    }
    updateDriveSession({ tempVehicle: v })
    setSelected(TEMP_ID)
    setTempOpen(false)
  }

  // 고른 차를 이번 주행 정보에 넣고 안내 시작
  // TODO(서버): 주행 기록을 저장할 때 temp 차량이면 vehicleId 없이 '임시 차량'으로 따로 저장
  const handleStart = () => {
    const vehicle = selected === TEMP_ID ? temp : myVehicles.find((v) => v.id === selected) ?? null
    updateDriveSession({ vehicle, summary: null })
    navigate('/drive')
  }

  return (
    <main className="screen screen--map">
      <MapView />
      <BottomSheet backdrop onClose={() => navigate(-1)} label="차량 선택">
        <h2 className="sheet__title">어떤 차로 운전하나요?</h2>
        <p className="sheet__desc">고른 차 기준으로 연비 · 절감액을 따로 계산해요.</p>

        <div role="radiogroup" style={{ marginTop: 18 }}>
          {mockVehicles.map((v) => {
            const on = v.id === selected
            return (
              <button key={v.id} role="radio" aria-checked={on} className={`option-card ${on ? 'option-card--on' : ''}`} onClick={() => setSelected(v.id)}>
                <IconTile name="car" size={44} color="var(--text-2)" bg={on ? 'rgba(0,0,0,0.18)' : 'transparent'} />
                <div className="option-card__body">
                  <div className="option-card__title">
                    {v.name}
                    <Badge tone={v.mine ? 'mint-soft' : 'muted'}>{v.tag}</Badge>
                  </div>
                  <div className="option-card__sub">{v.spec}</div>
                  <div className="option-card__meta">{v.lastUsed}</div>
                </div>
                <span className={`radio ${on ? 'radio--on' : ''}`} aria-hidden />
              </button>
            )
          })}

          {temp ? (
            // 임시 차량을 정했으면 다른 차처럼 고를 수 있는 카드로 보여요
            <div className={`option-card temp-card ${selected === TEMP_ID ? 'option-card--on' : ''}`}>
              <button role="radio" aria-checked={selected === TEMP_ID} className="temp-card__pick" onClick={() => setSelected(TEMP_ID)}>
                <IconTile name="swap" size={44} color="var(--orange)" bg="rgba(240,168,92,0.12)" />
                <div className="option-card__body">
                  <div className="option-card__title">
                    {temp.name}
                    <Badge tone="orange">임시</Badge>
                  </div>
                  <div className="option-card__sub">{temp.spec}</div>
                  <div className="option-card__meta">기록이 내 차와 섞이지 않아요</div>
                </div>
                <span className={`radio ${selected === TEMP_ID ? 'radio--on' : ''}`} aria-hidden />
              </button>
              <button className="temp-card__edit" onClick={() => setTempOpen(true)}>수정</button>
            </div>
          ) : (
            <button className="option-card option-card--dashed" onClick={() => setTempOpen(true)}>
              <IconTile name="swap" size={44} color="var(--orange)" bg="rgba(240,168,92,0.12)" />
              <div className="option-card__body">
                <div className="option-card__title">임시 차량으로 운전</div>
                <div className="option-card__sub">렌트카 · 다른 사람 차 — 기록이 내 차와 섞이지 않아요</div>
              </div>
              <Icon name="chevron" size={20} />
            </button>
          )}
        </div>

        <p className="hint" style={{ textAlign: 'center', margin: '18px 0 12px' }}>
          기본값은 본인 차량&nbsp;&nbsp; 나의 정보 &gt; 내 차 관리에서 바꿔요
        </p>
        <Button onClick={handleStart}>이 차로 안내 시작</Button>
      </BottomSheet>

      {tempOpen && <TempVehicleSheet initial={tempForm} onDone={handleTempDone} onClose={() => setTempOpen(false)} />}
    </main>
  )
}
