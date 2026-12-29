import { GoogleGenAI } from '@google/genai';
import { collections } from '../config/db.js';
import { env } from '../config/env.js';
import { createHttpError, effectivePrice, sanitizeProduct } from '../utils/helpers.js';

export async function askGroceryAssistant({ message, history = [] }) {
  if (!env.geminiApiKey || env.geminiApiKey.includes('your_google_ai_studio')) {
    throw createHttpError(
      503,
      'The AI Grocery Assistant is not configured yet. Please add GEMINI_API_KEY on the server.'
    );
  }

  const { products } = collections();
  const allDocs = await products
    .find({ isActive: { $ne: false } })
    .sort({ isFeatured: -1, discountPercent: -1 })
    .limit(60)
    .toArray();

  const catalog = allDocs.map(sanitizeProduct);
  const queryWords = String(message || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);

  // Score products relevant to the prompt for quick card suggestions
  const scored = catalog
    .map((p) => {
      const hay = `${p.name} ${p.category} ${p.description} ${p.storeName}`.toLowerCase();
      let score = 0;
      for (const w of queryWords) {
        if (hay.includes(w)) score += 2;
      }
      if (p.stock > 0) score += 0.5;
      if (p.discountPercent > 0) score += 0.3;
      return { product: p, score };
    })
    .sort((a, b) => b.score - a.score);

  const matchedProducts = scored
    .filter((s) => s.score >= 2)
    .slice(0, 4)
    .map((s) => s.product);

  const catalogLines = catalog
    .map((p) => {
      const eff = effectivePrice(p);
      const discText = p.discountPercent > 0 ? ` (was ৳${p.price}, ${p.discountPercent}% off)` : '';
      return `- [${p._id}] ${p.name} | Category: ${p.category} | Store: ${p.storeName} | Unit: ${p.unit} | Price: ৳${eff}${discText} | Stock: ${p.stock} (${p.availability})`;
    })
    .join('\n');

  const systemInstruction = `You are GreenBasket's friendly AI Grocery Shopping Assistant for a smart grocery marketplace in Bangladesh (currency: BDT ৳).

Your responsibilities:
1. Answer grocery questions clearly and concisely.
2. Suggest products directly from the LIVE CATALOG below (mention price in ৳, unit, store name, and stock availability).
3. Recommend practical alternatives when an item is out of stock or low stock.
4. Help plan weekly shopping lists and meal-based grocery lists with realistic quantities and estimated BDT budgets.
5. Explain grocery units and quantities (kg, g, litre, pcs, dozen, pack) clearly.
6. Never invent fake products that are not in the catalog; if something isn't listed, say so politely and suggest the closest available option.
7. Keep responses scannable with short bullet points and friendly, natural language. Avoid overly robotic phrasing.

LIVE GREENBASKET PRODUCT CATALOG:
${catalogLines || 'No products currently available in the catalog.'}`;

  const trimmedHistory = Array.isArray(history)
    ? history
        .slice(-6)
        .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
        .map((h) => ({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: h.text.slice(0, 1000) }],
        }))
    : [];

  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });

  try {
    const response = await ai.models.generateContent({
      model: env.geminiModel,
      contents: [
        ...trimmedHistory,
        { role: 'user', parts: [{ text: String(message).slice(0, 1500) }] },
      ],
      config: {
        systemInstruction,
        temperature: 0.6,
        maxOutputTokens: 700,
      },
    });

    const reply =
      response?.text?.trim() ||
      "I couldn't generate a response right now. Please try rephrasing your grocery question.";

    // Also include any products explicitly referenced by name in the AI reply
    const replyLower = reply.toLowerCase();
    const mentionedInReply = catalog.filter(
      (p) => p.stock > 0 && p.name.length > 3 && replyLower.includes(p.name.toLowerCase())
    );

    const suggestedMap = new Map();
    for (const p of [...mentionedInReply, ...matchedProducts]) {
      if (!suggestedMap.has(p._id)) suggestedMap.set(p._id, p);
      if (suggestedMap.size >= 4) break;
    }

    return {
      reply,
      suggestedProducts: Array.from(suggestedMap.values()).map((p) => ({
        _id: p._id,
        name: p.name,
        category: p.category,
        storeName: p.storeName,
        imageUrl: p.imageUrl,
        unit: p.unit,
        price: p.price,
        discountPrice: p.discountPrice,
        discountPercent: p.discountPercent,
        stock: p.stock,
        availability: p.availability,
      })),
    };
  } catch (err) {
    const msg = String(err?.message || '');
    if (msg.includes('429') || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('rate')) {
      throw createHttpError(429, 'The AI assistant is busy right now (rate limit reached). Please try again shortly.');
    }
    throw createHttpError(502, 'Could not reach the AI grocery assistant. Please try again in a moment.');
  }
}
