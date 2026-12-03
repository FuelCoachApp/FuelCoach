// [프레임] 내 차 관리  |  주소: /car/manage
// 카드를 누르면 그 차가 '본인 차량'(주행할 때 기본으로 쓰는 차)으로 바뀌어요. 나의 정보 · 주행에 바로 반영돼요.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Header, Icon, InfoNote, Screen } from '../../components/ui'
import { refreshVehicles, setDefaultVehicle, useVehicles, vehicleName, vehicleSpec } from '../../lib/vehicles'
import { kmLabel, refreshTripSummary, useTripSummary, wonLabel } from '../../lib/trips'
import './CarManageScreen.css'

export function CarManageScreen() {
  const navigate = useNavigate()
  const { list, loaded, error } = useVehicles()
  const { summary } = useTripSummary()
  const [toast, setToast] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    refreshVehicles()
    refreshTripSummary()
  }, [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2200)
    return () => clearTimeout(t)
  }, [toast])

  // 카드를 누르면 본인 차량으로 바꿔요
  const handleSetPrimary = async (id: string, name: string) => {
    setActionError(null)
    try {
      await setDefaultVehicle(id)
      setToast(`${name}을(를) 본인 차량으로 바꿨어요`)
    } catch (err) {
      setActionError((err as Error).message)
      refreshVehicles()
    }
  }
  const handleEdit = (id: string) => navigate(`/car/edit/${id}`)
  const handleAdd = () => navigate('/car/add')

  return (
    <Screen padded>
      <Header title="내 차 관리" />
      <p className="page-desc" style={{ margin: '4px 0 16px' }}>주행을 시작할 때 본인 차량 기준으로 기록이 쌓여요.</p>

      {toast && <p className="cm-toast" role="status">{toast}</p>}
      {(actionError || (error && !list.length)) && <p className="cm-error" role="alert">{actionError || error}</p>}

      {loaded && list.length === 0 && <div className="cm-empty">아직 등록한 차가 없어요. 아래에서 차를 추가해 주세요.</div>}

      {list.map((c) => {
        const primary = c.isDefault
        const name = vehicleName(c)
        const stat = summary.byVehicle[c.id]
        return (
          <div
            key={c.id}
            role="button"
            tabIndex={0}
            className={`cm-card ${primary ? 'cm-card--primary' : ''}`}
            onClick={() => !primary && handleSetPrimary(c.id, name)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !primary && handleSetPrimary(c.id, name)}
            aria-pressed={primary}
            aria-label={`${name}${primary ? ', 본인 차량' : ', 눌러서 본인 차량으로 바꾸기'}`}
          >
            <div className="cm-card__top">
              <span className="cm-card__icon"><Icon name="car" size={22} /></span>
              <div className="cm-card__body">
                <div className="cm-card__name">
                  <span className="cm-card__label">{name}</span>
                  {primary && <Badge tone="mint-soft">본인 차량</Badge>}
                </div>
                <p>{vehicleSpec(c)}</p>
              </div>
              <button
                className="cm-card__edit"
                onClick={(e) => {
                  e.stopPropagation()
                  handleEdit(c.id)
                }}
              >
                수정
              </button>
            </div>
            <div className="cm-card__foot">
              <span>이 차로 {kmLabel(stat?.distanceM ?? 0)}</span>
              <b>{wonLabel(stat?.savedWon ?? 0)} 절약</b>
            </div>
          </div>
        )
      })}

      <button className="cm-add" onClick={handleAdd}>
        <Icon name="plus" size={20} strokeWidth={2.4} />
        차량 추가
      </button>

      <div style={{ margin: '24px 4px 32px' }}>
        <InfoNote bare>본인 차량은 주행을 시작할 때 기본으로 쓰여요. 카드를 눌러 본인 차량을 바꿀 수 있어요.</InfoNote>
      </div>
    </Screen>
  )
}
