import app from './src/app.js';
import { closeDB, connectDB } from './src/config/db.js';
import { env, validateStartupEnv } from './src/config/env.js';

async function start() {
  validateStartupEnv();
  await connectDB();

  const server = app.listen(env.port, () => {
    console.log(`GreenBasket server listening on port ${env.port}`);
  });

  const shutdown = async () => {
    console.log('Shutting down GreenBasket server...');
    server.close(async () => {
      await closeDB();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start server:', err.message);
  process.exit(1);
});
