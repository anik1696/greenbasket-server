import { Router } from 'express';
import { collections } from '../config/db.js';
import { requireAssignedStore, verifyToken } from '../middleware/auth.js';
import {
  calcDiscountPercent,
  createHttpError,
  sanitizeProduct,
  toObjectId,
} from '../utils/helpers.js';

const router = Router();

// Public advanced search, multi-filter, sort & pagination (Challenge 2 & 4)
router.get('/', async (req, res) => {
  const {
    search = '',
    category = '',
    storeId = '',
    minPrice,
    maxPrice,
    inStock,
    hasDiscount,
    sort = 'newest',
    page = '1',
    limit = '12',
  } = req.query;

  const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
  const limitNum = Math.min(48, Math.max(1, parseInt(String(limit), 10) || 12));
  const skip = (pageNum - 1) * limitNum;

  const filter = { isActive: { $ne: false } };

  if (search && String(search).trim()) {
    const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { name: { $regex: escaped, $options: 'i' } },
      { description: { $regex: escaped, $options: 'i' } },
      { category: { $regex: escaped, $options: 'i' } },
      { storeName: { $regex: escaped, $options: 'i' } },
    ];
  }

  if (category && category !== 'all' && category !== 'All') {
    filter.category = String(category).trim();
  }

  if (storeId && storeId !== 'all') {
    filter.storeId = String(storeId).trim();
  }

  if (inStock === 'true') {
    filter.stock = { $gt: 0 };
  }

  if (hasDiscount === 'true') {
    filter.discountPrice = { $gt: 0 };
    filter.discountPercent = { $gt: 0 };
  }

  const priceFilter = {};
  if (minPrice !== undefined && minPrice !== '' && !Number.isNaN(Number(minPrice))) {
    priceFilter.$gte = Number(minPrice);
  }
  if (maxPrice !== undefined && maxPrice !== '' && !Number.isNaN(Number(maxPrice))) {
    priceFilter.$lte = Number(maxPrice);
  }

  const pipeline = [{ $match: filter }];
  pipeline.push({
    $addFields: {
      effectivePrice: {
        $cond: [
          {
            $and: [
              { $gt: ['$discountPrice', 0] },
              { $lt: ['$discountPrice', '$price'] },
            ],
          },
          '$discountPrice',
          '$price',
        ],
      },
    },
  });

  if (Object.keys(priceFilter).length > 0) {
    pipeline.push({ $match: { effectivePrice: priceFilter } });
  }

  let sortStage = { createdAt: -1 };
  switch (sort) {
    case 'price_asc':
      sortStage = { effectivePrice: 1, name: 1 };
      break;
    case 'price_desc':
      sortStage = { effectivePrice: -1, name: 1 };
      break;
    case 'discount':
      sortStage = { discountPercent: -1, createdAt: -1 };
      break;
    case 'name_asc':
      sortStage = { name: 1 };
      break;
    default:
      sortStage = { createdAt: -1 };
  }

  pipeline.push({
    $facet: {
      items: [{ $sort: sortStage }, { $skip: skip }, { $limit: limitNum }],
      totalCount: [{ $count: 'count' }],
    },
  });

  const { products } = collections();
  const [agg] = await products.aggregate(pipeline).toArray();
  const total = agg?.totalCount?.[0]?.count || 0;
  const items = (agg?.items || []).map(sanitizeProduct);

  res.json({
    products: items,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
    },
  });
});

// Featured products for Home page
router.get('/featured', async (req, res) => {
  const limit = Math.min(12, Math.max(4, parseInt(String(req.query.limit || '8'), 10) || 8));
  const { products } = collections();
  const docs = await products
    .find({ isActive: { $ne: false } })
    .sort({ isFeatured: -1, createdAt: -1 })
    .limit(limit)
    .toArray();
  res.json({ products: docs.map(sanitizeProduct) });
});

// Discounted products for Special Offers
router.get('/offers', async (req, res) => {
  const limit = Math.min(12, Math.max(4, parseInt(String(req.query.limit || '6'), 10) || 6));
  const { products } = collections();
  const docs = await products
    .find({ isActive: { $ne: false }, discountPercent: { $gt: 0 } })
    .sort({ discountPercent: -1, createdAt: -1 })
    .limit(limit)
    .toArray();
  res.json({ products: docs.map(sanitizeProduct) });
});

// Store Manager: only assigned store's products
router.get('/manager/mine', verifyToken, requireAssignedStore, async (req, res) => {
  const { products } = collections();
  const docs = await products
    .find({ storeId: req.user.storeId })
    .sort({ createdAt: -1 })
    .toArray();
  res.json({ products: docs.map(sanitizeProduct) });
});

// Public single product details (UI gates redirect to login when unauthenticated)
router.get('/:id', async (req, res) => {
  const oid = toObjectId(req.params.id);
  if (!oid) throw createHttpError(400, 'Invalid product ID.');

  const { products, stores } = collections();
  const doc = await products.findOne({ _id: oid });
  if (!doc) throw createHttpError(404, 'Product not found.');

  const storeOid = toObjectId(doc.storeId);
  const store = storeOid ? await stores.findOne({ _id: storeOid }) : null;

  const related = await products
    .find({
      _id: { $ne: oid },
      category: doc.category,
      isActive: { $ne: false },
    })
    .limit(4)
    .toArray();

  res.json({
    product: sanitizeProduct(doc),
    store: store
      ? {
          _id: String(store._id),
          name: store.name,
          location: store.location,
          description: store.description,
          logoUrl: store.logoUrl,
        }
      : { name: doc.storeName, location: 'Dhaka, Bangladesh' },
    relatedProducts: related.map(sanitizeProduct),
  });
});

