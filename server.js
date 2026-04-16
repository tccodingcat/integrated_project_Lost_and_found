import dotenv from "dotenv";
import mongoose from "mongoose";

import connectDB from "./config/db.js";
import { createApp } from "./app.js";

dotenv.config();

await connectDB();

const app = await createApp();
const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));

const shutdown = async (signal) => {
  console.log(`${signal} received, closing server...`);

  await new Promise((resolve) => {
    server.close(resolve);
  });

  if (typeof app.locals.shutdown === "function") {
    await app.locals.shutdown();
  }

  await mongoose.connection.close();
  console.log("MongoDB connection closed");
  process.exit(0);
};

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
