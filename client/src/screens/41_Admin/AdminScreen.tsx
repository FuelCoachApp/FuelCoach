// [화면] 관리자 화면  |  주소: /admin  (나의 정보 → 관리자 화면 — 관리자 계정에만 보여요)
//   신고(오류 신고 · 정보 수정) · 건의(기능 제안 · 기타): 새것부터, 확인함 표시 · 답변 (답변은 보낸 사람의 '건의 기록'에 보여요)
//   회원: 아이디 · 닉네임 · 이메일로 찾기, 정지 · 해제 (정지된 계정은 로그인 · 앱 사용이 막혀요)
// 관리자 지정: server 폴더에서 node scripts/users.js admin <아이디> (또는 Render 환경 변수 ADMIN_LOGIN_IDS)
import { useCallback, useEffect, useState } from 'react'
import { Button, ChoiceChips, Header, Icon, Screen, TextField } from '../../components/ui'
import { ApiError } from '../../lib/auth'
import {
  adminFeedback, adminSummary, adminUsers, setSuspended, updateFeedback,
  type AdminFeedback, type AdminSummary, type AdminUser,
} from '../../lib/admin'
import { FEEDBACK_CATEGORY_LABEL, FEEDBACK_STATUS_LABEL, type FeedbackStatus } from '../../lib/feedback'
import './AdminScreen.css'

type Tab = 'report' | 'suggestion' | 'users'
const PROVIDER: Record<AdminUser['provider'], string> = { local: '아이디', kakao: '카카오', naver: '네이버', google: '구글' }

function when(iso: string | null) {
  if (!iso) return '-'
  const d = new Date(iso)
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const errText = (e: unknown) => (e instanceof ApiError ? e.message : '요청에 실패했어요. 잠시 후 다시 시도해 주세요.')

/* ---------------- 신고 · 건의 한 건 ---------------- */
function FeedbackItem({ item, onChange }: { item: AdminFeedback; onChange: (f: AdminFeedback) => void }) {
  const [open, setOpen] = useState(false)
  const [reply, setReply] = useState(item.reply ?? '')
  const [busy, setBusy] = useState<'reply' | 'read' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const save = async (patch: { reply?: string; status?: FeedbackStatus }, which: 'reply' | 'read') => {
    setBusy(which)
    setError(null)
    try {
      onChange(await updateFeedback(item.id, patch))
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <article className={`ad-item ${item.status === 'NEW' ? 'ad-item--new' : ''}`}>
      <button
        className="ad-item__head"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          // 펼쳐 보면 '확인함'으로 (답변 전)
          if (!open && item.status === 'NEW') save({ status: 'READ' }, 'read')
        }}
      >
        <div className="ad-item__meta">
          <span className="ad-item__cat">{FEEDBACK_CATEGORY_LABEL[item.category]}</span>
          <span>{when(item.createdAt)}</span>
          <span className={`ad-badge ad-badge--${item.status.toLowerCase()}`}>{FEEDBACK_STATUS_LABEL[item.status]}</span>
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} />
        </div>
        <div className="ad-item__who">
          {item.user ? `${item.user.nickname} · ${item.user.loginId}` : '탈퇴한 회원'}
          {item.user?.suspended && <span className="ad-badge ad-badge--danger">정지</span>}
        </div>
        <p className={`ad-item__text ${open ? '' : 'ad-item__text--clamp'}`}>{item.content}</p>
      </button>
      {open && (
        <div className="ad-item__body">
          {item.userAgent && <p className="ad-item__ua">{item.userAgent}</p>}
          <label className="field-label" htmlFor={`reply-${item.id}`}>답변 {item.repliedAt && <small>({when(item.repliedAt)})</small>}</label>
          <textarea
            id={`reply-${item.id}`}
            className="ad-reply"
            rows={4}
            maxLength={1000}
            value={reply}
            placeholder="보낸 사람의 '건의 기록'에 보여요"
            onChange={(e) => setReply(e.target.value)}
          />
          {error && <p className="field__help field__help--error" role="alert">{error}</p>}
          <div className="ad-actions">
            {item.status !== 'DONE' && (
              <Button size="sm" variant="secondary" loading={busy === 'read'} onClick={() => save({ status: 'DONE' }, 'read')}>
                처리 완료
              </Button>
            )}
            <Button size="sm" variant="primary" loading={busy === 'reply'} disabled={reply.trim() === (item.reply ?? '')} onClick={() => save({ reply: reply.trim() }, 'reply')}>
              {!reply.trim() && item.reply ? '답변 지우기' : '답변 저장'}
            </Button>
          </div>
        </div>
      )}
    </article>
  )
}

