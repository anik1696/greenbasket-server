import { MongoClient } from 'mongodb';
import { env } from './env.js';

let client = null;
let dbInstance = null;

export async function connectDB() {
  if (dbInstance) return dbInstance;

  if (!env.mongoUri) {
    throw new Error('MONGODB_URI is not configured in environment variables.');
  }

  client = new MongoClient(env.mongoUri, {
    maxPoolSize: 15,
    serverSelectionTimeoutMS: 10000,
  });

  await client.connect();
  dbInstance = client.db(env.dbName);
  await ensureIndexes(dbInstance);
  console.log(`Connected to MongoDB database: ${env.dbName}`);
  return dbInstance;
}

export function getDB() {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call connectDB() first.');
  }
  return dbInstance;
}

export function collections() {
  const db = getDB();
  return {
    users: db.collection('user'),
    stores: db.collection('stores'),
    categories: db.collection('categories'),
    products: db.collection('products'),
    carts: db.collection('carts'),
    orders: db.collection('orders'),
    transactions: db.collection('transactions'),
    passwordResets: db.collection('password_resets'),
  };
}

async function ensureIndexes(db) {
  try {
    await Promise.all([
      db.collection('user').createIndex({ email: 1 }, { unique: true }),
      db.collection('stores').createIndex({ slug: 1 }, { unique: true }),
      db.collection('stores').createIndex({ managerId: 1 }),
      db.collection('categories').createIndex({ slug: 1 }, { unique: true }),
      db.collection('products').createIndex({ storeId: 1 }),
      db.collection('products').createIndex({ category: 1 }),
      db.collection('products').createIndex({ name: 'text', description: 'text', storeName: 'text' }),
      db.collection('carts').createIndex({ userId: 1 }, { unique: true }),
      db.collection('orders').createIndex({ orderNumber: 1 }, { unique: true }),
      db.collection('orders').createIndex({ customerId: 1, createdAt: -1 }),
      db.collection('orders').createIndex({ storeId: 1, createdAt: -1 }),
      db.collection('transactions').createIndex({ transactionId: 1 }, { unique: true }),
      db.collection('transactions').createIndex({ status: 1, createdAt: -1 }),
    ]);
  } catch (err) {
    console.warn('Index setup warning:', err.message);
  }
}

export async function closeDB() {
  if (client) {
    await client.close();
    client = null;
    dbInstance = null;
  }
}
