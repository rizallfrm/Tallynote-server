"use strict";

module.exports = {
  async up(q, S) {
    const tables = await q.showAllTables();
    const has = (n) => tables.includes(n);
    const ts = { type: S.DATE, allowNull: false, defaultValue: S.fn("NOW") };
    const id = { type: S.BIGINT, primaryKey: true, autoIncrement: true };
    const user = (o = {}) => ({
      type: S.BIGINT, allowNull: false,
      references: { model: "users", key: "id" }, onUpdate: "CASCADE", onDelete: "CASCADE", ...o,
    });
        const u = await q.describeTable("users");
    if (!u.token_version)
      await q.addColumn("users", "token_version", { type: S.INTEGER, allowNull: false, defaultValue: 0 });

    const st = await q.describeTable("user_settings");
    const col = async (name, def) => { if (!st[name]) await q.addColumn("user_settings", name, def); };
    await col("quiet_enabled", { type: S.BOOLEAN, allowNull: false, defaultValue: false });
    await col("quiet_start", { type: S.TIME, allowNull: false, defaultValue: "22:00" });
    await col("quiet_end", { type: S.TIME, allowNull: false, defaultValue: "06:00" });
    await col("briefing_enabled", { type: S.BOOLEAN, allowNull: false, defaultValue: false });
    await col("briefing_time", { type: S.TIME, allowNull: false, defaultValue: "07:00" });

    // --- proyek ---
    if (!has("projects")) {
      await q.createTable("projects", {
        id, user_id: user(),
        name: { type: S.STRING(120), allowNull: false },
        description: { type: S.TEXT },
        status: { type: S.STRING(10), allowNull: false, defaultValue: "active" }, // active | paused | done
        created_at: ts, updated_at: ts,
      });
      await q.addIndex("projects", ["user_id"]);
    }

    const act = await q.describeTable("activities");
    if (!act.project_id) {
      await q.addColumn("activities", "project_id", {
        type: S.BIGINT, allowNull: true,
        references: { model: "projects", key: "id" }, onUpdate: "CASCADE", onDelete: "SET NULL",
      });
      await q.addIndex("activities", ["project_id"]);
    }

    // --- catatan (ide, pikiran, kutipan, mimpi, keputusan, surat, bucket) ---
    if (!has("notes")) {
      await q.createTable("notes", {
        id, user_id: user(),
        project_id: { type: S.BIGINT, allowNull: true, references: { model: "projects", key: "id" }, onUpdate: "CASCADE", onDelete: "SET NULL" },
        kind: { type: S.STRING(12), allowNull: false },
        title: { type: S.STRING(200) },
        body: { type: S.TEXT, allowNull: false, defaultValue: "" },
        meta: { type: S.JSONB, allowNull: false, defaultValue: S.literal("'{}'::jsonb") },
        note_date: { type: S.DATEONLY, allowNull: false, defaultValue: S.literal("CURRENT_DATE") },
        remind_at: { type: S.DATE, allowNull: true },
        status: { type: S.STRING(12), allowNull: false, defaultValue: "open" },
        is_pinned: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
        created_at: ts, updated_at: ts,
      });
      await q.addIndex("notes", ["user_id", "kind"]);
      await q.addIndex("notes", ["note_date"]);
      await q.addIndex("notes", ["status", "remind_at"]);
    }

    if (!has("mood_checkins")) {
      await q.createTable("mood_checkins", {
        id, user_id: user(),
        day: { type: S.DATEONLY, allowNull: false },
        mood: { type: S.SMALLINT, allowNull: false },
        created_at: ts, updated_at: ts,
      });
      await q.addConstraint("mood_checkins", { fields: ["user_id", "day"], type: "unique", name: "mood_user_day_uq" });
    }

    if (!has("app_notifications")) {
      await q.createTable("app_notifications", {
        id, user_id: user(),
        type: { type: S.STRING(12), allowNull: false, defaultValue: "info" },
        title: { type: S.STRING(200), allowNull: false },
        body: { type: S.TEXT },
        link: { type: S.STRING(300) },
        event_key: { type: S.STRING(120) },
        read_at: { type: S.DATE },
        created_at: ts,
      });
      await q.addConstraint("app_notifications", { fields: ["user_id", "event_key"], type: "unique", name: "app_notifications_user_key_uq" });
      await q.addIndex("app_notifications", ["user_id", "read_at"]);
    }

    if (!has("security_otps")) {
      await q.createTable("security_otps", {
        id, user_id: user(),
        purpose: { type: S.STRING(20), allowNull: false }, // password_reset | email_change
        target: { type: S.STRING(150) },
        code_hash: { type: S.STRING(100), allowNull: false },
        expires_at: { type: S.DATE, allowNull: false },
        attempts: { type: S.INTEGER, allowNull: false, defaultValue: 0 },
        created_at: ts,
      });
      await q.addIndex("security_otps", ["user_id", "purpose"]);
    }
  },

  async down(q) {
    for (const t of ["security_otps", "app_notifications", "mood_checkins", "notes"]) await q.dropTable(t);
    const act = await q.describeTable("activities");
    if (act.project_id) await q.removeColumn("activities", "project_id");
    await q.dropTable("projects");
    for (const c of ["briefing_time", "briefing_enabled", "quiet_end", "quiet_start", "quiet_enabled"])
      await q.removeColumn("user_settings", c);
    await q.removeColumn("users", "token_version");
  },
};