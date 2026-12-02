// [프레임] 내 차 수정 — 나의 정보 > 내 차 관리  |  주소: /car/edit/:id (차 수정), /car/add (차 추가)
// 저장하면 서버에 저장되고 나의 정보 · 내 차 관리에 바로 반영돼요.
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Button, Header, Screen } from '../../components/ui'
import { CarForm, type CarFormValue } from '../../components/car/CarForm'
import type { HybridFuel } from '../../mocks/data'
import { HybridSheet } from '../05_CarPresetHybrid/CarPresetHybridScreen'
import {
  addVehicle, getDefaultVehicle, getVehicles, refreshVehicles, removeVehicle, updateVehicle, useVehicles, vehicleToForm,
} from '../../lib/vehicles'

const EMPTY: CarFormValue = { vehicleType: 'sedan', maker: 'hyundai', model: 'avante-cn7-26', fuel: null, hybridFuel: null }

export function CarEditScreen({ mode = 'edit' }: { mode?: 'edit' | 'add' }) {
  const navigate = useNavigate()
  const { id } = useParams()
  const { list, loaded } = useVehicles()
  // /car/edit 처럼 id 가 없으면 본인 차량을 고쳐요
  const target = mode === 'edit' ? (id ? list.find((v) => v.id === id) : list.find((v) => v.isDefault)) ?? null : null

  const [value, setValue] = useState<CarFormValue>(() => {
    const v = mode === 'edit' ? (id ? getVehicles().find((x) => x.id === id) : getDefaultVehicle()) : null
    return v ? vehicleToForm(v) : EMPTY
  })
  const [filled, setFilled] = useState(Boolean(target))
  const [hybridOpen, setHybridOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    refreshVehicles()
  }, [])
  // 목록을 늦게 받아오면 그때 값을 채워요
  useEffect(() => {
    if (!filled && target) {
      setValue(vehicleToForm(target))
      setFilled(true)
    }
  }, [filled, target])

  const handleHybridDone = (h: HybridFuel) => {
    setValue({ ...value, fuel: 'hybrid', hybridFuel: h })
    setHybridOpen(false)
  }

  const handleSave = async () => {
    if (!value.fuel) return setError('연료를 골라 주세요.')
    if (value.fuel === 'hybrid' && !value.hybridFuel) return setError('하이브리드 유종을 골라 주세요.')
    setSaving(true)
    setError(null)
    try {
      if (mode === 'add') await addVehicle(value)
      else if (target) await updateVehicle(target.id, value)
      else await addVehicle(value, { isDefault: true }) // 등록된 차가 없으면 새로 만들어요
      navigate(-1)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!target) return
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setSaving(true)
    try {
      await removeVehicle(target.id)
      navigate(-1)
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const notFound = mode === 'edit' && id && loaded && !target

  return (
    <Screen
      padded
      footer={
        <>
          {error && <p className="field__help field__help--error" style={{ marginBottom: 8 }} role="alert">{error}</p>}
          <Button onClick={handleSave} loading={saving} disabled={Boolean(notFound)}>{mode === 'add' ? '추가' : '저장'}</Button>
          {mode === 'edit' && target && list.length > 1 && (
            <Button variant="secondary" onClick={handleDelete} disabled={saving} style={{ marginTop: 8 }}>
              {confirmDelete ? '한 번 더 누르면 삭제돼요' : '이 차 삭제'}
            </Button>
          )}
        </>
      }
    >
      <Header title={mode === 'add' ? '차량 추가' : '내 차 수정'} />
      {notFound ? (
        <p className="page-desc" style={{ marginTop: 16 }}>차량을 찾을 수 없어요. 내 차 관리에서 다시 골라 주세요.</p>
      ) : (
        <CarForm mode="edit" value={value} onChange={(v) => { setValue(v); setError(null) }} onOpenHybrid={() => setHybridOpen(true)} />
      )}
      {hybridOpen && <HybridSheet value={value.hybridFuel} onDone={handleHybridDone} onClose={() => setHybridOpen(false)} />}
    </Screen>
  )
}
