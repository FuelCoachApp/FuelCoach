# server

Node.js(Express 5) 서버입니다.

- 카카오모빌리티 길찾기 API를 대신 호출 (REST API 키는 여기서만 사용)
- 경로 위에 있는 코칭 지점(단속카메라 등)을 찾아서 앱에 전달
- 주행 기록 저장 (MongoDB) — 다음 단계

## 실행

```bash
cd server
npm install        # 처음 한 번
npm run dev        # 파일을 저장하면 자동으로 다시 시작
```

브라우저에서 http://localhost:4000/api/health 를 열어 `"db":"connected"`가 나오면 성공입니다.

## 폴더 구조

```
src/
├─ index.js        서버 시작점
├─ app.js          라우트 연결, 오류 처리
├─ config.js       .env 읽기
├─ db.js           MongoDB 연결
├─ models/         컬렉션 8개 스키마 (users, vehicles, places, saved_routes, trips,
│                  coaching_points, car_models, fuel_prices)
├─ routes/         API 주소
└─ services/       카카오 호출, 코칭 지점 찾기
```

## API

| 주소 | 설명 |
|---|---|
| `GET /api/health` | 서버·DB 상태 |
| `GET /api/auth/check-nickname?nickname=` | 닉네임 중복 확인 → `{ available }` |
| `GET /api/auth/check-login-id?loginId=` | 아이디 중복 확인 → `{ available }` |
| `POST /api/auth/email/send` | 이메일 인증번호 보내기 `{ email }` (3분 유효, 30초 뒤 재요청 가능) |
| `POST /api/auth/email/verify` | 인증번호 확인 `{ email, code }` → 맞으면 30분 안에 가입 가능 (5번 틀리면 다시 받기) |
| `POST /api/auth/signup` | 회원가입 `{ nickname, loginId, password, email, agreements }` → `{ token, user }` (이메일 인증 확인을 마쳐야 해요, 가입하면 바로 로그인) |
| `POST /api/auth/login` | 로그인 `{ loginId, password, remember }` → `{ token, user }` (아이디 대신 이메일도 가능, `remember: true` 면 30일 토큰) |
| `GET /api/auth/me` | 내 정보 `{ id, loginId, nickname, email }` (토큰 필요) |
| `DELETE /api/auth/me` | 회원 탈퇴 `{ password }` (토큰 필요) → 계정 + 내 차량·즐겨찾기·경로·주행 기록 삭제 |
| `GET /api/directions` | 길찾기 + 경로 위 코칭 지점 (토큰 필요) |
| `GET /api/coaching-points/near?x=&y=&radius=` | 내 주변 코칭 지점 (안심주행용, 토큰 필요). `radius` 100~5000m (기본 2000) → `{ radius, points: [{ id, type, x, y, attrs }] }` |
| `PATCH /api/auth/me` | 닉네임 · 기준 유가 수정 `{ nickname }` / `{ fuelPriceWon }` (null 이면 자동) (토큰 필요) |
| `PATCH /api/auth/password` | 비밀번호 변경 `{ currentPassword, newPassword }` (토큰 필요) |
| `GET/POST /api/vehicles` · `PATCH/DELETE /api/vehicles/:id` · `POST /api/vehicles/:id/default` | 내 차 목록·추가·수정·삭제·본인 차량 지정 (토큰 필요, 처음 등록한 차가 본인 차량) |
| `POST /api/trips` · `GET /api/trips/:id` | 주행 기록 저장(서버가 절감 연료·금액·에코 점수 계산) · 1건 (토큰 필요) |
| `GET /api/reports/summary` · `GET /api/reports/monthly?month=` | 누적 합계(차별 `byVehicle` 포함) · 월별 달력 (토큰 필요) |
| `GET /api/fuel-prices/latest` | 연료별 최근 전국 평균 유가 (DB에 오피넷 값이 없으면 참고값) |

토큰이 필요한 주소는 요청 헤더에 `Authorization: Bearer 토큰` 을 붙여요. 없거나 만료되면 401이 와요.

## 회원가입 · 이메일 인증

- 앱의 회원가입 화면에서 가입하면 `users` 컬렉션에 저장되고, **가입한 계정만 로그인**할 수 있어요.
- 입력 규칙: 닉네임 2~20자(중복 불가) · 아이디 영문·숫자·`_` 8~20자(중복 불가) · 비밀번호 영문+숫자 8자 이상 · 이메일 인증(인증번호 받기 → 확인) · 필수 약관 3개 동의
- 회원 탈퇴는 비밀번호를 한 번 더 확인하고, 계정과 그 사람의 데이터를 바로 지워요. (되돌릴 수 없음)
- **이메일 인증번호**: `server/.env` 에 SMTP 설정이 없으면 메일 대신 **서버 터미널**에 이렇게 나와요.
  ```
  [메일·개발용] beom@example.com 의 인증번호: 123456
  ```
  진짜 메일로 보내려면 `.env.example` 의 SMTP 항목을 채우면 돼요. (Gmail은 2단계 인증 → 앱 비밀번호)
- 인증번호는 DB에 해시로만 잠깐 저장되고(`email_verifications`), 3분 뒤 자동으로 지워져요. 5번 틀리면 다시 받아야 해요.

## 음성 안내 (Azure 음성)

