# GreenBasket Server

Backend REST API for **GreenBasket — Smart Grocery Marketplace & Delivery System**, built with Express.js and MongoDB.

## Purpose
Provides a secure, centralized API connecting Bangladeshi grocery shoppers, local store managers, and platform administrators — handling catalog search, multi-store checkout, online payments, dashboard analytics, and an AI-powered grocery shopping assistant.

## Key Features
- Role-based authentication and JWT verification (`admin`, `store_manager`, `customer`)
- Store-scoped product and order management for Store Managers
- Advanced product search, multi-filter, sort, and server-side pagination
- Multi-store cart splitting on checkout (**Cash on Delivery + Stripe Checkout** with webhook verification, plus SSLCommerz routes ready as an option)
- Server-side SSLCommerz validation API (`success`, `fail`, `cancel`, `ipn`) and automatic cleanup if gateway session creation fails
- MongoDB aggregation pipelines powering Admin, Store Manager, and Customer dashboards
- Google Gemini AI Grocery Assistant (`gemini-3.5-flash-lite`) grounded in the live product catalog
- Server-side ImgBB image upload proxy so API keys never leak to the client

## Tech Stack & npm Packages
- `express`, `cors`, `dotenv`, `mongodb`
- `jsonwebtoken`, `bcryptjs`
- `@google/genai` (Gemini API)
- `stripe` (Optional alternate gateway)
- `multer` (Image upload handling)

## Environment Variables
Copy `.env.example` to `.env` and fill in your values:
- `PORT`, `SERVER_URL`
- `MONGODB_URI`, `DB_NAME`
- `JWT_SECRET`
- `BETTER_AUTH_URL`, `CLIENT_URL`
- `GEMINI_API_KEY`, `GEMINI_MODEL`
- `IMGBB_API_KEY`
- `SSLC_STORE_ID`, `SSLC_STORE_PASSWD`, `SSLC_IS_LIVE`
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` *(optional)*
- `DELIVERY_CHARGE_BDT`, `FREE_DELIVERY_THRESHOLD_BDT`
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`

## Local Setup
```bash
npm install
cp .env.example .env
npm run seed
npm run dev
```

## Live API & Repo Links
- Live Server URL: https://greenbasket-server-ykji.onrender.com
- Live Client Site: https://greenbasket-client-theta.vercel.app
- Client Repository: https://github.com/anik1696/greenbasket-client
- Server Repository: https://github.com/anik1696/greenbasket-server
