import { Router } from 'express';
import Stripe from 'stripe';
import crypto from 'crypto';
import { collections } from '../config/db.js';
import { env } from '../config/env.js';
import { verifyToken } from '../middleware/auth.js';
import { createOrdersFromCart } from './order.routes.js';
import { createHttpError, toObjectId } from '../utils/helpers.js';

const router = Router();

function getSslcBaseUrl() {
  return env.sslcIsLive ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com';
}

function isSslcConfigured() {
  return Boolean(
    env.sslcStoreId &&
      env.sslcStorePasswd &&
      !env.sslcStoreId.includes('your_sslcommerz') &&
      !env.sslcStorePasswd.includes('your_sslcommerz')
  );
}

function getStripe() {
  if (!env.stripeSecretKey || env.stripeSecretKey.includes('your_stripe')) {
    throw createHttpError(
      503,
      'Online payment is not configured yet. Set SSLCommerz or Stripe keys on the server or choose Cash on Delivery.'
    );
  }
  return new Stripe(env.stripeSecretKey);
}

async function cleanupPendingOrders(checkoutGroupId) {
  if (!checkoutGroupId) return;
  const { orders } = collections();
  await orders.deleteMany({ checkoutGroupId, paymentStatus: { $ne: 'Paid' } });
}

async function finalizePaidCheckout(checkoutGroupId, gatewayTxnId, gateway = 'stripe') {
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

    const txnId = gatewayTxnId
      ? groupOrders.length > 1
        ? `${gatewayTxnId}-${String(order._id).slice(-4).toUpperCase()}`
        : gatewayTxnId
      : `${gateway.toUpperCase()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

    await orders.updateOne(
      { _id: order._id },
      {
        $set: {
          paymentStatus: 'Paid',
          paymentMethod: gateway,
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
            gateway,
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
        gateway,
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
      paymentMethod: gateway,
      transactionId: txnId,
    });
  }

  return results;
}

async function markGroupUnpaidStatus(checkoutGroupId, status, gateway = 'sslcommerz') {
  const { orders, transactions } = collections();
  const groupOrders = await orders
    .find({ checkoutGroupId, paymentStatus: { $ne: 'Paid' } })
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
        transactionId: `${status === 'Failed' ? 'FAIL' : 'CNCL'}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        checkoutGroupId,
        customerId: order.customerId,
        customerName: order.customerName,
        storeId: order.storeId,
        storeName: order.storeName,
        amount: order.totalAmount,
        gateway,
        status: status === 'Failed' ? 'Failed' : 'Unpaid',
        paidAt: null,
        createdAt: now,
      });
    }
  }
  return groupOrders.length;
}

function resolveClientOrigin(req) {
  const origin = req.headers.origin ? String(req.headers.origin).replace(/\/+$/, '') : '';
  if (
    origin &&
    (env.clientOrigins.includes(origin) ||
      origin.endsWith('.vercel.app') ||
      origin === 'http://localhost:3000')
  ) {
    return origin;
  }
  return env.clientUrl;
}

// ---------- SSLCommerz Sandbox / Live ----------

router.get('/sslc/config-status', (_req, res) => {
  res.json({
    configured: isSslcConfigured(),
    mode: env.sslcIsLive ? 'live' : 'sandbox',
  });
});

