// [화면] 비밀번호 변경 (로그인한 상태)  |  주소: /settings/password
// 현재 비밀번호를 확인하고 새 비밀번호로 바꿔요. (비밀번호를 잊었을 때는 로그인 화면의 '비밀번호 찾기')
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Header, InfoNote, Screen, TextField } from '../../components/ui'
import { ApiError, changePassword, getUser, SOCIAL_LABEL } from '../../lib/auth'
import { validate } from '../../lib/validate'

type Field = 'current' | 'next' | 'confirm' | 'form'

export function ChangePasswordScreen() {
  const navigate = useNavigate()
  const me = getUser()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)

  const handleSubmit = async () => {
    const e: Partial<Record<Field, string>> = {}
    if (!current) e.current = '현재 비밀번호를 입력해 주세요.'
    const rule = validate.password(next)
    if (rule) e.next = rule
    else if (next === current) e.next = '지금과 다른 비밀번호로 정해 주세요.'
    if (!e.next && confirm !== next) e.confirm = '새 비밀번호가 서로 달라요.'
    setErrors(e)
    if (Object.keys(e).length) return
    setSaving(true)
    try {
      await changePassword(current, next)
      setDone(true)
    } catch (err) {
      const f = err instanceof ApiError ? err.field : undefined
      const msg = (err as Error).message
      setErrors(f === 'currentPassword' ? { current: msg } : f === 'newPassword' ? { next: msg } : { form: msg })
    } finally {
      setSaving(false)
    }
  }

  if (me?.hasPassword === false) {
    const label = me.provider && me.provider !== 'local' ? SOCIAL_LABEL[me.provider] : '간편 로그인'
    return (
      <Screen padded footer={<Button onClick={() => navigate('/settings', { replace: true })}>설정으로 돌아가기</Button>}>
        <Header title="비밀번호 변경" />
        <div style={{ marginTop: 16 }}>
          <InfoNote>
            {label} 간편 로그인으로 가입된 계정은 비밀번호를 사용하지 않아 변경할 수 없어요.
          </InfoNote>
        </div>
      </Screen>
    )
  }

  if (done) {
    return (
      <Screen padded footer={<Button onClick={() => navigate('/settings', { replace: true })}>설정으로 돌아가기</Button>}>
        <Header title="비밀번호 변경" />
        <h2 className="page-title" style={{ marginTop: 24 }}>비밀번호를 바꿨어요</h2>
        <p className="page-desc">다음에 로그인할 때부터 새 비밀번호를 써 주세요.</p>
      </Screen>
    )
  }

  const clear = (f: Field) => setErrors((e) => ({ ...e, [f]: undefined, form: undefined }))
  return (
    <Screen
      padded
      footer={
        <>
          {errors.form && <p className="field__help field__help--error" style={{ marginBottom: 8 }} role="alert">{errors.form}</p>}
          <Button onClick={handleSubmit} loading={saving} disabled={!current || !next || !confirm}>변경하기</Button>
        </>
      }
    >
      <Header title="비밀번호 변경" />
      <p className="page-desc" style={{ margin: '4px 0 20px' }}>현재 비밀번호를 확인한 뒤 새 비밀번호로 바꿔요.</p>
      <TextField label="현재 비밀번호" type="password" value={current} autoComplete="current-password"
        onChange={(v) => { setCurrent(v); clear('current') }} status={errors.current ? 'error' : 'default'} help={errors.current} />
      <div style={{ marginTop: 16 }}>
        <TextField label="새 비밀번호" type="password" value={next} autoComplete="new-password" placeholder="영문 + 숫자 8자 이상"
          onChange={(v) => { setNext(v); clear('next') }} status={errors.next ? 'error' : 'default'} help={errors.next} />
      </div>
      <div style={{ marginTop: 16 }}>
        <TextField label="새 비밀번호 확인" type="password" value={confirm} autoComplete="new-password"
          onChange={(v) => { setConfirm(v); clear('confirm') }}
          status={errors.confirm ? 'error' : confirm && confirm === next ? 'success' : 'default'}
          help={errors.confirm ?? (confirm && confirm === next ? '새 비밀번호가 같아요' : undefined)} />
      </div>
      <button className="hint" style={{ marginTop: 18, textDecoration: 'underline' }} onClick={() => navigate('/find-password')}>
        현재 비밀번호가 기억나지 않나요? 이메일로 재설정하기
      </button>
    </Screen>
  )
}
