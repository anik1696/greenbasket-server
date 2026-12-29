import { Router } from 'express';
import crypto from 'crypto';
import { collections } from '../config/db.js';
import { env } from '../config/env.js';
import { requireAssignedStore, verifyToken } from '../middleware/auth.js';
import { buildHydratedCart } from './cart.routes.js';
import {
  ALLOWED_ORDER_STATUSES,
  createHttpError,
  generateOrderNumber,
  ORDER_STATUS_TRANSITIONS,
  toObjectId,
} from '../utils/helpers.js';

const router = Router();

export async function createOrdersFromCart({ user, deliveryInfo, paymentMethod }) {
  const cart = await buildHydratedCart(user.id);
  if (cart.items.length === 0) {
    throw createHttpError(400, 'Your cart is empty.');
  }

  for (const item of cart.items) {
    if (item.qty > item.stock) {
      throw createHttpError(400, `${item.name} only has ${item.stock} ${item.unit} left in stock.`);
    }
  }

  const byStore = new Map();
  for (const item of cart.items) {
    const key = String(item.storeId);
    if (!byStore.has(key)) {
      byStore.set(key, { storeId: key, storeName: item.storeName, items: [] });
    }
    byStore.get(key).items.push(item);
  }

  const checkoutGroupId = `CG-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const groupCount = byStore.size;
  const now = new Date();
  const { orders, products, carts, transactions } = collections();

  const createdOrders = [];
  for (const group of byStore.values()) {
    const storeRegular = group.items.reduce((sum, i) => sum + i.regularPrice * i.qty, 0);
    const storeSubtotal = group.items.reduce((sum, i) => sum + i.price * i.qty, 0);
    const storeDiscount = Math.max(0, storeRegular - storeSubtotal);
    const storeDelivery = cart.deliveryCharge === 0
      ? 0
      : Math.round((cart.deliveryCharge / groupCount) * 100) / 100;
    const storeTotal = storeSubtotal + storeDelivery;

    const orderDoc = {
      orderNumber: generateOrderNumber(),
      checkoutGroupId,
      customerId: user.id,
      customerName: deliveryInfo.name,
      customerEmail: user.email,
      storeId: group.storeId,
      storeName: group.storeName,
      items: group.items.map((i) => ({
        productId: i.productId,
        name: i.name,
        imageUrl: i.imageUrl,
        unit: i.unit,
        regularPrice: i.regularPrice,
        price: i.price,
        qty: i.qty,
        lineTotal: i.lineTotal,
      })),
      subtotal: storeSubtotal,
      discount: storeDiscount,
      deliveryCharge: storeDelivery,
      totalAmount: storeTotal,
      deliveryInfo: {
        name: deliveryInfo.name,
        phone: deliveryInfo.phone,
        address: deliveryInfo.address,
      },
      paymentMethod,
      paymentStatus: 'Unpaid',
      transactionId: null,
      orderStatus: 'Pending',
      createdAt: now,
      updatedAt: now,
    };

    const res = await orders.insertOne(orderDoc);
    orderDoc._id = String(res.insertedId);
    createdOrders.push(orderDoc);

    if (paymentMethod === 'cod') {
      const txnId = `COD-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      await orders.updateOne({ _id: res.insertedId }, { $set: { transactionId: txnId } });
      orderDoc.transactionId = txnId;

      await transactions.insertOne({
        transactionId: txnId,
        orderId: String(res.insertedId),
        orderNumber: orderDoc.orderNumber,
        checkoutGroupId,
        customerId: user.id,
        customerName: deliveryInfo.name,
        storeId: group.storeId,
        storeName: group.storeName,
        amount: storeTotal,
        gateway: 'cod',
        status: 'Unpaid',
        paidAt: null,
        createdAt: now,
      });

      for (const item of group.items) {
        const pOid = toObjectId(item.productId);
        if (pOid) {
          await products.updateOne({ _id: pOid }, { $inc: { stock: -item.qty } });
        }
      }
    }
  }

  if (paymentMethod === 'cod') {
    await carts.updateOne(
      { userId: user.id },
      { $set: { items: [], updatedAt: new Date() } }
    );
  }

  return { checkoutGroupId, orders: createdOrders, grandTotal: cart.totalAmount };
}

