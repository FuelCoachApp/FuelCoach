// [화면] 약관 및 정책 본문  |  주소: /settings/policy/:id  (service · privacy · location · oss · marketing)
import { useParams } from 'react-router-dom'
import { BottomSheet, Button, Header, Screen } from '../../components/ui'
import { POLICIES, type Policy, type PolicyId } from '../../lib/policies'
import './PolicyScreen.css'

function PolicyBody({ policy }: { policy: Policy }) {
  return (
    <article className="policy">
      <p className="policy__date">시행일 {policy.updated}</p>
      {policy.sections.map((s) => (
        <section key={s.heading}>
          <h2>{s.heading}</h2>
          {s.body.map((p, i) => <p key={i}>{p}</p>)}
        </section>
      ))}
    </article>
  )
}

/** 화면을 떠나지 않고 약관을 보여주는 시트 (회원가입 중 '보기') */
export function PolicySheet({ id, onClose }: { id: PolicyId; onClose: () => void }) {
  const policy = POLICIES[id]
  return (
    <BottomSheet backdrop onClose={onClose} label={policy.title}>
      <h2 className="sheet__title">{policy.title}</h2>
      <div className="policy-sheet__scroll">
        <PolicyBody policy={policy} />
      </div>
      <Button onClick={onClose} style={{ marginTop: 12 }}>확인</Button>
    </BottomSheet>
  )
}

export function PolicyScreen() {
  const { id } = useParams()
  const policy = POLICIES[(id ?? '') as PolicyId]
  if (!policy) {
    return (
      <Screen padded>
        <Header title="약관 및 정책" />
        <p className="page-desc" style={{ marginTop: 16 }}>문서를 찾을 수 없어요.</p>
      </Screen>
    )
  }
  return (
    <Screen padded>
      <Header title={policy.title} />
      <PolicyBody policy={policy} />
    </Screen>
  )
}
