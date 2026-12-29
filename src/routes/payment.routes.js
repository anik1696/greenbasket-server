import { Router } from 'express';
import Stripe from 'stripe';
import crypto from 'crypto';
import { collections } from '../config/db.js';
import { env } from '../config/env.js';
import { verifyToken } from '../middleware/auth.js';
import { createOrdersFromCart } from './order.routes.js';
import { createHttpError, toObjectId } from '../utils/helpers.js';

const router = Router();

function getStripe() {
  if (!env.stripeSecretKey || env.stripeSecretKey.includes('your_stripe')) {
    throw createHttpError(
      503,
      'Online payment is not configured yet. Set STRIPE_SECRET_KEY on the server or choose Cash on Delivery.'
    );
  }
  return new Stripe(env.stripeSecretKey);
}

async function finalizePaidCheckout(checkoutGroupId, paymentIntentId) {
  const { orders, transactions, carts, products } = collections();
  const groupOrders = await orders.find({ checkoutGroupId }).toArray();
  if (groupOrders.length === 0) return [];

  const now = new Date();
  const results = [];

  for (const order of groupOrders) {
    if (order.paymentStatus === 'Paid') {
      results.push({ ...order, _id: String(order._id) });
      continue;
    }

    const txnId = paymentIntentId
      ? `${paymentIntentId}-${String(order._id).slice(-4).toUpperCase()}`
      : `STRIPE-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

    await orders.updateOne(
      { _id: order._id },
      {
        $set: {
          paymentStatus: 'Paid',
          transactionId: txnId,
          updatedAt: now,
        },
      }
    );

    const existingTxn = await transactions.findOne({ orderId: String(order._id) });
    if (existingTxn) {
      await transactions.updateOne(
        { _id: existingTxn._id },
        {
          $set: {
            transactionId: txnId,
            status: 'Paid',
            paidAt: now,
          },
        }
      );
    } else {
      await transactions.insertOne({
        transactionId: txnId,
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        checkoutGroupId,
        customerId: order.customerId,
        customerName: order.customerName,
        storeId: order.storeId,
        storeName: order.storeName,
        amount: order.totalAmount,
        gateway: 'stripe',
        status: 'Paid',
        paidAt: now,
        createdAt: now,
      });
    }

    for (const item of order.items || []) {
      const pOid = toObjectId(item.productId);
      if (pOid) {
        await products.updateOne({ _id: pOid }, { $inc: { stock: -Number(item.qty) || 0 } });
      }
    }

    await carts.updateOne(
      { userId: order.customerId },
      { $set: { items: [], updatedAt: now } }
    );

    results.push({
      ...order,
      _id: String(order._id),
      paymentStatus: 'Paid',
      transactionId: txnId,
    });
  }

  return results;
}

// Create Stripe Checkout session from current cart
router.post('/create-session', verifyToken, async (req, res) => {
  const { name, phone, address } = req.body || {};
  if (!name || !String(name).trim()) throw createHttpError(400, 'Recipient name is required.');
  if (!phone || !String(phone).trim()) throw createHttpError(400, 'Contact number is required.');
  if (!address || !String(address).trim()) throw createHttpError(400, 'Delivery address is required.');

  const stripe = getStripe();

  const { checkoutGroupId, orders: createdOrders, grandTotal } = await createOrdersFromCart({
    user: req.user,
    deliveryInfo: {
      name: String(name).trim(),
      phone: String(phone).trim(),
      address: String(address).trim(),
    },
    paymentMethod: 'stripe',
  });

  // Build Stripe line items in BDT (smallest unit: poisha = 100)
  const lineItems = [];
  for (const order of createdOrders) {
    for (const item of order.items) {
      lineItems.push({
        price_data: {
          currency: 'bdt',
          product_data: {
            name: `${item.name} (${item.unit})`,
            description: `Store: ${order.storeName}`,
          },
          unit_amount: Math.max(100, Math.round(item.price * 100)),
        },
        quantity: item.qty,
      });
    }
    if (order.deliveryCharge > 0) {
      lineItems.push({
        price_data: {
          currency: 'bdt',
          product_data: {
            name: `Delivery Charge - ${order.storeName}`,
          },
          unit_amount: Math.round(order.deliveryCharge * 100),
        },
        quantity: 1,
      });
    }
  }

  const origin = req.headers.origin && env.clientOrigins.includes(req.headers.origin.replace(/\/+$/, ''))
    ? req.headers.origin.replace(/\/+$/, '')
    : env.clientUrl;

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    customer_email: req.user.email,
    line_items: lineItems,
    metadata: {
      checkoutGroupId,
      customerId: req.user.id,
      grandTotal: String(grandTotal),
    },
    success_url: `${origin}/payment/success?session_id={CHECKOUT_SESSION_ID}&group=${checkoutGroupId}`,
    cancel_url: `${origin}/payment/cancel?group=${checkoutGroupId}`,
  });

  res.status(201).json({
    sessionId: session.id,
    url: session.url,
    checkoutGroupId,
  });
});

// Verify Stripe Checkout session on /payment/success callback
router.get('/verify/:sessionId', verifyToken, async (req, res) => {
  const { sessionId } = req.params;
  if (!sessionId) throw createHttpError(400, 'Session ID is required.');

  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId);

  if (!session || session.metadata?.customerId !== req.user.id) {
    throw createHttpError(403, 'Unable to verify this payment session.');
  }

  const checkoutGroupId = session.metadata?.checkoutGroupId;
  if (session.payment_status === 'paid') {
    const orders = await finalizePaidCheckout(
      checkoutGroupId,
      typeof session.payment_intent === 'string' ? session.payment_intent : session.id
    );
    return res.json({
      verified: true,
      status: 'Paid',
      checkoutGroupId,
      orders,
    });
  }

  res.json({
    verified: false,
    status: session.payment_status || 'Unpaid',
    checkoutGroupId,
  });
});

// Mark cancelled online checkout group as Failed/Cancelled if still unpaid
router.post('/mark-status', verifyToken, async (req, res) => {
  const { checkoutGroupId, status } = req.body || {};
  if (!checkoutGroupId || !['Failed', 'Cancelled'].includes(status)) {
    throw createHttpError(400, 'Valid checkoutGroupId and status (Failed/Cancelled) required.');
  }

  const { orders, transactions } = collections();
  const groupOrders = await orders
    .find({ checkoutGroupId, customerId: req.user.id, paymentStatus: { $ne: 'Paid' } })
    .toArray();

  const now = new Date();
  for (const order of groupOrders) {
    await orders.updateOne(
      { _id: order._id },
      {
        $set: {
          paymentStatus: status === 'Failed' ? 'Failed' : 'Unpaid',
          orderStatus: 'Cancelled',
          updatedAt: now,
        },
      }
    );

    const existing = await transactions.findOne({ orderId: String(order._id) });
    if (!existing) {
      await transactions.insertOne({
        transactionId: `FAIL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        checkoutGroupId,
        customerId: order.customerId,
        customerName: order.customerName,
        storeId: order.storeId,
        storeName: order.storeName,
        amount: order.totalAmount,
        gateway: 'stripe',
        status: status === 'Failed' ? 'Failed' : 'Unpaid',
        paidAt: null,
        createdAt: now,
      });
    }
  }

  res.json({ message: `Orders marked as ${status}.`, count: groupOrders.length });
});

// Stripe Webhook handler (must receive raw body)
export async function stripeWebhookHandler(req, res) {
  if (!env.stripeSecretKey || !env.stripeWebhookSecret) {
    return res.status(200).json({ received: true, note: 'Webhook secret not configured.' });
  }

  const sig = req.headers['stripe-signature'];
  const stripe = new Stripe(env.stripeSecretKey);
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, env.stripeWebhookSecret);
  } catch (err) {
    console.error('Stripe webhook signature error:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const checkoutGroupId = session.metadata?.checkoutGroupId;
    if (checkoutGroupId && session.payment_status === 'paid') {
      await finalizePaidCheckout(
        checkoutGroupId,
        typeof session.payment_intent === 'string' ? session.payment_intent : session.id
      );
    }
  }

  res.json({ received: true });
}

export default router;
