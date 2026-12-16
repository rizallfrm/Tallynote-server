import { DataTypes as D } from "sequelize";
import { sequelize } from "../config/database.js";

const pk = () => ({ type: D.BIGINT, primaryKey: true, autoIncrement: true });
const uid = () => ({ type: D.BIGINT, allowNull: false });

export const Project = sequelize.define("Project", {
  id: pk(), user_id: uid(),
  name: { type: D.STRING(120), allowNull: false }, description: D.TEXT,
  status: { type: D.STRING(10), defaultValue: "active" },
}, { tableName: "projects" });

export const Note = sequelize.define("Note", {
  id: pk(), user_id: uid(), project_id: { type: D.BIGINT, allowNull: true },
  kind: { type: D.STRING(12), allowNull: false },
  title: D.STRING(200),
  body: { type: D.TEXT, allowNull: false, defaultValue: "" },
  meta: { type: D.JSONB, allowNull: false, defaultValue: {} },
  note_date: { type: D.DATEONLY, allowNull: false },
  remind_at: D.DATE,
  status: { type: D.STRING(12), defaultValue: "open" },
  is_pinned: { type: D.BOOLEAN, defaultValue: false },
}, { tableName: "notes" });

export const MoodCheckin = sequelize.define("MoodCheckin", {
  id: pk(), user_id: uid(), day: { type: D.DATEONLY, allowNull: false }, mood: { type: D.SMALLINT, allowNull: false },
}, { tableName: "mood_checkins" });

export const AppNotification = sequelize.define("AppNotification", {
  id: pk(), user_id: uid(),
  type: { type: D.STRING(12), defaultValue: "info" },
  title: { type: D.STRING(200), allowNull: false }, body: D.TEXT, link: D.STRING(300),
  event_key: D.STRING(120), read_at: D.DATE,
}, { tableName: "app_notifications", updatedAt: false });

export const SecurityOtp = sequelize.define("SecurityOtp", {
  id: pk(), user_id: uid(), purpose: { type: D.STRING(20), allowNull: false }, target: D.STRING(150),
  code_hash: { type: D.STRING(100), allowNull: false }, expires_at: { type: D.DATE, allowNull: false },
  attempts: { type: D.INTEGER, defaultValue: 0 },
}, { tableName: "security_otps", updatedAt: false });