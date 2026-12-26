// [프레임] 회원가입  |  주소: /signup
// ⚠ 디자인 프레임에는 제출 버튼이 없어서 '가입하고 내 차 설정하기' 버튼을 추가했어요.
// 가입하면 서버 DB(users)에 저장되고 바로 로그인 상태가 돼요. 가입한 계정만 로그인할 수 있어요.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Checkbox, Header, InfoNote, Screen, TextField } from '../../components/ui'
import { useCountdown } from '../../hooks/useCountdown'
import { ApiError, checkLoginId, checkNickname, sendEmailCode, signup, verifyEmailCode } from '../../lib/auth'
import { validate } from '../../lib/validate'
import { PolicySheet } from '../37_Policy/PolicyScreen'
import type { PolicyId } from '../../lib/policies'
import './SignupScreen.css'

const TERMS = [
  { id: 'service', required: true, label: '서비스 이용약관' },
  { id: 'privacy', required: true, label: '개인정보 수집·이용' },
  { id: 'location', required: true, label: '위치정보 이용약관' },
  { id: 'marketing', required: false, label: '이벤트·소식 알림' },
] as const

type Field = 'nickname' | 'id' | 'pw' | 'pw2' | 'email' | 'code' | 'terms' | 'form'
// 서버가 알려 주는 칸 이름 → 이 화면의 칸 이름
const SERVER_FIELD: Record<string, Field> = { nickname: 'nickname', loginId: 'id', password: 'pw', email: 'email', code: 'code', terms: 'terms' }

