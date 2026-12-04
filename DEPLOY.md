# 배포하기 (휴대폰으로 실제 주행 테스트)

폰에서 쓰려면 **https 주소**가 있어야 해요 (GPS 는 https 에서만 돼요).
화면은 **Vercel**, 서버는 **Render** 에 올려요. 둘 다 무료예요.

```
휴대폰 브라우저 ──▶ Vercel (화면, client 폴더) ──▶ Render (서버, server 폴더) ──▶ MongoDB Atlas · 카카오 · Azure 음성 · 오피넷
```

- 한 번 연결해 두면 **main 에 push 할 때마다 둘 다 자동으로 다시 배포**돼요. (서버는 `server/` 가 바뀐 커밋만)
- 키는 코드에 넣지 않아요. Render · Vercel 대시보드에만 넣어요.
- 순서: **① 서버(Render) → ② 화면(Vercel) → ③ 카카오 도메인 → ④ 폰에서 확인**

---

## ① 서버 — Render

1. https://render.com 에 **GitHub 로 가입** → FuelCoachApp 조직 저장소 접근을 허용해요.
2. 대시보드 **New → Blueprint** → `FuelCoachApp/FuelCoach` 선택. 저장소의 `render.yaml` 을 읽어서 `fuelcoach-server` 를 만들어요 (무료 · 싱가포르).
3. 값을 물어보면 `server/.env` 와 같은 값을 넣어요.

   | 이름 | 넣을 값 |
   |---|---|
   | `MONGODB_URI` | Atlas 연결 문자열 |
   | `KAKAO_REST_API_KEY` | 카카오 REST 키 |
   | `AZURE_SPEECH_KEY` | Azure 음성 키 1 (비우면 기기 목소리) |
   | `OPINET_KEY` | 오피넷 키 (비우면 기본 유가) |

   `JWT_SECRET` 은 Render 가 알아서 만들어요. 이메일 인증 메일을 진짜로 보내려면 나중에 **Environment** 에 `SMTP_HOST` · `SMTP_PORT` · `SMTP_USER` · `SMTP_PASS` · `MAIL_FROM` 을 추가해요. 없으면 인증번호가 Render **Logs** 에 나와요.
4. 배포가 끝나면 **Logs** 에서 확인해요.
   ```
   [DB] MongoDB 연결 성공
   [서버] 실행 중
   [음성] Azure 음성 준비됐어요 (koreacentral · ko-KR-SunHiNeural)
   ```
5. 위쪽의 서버 주소(예: `https://fuelcoach-server.onrender.com`)를 복사해 두고, 브라우저로 `주소/api/health` 를 열어 `"ok":true` 가 나오면 끝.

> **MongoDB Atlas**: Render 무료 서버는 IP 가 계속 바뀌어서 Atlas → Network Access 에 `0.0.0.0/0` 이 있어야 연결돼요. 테스트 동안은 이대로 두고, **출시 전에는 꼭 닫기** (DB 비밀번호는 길고 복잡하게).

## ② 화면 — Vercel

1. https://vercel.com → **Add New → Project** → `FuelCoachApp/FuelCoach` **Import**.
   - '팀을 만들라' · '업그레이드하라'는 화면이 나오면 **멈추고 팀장에게 알려 주기** (그때는 화면도 Render 로 올려요).
2. 설정
   - **Root Directory**: `client`
   - **Framework Preset**: Vite (자동으로 잡혀요)
   - **Environment Variables**

     | 이름 | 넣을 값 |
     |---|---|
     | `VITE_API_BASE_URL` | ①에서 복사한 Render 서버 주소 (끝에 `/` 없이) |
     | `VITE_KAKAO_JS_KEY` | 카카오 JavaScript 키 |
     | `VITE_TMAP_APP_KEY` | 티맵 App Key |
3. **Deploy** → 화면 주소(예: `https://fuelcoach.vercel.app`)가 생겨요.
   - `VITE_API_BASE_URL` 을 빼먹으면 빌드가 일부러 멈추고 알려 줘요.
   - 환경 변수를 나중에 바꾸면 **Deployments → Redeploy** 해야 반영돼요 (화면 키는 빌드할 때 들어가요).
   - `/drive` 같은 주소에서 새로고침해도 되게 `client/vercel.json` 에 설정해 뒀어요.

## ③ 카카오 지도 도메인 등록

카카오 지도는 등록한 주소에서만 떠요. **카카오 개발자 콘솔 → 내 애플리케이션 → 플랫폼(Web) 사이트 도메인**(또는 JavaScript 키의 SDK 도메인)에 ②의 Vercel 주소를 추가해요.
지금 쓰는 `http://localhost:5173` 은 지우지 말고 같이 둬요.

> 티맵 지도가 안 뜨면 SK open API 의 티맵 프로젝트에 도메인 제한이 있는지 확인해요.

## ④ 폰에서 확인 · 주행 테스트

- 폰 브라우저(아이폰 Safari · 안드로이드 Chrome)로 Vercel 주소를 열어요.
- **처음 열 때 1분쯤 걸릴 수 있어요.** 서버가 15분 동안 안 쓰이면 잠들기 때문이에요. 위에 '서버를 깨우는 중'이 보이면 기다리면 돼요. **주행 1~2분 전에 앱을 한 번 열어 두기.**
- 위치 권한은 **허용**. 아이폰은 설정 → 개인정보 보호 → 위치 서비스 → Safari 웹 사이트 → '앱을 사용하는 동안'.
- 화면을 **한 번 눌러야** 아이폰에서 안내 음성이 나와요.
- 폰 브라우저는 **화면이 꺼지거나 다른 앱으로 넘어가면 GPS · 음성이 멈춰요.** 설정의 '주행 중 화면 켜두기'를 켜고, 충전기를 꽂고, 브라우저를 앞에 두기.
- **폰 조작 · 메모는 동승자가.** 운전하는 사람은 화면을 만지지 않기.

## 문제가 생기면

| 증상 | 확인할 곳 |
|---|---|
| 로그인이 계속 안 돼요 | Vercel `VITE_API_BASE_URL` 이 Render 주소인지 → Redeploy |
| '서버에 연결하지 못했어요' | Render Logs 에 오류가 있는지, `주소/api/health` 가 열리는지 |
| 지도가 안 떠요 | 카카오 도메인 등록 (③), Vercel `VITE_KAKAO_JS_KEY` · `VITE_TMAP_APP_KEY` |
| 위치를 못 받아요 | 주소가 `https://` 인지, 폰 위치 권한 |
| 음성이 기기 목소리예요 | Render `AZURE_SPEECH_KEY` 와 Logs 의 `[음성]` 줄 |
