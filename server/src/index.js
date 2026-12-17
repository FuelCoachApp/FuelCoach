// 서버 시작점: npm run dev 하면 이 파일이 실행돼요.
const config = require('./config');
const { connectDB } = require('./db');
const { createApp } = require('./app');
const { User } = require('./models'); // 모델 등록 (DB에 연결되면 인덱스도 자동으로 만들어져요)
const { seedDiscontinuedCarModels } = require('./services/seedCarModels');
const { checkTts } = require('./services/tts');
const { startFuelPriceSync } = require('./services/opinet');
const { describeElevation } = require('./services/elevation');
const { describeMailer } = require('./services/mailer');

async function main() {
  if (await connectDB(config.mongoUri)) {
    // 회원 인덱스(아이디·이메일·닉네임 중복 막기)를 지금 스키마에 맞춰요.
    await User.syncIndexes().catch((err) => console.warn(`[DB] 회원 인덱스 정리 실패: ${err.message}`));
    // 에너지공단 자료에 없는 국산 단종차 공인연비 (내 차 고르기 목록에 나와요)
    seedDiscontinuedCarModels()
      .then((r) => console.log(`[DB] 단종차 공인연비 ${r.kept}개 준비 (새로 넣음 ${r.inserted}, 에너지공단과 겹쳐 건너뜀 ${r.skipped}, 지움 ${r.removed})`))
      .catch((err) => console.warn(`[DB] 단종차 공인연비 넣기 실패: ${err.message}`));
    // 오피넷 전국 평균 유가: 지금 한 번 + 6시간마다 (OPINET_KEY 가 있을 때만)
    startFuelPriceSync();
  }
  createApp().listen(config.port, () => {
    console.log(`[서버] 실행 중: http://localhost:${config.port}/api/health`);
  });
  // 경사(내리막 · 오르막) 코칭에 쓰는 고도를 어디서 받는지
  console.log(`[고도] ${describeElevation()}`);
  console.log(`[메일] ${describeMailer()}`);
  // 음성 안내: Azure 키가 맞는지 확인만 해요 (글자 사용량은 안 써요)
  checkTts()
    .then((r) => console.log(r.ok ? `[음성] Azure 음성 준비됐어요 (${r.reason})` : `[음성] 서버 음성 꺼짐 — ${r.reason}`))
    .catch((err) => console.warn(`[음성] Azure 음성 확인 실패 — ${err.message}`));
}

main();
