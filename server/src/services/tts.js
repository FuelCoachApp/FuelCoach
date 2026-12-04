// 음성 안내(TTS): 문장을 Azure 음성으로 mp3 로 만들어요.
// - 모든 기기에서 같은 목소리(기본 ko-KR-SunHiNeural, 젊은 여성)로 들리게 하려고 서버에서 만들어요.
// - 키는 server/.env 에만 있어요 (AZURE_SPEECH_KEY · AZURE_SPEECH_REGION). 없으면 꺼지고, 앱은 기기 목소리로 읽어요.
// - 무료 등급(F0)은 한 달 50만 글자까지예요. 같은 문장은 한 번 만든 걸 기억해 두고 다시 써서 글자를 아껴요.
const config = require('../config');

const MAX_CACHE = 400; // 기억해 둘 문장 수 (한 문장 mp3 는 보통 10~40KB)
const TIMEOUT_MS = 8000;

const cache = new Map(); // 문장 → mp3 Buffer (오래 안 쓴 것부터 지워요)
const pending = new Map(); // 지금 만드는 중인 문장 → Promise (같은 문장을 동시에 두 번 만들지 않게)

const enabled = () => !!(config.tts.key && config.tts.region);

const escapeXml = (s) =>
  s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);

function ssml(text) {
  const { voice, rate } = config.tts;
  return `<speak version="1.0" xml:lang="ko-KR"><voice name="${voice}"><prosody rate="${rate}">${escapeXml(text)}</prosody></voice></speak>`;
}

function remember(text, audio) {
  cache.set(text, audio);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
}

/** Azure 가 돌려준 오류를 사람이 읽을 말로 */
function azureProblem(status) {
  if (status === 401 || status === 403) return 'Azure 음성 키나 지역이 맞지 않아요 (server/.env 의 AZURE_SPEECH_KEY · AZURE_SPEECH_REGION 확인)';
  if (status === 429) return 'Azure 음성 무료 사용량을 다 썼거나 잠깐 너무 많이 불렀어요';
  return `Azure 음성 오류 (HTTP ${status})`;
}

async function callAzure(text) {
  const res = await fetch(`https://${config.tts.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': config.tts.key,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
      'User-Agent': 'fuelcoach-server',
    },
    body: ssml(text),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const err = new Error(azureProblem(res.status));
    err.azureStatus = res.status;
    throw err;
  }
  return Buffer.from(await res.arrayBuffer());
}

/** 문장 → mp3 Buffer. 꺼져 있으면 null */
async function synthesize(text) {
  if (!enabled()) return null;
  const hit = cache.get(text);
  if (hit) {
    // 최근에 쓴 문장은 뒤로 옮겨서 오래 남게
    cache.delete(text);
    cache.set(text, hit);
    return hit;
  }
  if (pending.has(text)) return pending.get(text);
  const job = callAzure(text)
    .then((audio) => {
      remember(text, audio);
      return audio;
    })
    .finally(() => pending.delete(text));
  pending.set(text, job);
  return job;
}

/** 서버를 켤 때 키가 맞는지만 확인 (목소리 목록 조회라 글자 사용량은 안 써요) */
async function checkTts() {
  if (!enabled()) return { ok: false, reason: 'AZURE_SPEECH_KEY 가 없어서 기기 목소리로 읽어요 (server/.env 또는 배포 환경 변수)' };
  const res = await fetch(`https://${config.tts.region}.tts.speech.microsoft.com/cognitiveservices/voices/list`, {
    headers: { 'Ocp-Apim-Subscription-Key': config.tts.key },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return { ok: false, reason: azureProblem(res.status) };
  const voices = await res.json().catch(() => []);
  const found = Array.isArray(voices) && voices.some((v) => v.ShortName === config.tts.voice);
  return found
    ? { ok: true, reason: `${config.tts.region} · ${config.tts.voice}` }
    : { ok: false, reason: `목소리 ${config.tts.voice} 를 ${config.tts.region} 에서 찾지 못했어요` };
}

module.exports = { synthesize, checkTts, enabled, ssml };
