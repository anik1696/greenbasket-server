import { Router } from 'express';
import { collections } from '../config/db.js';
import { env } from '../config/env.js';
import { verifyToken } from '../middleware/auth.js';
import {
  createHttpError,
  effectivePrice,
  sanitizeProduct,
  toObjectId,
} from '../utils/helpers.js';

const router = Router();

export async function buildHydratedCart(userId) {
  const { carts, products } = collections();
  const cartDoc = await carts.findOne({ userId });
  const rawItems = cartDoc?.items || [];

  if (rawItems.length === 0) {
    return {
      items: [],
      totalQuantity: 0,
      subtotal: 0,
      discount: 0,
      deliveryCharge: 0,
      totalAmount: 0,
    };
  }

  const productIds = rawItems.map((i) => toObjectId(i.productId)).filter(Boolean);
  const productDocs = await products.find({ _id: { $in: productIds } }).toArray();
  const productMap = new Map(productDocs.map((p) => [String(p._id), sanitizeProduct(p)]));

  const items = [];
  let totalQuantity = 0;
  let regularSubtotal = 0;
  let subtotal = 0;

  for (const entry of rawItems) {
    const product = productMap.get(String(entry.productId));
    if (!product) continue;

    const unitPrice = effectivePrice(product);
    const qty = Math.max(1, Number(entry.qty) || 1);
    const lineTotal = unitPrice * qty;

    items.push({
      productId: product._id,
      storeId: product.storeId,
      storeName: product.storeName,
      name: product.name,
      category: product.category,
      imageUrl: product.imageUrl,
      unit: product.unit,
      regularPrice: product.price,
      price: unitPrice,
      discountPrice: product.discountPrice,
      stock: product.stock,
      qty,
      lineTotal,
    });

    totalQuantity += qty;
    regularSubtotal += product.price * qty;
    subtotal += lineTotal;
  }

  const discount = Math.max(0, regularSubtotal - subtotal);
  const deliveryCharge = subtotal >= env.freeDeliveryThresholdBdt ? 0 : env.deliveryChargeBdt;

  return {
    items,
    totalQuantity,
    regularSubtotal,
    discount,
    subtotal,
    deliveryCharge,
    freeDeliveryThreshold: env.freeDeliveryThresholdBdt,
    totalAmount: subtotal + deliveryCharge,
  };
}

// Get current user's cart
router.get('/', verifyToken, async (req, res) => {
  const cart = await buildHydratedCart(req.user.id);
  res.json(cart);
});

// Add item to cart
router.post('/items', verifyToken, async (req, res) => {
  const { productId, qty = 1 } = req.body || {};
  const oid = toObjectId(productId);
  if (!oid) throw createHttpError(400, 'Valid product ID is required.');

  const addQty = Math.max(1, parseInt(String(qty), 10) || 1);
  const { products, carts } = collections();
  const product = await products.findOne({ _id: oid, isActive: { $ne: false } });
  if (!product) throw createHttpError(404, 'Product not found.');
  if (product.stock <= 0) throw createHttpError(400, 'This product is currently out of stock.');

  const cartDoc = await carts.findOne({ userId: req.user.id });
  const items = cartDoc?.items ? [...cartDoc.items] : [];
  const existingIdx = items.findIndex((i) => String(i.productId) === String(product._id));

  if (existingIdx >= 0) {
    const nextQty = items[existingIdx].qty + addQty;
    if (nextQty > product.stock) {
      throw createHttpError(400, `Only ${product.stock} ${product.unit} available in stock.`);
    }
    items[existingIdx].qty = nextQty;
  } else {
    if (addQty > product.stock) {
      throw createHttpError(400, `Only ${product.stock} ${product.unit} available in stock.`);
    }
    items.push({
      productId: String(product._id),
      storeId: String(product.storeId),
      qty: addQty,
    });
  }

  await carts.updateOne(
    { userId: req.user.id },
    { $set: { items, updatedAt: new Date() }, $setOnInsert: { userId: req.user.id } },
    { upsert: true }
  );

  const updatedCart = await buildHydratedCart(req.user.id);
  res.json({
    message: `${product.name} added to cart.`,
    ...updatedCart,
  });
});

// Update item quantity
router.patch('/items/:productId', verifyToken, async (req, res) => {
  const { productId } = req.params;
  const qty = parseInt(String(req.body?.qty ?? '1'), 10);
  if (Number.isNaN(qty) || qty < 1) {
    throw createHttpError(400, 'Quantity must be at least 1.');
  }

  const oid = toObjectId(productId);
  if (!oid) throw createHttpError(400, 'Invalid product ID.');

  const { products, carts } = collections();
  const product = await products.findOne({ _id: oid });
  if (!product) throw createHttpError(404, 'Product not found.');
  if (qty > product.stock) {
    throw createHttpError(400, `Only ${product.stock} ${product.unit} available in stock.`);
  }

  const cartDoc = await carts.findOne({ userId: req.user.id });
  if (!cartDoc) throw createHttpError(404, 'Cart not found.');

  const items = (cartDoc.items || []).map((i) =>
    String(i.productId) === productId ? { ...i, qty } : i
  );

  await carts.updateOne(
    { userId: req.user.id },
    { $set: { items, updatedAt: new Date() } }
  );

  const updatedCart = await buildHydratedCart(req.user.id);
  res.json(updatedCart);
});

// Remove item
router.delete('/items/:productId', verifyToken, async (req, res) => {
  const { productId } = req.params;
  const { carts } = collections();
  await carts.updateOne(
    { userId: req.user.id },
    { $pull: { items: { productId } }, $set: { updatedAt: new Date() } }
  );
  const updatedCart = await buildHydratedCart(req.user.id);
  res.json({
    message: 'Item removed from cart.',
    ...updatedCart,
  });
});

// Clear cart
router.delete('/', verifyToken, async (req, res) => {
  const { carts } = collections();
  await carts.updateOne(
    { userId: req.user.id },
    { $set: { items: [], updatedAt: new Date() } }
  );
  res.json({
    message: 'Cart cleared.',
    items: [],
    totalQuantity: 0,
    subtotal: 0,
    discount: 0,
    deliveryCharge: 0,
    totalAmount: 0,
  });
});

export default router;
