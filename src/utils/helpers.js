import { ObjectId } from 'mongodb';

export function toObjectId(value) {
  if (!value) return null;
  if (value instanceof ObjectId) return value;
  if (typeof value === 'string' && ObjectId.isValid(value) && value.length === 24) {
    return new ObjectId(value);
  }
  return null;
}

export function userIdFilter(id) {
  const oid = toObjectId(id);
  if (oid) {
    return { $or: [{ _id: oid }, { _id: String(id) }, { id: String(id) }] };
  }
  return { $or: [{ _id: String(id) }, { id: String(id) }] };
}

export function normalizeRole(role) {
  if (!role) return 'customer';
  const cleaned = String(role).trim().toLowerCase();
  if (cleaned === 'admin') return 'admin';
  if (cleaned === 'store_manager' || cleaned === 'manager' || cleaned === 'store manager') {
    return 'store_manager';
  }
  return 'customer';
}

export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function generateOrderNumber() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `GB-${y}${m}${day}-${rand}`;
}

export function calcDiscountPercent(price, discountPrice) {
  const p = Number(price) || 0;
  const dp = discountPrice !== null && discountPrice !== undefined && discountPrice !== ''
    ? Number(discountPrice)
    : null;
  if (p <= 0 || dp === null || Number.isNaN(dp) || dp <= 0 || dp >= p) return 0;
  return Math.round(((p - dp) / p) * 100);
}

export function effectivePrice(product) {
  const price = Number(product.price) || 0;
  const dp = Number(product.discountPrice);
  if (dp > 0 && dp < price) return dp;
  return price;
}

export function serializeUser(user) {
  if (!user) return null;
  return {
    id: String(user._id || user.id),
    name: user.name || '',
    email: user.email || '',
    image: user.image || user.photoURL || '',
    role: normalizeRole(user.role),
    storeId: user.storeId ? String(user.storeId) : null,
    storeName: user.storeName || null,
    phone: user.phone || '',
    address: user.address || '',
    isActive: user.isActive !== false,
    createdAt: user.createdAt || null,
  };
}

export function sanitizeProduct(doc) {
  if (!doc) return null;
  const price = Number(doc.price) || 0;
  const discountPrice =
    doc.discountPrice !== null && doc.discountPrice !== undefined && Number(doc.discountPrice) > 0 && Number(doc.discountPrice) < price
      ? Number(doc.discountPrice)
      : null;
  const stock = Math.max(0, Number(doc.stock) || 0);
  return {
    _id: String(doc._id),
    storeId: String(doc.storeId),
    storeName: doc.storeName || 'GreenBasket Partner',
    category: doc.category || 'Pantry',
    name: doc.name || '',
    description: doc.description || '',
    imageUrl: doc.imageUrl || '',
    unit: doc.unit || 'pcs',
    price,
    discountPrice,
    discountPercent: calcDiscountPercent(price, discountPrice),
    stock,
    availability: stock === 0 ? 'Out of Stock' : stock <= 10 ? 'Low Stock' : 'In Stock',
    isFeatured: Boolean(doc.isFeatured),
    isActive: doc.isActive !== false,
    createdAt: doc.createdAt || null,
    updatedAt: doc.updatedAt || null,
  };
}

export const ALLOWED_ORDER_STATUSES = [
  'Pending',
  'Confirmed',
  'Processing',
  'Ready for Delivery',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
];

export const ORDER_STATUS_TRANSITIONS = {
  Pending: ['Confirmed', 'Processing', 'Cancelled'],
  Confirmed: ['Processing', 'Ready for Delivery', 'Cancelled'],
  Processing: ['Ready for Delivery', 'Out for Delivery', 'Cancelled'],
  'Ready for Delivery': ['Out for Delivery', 'Delivered'],
  'Out for Delivery': ['Delivered'],
  Delivered: [],
  Cancelled: [],
};

export function createHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}
