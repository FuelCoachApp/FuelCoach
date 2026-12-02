// [프레임] 주행 · 길안내 강조 (지도 빨강)  |  주소: /drive/guide
// 회전·차선 변경 직전처럼 길안내를 놓치면 안 될 때 지도를 천천히 두 번 빨갛게 밝혀요.
// 실제 주행에서는 회전 60m 앞이 뜨는 순간 DriveScreen이 자동으로 강조해요. 이 프레임은 디자인 확인용으로 강조를 계속 켜 둬요.
import { DriveScreen } from '../12_Drive/DriveScreen'

export function DriveGuideEmphasisScreen() {
  return <DriveScreen emphasis="guide" />
}
