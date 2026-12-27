// [프레임] 내 차 설정 — 회원가입 직후  |  주소: /car/new
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Header, Screen } from '../../components/ui'
import { CarForm, carFormProblem, useCarDraft } from '../../components/car/CarForm'
import { addVehicle } from '../../lib/vehicles'
import { needsGuide } from '../../lib/auth'

/** children: 위에 덮을 시트 (하이브리드 유종 선택 프레임에서 사용) */
export function CarPresetScreen({ children }: { children?: ReactNode }) {
  const navigate = useNavigate()
  const [value, setValue] = useCarDraft()

  // 하이브리드를 누르면 '하이브리드 유종 선택' 프레임으로
  const handleOpenHybrid = () => navigate('/car/new/hybrid')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 모델·연료를 골랐는지 확인 → 내 차를 서버에 저장(본인 차량) → (처음 가입이면 사용 가이드) → 메인
  const handleNext = async () => {
    const problem = carFormProblem(value)
    if (problem) return setError(problem)
    setSaving(true)
    setError(null)
    try {
      await addVehicle(value, { isDefault: true })
      // 처음 가입한 사람은 차 등록을 마치면 사용 가이드 4장 → 메인 (본 적 있으면 바로 메인)
      navigate(needsGuide() ? '/guide/1' : '/main', { replace: true })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Screen
      padded
      footer={
        <>
          {error && <p className="field__help field__help--error" style={{ marginBottom: 8 }} role="alert">{error}</p>}
          <Button onClick={handleNext} loading={saving}>다음</Button>
        </>
      }
    >
      <Header title="내 차 설정" showBack={false} />
      <CarForm mode="new" value={value} onChange={(v) => { setValue(v); setError(null) }} onOpenHybrid={handleOpenHybrid} />
      {children}
    </Screen>
  )
}
