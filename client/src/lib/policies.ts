// 약관 및 정책 본문 — 설정 > 약관 및 정책, 회원가입 약관 '보기'에서 같이 써요.
// ⚠ 서비스 출시 전에 팀(필요하면 법률 검토)에서 내용을 확정해 주세요. 지금은 앱 기능에 맞춘 초안이에요.
export type PolicyId = 'service' | 'privacy' | 'location' | 'oss' | 'marketing'

export type Policy = { title: string; updated: string; sections: { heading: string; body: string[] }[] }

const UPDATED = '2026년 12월 3일 (초안)'

export const POLICIES: Record<PolicyId, Policy> = {
  service: {
    title: '서비스 이용약관',
    updated: UPDATED,
    sections: [
      { heading: '제1조 (목적)', body: ['이 약관은 FuelCoach(이하 "서비스")가 제공하는 연비 코칭 · 길안내 · 주행 기록 서비스의 이용 조건과 절차, 이용자와 서비스의 권리 · 의무를 정하는 것을 목적으로 합니다.'] },
      { heading: '제2조 (서비스 내용)', body: [
        '1. 경로 안내: 카카오모빌리티 길찾기 결과를 바탕으로 경로와 예상 시간 · 비용을 보여줍니다.',
        '2. 탄력주행 코칭: 단속카메라 등 코칭 지점에 가까워지면 화면과 음성으로 알려 줍니다.',
        '3. 주행 기록: 주행 거리 · 시간과 추정 절감 연료 · 금액을 기록하고 리포트로 보여줍니다.',
      ] },
      { heading: '제3조 (안전 운전 의무)', body: [
        '1. 서비스의 안내는 참고용이며, 실제 도로 상황 · 교통 법규 · 표지판이 언제나 우선합니다.',
        '2. 운전 중에는 화면을 조작하지 말고, 필요한 설정은 정차한 상태에서 해 주세요.',
        '3. 서비스는 단속 정보, 제한속도, 경로의 정확성을 보장하지 않으며 이를 근거로 한 운전 결과에 책임을 지지 않습니다.',
      ] },
      { heading: '제4조 (절감 금액의 성격)', body: ['리포트와 나의 정보에 보이는 절감 연료 · 금액은 차의 공인연비와 코칭 이행 여부로 계산한 추정값이며, 실제 연료 사용량과 다를 수 있습니다.'] },
      { heading: '제5조 (회원의 의무)', body: ['회원은 자신의 계정 정보를 안전하게 관리해야 하며, 다른 사람의 정보를 도용하거나 서비스 운영을 방해해서는 안 됩니다.'] },
      { heading: '제6조 (이용 제한 · 탈퇴)', body: ['회원은 언제든지 설정 > 회원 탈퇴에서 탈퇴할 수 있으며, 탈퇴하면 계정과 차량 · 즐겨찾기 · 주행 기록이 삭제됩니다.'] },
      { heading: '제7조 (약관의 변경)', body: ['약관을 바꿀 때는 시행 7일 전부터 공지사항으로 알립니다. 회원에게 불리한 변경은 30일 전부터 알립니다.'] },
    ],
  },
  privacy: {
    title: '개인정보 처리방침',
    updated: UPDATED,
    sections: [
      { heading: '1. 수집하는 항목', body: [
        '필수: 아이디, 비밀번호(암호화 저장), 닉네임, 이메일',
        '서비스 이용 중: 차량 정보(차종 · 모델 · 연료), 즐겨찾기 장소 · 경로, 주행 요약(거리 · 시간 · 추정 절감량)',
        '주행 중 위치(GPS)는 길안내 · 코칭에만 쓰고 이동 경로 전체는 서버에 저장하지 않습니다.',
      ] },
      { heading: '2. 이용 목적', body: ['회원 식별과 로그인, 길안내 · 코칭 제공, 주행 리포트 작성, 공지 전달에 사용합니다.'] },
      { heading: '3. 보관 기간', body: ['회원 탈퇴 시 바로 삭제합니다. 다만 관련 법령에서 보관을 정한 정보는 그 기간 동안 보관합니다.'] },
      { heading: '4. 제3자 제공 · 위탁', body: [
        '회원의 개인정보를 제3자에게 판매하거나 제공하지 않습니다.',
        '길찾기 · 지도 표시를 위해 출발지 · 도착지 좌표를 카카오(카카오모빌리티 · 카카오맵)에 보냅니다. 이때 회원 식별 정보는 보내지 않습니다.',
      ] },
      { heading: '5. 이용자의 권리', body: ['회원은 언제든지 나의 정보에서 정보를 확인 · 수정하고, 회원 탈퇴로 삭제를 요청할 수 있습니다.'] },
      { heading: '6. 안전성 확보 조치', body: ['비밀번호는 복호화할 수 없는 방식(bcrypt)으로 저장하고, 로그인 정보는 암호화된 토큰으로 주고받습니다.'] },
      { heading: '7. 문의', body: ['개인정보 관련 문의는 FuelCoach 팀으로 연락해 주세요. (연락처는 출시 전에 정해요)'] },
    ],
  },
  location: {
    title: '위치정보 이용약관',
    updated: UPDATED,
    sections: [
      { heading: '제1조 (목적)', body: ['이 약관은 서비스가 회원의 위치정보를 이용해 길안내 · 코칭 · 주행 기록을 제공하는 데 필요한 사항을 정합니다.'] },
      { heading: '제2조 (이용하는 위치정보)', body: ['기기의 GPS · 네트워크로 확인한 현재 위치(위도 · 경도), 이동 속도와 방향'] },
      { heading: '제3조 (이용 목적)', body: [
        '1. 현재 위치에서 목적지까지 경로 안내와 경로 이탈 시 재탐색',
        '2. 진행 방향 앞의 코칭 지점(단속카메라 등) 알림',
        '3. 주행 거리 · 시간 측정',
      ] },
      { heading: '제4조 (보관)', body: ['위치정보는 주행하는 동안 기기 안에서만 쓰고, 서버에는 주행 요약(거리 · 시간)만 저장합니다. 이동 경로 자체는 저장하지 않습니다.'] },
      { heading: '제5조 (동의 철회)', body: ['기기 설정에서 위치 권한을 끄면 언제든지 동의를 철회할 수 있습니다. 이 경우 길안내 · 코칭을 쓸 수 없습니다.'] },
    ],
  },
  marketing: {
    title: '이벤트 · 소식 알림 (선택)',
    updated: UPDATED,
    sections: [
      { heading: '내용', body: ['새 기능, 이벤트, 연비 절약 팁을 이메일로 보내 드립니다. 동의하지 않아도 서비스를 이용할 수 있으며, 언제든지 철회할 수 있습니다.'] },
    ],
  },
  oss: {
    title: '오픈소스 라이선스',
    updated: UPDATED,
    sections: [
      { heading: '화면 (client)', body: [
        'React · React DOM — MIT License, Meta Platforms, Inc.',
        'React Router — MIT License, Remix Software Inc.',
        'Vite · @vitejs/plugin-react — MIT License',
        'TypeScript — Apache License 2.0, Microsoft Corporation',
      ] },
      { heading: '서버 (server)', body: [
        'Express — MIT License',
        'Mongoose — MIT License',
        'jsonwebtoken — MIT License, Auth0',
        'bcryptjs — BSD 3-Clause License',
        'cors — MIT License',
        'Nodemailer — MIT-0 License',
        'Turf (@turf/helpers, @turf/nearest-point-on-line) — MIT License',
      ] },
      { heading: '외부 서비스', body: [
        '지도: 카카오맵 JavaScript API — 카카오 서비스 약관에 따릅니다.',
        '길찾기: 카카오모빌리티 길찾기 API',
        '경사(고도): Copernicus DEM GLO-90 (© DLR e.V. 2010-2014, © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA) via Open-Meteo.com — CC BY 4.0',
        '도로안전표지(굽은도로 · 오르막 · 내리막 · 과속방지턱): 공공데이터포털 전국도로안전표지표준데이터',
        '단속카메라: 공공데이터포털 전국무인교통단속카메라표준데이터 · 충청남도 전국무인교통단속카메라 정보. 찍는 방향 · 위치 보정은 국토교통부 표준노드링크와 © OpenStreetMap contributors(ODbL 1.0) 장소 이름으로 계산했고, 이 방향 데이터도 ODbL 1.0 을 따릅니다.',
        '차로 수: 국토교통부 표준노드링크 (공공데이터포털, 이용허락범위 제한 없음)',
        '차로 수 · 차로별 화살표 · 제한속도: © OpenStreetMap contributors — Open Database License(ODbL) 1.0 (openstreetmap.org/copyright). 전국 차로 정보는 오픈스트리트맵 데이터(Geofabrik 대한민국 추출본)로 만들었고, 이 차로 데이터도 ODbL 1.0 을 따릅니다.',
        '글꼴: Noto Sans KR — SIL Open Font License 1.1',
      ] },
      { heading: 'MIT License 전문', body: [
        'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
        'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
        'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
      ] },
    ],
  },
}
