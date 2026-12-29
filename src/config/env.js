import dotenv from 'dotenv';

dotenv.config();

const parseOrigins = (raw) =>
  (raw || 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGODB_URI || '',
  dbName: process.env.DB_NAME || 'greenbasket',
  jwtSecret: process.env.JWT_SECRET || 'greenbasket-dev-secret-change-in-production',
  betterAuthUrl: (process.env.BETTER_AUTH_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  serverUrl: (process.env.SERVER_URL || `http://localhost:${Number(process.env.PORT) || 5000}`).replace(/\/+$/, ''),
  clientOrigins: parseOrigins(process.env.CLIENT_URL),
  clientUrl: parseOrigins(process.env.CLIENT_URL)[0] || 'http://localhost:3000',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  imgbbApiKey: process.env.IMGBB_API_KEY || '',
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  sslcStoreId: process.env.SSLC_STORE_ID || '',
  sslcStorePasswd: process.env.SSLC_STORE_PASSWD || '',
  sslcIsLive: String(process.env.SSLC_IS_LIVE || 'false').toLowerCase() === 'true',
  deliveryChargeBdt: Number(process.env.DELIVERY_CHARGE_BDT) || 60,
  freeDeliveryThresholdBdt: Number(process.env.FREE_DELIVERY_THRESHOLD_BDT) || 1500,
  adminEmail: process.env.ADMIN_EMAIL || 'admin@greenbasket.com',
  adminPassword: process.env.ADMIN_PASSWORD || '',
};

export function validateStartupEnv() {
  const missing = [];
  if (!env.mongoUri) missing.push('MONGODB_URI');
  if (!process.env.JWT_SECRET && env.nodeEnv === 'production') missing.push('JWT_SECRET');

  if (missing.length > 0) {
    console.warn(`[env] Missing recommended env vars: ${missing.join(', ')}`);
  }
}