// Initialize SSLCommerz payment session
router.post('/sslc/init', verifyToken, async (req, res) => {
  const { name, phone, address } = req.body || {};
  if (!name || !String(name).trim()) throw createHttpError(400, 'Recipient name is required.');
  if (!phone || !String(phone).trim()) throw createHttpError(400, 'Contact number is required.');
  if (!address || !String(address).trim()) throw createHttpError(400, 'Delivery address is required.');

  if (!isSslcConfigured()) {
    throw createHttpError(
      503,
      'SSLCommerz is not configured yet. Add SSLC_STORE_ID and SSLC_STORE_PASSWD in server .env, or choose Cash on Delivery.'
    );
  }

  const { checkoutGroupId, orders: createdOrders, grandTotal } = await createOrdersFromCart({
    user: req.user,
    deliveryInfo: {
      name: String(name).trim(),
      phone: String(phone).trim(),
      address: String(address).trim(),
    },
    paymentMethod: 'sslcommerz',
  });

  const clientOrigin = resolveClientOrigin(req);
  const tranId = `GB-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const productNames = createdOrders
    .flatMap((o) => o.items.map((i) => i.name))
    .slice(0, 5)
    .join(', ');

  const payload = new URLSearchParams({
    store_id: env.sslcStoreId,
    store_passwd: env.sslcStorePasswd,
    total_amount: String(Math.max(10, Math.round(grandTotal * 100) / 100)),
    currency: 'BDT',
    tran_id: tranId,
    success_url: `${env.serverUrl}/api/payments/sslc/success?group=${encodeURIComponent(checkoutGroupId)}&origin=${encodeURIComponent(clientOrigin)}`,
    fail_url: `${env.serverUrl}/api/payments/sslc/fail?group=${encodeURIComponent(checkoutGroupId)}&origin=${encodeURIComponent(clientOrigin)}`,
    cancel_url: `${env.serverUrl}/api/payments/sslc/cancel?group=${encodeURIComponent(checkoutGroupId)}&origin=${encodeURIComponent(clientOrigin)}`,
    ipn_url: `${env.serverUrl}/api/payments/sslc/ipn`,
    shipping_method: 'Home Delivery',
    product_name: productNames || 'GreenBasket Groceries',
    product_category: 'Grocery',
    product_profile: 'general',
    cus_name: String(name).trim(),
    cus_email: req.user.email,
    cus_add1: String(address).trim(),
    cus_city: 'Dhaka',
    cus_state: 'Dhaka',
    cus_postcode: '1212',
    cus_country: 'Bangladesh',
    cus_phone: String(phone).trim(),
    ship_name: String(name).trim(),
    ship_add1: String(address).trim(),
    ship_city: 'Dhaka',
    ship_state: 'Dhaka',
    ship_postcode: '1212',
    ship_country: 'Bangladesh',
    value_a: checkoutGroupId,
    value_b: req.user.id,
    value_c: clientOrigin,
  });

  try {
    const sslcRes = await fetch(`${getSslcBaseUrl()}/gwprocess/v4/api.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: payload.toString(),
    });

    const data = await sslcRes.json();
    if (!sslcRes.ok || data?.status !== 'SUCCESS' || !data?.GatewayPageURL) {
      await cleanupPendingOrders(checkoutGroupId);
      throw createHttpError(
        502,
        data?.failedreason || 'Could not start SSLCommerz payment session.'
      );
    }

    res.status(201).json({
      url: data.GatewayPageURL,
      tranId,
      checkoutGroupId,
    });
  } catch (err) {
    await cleanupPendingOrders(checkoutGroupId);
    throw err;
  }
});

async function validateSslcTransaction(valId) {
  if (!valId || !isSslcConfigured()) return null;
  const url = `${getSslcBaseUrl()}/validator/api/validationserverAPI.php?val_id=${encodeURIComponent(
    valId
  )}&store_id=${encodeURIComponent(env.sslcStoreId)}&store_passwd=${encodeURIComponent(
    env.sslcStorePasswd
  )}&v=1&format=json`;
  const resp = await fetch(url);
  if (!resp.ok) return null;
  return resp.json();
}

// SSLCommerz Success callback (POST form-encoded -> validates -> 303 redirect to client)
router.post('/sslc/success', async (req, res) => {
  const checkoutGroupId = req.body?.value_a || req.query.group;
  const redirectOrigin = req.body?.value_c || req.query.origin || env.clientUrl;
  const valId = req.body?.val_id;
  const tranId = req.body?.tran_id;

  try {
    const validation = await validateSslcTransaction(valId);
    const validStatus = ['VALID', 'VALIDATED'].includes(String(validation?.status || '').toUpperCase());

    if (!validStatus || !checkoutGroupId) {
      if (checkoutGroupId) {
        await markGroupUnpaidStatus(checkoutGroupId, 'Failed', 'sslcommerz');
      }
      return res.redirect(
        303,
        `${redirectOrigin}/payment/fail?group=${encodeURIComponent(checkoutGroupId || '')}`
      );
    }

    const finalTxnId = validation.tran_id || tranId || validation.bank_tran_id || valId;
    await finalizePaidCheckout(checkoutGroupId, finalTxnId, 'sslcommerz');

    return res.redirect(
      303,
      `${redirectOrigin}/payment/success?method=sslcommerz&group=${encodeURIComponent(
        checkoutGroupId
      )}&tran_id=${encodeURIComponent(finalTxnId)}`
    );
  } catch (err) {
    console.error('SSLCommerz success callback error:', err.message);
    return res.redirect(
      303,
      `${redirectOrigin}/payment/fail?group=${encodeURIComponent(checkoutGroupId || '')}`
    );
  }
});

