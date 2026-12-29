import { Router } from 'express';
import { collections } from '../config/db.js';
import { authorizeRoles, verifyToken } from '../middleware/auth.js';
import { createHttpError, serializeUser, toObjectId } from '../utils/helpers.js';

const router = Router();

router.use(verifyToken, authorizeRoles('admin'));

// List all registered store managers
router.get('/managers', async (req, res) => {
  const { users, stores } = collections();
  const docs = await users
    .find({ role: { $in: ['store_manager', 'manager'] } })
    .sort({ createdAt: -1 })
    .toArray();

  const storeDocs = await stores.find({}).toArray();
  const storeMap = new Map(storeDocs.map((s) => [String(s._id), s]));
  const storeByManager = new Map(storeDocs.map((s) => [String(s.managerId), s]));

  const managers = docs.map((u) => {
    const store =
      (u.storeId ? storeMap.get(String(u.storeId)) : null) ||
      storeByManager.get(String(u._id)) ||
      null;
    return {
      ...serializeUser(u),
      store: store
        ? {
            _id: String(store._id),
            name: store.name,
            location: store.location,
            isActive: store.isActive !== false,
          }
        : null,
    };
  });

  res.json({ managers });
});

// Activate or deactivate a store manager account
router.patch('/managers/:id/status', async (req, res) => {
  const { id } = req.params;
  const { isActive } = req.body || {};
  if (typeof isActive !== 'boolean') {
    throw createHttpError(400, 'isActive boolean field is required.');
  }

  const { users, stores } = collections();
  const oid = toObjectId(id);
  const filter = oid ? { _id: oid } : { _id: id };
  const manager = await users.findOne(filter);
  if (!manager) throw createHttpError(404, 'Store manager not found.');

  await users.updateOne(filter, { $set: { isActive, updatedAt: new Date() } });
  if (manager.storeId) {
    const sOid = toObjectId(manager.storeId);
    if (sOid) {
      await stores.updateOne({ _id: sOid }, { $set: { isActive, updatedAt: new Date() } });
    }
  }

  const updated = await users.findOne(filter);
  res.json({
    message: isActive ? 'Store manager activated.' : 'Store manager deactivated.',
    manager: serializeUser(updated),
  });
});

// View all payment transactions with optional status filter
router.get('/transactions', async (req, res) => {
  const status = String(req.query.status || '').trim();
  const { transactions } = collections();
  const filter = {};
  if (status && status !== 'all' && status !== 'All') {
    filter.status = status;
  }

  const docs = await transactions
    .find(filter)
    .sort({ createdAt: -1 })
    .toArray();

  res.json({
    transactions: docs.map((t) => ({ ...t, _id: String(t._id) })),
  });
});

export default router;
