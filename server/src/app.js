// Express 앱 설정: 미들웨어와 라우트를 연결해요.
const express = require('express');
const cors = require('cors');

const healthRouter = require('./routes/health');
const authRouter = require('./routes/auth');
const directionsRouter = require('./routes/directions');
const placesRouter = require('./routes/places');
const savedRoutesRouter = require('./routes/savedRoutes');
const coachingPointsRouter = require('./routes/coachingPoints');
const tripsRouter = require('./routes/trips');
const reportsRouter = require('./routes/reports');
const vehiclesRouter = require('./routes/vehicles');
const fuelPricesRouter = require('./routes/fuelPrices');
const { router: carModelsRouter } = require('./routes/carModels');
const ttsRouter = require('./routes/tts');
const feedbackRouter = require('./routes/feedback');
const { requireAuth } = require('./middleware/auth');

function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  // 아래부터는 로그인한 사람만 쓸 수 있어요 (요청 헤더: Authorization: Bearer 토큰)
  app.use('/api/directions', requireAuth, directionsRouter);
  app.use('/api/places', requireAuth, placesRouter);
  app.use('/api/saved-routes', requireAuth, savedRoutesRouter);
  app.use('/api/coaching-points', requireAuth, coachingPointsRouter);
  app.use('/api/trips', requireAuth, tripsRouter);
  app.use('/api/reports', requireAuth, reportsRouter);
  app.use('/api/vehicles', requireAuth, vehiclesRouter);
  app.use('/api/fuel-prices', requireAuth, fuelPricesRouter);
  app.use('/api/car-models', requireAuth, carModelsRouter);
  app.use('/api/tts', requireAuth, ttsRouter);
  app.use('/api/feedback', requireAuth, feedbackRouter);

  // 없는 주소
  app.use((req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: '없는 주소예요.' });
  });

  // 오류 처리 (Express 5는 async 함수에서 난 오류도 여기로 모아 줘요)
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      err.status = 400;
      err.code = 'BAD_JSON';
      err.message = '요청 형식이 잘못됐어요.';
      err.expose = true;
    }
    const status = err.status || 500;
    if (err.expose) console.warn(`[오류] ${err.code}: ${err.message}`);
    else console.error(err);
    res.status(status).json({
      error: err.code || 'SERVER_ERROR',
      message: err.expose ? err.message : '서버 오류가 났어요.',
      ...(err.expose && err.field ? { field: err.field } : {}),
    });
  });

  return app;
}

module.exports = { createApp };
