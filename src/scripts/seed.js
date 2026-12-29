import bcrypt from 'bcryptjs';
import { closeDB, collections, connectDB } from '../config/db.js';
import { env } from '../config/env.js';
import { calcDiscountPercent } from '../utils/helpers.js';

const CATEGORIES = [
  {
    name: 'Fresh Vegetables',
    slug: 'fresh-vegetables',
    description: 'Farm-picked seasonal greens, potatoes, tomatoes, and daily vegetables.',
    imageUrl: 'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=800&q=80',
  },
  {
    name: 'Seasonal Fruits',
    slug: 'seasonal-fruits',
    description: 'Sweet bananas, apples, oranges, mangoes, and local orchard picks.',
    imageUrl: 'https://images.unsplash.com/photo-1619566636858-adf3ef46400b?auto=format&fit=crop&w=800&q=80',
  },
  {
    name: 'Rice & Grains',
    slug: 'rice-grains',
    description: 'Miniket, Chinigura, lentils, flour, and pantry staples.',
    imageUrl: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=800&q=80',
  },
  {
    name: 'Meat & Fish',
    slug: 'meat-fish',
    description: 'Fresh broiler chicken, beef cuts, and clean river fish.',
    imageUrl: 'https://images.unsplash.com/photo-1607623814075-e51df1bdc82f?auto=format&fit=crop&w=800&q=80',
  },
  {
    name: 'Dairy & Eggs',
    slug: 'dairy-eggs',
    description: 'Pasteurized milk, farm eggs, yogurt, butter, and paneer.',
    imageUrl: 'https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=800&q=80',
  },
  {
    name: 'Cooking Oil & Spices',
    slug: 'cooking-oil-spices',
    description: 'Mustard oil, soybean oil, turmeric, chili powder, and whole spices.',
    imageUrl: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=800&q=80',
  },
  {
    name: 'Snacks & Beverages',
    slug: 'snacks-beverages',
    description: 'Tea leaves, biscuits, fresh juices, honey, and evening snacks.',
    imageUrl: 'https://images.unsplash.com/photo-1563805042-7684c019e1cb?auto=format&fit=crop&w=800&q=80',
  },
  {
    name: 'Bakery & Breakfast',
    slug: 'bakery-breakfast',
    description: 'Whole wheat bread, oats, cereal, peanut butter, and jam.',
    imageUrl: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80',
  },
];

