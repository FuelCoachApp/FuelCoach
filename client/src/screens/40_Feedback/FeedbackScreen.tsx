// [화면] 건의하기  |  주소: /my/feedback  (나의 정보 → 건의하기)
// 종류를 고르고 내용을 적어 보내요. 아래 건의 기록에는 내가 보낸 건의만 보여요.
// 보낸 내용은 관리자만 볼 수 있어요 (관리자 화면은 나중에 따로 만들어요).
import { useEffect, useState } from 'react'
import { Button, ChoiceChips, Header, Icon, Screen } from '../../components/ui'
import { ApiError } from '../../lib/auth'
import {
  FEEDBACK_CATEGORIES, FEEDBACK_CATEGORY_LABEL, FEEDBACK_MAX, FEEDBACK_MIN, FEEDBACK_STATUS_LABEL,
  listMyFeedback, sendFeedback, type Feedback, type FeedbackCategory,
} from '../../lib/feedback'
import './FeedbackScreen.css'

function dateLabel(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

export function FeedbackScreen() {
  const [category, setCategory] = useState<FeedbackCategory | null>(null)
  const [content, setContent] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [sentNotice, setSentNotice] = useState(false)
  const [mine, setMine] = useState<Feedback[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    listMyFeedback().then(setMine).catch(() => setMine([]))
  }, [])

  const trimmed = content.trim()
  const canSend = Boolean(category) && trimmed.length >= FEEDBACK_MIN

  const handleSend = async () => {
    if (!category) return setError('건의 종류를 골라 주세요.')
    if (trimmed.length < FEEDBACK_MIN) return setError(`내용을 ${FEEDBACK_MIN}자 이상 적어 주세요.`)
    setSending(true)
    setError(null)
    try {
      const fb = await sendFeedback(category, trimmed)
      setMine((list) => [fb, ...(list ?? [])])
      setContent('')
      setCategory(null)
      setSentNotice(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '보내지 못했어요. 잠시 후 다시 시도해 주세요.')
    } finally {
      setSending(false)
    }
  }

  return (
    <Screen padded>
      <Header title="건의하기" />
      <p className="page-desc" style={{ margin: '4px 0 18px' }}>
        불편한 점이나 바라는 기능을 알려 주세요. 보낸 내용은 운영자만 볼 수 있어요.
      </p>

      <p className="field-label">종류</p>
      <ChoiceChips
        options={FEEDBACK_CATEGORIES}
        value={category}
        onChange={(v) => {
          setCategory(v)
          setError(null)
          setSentNotice(false)
        }}
      />

      <label className="field-label fb-label" htmlFor="fb-content">내용</label>
      <div className={`fb-box ${error && category ? 'fb-box--error' : ''}`}>
        <textarea
          id="fb-content"
          className="fb-text"
          value={content}
          maxLength={FEEDBACK_MAX}
          rows={7}
          placeholder={
            category === 'BUG'
              ? '어느 화면에서, 무엇을 했을 때, 어떻게 됐는지 적어 주면 빨리 고칠 수 있어요.'
              : category === 'DATA'
                ? '어디에 나온 어떤 정보가 틀렸는지(차종 · 연비 · 통행료 · 장소 등) 적어 주세요.'
                : '자유롭게 적어 주세요.'
          }
          onChange={(e) => {
            setContent(e.target.value)
            setError(null)
            setSentNotice(false)
          }}
        />
      </div>
      <div className="fb-meta">
        {error ? (
          <p className="field__help field__help--error" role="alert">{error}</p>
        ) : sentNotice ? (
          <p className="field__help field__help--success" role="status">✓ 건의를 보냈어요. 고마워요!</p>
        ) : (
          <span />
        )}
        <span className="fb-count">{trimmed.length}/{FEEDBACK_MAX}</span>
      </div>

      <Button onClick={handleSend} loading={sending} disabled={!canSend} style={{ marginTop: 14 }}>보내기</Button>

      <section className="fb-mine" aria-label="건의 기록">
        <h2 className="fb-mine__title">건의 기록</h2>
        {mine === null ? (
          <p className="fb-empty">불러오는 중…</p>
        ) : mine.length === 0 ? (
          <p className="fb-empty">아직 보낸 건의가 없어요.</p>
        ) : (
          mine.map((f) => {
            const isOpen = open === f.id
            return (
              <button key={f.id} className="fb-item" onClick={() => setOpen(isOpen ? null : f.id)} aria-expanded={isOpen}>
                <div className="fb-item__meta">
                  <span className="fb-item__cat">{FEEDBACK_CATEGORY_LABEL[f.category]}</span>
                  <span>{dateLabel(f.createdAt)}</span>
                  <span className={`fb-item__status fb-item__status--${f.status.toLowerCase()}`}>{FEEDBACK_STATUS_LABEL[f.status]}</span>
                  <Icon name={isOpen ? 'chevronUp' : 'chevronDown'} size={16} />
                </div>
                <p className={`fb-item__text ${isOpen ? '' : 'fb-item__text--clamp'}`}>{f.content}</p>
                {isOpen && f.reply && (
                  <div className="fb-item__reply">
                    <b>운영자 답변</b>
                    <p>{f.reply}</p>
                  </div>
                )}
              </button>
            )
          })
        )}
      </section>
    </Screen>
  )
}
