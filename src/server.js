import { createApp } from './app.js';

const { server, close, config } = createApp();

server.listen(config.port, () => {
  console.log(`Word Football is running on http://localhost:${config.port}`);
});

const shutdown = async () => {
  await close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
