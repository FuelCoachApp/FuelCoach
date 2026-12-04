// 음성 안내: GET /api/tts?text=문장 → audio/mpeg
// 앱의 길안내 · 코칭 음성이 이 주소로 mp3 를 받아서 재생해요. 꺼져 있거나 실패하면 앱이 기기 목소리로 읽어요.
const router = require('express').Router();
const { synthesize, enabled } = require('../services/tts');
const { httpError } = require('../utils/httpError');

const MAX_LEN = 200; // 한 번에 읽을 문장 길이 (길안내 · 코칭 문장은 보통 20~60자)

// 무료 사용량을 아끼려고 한 사람이 너무 많이 부르지 않게 (10분에 150번)
const WINDOW_MS = 10 * 60 * 1000;
const PER_WINDOW = 150;
const hits = new Map(); // userId → { start, count }

function tooMany(userId) {
  const now = Date.now();
  const h = hits.get(userId);
  if (!h || now - h.start > WINDOW_MS) {
    hits.set(userId, { start: now, count: 1 });
    return false;
  }
  h.count += 1;
  return h.count > PER_WINDOW;
}

router.get('/', async (req, res) => {
  if (!enabled()) throw httpError(503, 'TTS_OFF', '서버 음성이 꺼져 있어요. 기기 목소리로 읽어 주세요.');
  const text = String(req.query.text ?? '').replace(/\s+/g, ' ').trim();
  if (!text) throw httpError(400, 'BAD_REQUEST', '읽을 문장(text)을 보내 주세요.');
  if (text.length > MAX_LEN) throw httpError(400, 'BAD_REQUEST', `문장은 ${MAX_LEN}자까지만 읽을 수 있어요.`);
  if (tooMany(req.user.id)) throw httpError(429, 'TTS_BUSY', '음성을 너무 자주 불렀어요. 잠시 기기 목소리로 읽어 주세요.');

  let audio;
  try {
    audio = await synthesize(text);
  } catch (err) {
    console.warn(`[음성] ${err.message}`);
    throw httpError(503, 'TTS_FAIL', '서버 음성을 만들지 못했어요. 기기 목소리로 읽어 주세요.');
  }
  res.set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=86400' });
  res.send(audio);
});

module.exports = router;
