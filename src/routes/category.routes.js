import { Router } from 'express';
import { collections } from '../config/db.js';

const router = Router();

const DEFAULT_CATEGORIES = [
  'Fresh Vegetables',
  'Seasonal Fruits',
  'Rice & Grains',
  'Meat & Fish',
  'Dairy & Eggs',
  'Cooking Oil & Spices',
  'Snacks & Beverages',
  'Bakery & Breakfast',
];

router.get('/', async (_req, res) => {
  const { categories, products } = collections();
  const docs = await categories.find({}).sort({ name: 1 }).toArray();

  if (docs.length === 0) {
    return res.json({
      categories: DEFAULT_CATEGORIES.map((name) => ({
        name,
        slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        productCount: 0,
      })),
    });
  }

  const counts = await products
    .aggregate([
      { $match: { isActive: { $ne: false } } },
      { $group: { _id: '$category', count: { $sum: 1 } } },
    ])
    .toArray();
  const countMap = Object.fromEntries(counts.map((c) => [c._id, c.count]));

  res.json({
    categories: docs.map((d) => ({
      _id: String(d._id),
      name: d.name,
      slug: d.slug,
      description: d.description || '',
      imageUrl: d.imageUrl || '',
      productCount: countMap[d.name] || 0,
    })),
  });
});

export default router;
