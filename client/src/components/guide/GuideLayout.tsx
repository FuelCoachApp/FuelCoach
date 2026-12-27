// 사용 가이드 4장(23~26번 프레임)이 함께 쓰는 틀
// 위: '사용 가이드 n/4' + 건너뛰기 / 가운데: 그림 카드 / 아래: 제목·설명·점·버튼
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button, Header, Screen } from '../ui'
import { markGuideSeen } from '../../lib/auth'
import './guide.css'

export const GUIDE_TOTAL = 4
const LEAVE_MS = 150

type GuideNavState = {
  from?: string
  guideDir?: 'next' | 'prev'
}

type Props = {
  step: number
  title: ReactNode
  body: ReactNode
  /** 가운데 그림 카드 안에 들어갈 내용 */
  children: ReactNode
}

export function GuideLayout({ step, title, body, children }: Props) {
  const navigate = useNavigate()
  const location = useLocation()
  const isLast = step === GUIDE_TOTAL
  // 나의 정보 > '사용 가이드 다시 보기'로 열었으면 { from: '/my' } 가 따라와요 → 끝내거나 뒤로 가면 거기로
  const navState = (location.state as GuideNavState | null) ?? null
  const from = navState?.from
  const replay = Boolean(from)
  const enterDir = navState?.guideDir

  const [leaving, setLeaving] = useState<'next' | 'prev' | null>(null)
  const timerRef = useRef<number | null>(null)
  useEffect(() => {
    setLeaving(null)
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [step])

  const goWithSlide = (dir: 'next' | 'prev', toStep: number) => {
    if (leaving) return
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const nextState: GuideNavState = { ...(from ? { from } : {}), guideDir: dir }
    if (reduced) {
      navigate(`/guide/${toStep}`, { replace: true, state: nextState })
      return
    }
    setLeaving(dir)
    timerRef.current = window.setTimeout(() => {
      navigate(`/guide/${toStep}`, { replace: true, state: nextState })
    }, LEAVE_MS)
  }

  // 끝까지 보거나 건너뛰면 '봤음'을 계정에 저장해서 다음부터(다른 기기에서도) 안 띄워요 — 다시 보기는 저장할 게 없어요
  const finishGuide = () => {
    if (!replay) markGuideSeen()
    navigate(from ?? '/main', { replace: true })
  }
  const handleSkip = () => finishGuide()
  const handleNext = () => (isLast ? finishGuide() : goWithSlide('next', step + 1))
  // 다시 보기: 뒤로 가기 = 이전 장, 1장에서 뒤로 가면 나의 정보로
  const handleBack = () => (step > 1 ? goWithSlide('prev', step - 1) : finishGuide())

  const stageClass = leaving
    ? `guide-stage guide-stage--leave-${leaving}`
    : enterDir
      ? `guide-stage guide-stage--enter-${enterDir}`
      : 'guide-stage guide-stage--enter-init'

  return (
    <Screen
      padded
      footer={
        <>
          <div className="guide-dots" aria-label={`${GUIDE_TOTAL}장 중 ${step}장`}>
            {Array.from({ length: GUIDE_TOTAL }, (_, i) => (
              <span key={i} className={`guide-dots__dot ${i + 1 === step ? 'guide-dots__dot--on' : ''}`} />
            ))}
          </div>
          <Button variant="outline-mint" onClick={handleNext}>{isLast ? '시작하기' : '다음'}</Button>
        </>
      }
    >
      {replay && <Header title="" onBack={handleBack} />}
      <header className="guide-head">
        <b>사용 가이드 {step}/{GUIDE_TOTAL}</b>
        <button onClick={handleSkip}>건너뛰기</button>
      </header>
      <div key={step} className={stageClass}>
        <div className="guide-art">{children}</div>
        <h1 className="guide-title">{title}</h1>
        <p className="guide-body">{body}</p>
      </div>
    </Screen>
  )
}
