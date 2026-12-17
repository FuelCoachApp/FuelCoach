// [프레임] 회원 탈퇴  |  주소: /settings/withdraw
// ⚠ 디자인 프레임 없음 — 설정 화면 스타일에 맞춰 만들었어요.
// 안내 확인 체크 + 비밀번호 확인 → 서버에서 계정과 내 데이터(차량·즐겨찾기·경로·주행 기록)를 모두 지워요.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Checkbox, Header, Screen, TextField } from '../../components/ui'
import { getUser, withdraw } from '../../lib/auth'
import './WithdrawScreen.css'

const LOST = [
  '아이디·닉네임·이메일 등 계정 정보',
  '주행 기록과 리포트, 절감 금액 통계',
  '내 차 정보, 즐겨찾기 장소와 경로',
]

export function WithdrawScreen() {
  const navigate = useNavigate()
  const me = getUser()
  const needsPassword = me?.hasPassword !== false
  const [agree, setAgree] = useState(false)
  const [pw, setPw] = useState('')
  const [error, setError] = useState<{ field: 'agree' | 'pw'; message: string } | null>(null)
  const [loading, setLoading] = useState(false)

  const handleWithdraw = async () => {
    if (loading) return
    if (!agree) return setError({ field: 'agree', message: '안내 내용을 확인하고 체크해 주세요.' })
    if (needsPassword && !pw) return setError({ field: 'pw', message: '비밀번호를 입력해 주세요.' })
    setLoading(true)
    setError(null)
    try {
      await withdraw(needsPassword ? pw : undefined)
      navigate('/login', { replace: true, state: { notice: '회원 탈퇴가 완료됐어요. 그동안 이용해 주셔서 감사해요.' } })
    } catch (err) {
      setError({ field: needsPassword ? 'pw' : 'agree', message: (err as Error).message })
      setPw('')
      setLoading(false)
    }
  }

  return (
    <Screen
      padded
      footer={
        <Button className="withdraw__btn" onClick={handleWithdraw} loading={loading}>
          탈퇴하기
        </Button>
      }
    >
      <Header title="회원 탈퇴" />
      <p className="withdraw__lead">
        {me?.nickname ? <b>{me.nickname}</b> : '회원'}님, 탈퇴하면 아래 정보가 <b className="withdraw__red">바로 삭제되고 되돌릴 수 없어요.</b>
      </p>

      <Card className="withdraw__card">
        <ul>
          {LOST.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="withdraw__sub">같은 이메일·아이디로 다시 가입할 수는 있어요.</p>
      </Card>

      <div className="withdraw__agree">
        <Checkbox
          checked={agree}
          label="안내를 모두 확인했어요"
          onChange={(v) => {
            setAgree(v)
            setError(null)
          }}
        />
        <span
          onClick={() => {
            setAgree((v) => !v)
            setError(null)
          }}
          aria-hidden
        >
          안내를 모두 확인했어요
        </span>
      </div>
      {error?.field === 'agree' && <p className="field__help field__help--error">{error.message}</p>}

      {needsPassword && (
        <div style={{ marginTop: 20 }}>
          <TextField
            label="비밀번호 확인"
            type="password"
            placeholder="지금 비밀번호 입력"
            value={pw}
            onChange={(v) => {
              setPw(v)
              setError(null)
            }}
            help={error?.field === 'pw' ? error.message : '본인 확인을 위해 비밀번호를 한 번 더 입력해 주세요'}
            status={error?.field === 'pw' ? 'error' : 'default'}
            autoComplete="current-password"
          />
        </div>
      )}
    </Screen>
  )
}