/* ---------------- 회원 한 명 ---------------- */
function UserItem({ item, onChange }: { item: AdminUser; onChange: (u: AdminUser) => void }) {
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toggle = async (suspended: boolean) => {
    setBusy(true)
    setError(null)
    try {
      onChange(await setSuspended(item.id, suspended, reason.trim() || undefined))
      setAsking(false)
      setReason('')
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <article className={`ad-item ${item.suspended ? 'ad-item--suspended' : ''}`}>
      <div className="ad-user">
        <div className="ad-user__name">
          <b>{item.nickname}</b>
          {item.role === 'admin' && <span className="ad-badge ad-badge--done">관리자</span>}
          {item.suspended && <span className="ad-badge ad-badge--danger">정지</span>}
        </div>
        <p className="ad-user__line">
          {item.loginId} · {PROVIDER[item.provider]}
          {item.email && ` · ${item.email}`}
        </p>
        <p className="ad-user__line">가입 {when(item.createdAt)} · 마지막 로그인 {when(item.lastLoginAt)}</p>
        {item.suspended && (
          <p className="ad-user__line ad-user__line--danger">
            정지 {when(item.suspendedAt)}
            {item.suspendReason && ` · 사유: ${item.suspendReason}`}
          </p>
        )}
      </div>
      {item.role !== 'admin' &&
        (item.suspended ? (
          <div className="ad-actions">
            <Button size="sm" variant="outline-mint" loading={busy} onClick={() => toggle(false)}>
              정지 해제
            </Button>
          </div>
        ) : asking ? (
          <div className="ad-suspend">
            <TextField placeholder="정지 사유 (선택, 본인에게 보여요)" value={reason} onChange={setReason} maxLength={200} />
            <div className="ad-actions">
              <Button size="sm" variant="secondary" onClick={() => setAsking(false)}>
                취소
              </Button>
              <Button size="sm" variant="primary" className="ad-danger" loading={busy} onClick={() => toggle(true)}>
                정지하기
              </Button>
            </div>
          </div>
        ) : (
          <div className="ad-actions">
            <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>
              정지
            </Button>
          </div>
        ))}
      {error && <p className="field__help field__help--error" role="alert">{error}</p>}
    </article>
  )
}

/* ---------------- 화면 ---------------- */
export function AdminScreen() {
  const [tab, setTab] = useState<Tab>('report')
  const [summary, setSummary] = useState<AdminSummary | null>(null)
  const [denied, setDenied] = useState<string | null>(null)
  // 신고 · 건의
  const [status, setStatus] = useState<FeedbackStatus | 'all'>('all')
  const [fb, setFb] = useState<{ items: AdminFeedback[]; total: number; page: number } | null>(null)
  // 회원
  const [q, setQ] = useState('')
  const [userStatus, setUserStatus] = useState<'all' | 'active' | 'suspended'>('all')
  const [users, setUsers] = useState<{ items: AdminUser[]; total: number; page: number } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onFail = (e: unknown) => {
    if (e instanceof ApiError && e.status === 403) setDenied(e.message)
    else setError(errText(e))
  }

  const loadSummary = useCallback(() => {
    adminSummary().then(setSummary).catch(onFail)
  }, [])
  useEffect(loadSummary, [loadSummary])

  const loadFeedback = useCallback(
    (page: number) => {
      if (tab === 'users') return
      setLoading(true)
      setError(null)
      adminFeedback(tab, status, page)
        .then((r) => setFb((prev) => ({ items: page === 1 || !prev ? r.items : [...prev.items, ...r.items], total: r.total, page: r.page })))
        .catch(onFail)
        .finally(() => setLoading(false))
    },
    [tab, status],
  )
  const loadUsers = useCallback(
    (page: number) => {
      setLoading(true)
      setError(null)
      adminUsers(q.trim(), userStatus, page)
        .then((r) => setUsers((prev) => ({ items: page === 1 || !prev ? r.items : [...prev.items, ...r.items], total: r.total, page: r.page })))
        .catch(onFail)
        .finally(() => setLoading(false))
    },
    [q, userStatus],
  )
  useEffect(() => {
    if (tab === 'users') return
    setFb(null)
    loadFeedback(1)
  }, [tab, status, loadFeedback])
  useEffect(() => {
    if (tab !== 'users') return
    // 찾는 글자를 칠 때마다 부르지 않게 잠깐 기다렸다가
    const t = window.setTimeout(() => loadUsers(1), q ? 300 : 0)
    return () => window.clearTimeout(t)
  }, [tab, q, userStatus, loadUsers])

  if (denied) {
    return (
      <Screen padded>
        <Header title="관리자 화면" />
        <p className="page-desc" style={{ marginTop: 16 }}>{denied}</p>
      </Screen>
    )
  }

  const tabs = [
    { value: 'report' as const, label: '신고', trailing: summary?.newReports ? <b className="ad-count">{summary.newReports}</b> : null },
    { value: 'suggestion' as const, label: '건의', trailing: summary?.newSuggestions ? <b className="ad-count">{summary.newSuggestions}</b> : null },
    { value: 'users' as const, label: '회원' },
  ]
  const list = tab === 'users' ? users : fb
  const more = list && list.items.length < list.total

  return (
    <Screen padded>
      <Header title="관리자 화면" />
      {summary && (
        <p className="page-desc ad-summary">
          새 신고 {summary.newReports} · 새 건의 {summary.newSuggestions} · 회원 {summary.users}
          {summary.suspended ? ` (정지 ${summary.suspended})` : ''}
        </p>
      )}
      <ChoiceChips options={tabs} value={tab} onChange={setTab} fit nowrap />

      {tab !== 'users' ? (
        <ChoiceChips
          options={[
            { value: 'all' as const, label: '전체' },
            { value: 'NEW' as const, label: FEEDBACK_STATUS_LABEL.NEW },
            { value: 'READ' as const, label: FEEDBACK_STATUS_LABEL.READ },
            { value: 'DONE' as const, label: FEEDBACK_STATUS_LABEL.DONE },
          ]}
          value={status}
          onChange={setStatus}
          nowrap
          style={{ marginTop: 10 }}
        />
      ) : (
        <div className="ad-search">
          <TextField placeholder="아이디 · 닉네임 · 이메일로 찾기" value={q} onChange={setQ} maxLength={50} />
          <ChoiceChips
            options={[
              { value: 'all' as const, label: '전체' },
              { value: 'active' as const, label: '이용 중' },
              { value: 'suspended' as const, label: '정지' },
            ]}
            value={userStatus}
            onChange={setUserStatus}
            nowrap
          />
        </div>
      )}

      {error && <p className="field__help field__help--error" role="alert" style={{ marginTop: 12 }}>{error}</p>}

      <section className="ad-list" aria-label={tab === 'users' ? '회원 목록' : tab === 'report' ? '신고 목록' : '건의 목록'}>
        {list === null ? (
          <p className="ad-empty">불러오는 중…</p>
        ) : list.items.length === 0 ? (
          <p className="ad-empty">{tab === 'users' ? '찾는 회원이 없어요.' : '아직 없어요.'}</p>
        ) : tab === 'users' ? (
          users!.items.map((u) => (
            <UserItem
              key={u.id}
              item={u}
              onChange={(nu) => {
                setUsers((prev) => (prev ? { ...prev, items: prev.items.map((x) => (x.id === nu.id ? nu : x)) } : prev))
                loadSummary()
              }}
            />
          ))
        ) : (
          fb!.items.map((f) => (
            <FeedbackItem
              key={f.id}
              item={f}
              onChange={(nf) => {
                setFb((prev) => (prev ? { ...prev, items: prev.items.map((x) => (x.id === nf.id ? nf : x)) } : prev))
                loadSummary()
              }}
            />
          ))
        )}
        {more && (
          <Button variant="secondary" loading={loading} onClick={() => (tab === 'users' ? loadUsers(users!.page + 1) : loadFeedback(fb!.page + 1))} style={{ marginTop: 12 }}>
            더 보기 ({list!.items.length}/{list!.total})
          </Button>
        )}
      </section>
    </Screen>
  )
}
