import jwt from 'jsonwebtoken';
import { collections } from '../config/db.js';
import { env } from '../config/env.js';
import { normalizeRole, userIdFilter } from '../utils/helpers.js';

export function signToken(user) {
  return jwt.sign(
    {
      sub: String(user._id || user.id),
      email: user.email,
      role: normalizeRole(user.role),
      storeId: user.storeId ? String(user.storeId) : null,
    },
    env.jwtSecret,
    { expiresIn: '7d' }
  );
}

export async function verifyToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (!token) {
      return res.status(401).json({ message: 'Authentication required. Please sign in.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, env.jwtSecret);
    } catch {
      return res.status(401).json({ message: 'Invalid or expired session token.' });
    }

    const { users } = collections();
    const userDoc =
      (decoded.sub ? await users.findOne(userIdFilter(decoded.sub)) : null) ||
      (decoded.email ? await users.findOne({ email: String(decoded.email).toLowerCase() }) : null);

    if (!userDoc) {
      return res.status(401).json({ message: 'Account not found. Please sign in again.' });
    }

    if (userDoc.isActive === false) {
      return res.status(403).json({ message: 'Your account has been deactivated. Contact support.' });
    }

    req.user = {
      id: String(userDoc._id),
      name: userDoc.name || '',
      email: userDoc.email,
      role: normalizeRole(userDoc.role),
      storeId: userDoc.storeId ? String(userDoc.storeId) : null,
      storeName: userDoc.storeName || null,
      isActive: userDoc.isActive !== false,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export function authorizeRoles(...allowedRoles) {
  const normalized = allowedRoles.map((r) => normalizeRole(r));
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required.' });
    }
    if (!normalized.includes(req.user.role)) {
      return res.status(403).json({ message: 'You do not have permission to access this resource.' });
    }
    next();
  };
}

export function requireAssignedStore(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required.' });
  }
  if (req.user.role !== 'store_manager') {
    return res.status(403).json({ message: 'Store Manager access required.' });
  }
  if (!req.user.storeId) {
    return res.status(400).json({ message: 'No grocery store is assigned to your account yet.' });
  }
  next();
}
