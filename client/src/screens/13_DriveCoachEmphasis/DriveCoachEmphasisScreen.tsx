// [프레임] 주행 · 코칭 강조 (지도 초록)  |  주소: /drive/coach
// 탄력주행 코칭 알림이 나올 때 지도를 천천히 두 번 초록으로 밝혀 주의를 끌어요.
// 실제 주행에서는 코칭 알림이 뜨는 순간 DriveScreen이 자동으로 강조해요. 이 프레임은 디자인 확인용으로 강조를 계속 켜 둬요.
import { DriveScreen } from '../12_Drive/DriveScreen'

export function DriveCoachEmphasisScreen() {
  return <DriveScreen emphasis="coach" />
}
