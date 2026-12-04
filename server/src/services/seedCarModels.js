// 서버가 켜질 때 국산 단종차 공인연비를 car_models 에 자동으로 넣어요.
// 원본: data/discontinued_cars.csv → (python load_car_models.py discontinued_cars.csv --export-json ../server/src/data/discontinuedCarModels.json)
// - 에너지공단 자료에 같은 제조사·차 이름·연식이 있으면 그 연식은 넣지 않아요 (공식 자료 우선, 목록에 두 번 안 나오게)
// - 여러 번 켜도 중복이 생기지 않아요 (source.sourceId 로 덮어써요). JSON 에서 빠진 모델은 지워요.
// - 이미 등록한 차는 공인연비를 복사해 둬서, 여기서 지워져도 내 차 화면과 지난 기록은 그대로예요.
const CarModel = require('../models/CarModel');
const SEED = require('../data/discontinuedCarModels.json');

const DATASET = 'discontinued_official';
const keyOf = (d) => `${d.maker}|${d.family}|${d.year ?? ''}`;

async function seedDiscontinuedCarModels(seed = SEED) {
  const official = new Set(
    (await CarModel.find({ 'source.dataset': { $ne: DATASET } }, { maker: 1, family: 1, year: 1 }).lean()).map(keyOf),
  );
  const docs = seed.filter((d) => !official.has(keyOf(d)));
  const now = new Date();
  const ops = docs.map((d) => ({
    updateOne: {
      filter: { 'source.dataset': DATASET, 'source.sourceId': d.source.sourceId },
      update: { $set: { ...d, source: { ...d.source, dataset: DATASET, fetchedAt: now } } },
      upsert: true,
    },
  }));
  const res = ops.length ? await CarModel.bulkWrite(ops, { ordered: false }) : { upsertedCount: 0 };
  const keep = docs.map((d) => d.source.sourceId);
  const removed = await CarModel.deleteMany({ 'source.dataset': DATASET, 'source.sourceId': { $nin: keep } });
  return { total: seed.length, kept: docs.length, skipped: seed.length - docs.length, inserted: res.upsertedCount ?? 0, removed: removed.deletedCount ?? 0 };
}

module.exports = { seedDiscontinuedCarModels, DATASET };
