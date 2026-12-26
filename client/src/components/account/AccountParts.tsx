// 아이디 찾기 · 비밀번호 찾기 프레임이 함께 쓰는 부품
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Segmented, TextField } from '../ui'
import { useCountdown } from '../../hooks/useCountdown'
import { sendRecoverCode, verifyRecoverCode, type RecoverPurpose } from '../../lib/auth'
import { validate } from '../../lib/validate'

/** 위쪽 탭: 누르면 다른 프레임(주소)으로 바꿔요 */
export function FindTabs({ current }: { current: 'id' | 'password' }) {
  const navigate = useNavigate()
  return (
    <Segmented
      ariaLabel="찾을 항목"
      value={current}
      onChange={(v) => navigate(v === 'id' ? '/find-id' : '/find-password', { replace: true })}
      options={[
        { value: 'id', label: '아이디 찾기' },
        { value: 'password', label: '비밀번호 찾기' },
      ]}
    />
  )
}

export type VerifiedAccount = { email: string; loginId: string; joinedAt?: string }

type EmailVerifyProps = {
  purpose: RecoverPurpose
  /** '확인'까지 마치면 불려요 (서버가 알려 준 아이디 등) */
  onVerified: (account: VerifiedAccount) => void
  /** 바깥에서 보여 줄 안내 (예: 인증 없이 아래 버튼을 눌렀을 때) */
  hint?: string
  /** 칸을 고치면 불려요 (바깥 안내 지우기용) */
  onEdit?: () => void
}

/** 가입할 때 쓴 이메일 + [인증번호 받기] / 인증번호(3:00 타이머) + [확인] */
export function EmailVerifyFields({ purpose, onVerified, hint, onEdit }: EmailVerifyProps) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null)
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [devMode, setDevMode] = useState(false)
  const [errors, setErrors] = useState<{ email?: string; code?: string }>({})

  const emailNow = email.trim().toLowerCase()
  const codeSent = codeSentTo !== null && codeSentTo === emailNow
  const verified = verifiedEmail !== null && verifiedEmail === emailNow
  const timer = useCountdown(180, codeSent && !verified)
  const codeExpired = codeSent && !verified && timer.left <= 0

  const handleSend = async () => {
    if (verified || sending) return
    const msg = validate.email(emailNow)
    if (msg) return setErrors({ email: msg })
    setSending(true)
    try {
      const res = await sendRecoverCode(purpose, emailNow)
      setDevMode(res.devMode)
      setCodeSentTo(emailNow)
      setCode('')
      setErrors({})
      timer.reset()
    } catch (err) {
      setErrors({ email: (err as Error).message })
    } finally {
      setSending(false)
    }
  }

  const handleVerify = async () => {
    if (verified || verifying) return
    const c = code.trim()
    if (!codeSent) return setErrors({ email: '먼저 인증번호 받기를 눌러 주세요.' })
    if (!/^\d{6}$/.test(c)) return setErrors({ code: '인증번호 6자리를 입력해 주세요.' })
    if (timer.left <= 0) return setErrors({ code: '인증번호가 만료됐어요. 다시 받기를 눌러 주세요.' })
    setVerifying(true)
    try {
      const res = await verifyRecoverCode(purpose, emailNow, c)
      setVerifiedEmail(emailNow)
      setErrors({})
      onVerified({ email: emailNow, loginId: res.loginId, joinedAt: res.joinedAt })
    } catch (err) {
      setErrors({ code: (err as Error).message })
    } finally {
      setVerifying(false)
    }
  }

  const codeError = errors.code ?? (!errors.email ? hint : undefined)

  return (
    <>
      <TextField
        label="가입할 때 쓴 이메일"
        type="email"
        placeholder="이메일 입력"
        value={email}
        onChange={(v) => {
          if (verified) return // 인증을 마치면 이메일은 바꿀 수 없어요
          setEmail(v)
          setErrors({})
          onEdit?.()
        }}
        addon={{ label: verified ? '인증 완료' : sending ? '보내는 중' : codeSent ? '다시 받기' : '인증번호 받기', onClick: handleSend, tone: 'neutral' }}
        help={errors.email ?? (verified ? undefined : codeSent ? (devMode ? '인증번호를 보냈어요 (개발 모드: 서버 터미널에서 확인)' : '인증번호를 보냈어요 · 메일이 안 보이면 스팸함도 확인해 주세요') : undefined)}
        status={errors.email ? 'error' : codeSent && !verified ? 'success' : 'default'}
        autoComplete="email"
      />
      <TextField
        label="인증번호"
        placeholder="인증번호 6자리 입력"
        value={code}
        onChange={(v) => {
          if (verified) return
          setCode(v)
          setErrors((e) => ({ ...e, code: undefined }))
          onEdit?.()
        }}
        trailing={codeSent && !verified ? timer.mmss : undefined}
        addon={{ label: verifying ? '확인 중' : verified ? '완료' : '확인', onClick: handleVerify }}
        help={codeError ?? (verified ? '이메일 인증이 완료됐어요' : codeExpired ? '인증번호가 만료됐어요. 다시 받아 주세요.' : undefined)}
        status={codeError || codeExpired ? 'error' : verified ? 'success' : 'default'}
        autoComplete="one-time-code"
      />
    </>
  )
}
