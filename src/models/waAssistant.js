import { DataTypes as D } from "sequelize";
import { sequelize } from "../config/database.js";

export const WaSession = sequelize.define("WaSession", {
  id: { type: D.BIGINT, primaryKey: true, autoIncrement: true },
  user_id: { type: D.BIGINT, allowNull: false, unique: true },
  active_until: D.DATE,
  last_created_ids: { type: D.JSONB, allowNull: false, defaultValue: [] },
  last_list_ids: { type: D.JSONB, allowNull: false, defaultValue: [] },
}, { tableName: "wa_sessions" });

export const WaInbound = sequelize.define("WaInbound", {
  message_key: { type: D.STRING(64), primaryKey: true },
}, { tableName: "wa_inbound", updatedAt: false });