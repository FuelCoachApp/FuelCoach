// 건의사항 보내기 · 내가 보낸 건의 보기 (서버: server/src/routes/feedback.js)
// 다른 사람 건의는 볼 수 없어요. 전체 목록은 나중에 관리자 화면에서만 봐요.
import { ApiError, apiFetch } from './auth'

export type FeedbackCategory = 'BUG' | 'IDEA' | 'DATA' | 'ETC'
export type FeedbackStatus = 'NEW' | 'READ' | 'DONE'

export type Feedback = {
  id: string
  category: FeedbackCategory
  content: string
  status: FeedbackStatus
  reply: string | null
  repliedAt: string | null
  createdAt: string
}

export const FEEDBACK_CATEGORIES: { value: FeedbackCategory; label: string }[] = [
  { value: 'BUG', label: '오류 신고' },
  { value: 'IDEA', label: '기능 제안' },
  { value: 'DATA', label: '차종 · 정보 수정' },
  { value: 'ETC', label: '기타' },
]
export const FEEDBACK_CATEGORY_LABEL = Object.fromEntries(FEEDBACK_CATEGORIES.map((c) => [c.value, c.label])) as Record<FeedbackCategory, string>
export const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = { NEW: '접수', READ: '확인함', DONE: '답변 완료' }

export const FEEDBACK_MIN = 5
export const FEEDBACK_MAX = 1000

async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(body.message || `요청에 실패했어요. (HTTP ${res.status})`, body.field, body.error, res.status)
  return body as T
}

export async function sendFeedback(category: FeedbackCategory, content: string): Promise<Feedback> {
  let res: Response
  try {
    res = await apiFetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, content }),
    })
  } catch {
    throw new ApiError('서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.')
  }
  return (await readJson<{ feedback: Feedback }>(res)).feedback
}

export async function listMyFeedback(): Promise<Feedback[]> {
  const res = await apiFetch('/api/feedback/mine')
  return (await readJson<{ feedbacks: Feedback[] }>(res)).feedbacks
}
