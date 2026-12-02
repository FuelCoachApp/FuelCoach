// [프레임] 아이디 찾기  |  주소: /find-id
// 가입한 이메일로 인증번호를 받아 '확인'까지 마치면 아이디가 보여요.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Header, Screen } from '../../components/ui'
import { EmailVerifyFields, FindTabs, type VerifiedAccount } from '../../components/account/AccountParts'
import './FindIdScreen.css'

export function FindIdScreen() {
  const navigate = useNavigate()
  const [result, setResult] = useState<VerifiedAccount | null>(null)
  const [hint, setHint] = useState<string | undefined>()

  // 인증을 마쳐야 로그인 화면으로 가요. 아니면 인증번호 칸 아래에 안내
  const handleGoLogin = () => {
    if (!result) return setHint('이메일 인증을 마치면 아이디를 알려 드려요. (인증번호 받기 → 확인)')
    navigate('/login', { replace: true })
  }

  return (
    <Screen padded footer={<Button onClick={handleGoLogin}>로그인하기</Button>}>
      <Header title="아이디 찾기" />
      <FindTabs current="id" />
      <div style={{ marginTop: 22 }}>
        <EmailVerifyFields purpose="find-id" onVerified={setResult} hint={hint} onEdit={() => setHint(undefined)} />
        {result && (
          <div className="result-card" aria-live="polite">
            <p>회원님의 아이디는</p>
            <strong>{result.loginId}</strong>
            {result.joinedAt && <span>{result.joinedAt} 가입</span>}
          </div>
        )}
      </div>
    </Screen>
  )
}
