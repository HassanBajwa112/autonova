import { afterAll, beforeAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';

// Tests use a throwaway database on the local MongoDB, never the dev database.
const uri = process.env.TEST_MONGO_URI ?? `mongodb://127.0.0.1:27017/taxtron_test_${process.pid}`;

beforeAll(async () => {
  await mongoose.connect(uri);
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
});

beforeEach(async () => {
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