// SSLCommerz Fail callback
router.post('/sslc/fail', async (req, res) => {
  const checkoutGroupId = req.body?.value_a || req.query.group;
  const redirectOrigin = req.body?.value_c || req.query.origin || env.clientUrl;
  if (checkoutGroupId) {
    await markGroupUnpaidStatus(checkoutGroupId, 'Failed', 'sslcommerz');
  }
  return res.redirect(
    303,
    `${redirectOrigin}/payment/fail?group=${encodeURIComponent(checkoutGroupId || '')}`
  );
});

// SSLCommerz Cancel callback
router.post('/sslc/cancel', async (req, res) => {
  const checkoutGroupId = req.body?.value_a || req.query.group;
  const redirectOrigin = req.body?.value_c || req.query.origin || env.clientUrl;
  if (checkoutGroupId) {
    await markGroupUnpaidStatus(checkoutGroupId, 'Cancelled', 'sslcommerz');
  }
  return res.redirect(
    303,
    `${redirectOrigin}/payment/cancel?group=${encodeURIComponent(checkoutGroupId || '')}`
  );
});

// SSLCommerz IPN (server-to-server)
router.post('/sslc/ipn', async (req, res) => {
  try {
    const checkoutGroupId = req.body?.value_a;
    const valId = req.body?.val_id;
    const status = String(req.body?.status || '').toUpperCase();

    if (checkoutGroupId && status === 'VALID' && valId) {
      const validation = await validateSslcTransaction(valId);
      if (validation && ['VALID', 'VALIDATED'].includes(String(validation.status || '').toUpperCase())) {
        await finalizePaidCheckout(
          checkoutGroupId,
          validation.tran_id || req.body?.tran_id || valId,
          'sslcommerz'
        );
      }
    }
    res.status(200).json({ received: true });
  } catch (err) {
    console.error('SSLCommerz IPN error:', err.message);
    res.status(200).json({ received: true });
  }
});

// Read verified status of an SSLCommerz checkout group for /payment/success
router.get('/sslc/status/:groupId', verifyToken, async (req, res) => {
  const { groupId } = req.params;
  const { orders } = collections();
  const docs = await orders
    .find({ checkoutGroupId: groupId, customerId: req.user.id })
    .toArray();

  if (docs.length === 0) {
    throw createHttpError(404, 'Checkout orders not found.');
  }

  const allPaid = docs.every((o) => o.paymentStatus === 'Paid');
  res.json({
    verified: allPaid,
    status: allPaid ? 'Paid' : docs[0].paymentStatus,
    checkoutGroupId: groupId,
    orders: docs.map((o) => ({ ...o, _id: String(o._id) })),
  });
});

// ---------- Stripe Checkout (optional alternate gateway) ----------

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

  const origin = resolveClientOrigin(req);

  try {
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
  } catch (err) {
    await cleanupPendingOrders(checkoutGroupId);
    throw createHttpError(502, err?.message || 'Could not initialize Stripe checkout session.');
  }
});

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
      typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
      'stripe'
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

router.post('/mark-status', verifyToken, async (req, res) => {
  const { checkoutGroupId, status } = req.body || {};
  if (!checkoutGroupId || !['Failed', 'Cancelled'].includes(status)) {
    throw createHttpError(400, 'Valid checkoutGroupId and status (Failed/Cancelled) required.');
  }

  const { orders } = collections();
  const owned = await orders.findOne({ checkoutGroupId, customerId: req.user.id });
  if (!owned) return res.json({ message: 'No matching orders.', count: 0 });

  const count = await markGroupUnpaidStatus(checkoutGroupId, status, owned.paymentMethod || 'sslcommerz');
  res.json({ message: `Orders marked as ${status}.`, count });
});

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
        typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
        'stripe'
      );
    }
  }

  res.json({ received: true });
}

export default router;