// Store Manager: add product to assigned store
router.post('/', verifyToken, requireAssignedStore, async (req, res) => {
  const {
    name,
    description,
    category,
    imageUrl,
    unit,
    price,
    discountPrice,
    stock,
    storeName,
    isFeatured,
  } = req.body || {};

  if (!name || !String(name).trim()) throw createHttpError(400, 'Product name is required.');
  if (!category || !String(category).trim()) throw createHttpError(400, 'Category is required.');
  if (!unit || !String(unit).trim()) throw createHttpError(400, 'Product unit is required.');
  if (!imageUrl || !String(imageUrl).trim()) throw createHttpError(400, 'Product image is required.');

  const numPrice = Number(price);
  if (Number.isNaN(numPrice) || numPrice <= 0) {
    throw createHttpError(400, 'Regular price must be greater than 0.');
  }

  let numDiscount = null;
  if (discountPrice !== '' && discountPrice !== null && discountPrice !== undefined) {
    const parsed = Number(discountPrice);
    if (Number.isNaN(parsed) || parsed < 0 || parsed >= numPrice) {
      throw createHttpError(400, 'Discounted price must be less than the regular price.');
    }
    numDiscount = parsed > 0 ? parsed : null;
  }

  const numStock = Math.max(0, parseInt(String(stock ?? '0'), 10) || 0);
  const { products, stores } = collections();
  const storeOid = toObjectId(req.user.storeId);
  const storeDoc = storeOid ? await stores.findOne({ _id: storeOid }) : null;
  const resolvedStoreName = storeDoc?.name || req.user.storeName || String(storeName || 'GreenBasket Store').trim();

  const now = new Date();
  const doc = {
    storeId: req.user.storeId,
    storeName: resolvedStoreName,
    category: String(category).trim(),
    name: String(name).trim(),
    description: String(description || '').trim(),
    imageUrl: String(imageUrl).trim(),
    unit: String(unit).trim(),
    price: numPrice,
    discountPrice: numDiscount,
    discountPercent: calcDiscountPercent(numPrice, numDiscount),
    stock: numStock,
    isFeatured: Boolean(isFeatured),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  const result = await products.insertOne(doc);
  doc._id = result.insertedId;

  res.status(201).json({
    message: 'Product added to your store.',
    product: sanitizeProduct(doc),
  });
});

// Store Manager: update own store product
router.patch('/:id', verifyToken, requireAssignedStore, async (req, res) => {
  const oid = toObjectId(req.params.id);
  if (!oid) throw createHttpError(400, 'Invalid product ID.');

  const { products } = collections();
  const existing = await products.findOne({ _id: oid });
  if (!existing) throw createHttpError(404, 'Product not found.');

  if (String(existing.storeId) !== req.user.storeId) {
    throw createHttpError(403, 'You can only edit products from your assigned store.');
  }

  const updates = { updatedAt: new Date() };
  const body = req.body || {};

  if (typeof body.name === 'string' && body.name.trim()) updates.name = body.name.trim();
  if (typeof body.description === 'string') updates.description = body.description.trim();
  if (typeof body.category === 'string' && body.category.trim()) updates.category = body.category.trim();
  if (typeof body.imageUrl === 'string' && body.imageUrl.trim()) updates.imageUrl = body.imageUrl.trim();
  if (typeof body.unit === 'string' && body.unit.trim()) updates.unit = body.unit.trim();
  if (body.isFeatured !== undefined) updates.isFeatured = Boolean(body.isFeatured);
  if (body.isActive !== undefined) updates.isActive = Boolean(body.isActive);

  const nextPrice = body.price !== undefined ? Number(body.price) : existing.price;
  if (Number.isNaN(nextPrice) || nextPrice <= 0) {
    throw createHttpError(400, 'Price must be greater than 0.');
  }
  updates.price = nextPrice;

  if (body.discountPrice !== undefined) {
    if (body.discountPrice === '' || body.discountPrice === null || Number(body.discountPrice) === 0) {
      updates.discountPrice = null;
    } else {
      const dp = Number(body.discountPrice);
      if (Number.isNaN(dp) || dp < 0 || dp >= nextPrice) {
        throw createHttpError(400, 'Discounted price must be less than regular price.');
      }
      updates.discountPrice = dp;
    }
  } else if (existing.discountPrice && existing.discountPrice >= nextPrice) {
    updates.discountPrice = null;
  }

  const finalDiscount = updates.discountPrice !== undefined ? updates.discountPrice : existing.discountPrice;
  updates.discountPercent = calcDiscountPercent(nextPrice, finalDiscount);

  if (body.stock !== undefined) {
    const s = parseInt(String(body.stock), 10);
    if (Number.isNaN(s) || s < 0) throw createHttpError(400, 'Stock cannot be negative.');
    updates.stock = s;
  }

  await products.updateOne({ _id: oid }, { $set: updates });
  const updated = await products.findOne({ _id: oid });

  res.json({
    message: 'Product updated.',
    product: sanitizeProduct(updated),
  });
});

// Store Manager: delete own store product
router.delete('/:id', verifyToken, requireAssignedStore, async (req, res) => {
  const oid = toObjectId(req.params.id);
  if (!oid) throw createHttpError(400, 'Invalid product ID.');

  const { products } = collections();
  const existing = await products.findOne({ _id: oid });
  if (!existing) throw createHttpError(404, 'Product not found.');

  if (String(existing.storeId) !== req.user.storeId) {
    throw createHttpError(403, 'You can only delete products from your assigned store.');
  }

  await products.deleteOne({ _id: oid });
  res.json({ message: 'Product removed from your store.' });
});

export default router;