export function SignupScreen() {
  const navigate = useNavigate()
  const [form, setForm] = useState({ nickname: '', id: '', pw: '', pw2: '', email: '', code: '' })
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [nicknameOk, setNicknameOk] = useState<string | null>(null) // 중복 확인을 통과한 닉네임
  const [loginIdOk, setLoginIdOk] = useState<string | null>(null) // 중복 확인을 통과한 아이디
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null) // 인증번호를 보낸 이메일
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null) // '확인'까지 마친 이메일
  const [verifying, setVerifying] = useState(false)
  const [devMode, setDevMode] = useState(false)
  const [sending, setSending] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  // 약관은 직접 체크해야 해요 (미리 체크해 두지 않아요)
  const [agreed, setAgreed] = useState<Record<string, boolean>>({ service: false, privacy: false, location: false, marketing: false })
  const emailNow = form.email.trim().toLowerCase()
  const codeSent = codeSentTo !== null && codeSentTo === emailNow
  const verified = verifiedEmail !== null && verifiedEmail === emailNow // 이메일을 바꾸면 다시 인증해야 해요
  const timer = useCountdown(180, codeSent && !verified)
  const allAgreed = TERMS.every((t) => agreed[t.id])

  const set = (k: keyof typeof form) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined, form: undefined }))
  }
  const showError = (field: Field, message: string) => setErrors((e) => ({ ...e, [field]: message }))
  // 첫 번째 오류 칸이 화면 가운데 오도록 스크롤
  const scrollToError = () =>
    requestAnimationFrame(() =>
      document.querySelector('.field__box--error, .signup__error')?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
    )

  // 닉네임 중복 확인 (2~20자 검사 후)
  const handleCheckNickname = async () => {
    const nickname = form.nickname.trim()
    const msg = validate.nickname(nickname)
    if (msg) return showError('nickname', msg)
    try {
      if (await checkNickname(nickname)) setNicknameOk(nickname)
      else showError('nickname', '이미 사용 중인 닉네임이에요.')
    } catch (err) {
      showError('nickname', (err as Error).message)
    }
  }

  // 아이디 중복 확인 (영문·숫자 8~20자 검사 후)
  const handleCheckLoginId = async () => {
    const loginId = form.id.trim()
    const msg = validate.loginId(loginId)
    if (msg) return showError('id', msg)
    try {
      if (await checkLoginId(loginId)) setLoginIdOk(loginId)
      else showError('id', '이미 사용 중인 아이디예요.')
    } catch (err) {
      showError('id', (err as Error).message)
    }
  }

  // 이메일로 인증번호 보내기
  const handleSendEmailCode = async () => {
    if (verified || sending) return
    const email = form.email.trim().toLowerCase()
    const msg = validate.email(email)
    if (msg) return showError('email', msg)
    setSending(true)
    try {
      const res = await sendEmailCode(email)
      setDevMode(res.devMode)
      setCodeSentTo(email)
      setForm((f) => ({ ...f, code: '' }))
      setErrors((e) => ({ ...e, email: undefined, code: undefined }))
      timer.reset()
    } catch (err) {
      showError('email', (err as Error).message)
    } finally {
      setSending(false)
    }
  }

  // 인증번호 '확인' 버튼 → 서버에서 맞는지 확인
  const handleVerifyCode = async () => {
    if (verified || verifying) return
    const code = form.code.trim()
    if (!codeSent) return showError('email', '먼저 인증 확인을 눌러 인증번호를 받아 주세요.')
    if (!/^\d{6}$/.test(code)) return showError('code', '인증번호 6자리를 입력해 주세요.')
    if (timer.left <= 0) return showError('code', '인증번호가 만료됐어요. 다시 받기를 눌러 주세요.')
    setVerifying(true)
    try {
      await verifyEmailCode(emailNow, code)
      setVerifiedEmail(emailNow)
      setErrors((e) => ({ ...e, email: undefined, code: undefined }))
    } catch (err) {
      showError('code', (err as Error).message)
    } finally {
      setVerifying(false)
    }
  }

  // 약관 '보기' → 이 화면 위에 약관 본문 시트 (입력한 값은 그대로)
  const [termOpen, setTermOpen] = useState<PolicyId | null>(null)
  const handleOpenTerm = (id: string) => setTermOpen(id as PolicyId)

  // 입력값 검사 → 회원가입 API → 내 차 설정
  const handleSubmit = async () => {
    if (submitting) return
    const f = { ...form, nickname: form.nickname.trim(), id: form.id.trim(), email: emailNow }
    const next: Partial<Record<Field, string>> = {}
    next.nickname = validate.nickname(f.nickname) ?? undefined
    next.id = validate.loginId(f.id) ?? undefined
    next.pw = validate.password(f.pw) ?? undefined
    if (!next.pw && f.pw !== f.pw2) next.pw2 = '비밀번호가 서로 달라요.'
    next.email = validate.email(f.email) ?? undefined
    // 이메일은 인증번호 '확인'까지 마쳐야 가입할 수 있어요.
    if (!next.email && !verified) {
      if (!codeSent) next.email = '인증 확인을 눌러 인증번호를 받아 주세요.'
      else next.code = '인증번호를 입력하고 확인을 눌러 주세요.'
    }
    if (!TERMS.every((t) => !t.required || agreed[t.id])) next.terms = '필수 약관에 모두 동의해 주세요.'

    setErrors(next)
    if (Object.values(next).some(Boolean)) return scrollToError()

    setSubmitting(true)
    try {
      await signup({
        nickname: f.nickname,
        loginId: f.id,
        password: f.pw,
        email: f.email,
        agreements: { service: agreed.service, privacy: agreed.privacy, location: agreed.location, marketing: agreed.marketing },
      })
      navigate('/car/new', { replace: true })
    } catch (err) {
      const field = err instanceof ApiError && err.field ? SERVER_FIELD[err.field] ?? 'form' : 'form'
      setErrors({ [field]: (err as Error).message })
      if (field === 'nickname') setNicknameOk(null)
      if (field === 'id') setLoginIdOk(null)
      if (field === 'code') setVerifiedEmail(null)
      setSubmitting(false)
      scrollToError()
    }
  }

  const nicknameChecked = nicknameOk !== null && nicknameOk === form.nickname.trim()
  const loginIdChecked = loginIdOk !== null && loginIdOk === form.id.trim()
  const codeExpired = codeSent && !verified && timer.left <= 0

  return (
    <Screen
      padded
      footer={<Button onClick={handleSubmit} loading={submitting}>가입하고 내 차 설정하기</Button>}
    >
      <Header title="회원가입" />
      <div style={{ paddingTop: 4 }}>
        <TextField
          label="닉네임"
          placeholder="ex) 베스트 드라이빌"
          value={form.nickname}
          onChange={set('nickname')}
          help={errors.nickname ?? (nicknameChecked ? '사용할 수 있는 닉네임이에요' : '2~20자 사이')}
          status={errors.nickname ? 'error' : nicknameChecked ? 'success' : 'default'}
          addon={{ label: '중복 확인', onClick: handleCheckNickname }}
        />
        <TextField
          label="아이디"
          placeholder="아이디 입력"
          value={form.id}
          onChange={set('id')}
          help={errors.id ?? (loginIdChecked ? '사용할 수 있는 아이디예요' : '영문·숫자 8~20자 사이')}
          status={errors.id ? 'error' : loginIdChecked ? 'success' : 'default'}
          addon={{ label: '중복 확인', onClick: handleCheckLoginId }}
          autoComplete="username"
        />
        <TextField label="비밀번호" type="password" placeholder="비밀번호 입력" value={form.pw} onChange={set('pw')} help={errors.pw ?? '영문, 숫자 포함 8자 이상'} status={errors.pw ? 'error' : 'default'} autoComplete="new-password" />
        <TextField label="비밀번호 확인" type="password" placeholder="한 번 더 입력" value={form.pw2} onChange={set('pw2')} help={errors.pw2} status={errors.pw2 ? 'error' : 'default'} autoComplete="new-password" />
        <TextField
          label="이메일"
          type="email"
          placeholder="이메일 입력"
          value={form.email}
          onChange={set('email')}
          addon={{ label: verified ? '인증 완료' : sending ? '보내는 중' : codeSent ? '다시 받기' : '인증 확인', onClick: handleSendEmailCode, tone: 'neutral' }}
          help={errors.email ?? (verified ? undefined : codeSent ? (devMode ? '인증번호를 보냈어요 (개발 모드: 서버 터미널에서 확인)' : '인증번호를 보냈어요 · 메일이 안 보이면 스팸함도 확인해 주세요') : undefined)}
          status={errors.email ? 'error' : codeSent && !verified ? 'success' : 'default'}
          autoComplete="email"
        />
        <TextField
          label="이메일 인증번호"
          placeholder="인증번호 6자리 입력"
          value={form.code}
          onChange={set('code')}
          trailing={codeSent && !verified ? timer.mmss : undefined}
          addon={{ label: verifying ? '확인 중' : verified ? '완료' : '확인', onClick: handleVerifyCode }}
          help={errors.code ?? (verified ? '이메일 인증이 완료됐어요' : codeExpired ? '인증번호가 만료됐어요. 다시 받아 주세요.' : undefined)}
          status={errors.code || codeExpired ? 'error' : verified ? 'success' : 'default'}
          autoComplete="one-time-code"
        />

        <div style={{ marginTop: 24 }}>
          <InfoNote>
            메일이 안 왔다면 스팸함을 확인해 주세요.
            <br />
            휴대폰 인증 대신 이메일 인증만 사용해요.
          </InfoNote>
        </div>

        <Card style={{ marginTop: 24, padding: '14px 16px 8px' }}>
          <div className="terms__all">
            <Checkbox
              checked={allAgreed}
              label="약관 전체 동의"
              onChange={(v) => {
                setAgreed(Object.fromEntries(TERMS.map((t) => [t.id, v])))
                setErrors((e) => ({ ...e, terms: undefined }))
              }}
            />
            <b>약관 전체 동의</b>
          </div>
          {TERMS.map((t) => (
            <div key={t.id} className="terms__row">
              <Checkbox
                checked={!!agreed[t.id]}
                label={t.label}
                onChange={(v) => {
                  setAgreed((a) => ({ ...a, [t.id]: v }))
                  setErrors((e) => ({ ...e, terms: undefined }))
                }}
              />
              <span className={t.required ? 'terms__req' : 'terms__opt'}>{t.required ? '[필수]' : '[선택]'}</span>
              <span className="terms__label">{t.label}</span>
              <button className="terms__view" onClick={() => handleOpenTerm(t.id)}>보기 ›</button>
            </div>
          ))}
        </Card>
        {(errors.terms || errors.form) && (
          <p className="field__help field__help--error signup__error" role="alert">{errors.terms ?? errors.form}</p>
        )}
      </div>
      {termOpen && <PolicySheet id={termOpen} onClose={() => setTermOpen(null)} />}
    </Screen>
  )
}
