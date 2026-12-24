import { createApp } from "./app.js";
import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";

async function bootstrap() {
  await connectDB();
  const app = createApp();

  app.listen(env.PORT, () => {
    console.log(`PixelMart server listening on http://localhost:${env.PORT}`);
  });
}

bootstrap().catch((error) => {
  console.error("Failed to start PixelMart server:", error);
  process.exit(1);
});
