import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "../src/app.js";
import { connectDB } from "../src/config/db.js";

const app = createApp();
let dbReadyPromise: Promise<unknown> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!dbReadyPromise) {
    dbReadyPromise = connectDB().catch((err) => {
      dbReadyPromise = null;
      throw err;
    });
  }
  await dbReadyPromise;
  return app(req as never, res as never);
}