- 길안내 · 코칭 음성은 서버가 **Azure 음성**(기본 목소리 `ko-KR-SunHiNeural`, 젊은 여성)으로 mp3 를 만들어서 보내요. 그래서 폰 · 컴퓨터 상관없이 같은 목소리로 들려요.
- 앱은 `GET /api/tts?text=문장` 으로 받아요 (로그인 필요). 같은 문장은 서버가 기억해 두고 다시 써서 무료 사용량을 아껴요.
- `server/.env` 의 `AZURE_SPEECH_KEY` · `AZURE_SPEECH_REGION` 이 비어 있거나 Azure 가 실패하면, 앱이 **기기 목소리**로 읽어요 (고장 나지 않아요).
- 서버를 켜면 터미널에 상태가 나와요. 키 확인은 글자 사용량을 쓰지 않아요.
  ```
  [음성] Azure 음성 준비됐어요 (koreacentral · ko-KR-SunHiNeural)
  [음성] 서버 음성 꺼짐 — Azure 음성 키나 지역이 맞지 않아요 (...)
  ```
- 무료 등급(F0)은 한 달 50만 글자예요. 넘으면 돈이 나가지 않고 그달은 멈춰요 → 앱이 기기 목소리로 읽어요. 사용량은 Azure 포털 → `fuelcoach-tts` → 메트릭에서 볼 수 있어요.
- 키는 팀장에게 개인 메시지로 받기 (단톡방 · 스크린샷 금지).

## 계정 관리 (관리자용 스크립트)

가입은 앱에서 하고, 이 스크립트는 계정 목록 보기·비밀번호 초기화·테스트 계정 만들 때 써요. (`server` 폴더에서)

```bash
node scripts/users.js add beomjun01 범준    # 계정 만들기 → 비밀번호를 물어봐요 (엔터만 치면 자동 생성)
node scripts/users.js list                  # 계정 목록
node scripts/users.js reset beomjun01       # 비밀번호 다시 정하기
node scripts/users.js admin beomjun01       # 관리자로 정하기 (이메일로도 돼요) → 앱 나의 정보에 '관리자 화면'
node scripts/users.js unadmin beomjun01     # 관리자에서 빼기
```

관리자 화면(`/admin`): 신고(오류 신고 · 정보 수정) · 건의 확인 · 답변, 회원 찾기 · 정지 · 해제.
- 정지된 계정은 로그인 · 앱 사용이 막혀요 (1분 안에 반영). 관리자 계정 · 내 계정은 정지 못 해요.
- 스크립트 대신 Render 환경 변수 `ADMIN_LOGIN_IDS=아이디1,이메일2` 로도 관리자를 정할 수 있어요 (앱 로그인 아이디 또는 가입 이메일, 간편 로그인 계정은 이메일).

## 경사(오르막 · 내리막) 데이터 점검 (내 컴퓨터에서)

```bash
node scripts/checkSlope.js                                          # 시험 경로(천안 · 수원) 점검
node scripts/checkSlope.js 36.8394,127.1500 36.8101,127.1466 내경로   # 출발 · 도착 (위도,경도)
node scripts/checkSlope.js --demo                                   # 인터넷 없이 보고서 모양만
```
앱과 같은 코드로 경사를 계산하고, 다른 고도 자료(SRTM 30m)와 비교 + 다리 · 터널 구간 표시 → `server/slope-check/*.html` (그래프) · `.csv`.

- 아이디: 영문·숫자·`_` 로 8~20자
- 비밀번호: 8자 이상. DB에는 bcrypt 해시로만 저장돼서 원래 비밀번호는 남지 않아요.
- 자동 생성한 비밀번호는 그때 한 번만 보여 줘요. 팀원에게 **개인 메시지로** 전달하기.
- 같은 아이디로 5번 틀리면 1분 동안 로그인이 막혀요.
- `server/.env` 에 `JWT_SECRET`(32자 이상)이 있어야 서버가 켜져요. 만드는 방법은 `.env.example` 에 있어요.

`/api/directions` 파라미터

| 이름 | 필수 | 예시 | 설명 |
|---|---|---|---|
| origin | O | `127.1139,36.8151` | 출발지 **경도,위도** |
| destination | O | `127.1464,36.8101` | 도착지 **경도,위도** |
| waypoints |  | `127.12,36.81\|127.13,36.81` | 경유지 (`\|`로 구분, 5개까지) |
| priority |  | `RECOMMEND` | `RECOMMEND`, `TIME`, `DISTANCE` |
| avoid |  | `toll,schoolzone` | `ferries`, `toll`, `motorway`, `schoolzone`, `uturn` |
| fuel |  | `GASOLINE` | `GASOLINE`, `DIESEL`, `LPG`, `HYBRID` |
| hipass |  | `true` | 하이패스 여부 |
| carType |  | `1` | 차종 1~7 (카카오 `car_type`, 통행료 계산용. 임시 차량에서 고른 차종) |
| alternatives |  | `true` | 대안 경로도 받기 |

응답: `routes[]` 안에 `distance`(m), `duration`(초), `toll`(원), `path`(지도에 그릴 [경도, 위도] 배열), `roads`(도로별 교통 상황), `guides`(회전 안내), `coachingPoints`(경로 위 코칭 지점, 출발지에서 가까운 순서)

## 꼭 지킬 것

- **카카오 응답은 DB에 저장하거나 캐싱하지 않기.** 카카오 정책상 금지예요. 화면에 보여 주는 데만 써요.
- **좌표는 항상 [경도, 위도] 순서.** MongoDB와 카카오 모두 경도(x)가 먼저예요.
- `.env`는 절대 커밋하지 않기. 키는 이 서버 코드에서만 써요.
