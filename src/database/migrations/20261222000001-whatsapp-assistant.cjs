"use strict";

module.exports = {
  async up(q, S) {
    const tables = await q.showAllTables();
    const now = { type: S.DATE, allowNull: false, defaultValue: S.fn("NOW") };

    // satu baris per user: sesi aktif, daftar terakhir yang ditampilkan, dan catatan terakhir
    if (!tables.includes("wa_sessions")) {
      await q.createTable("wa_sessions", {
        id: { type: S.BIGINT, primaryKey: true, autoIncrement: true },
        user_id: {
          type: S.BIGINT, allowNull: false, unique: true,
          references: { model: "users", key: "id" }, onUpdate: "CASCADE", onDelete: "CASCADE",
        },
        active_until: { type: S.DATE, allowNull: true },
        last_created_ids: { type: S.JSONB, allowNull: false, defaultValue: S.literal("'[]'::jsonb") },
        last_list_ids: { type: S.JSONB, allowNull: false, defaultValue: S.literal("'[]'::jsonb") },
        created_at: now, updated_at: now,
      });
    }

    // sidik pesan masuk, supaya webhook yang terkirim ulang tidak mencatat dua kali
    if (!tables.includes("wa_inbound")) {
      await q.createTable("wa_inbound", {
        message_key: { type: S.STRING(64), primaryKey: true },
        created_at: now,
      });
      await q.addIndex("wa_inbound", ["created_at"]);
    }
  },

  async down(q) {
    await q.dropTable("wa_inbound");
    await q.dropTable("wa_sessions");
  },
};