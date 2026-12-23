// 관리자 화면 API (서버: server/src/routes/admin.js — 관리자 계정만)
import { ApiError, apiFetch } from './auth'
import type { FeedbackCategory, FeedbackStatus } from './feedback'

export type AdminFeedback = {
  id: string
  category: FeedbackCategory
  content: string
  status: FeedbackStatus
  reply: string | null
  repliedAt: string | null
  userAgent: string
  createdAt: string
  user: { id: string; loginId: string; nickname: string; suspended: boolean } | null
}

export type AdminUser = {
  id: string
  loginId: string
  nickname: string
  email: string
  provider: 'local' | 'kakao' | 'naver' | 'google'
  role: 'user' | 'admin'
  suspended: boolean
  suspendedAt: string | null
  suspendReason: string
  createdAt: string
  lastLoginAt: string | null
}

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number }
export type AdminSummary = { newReports: number; newSuggestions: number; users: number; suspended: number }

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await apiFetch(path, init)
  } catch {
    throw new ApiError('서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(body.message || `요청에 실패했어요. (HTTP ${res.status})`, body.field, body.error, res.status)
  return body as T
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const adminSummary = () => call<AdminSummary>('/api/admin/summary')

/** kind: report(오류 신고 · 정보 수정) | suggestion(기능 제안 · 기타) | all */
export function adminFeedback(kind: 'report' | 'suggestion' | 'all', status: FeedbackStatus | 'all', page = 1) {
  const qs = new URLSearchParams({ kind, status, page: String(page) })
  return call<Page<AdminFeedback>>(`/api/admin/feedback?${qs}`)
}

/** 답변(reply: 빈 글자면 답변 지우기) · 상태 바꾸기 */
export async function updateFeedback(id: string, patch: { reply?: string; status?: FeedbackStatus }) {
  return (await call<{ item: AdminFeedback }>(`/api/admin/feedback/${id}`, json('PATCH', patch))).item
}

export function adminUsers(q: string, status: 'all' | 'active' | 'suspended', page = 1) {
  const qs = new URLSearchParams({ q, status, page: String(page) })
  return call<Page<AdminUser>>(`/api/admin/users?${qs}`)
}

export async function setSuspended(id: string, suspended: boolean, reason?: string) {
  return (await call<{ item: AdminUser }>(`/api/admin/users/${id}`, json('PATCH', { suspended, reason }))).item
}
