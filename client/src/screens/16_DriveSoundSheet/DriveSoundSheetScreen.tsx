// [프레임] 주행 · 세부설정 시트 (소리 설정)  |  주소: /drive/sound
// 주행 화면 오른쪽 아래 ☰ 버튼을 누르면 열리는 시트예요.
// 코칭 음성 · 길안내 음성(켜기/끄기 · 볼륨) + 경로 변경 · 주행 종료 (components/drive/DriveSheets.tsx)
import { DriveScreen } from '../12_Drive/DriveScreen'

export function DriveSoundSheetScreen() {
  return <DriveScreen initialSheet="menu" />
}
