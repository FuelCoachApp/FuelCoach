// [프레임] 주행 · 다른 경로 시트  |  주소: /drive/routes
// 주행 화면 위에 '다른 경로' 시트가 열린 상태예요.
// 실제 주행에서는 ☰ 세부설정 → '경로 변경'으로 같은 시트가 열려요 (components/drive/DriveSheets.tsx)
import { DriveScreen } from '../12_Drive/DriveScreen'

export function DriveRoutesSheetScreen() {
  return <DriveScreen initialSheet="routes" />
}