// Place Cash on Delivery order
router.post('/', verifyToken, async (req, res) => {
  const { name, phone, address, paymentMethod = 'cod' } = req.body || {};
  if (!name || !String(name).trim()) throw createHttpError(400, 'Recipient name is required.');
  if (!phone || !String(phone).trim()) throw createHttpError(400, 'Contact number is required.');
  if (!address || !String(address).trim()) throw createHttpError(400, 'Delivery address is required.');

  if (paymentMethod !== 'cod') {
    throw createHttpError(400, 'Use /api/payments/create-session for online payments.');
  }

  const result = await createOrdersFromCart({
    user: req.user,
    deliveryInfo: {
      name: String(name).trim(),
      phone: String(phone).trim(),
      address: String(address).trim(),
    },
    paymentMethod: 'cod',
  });

  res.status(201).json({
    message: 'Order placed successfully with Cash on Delivery.',
    ...result,
  });
});

// Customer: view own orders
router.get('/my', verifyToken, async (req, res) => {
  const { orders } = collections();
  const docs = await orders
    .find({ customerId: req.user.id })
    .sort({ createdAt: -1 })
    .toArray();
  res.json({
    orders: docs.map((d) => ({ ...d, _id: String(d._id) })),
  });
});

// Customer: cancel own pending order
router.patch('/:id/cancel', verifyToken, async (req, res) => {
  const oid = toObjectId(req.params.id);
  if (!oid) throw createHttpError(400, 'Invalid order ID.');

  const { orders, products } = collections();
  const order = await orders.findOne({ _id: oid });
  if (!order) throw createHttpError(404, 'Order not found.');

  if (String(order.customerId) !== req.user.id) {
    throw createHttpError(403, 'You can only cancel your own orders.');
  }
  if (!['Pending', 'Confirmed'].includes(order.orderStatus)) {
    throw createHttpError(400, `Orders with status "${order.orderStatus}" cannot be cancelled.`);
  }

  await orders.updateOne(
    { _id: oid },
    { $set: { orderStatus: 'Cancelled', updatedAt: new Date() } }
  );

  // Restore inventory stock
  for (const item of order.items || []) {
    const pOid = toObjectId(item.productId);
    if (pOid) {
      await products.updateOne({ _id: pOid }, { $inc: { stock: Number(item.qty) || 0 } });
    }
  }

  const updated = await orders.findOne({ _id: oid });
  res.json({
    message: 'Order cancelled.',
    order: { ...updated, _id: String(updated._id) },
  });
});

// Store Manager: view orders for assigned store only
router.get('/store', verifyToken, requireAssignedStore, async (req, res) => {
  const { orders } = collections();
  const docs = await orders
    .find({ storeId: req.user.storeId })
    .sort({ createdAt: -1 })
    .toArray();
  res.json({
    orders: docs.map((d) => ({ ...d, _id: String(d._id) })),
  });
});

// Store Manager: update order status for assigned store only
router.patch('/:id/status', verifyToken, requireAssignedStore, async (req, res) => {
  const oid = toObjectId(req.params.id);
  if (!oid) throw createHttpError(400, 'Invalid order ID.');

  const nextStatus = String(req.body?.status || '').trim();
  if (!ALLOWED_ORDER_STATUSES.includes(nextStatus)) {
    throw createHttpError(400, `Invalid status. Allowed: ${ALLOWED_ORDER_STATUSES.join(', ')}`);
  }

  const { orders, transactions } = collections();
  const order = await orders.findOne({ _id: oid });
  if (!order) throw createHttpError(404, 'Order not found.');

  if (String(order.storeId) !== req.user.storeId) {
    throw createHttpError(403, 'You can only manage orders for your assigned store.');
  }

  const allowedNext = ORDER_STATUS_TRANSITIONS[order.orderStatus] || [];
  if (order.orderStatus !== nextStatus && !allowedNext.includes(nextStatus)) {
    throw createHttpError(
      400,
      `Cannot transition order from "${order.orderStatus}" to "${nextStatus}".`
    );
  }

  const updates = { orderStatus: nextStatus, updatedAt: new Date() };
  if (nextStatus === 'Delivered' && order.paymentMethod === 'cod') {
    updates.paymentStatus = 'Paid';
    await transactions.updateOne(
      { orderId: String(oid) },
      { $set: { status: 'Paid', paidAt: new Date() } }
    );
  }

  await orders.updateOne({ _id: oid }, { $set: updates });
  const updated = await orders.findOne({ _id: oid });

  res.json({
    message: `Order status updated to ${nextStatus}.`,
    order: { ...updated, _id: String(updated._id) },
  });
});

export default router;
