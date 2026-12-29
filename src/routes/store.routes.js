import { Router } from 'express';
import crypto from 'crypto';
import { collections } from '../config/db.js';
import { requireAssignedStore, verifyToken } from '../middleware/auth.js';
import { createHttpError, slugify, toObjectId } from '../utils/helpers.js';

const router = Router();

// Public list of active grocery stores with live product counts
router.get('/', async (_req, res) => {
  const { stores } = collections();
  const pipeline = [
    { $match: { isActive: { $ne: false } } },
    {
      $addFields: {
        storeIdStr: { $toString: '$_id' },
      },
    },
    {
      $lookup: {
        from: 'products',
        let: { sid: '$storeIdStr' },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [{ $eq: ['$storeId', '$$sid'] }, { $ne: ['$isActive', false] }],
              },
            },
          },
          { $count: 'count' },
        ],
        as: 'productStats',
      },
    },
    {
      $project: {
        _id: { $toString: '$_id' },
        name: 1,
        slug: 1,
        location: 1,
        description: 1,
        logoUrl: 1,
        isActive: 1,
        productCount: { $ifNull: [{ $arrayElemAt: ['$productStats.count', 0] }, 0] },
      },
    },
    { $sort: { productCount: -1, name: 1 } },
  ];

  const data = await stores.aggregate(pipeline).toArray();
  res.json({ stores: data });
});

// Initialize assigned store for a store manager if missing
router.post('/init', verifyToken, async (req, res) => {
  if (req.user.role !== 'store_manager') {
    throw createHttpError(403, 'Only store managers can initialize a store.');
  }

  const { stores, users } = collections();
  const existing = await stores.findOne({ managerId: req.user.id });
  if (existing) {
    return res.json({
      store: { ...existing, _id: String(existing._id) },
    });
  }

  const name = String(req.body?.name || `${req.user.name}'s Grocery`).trim();
  const location = String(req.body?.location || 'Dhaka, Bangladesh').trim();
  const description = String(req.body?.description || `Fresh daily essentials from ${name}.`).trim();
  const slug = `${slugify(name) || 'store'}-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date();

  const doc = {
    name,
    slug,
    managerId: req.user.id,
    managerEmail: req.user.email,
    location,
    description,
    logoUrl: req.body?.logoUrl || '',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  const result = await stores.insertOne(doc);
  const userOid = toObjectId(req.user.id);
  await users.updateOne(
    userOid ? { _id: userOid } : { _id: req.user.id },
    { $set: { storeId: result.insertedId, storeName: name } }
  );

  res.status(201).json({
    store: { ...doc, _id: String(result.insertedId) },
  });
});

// Update assigned store info
router.patch('/mine', verifyToken, requireAssignedStore, async (req, res) => {
  const { name, location, description, logoUrl } = req.body || {};
  const { stores, users, products } = collections();
  const storeOid = toObjectId(req.user.storeId);
  if (!storeOid) throw createHttpError(400, 'Invalid store ID.');

  const updates = { updatedAt: new Date() };
  if (typeof name === 'string' && name.trim()) updates.name = name.trim();
  if (typeof location === 'string' && location.trim()) updates.location = location.trim();
  if (typeof description === 'string') updates.description = description.trim();
  if (typeof logoUrl === 'string') updates.logoUrl = logoUrl.trim();

  await stores.updateOne({ _id: storeOid }, { $set: updates });
  if (updates.name) {
    const userOid = toObjectId(req.user.id);
    await users.updateOne(
      userOid ? { _id: userOid } : { _id: req.user.id },
      { $set: { storeName: updates.name } }
    );
    await products.updateMany(
      { storeId: req.user.storeId },
      { $set: { storeName: updates.name } }
    );
  }

  const updated = await stores.findOne({ _id: storeOid });
  res.json({
    message: 'Store details updated.',
    store: updated ? { ...updated, _id: String(updated._id) } : null,
  });
});

export default router;
