// [프레임] 비밀번호 찾기  |  주소: /find-password
// 가입한 이메일로 인증번호를 받아 '확인'까지 마치면 새 비밀번호 칸이 열려요.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Header, Screen, TextField } from '../../components/ui'
import { EmailVerifyFields, FindTabs, type VerifiedAccount } from '../../components/account/AccountParts'
import { resetPassword } from '../../lib/auth'
import { validate } from '../../lib/validate'

export function FindPasswordScreen() {
  const navigate = useNavigate()
  const [account, setAccount] = useState<VerifiedAccount | null>(null)
  const [hint, setHint] = useState<string | undefined>()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [errors, setErrors] = useState<{ pw?: string; pw2?: string }>({})
  const [submitting, setSubmitting] = useState(false)

  // 인증 확인 → 새 비밀번호 검사(영문+숫자 8자 이상, 두 칸 일치) → 변경 API → 로그인 화면
  const handleChangePassword = async () => {
    if (submitting) return
    if (!account) return setHint('먼저 이메일 인증을 마쳐 주세요. (인증번호 받기 → 확인)')
    const pwMsg = validate.password(pw)
    const next = { pw: pwMsg ?? undefined, pw2: !pwMsg && pw !== pw2 ? '비밀번호가 서로 달라요.' : undefined }
    setErrors(next)
    if (next.pw || next.pw2) return
    setSubmitting(true)
    try {
      await resetPassword(account.email, pw)
      navigate('/login', { replace: true, state: { notice: '비밀번호를 바꿨어요. 새 비밀번호로 로그인해 주세요.' } })
    } catch (err) {
      setErrors({ pw: (err as Error).message })
      setSubmitting(false)
    }
  }

  return (
    <Screen padded footer={<Button onClick={handleChangePassword} loading={submitting}>비밀번호 변경</Button>}>
      <Header title="비밀번호 찾기" />
      <FindTabs current="password" />
      <div style={{ marginTop: 18 }}>
        <h2 style={{ fontSize: 21, fontWeight: 900 }}>{account ? '새 비밀번호를 정해주세요' : '가입한 이메일로 인증해 주세요'}</h2>
        <p className="page-desc" style={{ marginTop: 4, marginBottom: 18 }}>
          {account ? `아이디 ${account.loginId} · 이메일 인증 완료` : '인증을 마치면 새 비밀번호를 정할 수 있어요'}
        </p>
        <EmailVerifyFields purpose="reset-pw" onVerified={setAccount} hint={hint} onEdit={() => setHint(undefined)} />
        {account && (
          <>
            <TextField label="새 비밀번호" type="password" placeholder="비밀번호 입력" value={pw} onChange={(v) => { setPw(v); setErrors({}) }} help={errors.pw ?? '영문 숫자 포함 8자 이상'} status={errors.pw ? 'error' : 'default'} autoComplete="new-password" />
            <TextField label="새 비밀번호 확인" type="password" placeholder="한 번 더 입력" value={pw2} onChange={(v) => { setPw2(v); setErrors({}) }} help={errors.pw2} status={errors.pw2 ? 'error' : 'default'} autoComplete="new-password" />
          </>
        )}
      </div>
    </Screen>
  )
}
