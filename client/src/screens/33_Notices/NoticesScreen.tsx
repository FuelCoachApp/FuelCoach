// [프레임] 공지사항  |  주소: /notices
// 아직 올린 공지가 없어서 빈 화면을 보여줘요.
// TODO(데이터): 공지 API(/api/notices)가 생기면 목록을 받아서 보여주기 — 펼침/접힘 카드 디자인은 git 기록(이전 버전)에 있어요
import { Header, Icon, Screen } from '../../components/ui'
import './NoticesScreen.css'

export function NoticesScreen() {
  return (
    <Screen padded>
      <Header title="공지사항" />
      <div className="nt-empty">
        <Icon name="bars" size={28} />
        <b>아직 공지사항이 없어요</b>
        <p>새 기능이나 점검 안내가 생기면 여기에 알려 드릴게요.</p>
      </div>
    </Screen>
  )
}
