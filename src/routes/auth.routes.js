import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { collections } from '../config/db.js';
import { signToken, verifyToken } from '../middleware/auth.js';
import {
  createHttpError,
  normalizeRole,
  serializeUser,
  slugify,
  userIdFilter,
} from '../utils/helpers.js';

const router = Router();

const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z]).{6,}$/;

async function ensureStoreForManager(userDoc, requestedStoreName) {
  const { stores, users } = collections();
  if (userDoc.storeId) {
    const existing = await stores.findOne({ _id: userDoc.storeId }).catch(() => null);
    if (existing) return existing;
  }

  const byManager = await stores.findOne({ managerId: String(userDoc._id) });
  if (byManager) {
    await users.updateOne(
      { _id: userDoc._id },
      { $set: { storeId: byManager._id, storeName: byManager.name } }
    );
    return byManager;
  }

  const baseName = (requestedStoreName || `${userDoc.name || 'Fresh'}'s Grocery`).trim();
  const slugBase = slugify(baseName) || 'grocery-store';
  const uniqueSlug = `${slugBase}-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date();

  const storeDoc = {
    name: baseName,
    slug: uniqueSlug,
    managerId: String(userDoc._id),
    managerEmail: userDoc.email,
    location: 'Dhaka, Bangladesh',
    description: `Fresh daily groceries delivered by ${baseName}.`,
    logoUrl: userDoc.image || '',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  const result = await stores.insertOne(storeDoc);
  storeDoc._id = result.insertedId;

  await users.updateOne(
    { _id: userDoc._id },
    { $set: { storeId: result.insertedId, storeName: storeDoc.name } }
  );
  return storeDoc;
}

// Public registration (blocks admin role)
router.post('/register', async (req, res) => {
  const { name, email, password, photoURL, image, role, storeName } = req.body || {};

  if (!name || !String(name).trim()) {
    throw createHttpError(400, 'Full name is required.');
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    throw createHttpError(400, 'Please provide a valid email address.');
  }
  if (!password || !PASSWORD_REGEX.test(String(password))) {
    throw createHttpError(
      400,
      'Password must be at least 6 characters and include both uppercase and lowercase letters.'
    );
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const requestedRole = normalizeRole(role);
  if (requestedRole === 'admin') {
    throw createHttpError(403, 'Admin accounts cannot be created via public registration.');
  }
  const finalRole = requestedRole === 'store_manager' ? 'store_manager' : 'customer';

  const { users } = collections();
  const existing = await users.findOne({ email: normalizedEmail });
  if (existing) {
    throw createHttpError(409, 'An account with this email already exists.');
  }

  const passwordHash = await bcrypt.hash(String(password), 10);
  const now = new Date();
  const doc = {
    name: String(name).trim(),
    email: normalizedEmail,
    image: String(image || photoURL || '').trim(),
    passwordHash,
    role: finalRole,
    storeId: null,
    storeName: null,
    phone: '',
    address: '',
    isActive: true,
    emailVerified: false,
    createdAt: now,
    updatedAt: now,
  };

  const result = await users.insertOne(doc);
  doc._id = result.insertedId;

  if (finalRole === 'store_manager') {
    const store = await ensureStoreForManager(doc, storeName);
    doc.storeId = store._id;
    doc.storeName = store.name;
  }

  res.status(201).json({
    message: 'Registration successful. Please sign in to continue.',
    user: serializeUser(doc),
  });
});

// Direct email/password login
router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    throw createHttpError(400, 'Email and password are required.');
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const { users } = collections();
  const userDoc = await users.findOne({ email: normalizedEmail });

  if (!userDoc || !userDoc.passwordHash) {
    throw createHttpError(401, 'Invalid email or password.');
  }

  const valid = await bcrypt.compare(String(password), userDoc.passwordHash);
  if (!valid) {
    throw createHttpError(401, 'Invalid email or password.');
  }

  if (userDoc.isActive === false) {
    throw createHttpError(403, 'Your account has been deactivated. Contact an administrator.');
  }

  if (normalizeRole(userDoc.role) === 'store_manager' && !userDoc.storeId) {
    const store = await ensureStoreForManager(userDoc);
    userDoc.storeId = store._id;
    userDoc.storeName = store.name;
  }

  const token = signToken(userDoc);
  res.json({
    token,
    user: serializeUser(userDoc),
  });
});

// Exchange a verified Better Auth / Google OAuth identity for an API JWT.
// Never overwrites an existing user's role or isActive flag.
router.post('/jwt', async (req, res) => {
  const { email, name, image, role, storeName } = req.body || {};
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    throw createHttpError(400, 'A valid email is required to issue a token.');
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const { users } = collections();
  let userDoc = await users.findOne({ email: normalizedEmail });

  if (!userDoc) {
    const requestedRole = normalizeRole(role);
    const safeRole = requestedRole === 'store_manager' ? 'store_manager' : 'customer';
    const now = new Date();
    const newDoc = {
      name: String(name || normalizedEmail.split('@')[0]).trim(),
      email: normalizedEmail,
      image: String(image || '').trim(),
      role: safeRole,
      storeId: null,
      storeName: null,
      phone: '',
      address: '',
      isActive: true,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    };
    const result = await users.insertOne(newDoc);
    newDoc._id = result.insertedId;
    userDoc = newDoc;
  } else {
    // Only backfill missing name/image; never overwrite existing role or isActive
    const updates = {};
    if (!userDoc.name && name) updates.name = String(name).trim();
    if (!userDoc.image && image) updates.image = String(image).trim();
    if (Object.keys(updates).length > 0) {
      updates.updatedAt = new Date();
      await users.updateOne({ _id: userDoc._id }, { $set: updates });
      userDoc = { ...userDoc, ...updates };
    }
  }

  if (userDoc.isActive === false) {
    throw createHttpError(403, 'Your account has been deactivated. Contact an administrator.');
  }

  if (normalizeRole(userDoc.role) === 'store_manager' && !userDoc.storeId) {
    const store = await ensureStoreForManager(userDoc, storeName);
    userDoc.storeId = store._id;
    userDoc.storeName = store.name;
  }

  const token = signToken(userDoc);
  res.json({
    token,
    user: serializeUser(userDoc),
  });
});

// Get currently authenticated user profile
router.get('/me', verifyToken, async (req, res) => {
  const { users, stores } = collections();
  const userDoc = await users.findOne(userIdFilter(req.user.id));
  if (!userDoc) throw createHttpError(404, 'User not found.');

  let store = null;
  if (userDoc.storeId) {
    store = await stores.findOne({ _id: userDoc.storeId }).catch(() => null);
    if (!store) {
      store = await stores.findOne({ managerId: String(userDoc._id) });
    }
  }

  res.json({
    user: serializeUser(userDoc),
    store: store
      ? {
          _id: String(store._id),
          name: store.name,
          slug: store.slug,
          location: store.location,
          description: store.description,
          logoUrl: store.logoUrl,
          isActive: store.isActive !== false,
        }
      : null,
  });
});

// Update profile (never allows role/isActive escalation)
router.patch('/profile', verifyToken, async (req, res) => {
  const { name, image, photoURL, phone, address, storeName, storeLocation } = req.body || {};
  const { users, stores, products } = collections();

  const updates = { updatedAt: new Date() };
  if (typeof name === 'string' && name.trim()) updates.name = name.trim();
  if (typeof image === 'string') updates.image = image.trim();
  else if (typeof photoURL === 'string') updates.image = photoURL.trim();
  if (typeof phone === 'string') updates.phone = phone.trim();
  if (typeof address === 'string') updates.address = address.trim();

  await users.updateOne(userIdFilter(req.user.id), { $set: updates });
  let updated = await users.findOne(userIdFilter(req.user.id));

  if (req.user.role === 'store_manager' && updated?.storeId && (storeName || storeLocation)) {
    const storeUpdates = { updatedAt: new Date() };
    if (typeof storeName === 'string' && storeName.trim()) {
      storeUpdates.name = storeName.trim();
    }
    if (typeof storeLocation === 'string' && storeLocation.trim()) {
      storeUpdates.location = storeLocation.trim();
    }
    await stores.updateOne({ _id: updated.storeId }, { $set: storeUpdates });
    if (storeUpdates.name) {
      await users.updateOne({ _id: updated._id }, { $set: { storeName: storeUpdates.name } });
      await products.updateMany(
        { storeId: String(updated.storeId) },
        { $set: { storeName: storeUpdates.name } }
      );
      updated = await users.findOne({ _id: updated._id });
    }
  }

  res.json({
    message: 'Profile updated.',
    user: serializeUser(updated),
  });
});

// Forgot password (stores reset token; returns neutral message)
router.post('/forgot-password', async (req, res) => {
  const { email } = req.body || {};
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    throw createHttpError(400, 'Please enter a valid email address.');
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const { users, passwordResets } = collections();
  const userDoc = await users.findOne({ email: normalizedEmail });

  if (userDoc) {
    const resetToken = crypto.randomBytes(24).toString('hex');
    await passwordResets.insertOne({
      userId: String(userDoc._id),
      email: normalizedEmail,
      token: resetToken,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      used: false,
      createdAt: new Date(),
    });
  }

  res.json({
    message: 'If an account matches that email, password reset instructions have been prepared.',
  });
});

export default router;
