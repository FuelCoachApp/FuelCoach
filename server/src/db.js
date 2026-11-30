// MongoDB Atlas 연결
const dns = require('node:dns');
const mongoose = require('mongoose');

// 학교·카페 와이파이나 일부 공유기는 Atlas 주소(mongodb+srv) 조회를 막아요.
// 그럴 때는 공용 DNS로 바꿔서 한 번 더 시도해요.
const PUBLIC_DNS = ['1.1.1.1', '8.8.8.8'];
const isDnsError = (msg) => /querySrv|queryTxt|ENOTFOUND|ECONNREFUSED|ETIMEOUT|ESERVFAIL|EREFUSED/i.test(msg);

// 자주 나는 연결 오류를 알아보기 쉬운 말로 바꿔 줘요.
function explain(err) {
  const msg = String((err && err.message) || err);
  if (/bad auth|authentication failed/i.test(msg)) {
    return '아이디나 비밀번호가 틀렸어요. Atlas > Database Access에서 확인해 주세요. (비밀번호에 @ : / 같은 특수문자가 있으면 URL 인코딩이 필요해요)';
  }
  if (/querySrv|queryTxt/i.test(msg)) {
    return '지금 인터넷에서 Atlas 주소를 찾지 못했어요 (DNS 조회 실패). 다른 와이파이나 폰 핫스팟으로 바꿔서 다시 켜 보세요.';
  }
  if (/ENOTFOUND/i.test(msg)) {
    return '클러스터 주소를 찾지 못했어요. MONGODB_URI에서 @ 뒤의 주소가 맞는지 확인해 주세요.';
  }
  if (/ECONNREFUSED/i.test(msg)) {
    return 'DB 서버가 연결을 거부했어요. MONGODB_URI가 Atlas 주소(mongodb+srv://...)인지 확인해 주세요.';
  }
  if (/whitelist|not authorized to access|Server selection timed out|ReplicaSetNoPrimary/i.test(msg)) {
    return '접속이 막혔어요. Atlas > Network Access에 지금 내 IP가 등록돼 있는지 확인해 주세요.';
  }
  return msg;
}

async function tryConnect(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const { host, name } = mongoose.connection;
  console.log(`[DB] MongoDB 연결 성공: ${host} (DB 이름: ${name})`);
}

async function connectDB(uri) {
  try {
    await tryConnect(uri);
    return true;
  } catch (err) {
    let lastErr = err;
    const msg = String((err && err.message) || err);
    if (uri.startsWith('mongodb+srv://') && isDnsError(msg)) {
      console.warn(`[DB] 이 인터넷의 DNS가 Atlas 주소를 못 찾았어요 (${msg.split('\n')[0]}).`);
      console.warn(`[DB] 공용 DNS(${PUBLIC_DNS.join(', ')})로 다시 시도해요...`);
      dns.setServers(PUBLIC_DNS);
      try {
        await mongoose.disconnect().catch(() => {});
        await tryConnect(uri);
        return true;
      } catch (err2) {
        lastErr = err2;
      }
    }
    console.error(`[DB] MongoDB 연결 실패: ${explain(lastErr)}`);
    console.error(`[DB] (원래 오류: ${String((lastErr && lastErr.message) || lastErr).split('\n')[0]})`);
    console.error('[DB] DB 없이 서버만 켜요. 길찾기는 되지만 코칭 지점 검색은 빈 값으로 나와요.');
    return false;
  }
}

module.exports = { connectDB };
