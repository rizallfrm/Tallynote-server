import "dotenv/config";
import app from "./app.js";
import { sequelize } from "./models/index.js";
import { startScheduler } from "./services/deadlineReminder.js";

(async () => {
  await sequelize.authenticate();
  console.log("DB terkoneksi");
  const host = process.env.HOST || "0.0.0.0";
  app.listen(process.env.PORT, host, () => {
    console.log(`Server jalan di ${host}:${process.env.PORT}`);
    startScheduler();
  });
})();
