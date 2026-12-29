# GreenBasket Server

Backend REST API for **GreenBasket — Smart Grocery Marketplace & Delivery System**, built with Express.js and MongoDB.

## Key Features
- Role-based authentication and JWT verification (`admin`, `store_manager`, `customer`)
- Store-scoped product and order management for Store Managers
- Advanced product search, multi-filter, sort, and server-side pagination
- Multi-store cart splitting on checkout (Cash on Delivery + Stripe Checkout with webhook verification)
- MongoDB aggregation pipelines powering Admin, Store Manager, and Customer dashboards
- Google Gemini AI Grocery Assistant endpoint grounded in the live product catalog
- Server-side ImgBB image upload proxy so API keys never leak to the client

## Tech Stack & Packages
- `express`, `cors`, `dotenv`, `mongodb`
- `jsonwebtoken`, `bcryptjs`
- `@google/genai` (Gemini API)
- `stripe` (Online checkout & webhooks)
- `multer` (Image upload handling)

## Environment Variables
Copy `.env.example` to `.env` and fill in your values:
- `PORT`
- `MONGODB_URI`
- `DB_NAME`
- `JWT_SECRET`
- `BETTER_AUTH_URL`
- `CLIENT_URL`
- `GEMINI_API_KEY`
- `GEMINI_MODEL`
- `IMGBB_API_KEY`
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `DELIVERY_CHARGE_BDT`
- `FREE_DELIVERY_THRESHOLD_BDT`
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD`

## Local Setup
```bash
npm install
cp .env.example .env
npm run seed
npm run dev
```

## Live API & Repo Links
- Live Server URL: *(update after Render deployment)*
- Client Repository: *(update with GitHub link)*
- Server Repository: *(update with GitHub link)*