async function runSeed() {
  await connectDB();
  const { users, stores, categories, products } = collections();
  const now = new Date();

  // 1. Admin account
  const adminEmail = (env.adminEmail || 'admin@greenbasket.com').toLowerCase();
  const adminPass = env.adminPassword || 'Admin@1234';
  const existingAdmin = await users.findOne({ email: adminEmail });
  if (!existingAdmin) {
    await users.insertOne({
      name: 'GreenBasket Admin',
      email: adminEmail,
      image: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=400&q=80',
      passwordHash: await bcrypt.hash(adminPass, 10),
      role: 'admin',
      storeId: null,
      storeName: null,
      phone: '+880 1700-000001',
      address: 'Gulshan-2, Dhaka',
      isActive: true,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    console.log(`Seeded admin account: ${adminEmail}`);
  } else {
    console.log(`Admin account already exists: ${adminEmail}`);
  }

  // 2. Store Managers & Partner Stores
  const managerSeeds = [
    {
      managerEmail: 'manager@greenbasket.com',
      managerName: 'Rafiqul Islam',
      storeName: 'Karwan Fresh Mart',
      slug: 'karwan-fresh-mart',
      location: 'Karwan Bazar, Dhaka',
      description: 'Direct-from-farm vegetables, fresh fruits, and daily kitchen staples.',
      logoUrl: 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=600&q=80',
    },
    {
      managerEmail: 'shwapno.partner@greenbasket.com',
      managerName: 'Nusrat Jahan',
      storeName: 'Dhanmondi Organic Hub',
      slug: 'dhanmondi-organic-hub',
      location: 'Dhanmondi 27, Dhaka',
      description: 'Organic grains, dairy, breakfast essentials, and cold-pressed oils.',
      logoUrl: 'https://images.unsplash.com/photo-1578916171728-46686eac8d58?auto=format&fit=crop&w=600&q=80',
    },
  ];

  const storeMap = {};
  for (const ms of managerSeeds) {
    let storeDoc = await stores.findOne({ slug: ms.slug });
    let managerDoc = await users.findOne({ email: ms.managerEmail });

    if (!managerDoc) {
      const mRes = await users.insertOne({
        name: ms.managerName,
        email: ms.managerEmail,
        image: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=400&q=80',
        passwordHash: await bcrypt.hash('Manager@1234', 10),
        role: 'store_manager',
        storeId: null,
        storeName: ms.storeName,
        phone: '+880 1711-223344',
        address: ms.location,
        isActive: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      managerDoc = { _id: mRes.insertedId, ...ms };
    }

    if (!storeDoc) {
      const sRes = await stores.insertOne({
        name: ms.storeName,
        slug: ms.slug,
        managerId: String(managerDoc._id),
        managerEmail: ms.managerEmail,
        location: ms.location,
        description: ms.description,
        logoUrl: ms.logoUrl,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      storeDoc = { _id: sRes.insertedId, name: ms.storeName };
      await users.updateOne(
        { _id: managerDoc._id },
        { $set: { storeId: sRes.insertedId, storeName: ms.storeName } }
      );
      console.log(`Seeded store: ${ms.storeName}`);
    }
    storeMap[ms.slug] = { id: String(storeDoc._id), name: ms.storeName };
  }

  // 3. Categories
  for (const cat of CATEGORIES) {
    await categories.updateOne(
      { slug: cat.slug },
      { $setOnInsert: { ...cat, createdAt: now } },
      { upsert: true }
    );
  }
  console.log(`Seeded ${CATEGORIES.length} categories`);

  // 4. Products (20 realistic Bangladeshi grocery items)
  const karwan = storeMap['karwan-fresh-mart'];
  const dhanmondi = storeMap['dhanmondi-organic-hub'];

  const productSeeds = [
    { store: karwan, category: 'Fresh Vegetables', name: 'Red Tomatoes (Deshi)', unit: '1 kg', price: 90, discountPrice: 72, stock: 45, isFeatured: true, imageUrl: 'https://images.unsplash.com/photo-1546094096-0df4bcaaa337?auto=format&fit=crop&w=800&q=80', description: 'Ripe, juicy local tomatoes picked daily from Bogura and Savar farms.' },
    { store: karwan, category: 'Fresh Vegetables', name: 'Munshiganj Fresh Potato', unit: '2 kg', price: 110, discountPrice: 95, stock: 60, isFeatured: true, imageUrl: 'https://images.unsplash.com/photo-1518977676601-b53f82aba655?auto=format&fit=crop&w=800&q=80', description: 'Clean, medium-sized diamond potatoes ideal for curries and fries.' },
    { store: karwan, category: 'Fresh Vegetables', name: 'Fresh Green Broccoli', unit: '1 pcs', price: 85, discountPrice: null, stock: 8, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1459411621453-7b03977f4bfc?auto=format&fit=crop&w=800&q=80', description: 'Crisp winter-harvest broccoli heads rich in fiber and vitamins.' },
    { store: karwan, category: 'Fresh Vegetables', name: 'Organic Baby Spinach', unit: '500 g', price: 55, discountPrice: 45, stock: 0, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1576045057995-568f588f82fb?auto=format&fit=crop&w=800&q=80', description: 'Tender washed spinach leaves ready for stir-fries and dal.' },
    { store: karwan, category: 'Seasonal Fruits', name: 'Sagor Banana Bunch', unit: '1 dozen', price: 130, discountPrice: 110, stock: 34, isFeatured: true, imageUrl: 'https://images.unsplash.com/photo-1571771894821-ce9b6c11b08e?auto=format&fit=crop&w=800&q=80', description: 'Naturally ripened sweet Sagor bananas from Narsingdi orchards.' },
    { store: karwan, category: 'Seasonal Fruits', name: 'Fuji Crisp Apples', unit: '1 kg', price: 320, discountPrice: 279, stock: 22, isFeatured: true, imageUrl: 'https://images.unsplash.com/photo-1560806887-1e4cd0b6cbd6?auto=format&fit=crop&w=800&q=80', description: 'Sweet, crunchy red apples carefully packed to avoid bruising.' },
    { store: karwan, category: 'Seasonal Fruits', name: 'Malta Sweet Oranges', unit: '1 kg', price: 240, discountPrice: null, stock: 18, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1547514701-42782101795e?auto=format&fit=crop&w=800&q=80', description: 'Fresh juicy oranges great for morning juice and vitamin C.' },
    { store: karwan, category: 'Meat & Fish', name: 'Fresh Broiler Chicken (Dressed)', unit: '1 kg', price: 265, discountPrice: 240, stock: 19, isFeatured: true, imageUrl: 'https://images.unsplash.com/photo-1604503468506-a8da13d82791?auto=format&fit=crop&w=800&q=80', description: 'Skinless, hygienically cleaned whole chicken cut into curry pieces.' },
    { store: karwan, category: 'Meat & Fish', name: 'Padma Fresh Rui Fish Steak', unit: '1 kg', price: 420, discountPrice: null, stock: 9, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?auto=format&fit=crop&w=800&q=80', description: 'Freshly sliced Rui river fish steaks kept chilled on ice.' },
    { store: karwan, category: 'Cooking Oil & Spices', name: 'Pure Mustard Oil (Ghani)', unit: '1 litre', price: 340, discountPrice: 295, stock: 28, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&w=800&q=80', description: 'Cold-pressed aromatic mustard oil perfect for bhorta and fish curry.' },
    { store: dhanmondi, category: 'Rice & Grains', name: 'Premium Miniket Rice', unit: '5 kg', price: 410, discountPrice: 375, stock: 40, isFeatured: true, imageUrl: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=800&q=80', description: 'Slender, aged white Miniket grains that cook fluffy every time.' },
    { store: dhanmondi, category: 'Rice & Grains', name: 'Chinigura Aromatic Rice', unit: '1 kg', price: 165, discountPrice: 145, stock: 30, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1536304993881-ff6e9eefa2a6?auto=format&fit=crop&w=800&q=80', description: 'Fragrant Dinajpur Chinigura rice ideal for polao, biryani, and payesh.' },
    { store: dhanmondi, category: 'Rice & Grains', name: 'Red Masoor Dal (Deshi)', unit: '1 kg', price: 140, discountPrice: null, stock: 50, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1585996662273-6f0f0f8f4782?auto=format&fit=crop&w=800&q=80', description: 'Unpolished small red lentils packed with plant protein.' },
    { store: dhanmondi, category: 'Dairy & Eggs', name: 'Farm Brown Eggs', unit: '12 pcs', price: 165, discountPrice: 150, stock: 36, isFeatured: true, imageUrl: 'https://images.unsplash.com/photo-1582722872445-44dc5f7e3c8f?auto=format&fit=crop&w=800&q=80', description: 'Fresh daily-collected brown eggs from certified local poultry farms.' },
    { store: dhanmondi, category: 'Dairy & Eggs', name: 'Pasteurized Full Cream Milk', unit: '1 litre', price: 98, discountPrice: null, stock: 24, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=800&q=80', description: 'Chilled, rich whole milk sourced from Sirajganj dairy cooperatives.' },
    { store: dhanmondi, category: 'Dairy & Eggs', name: 'Greek Plain Yogurt', unit: '500 g', price: 220, discountPrice: 190, stock: 7, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1488477181946-6428a0291777?auto=format&fit=crop&w=800&q=80', description: 'Thick, unsweetened probiotic yogurt for bowls and smoothies.' },
    { store: dhanmondi, category: 'Cooking Oil & Spices', name: 'Kashmiri Red Chili Powder', unit: '200 g', price: 160, discountPrice: 135, stock: 32, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=800&q=80', description: 'Vibrant color with mild warmth, ground fresh without artificial dyes.' },
    { store: dhanmondi, category: 'Snacks & Beverages', name: 'Sylhet Premium Black Tea', unit: '400 g', price: 245, discountPrice: 210, stock: 42, isFeatured: true, imageUrl: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574?auto=format&fit=crop&w=800&q=80', description: 'Strong, malty BOP tea leaves harvested from Sreemangal tea gardens.' },
    { store: dhanmondi, category: 'Snacks & Beverages', name: 'Sundarbans Raw Wild Honey', unit: '500 g', price: 650, discountPrice: 560, stock: 14, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1587049352846-4a222e784d38?auto=format&fit=crop&w=800&q=80', description: 'Unfiltered natural blossom honey rich in antioxidants.' },
    { store: dhanmondi, category: 'Bakery & Breakfast', name: 'Whole Wheat Multigrain Bread', unit: '450 g', price: 95, discountPrice: null, stock: 16, isFeatured: false, imageUrl: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80', description: 'Soft, freshly baked multigrain loaf with oats and flaxseed.' },
  ];

  let inserted = 0;
  for (const p of productSeeds) {
    const exists = await products.findOne({ name: p.name, storeId: p.store.id });
    if (!exists) {
      await products.insertOne({
        storeId: p.store.id,
        storeName: p.store.name,
        category: p.category,
        name: p.name,
        description: p.description,
        imageUrl: p.imageUrl,
        unit: p.unit,
        price: p.price,
        discountPrice: p.discountPrice,
        discountPercent: calcDiscountPercent(p.price, p.discountPrice),
        stock: p.stock,
        isFeatured: p.isFeatured,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      inserted++;
    }
  }

  console.log(`Seed complete. Added ${inserted} new products.`);
  await closeDB();
}

runSeed().catch(async (err) => {
  console.error('Seed failed:', err);
  await closeDB();
  process.exit(1);
});
