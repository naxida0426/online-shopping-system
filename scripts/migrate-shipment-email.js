require("../config/environment");

async function backfillLegacyShipmentLogistics(connection) {
  // 幂等补齐升级物流字段前已发货或已完成的旧订单，绝不覆盖已有物流信息，也不修改未发货/已取消订单
  const [result] = await connection.execute(`UPDATE orders
    SET
      shipping_carrier = COALESCE(NULLIF(TRIM(shipping_carrier), ''), 'VIBE 实验室专送'),
      tracking_no = COALESCE(NULLIF(TRIM(tracking_no), ''), CONCAT('VL', DATE_FORMAT(COALESCE(shipped_at, paid_at, created_at), '%Y%m%d'), LPAD(id, 6, '0'))),
      shipped_at = COALESCE(shipped_at, paid_at, created_at),
      completed_at = CASE
        WHEN order_status = 'completed' THEN COALESCE(completed_at, GREATEST(COALESCE(updated_at, created_at), COALESCE(shipped_at, paid_at, created_at)))
        ELSE completed_at
      END,
      updated_at = updated_at
    WHERE order_status IN ('shipped', 'completed')
      AND (
        shipping_carrier IS NULL OR TRIM(shipping_carrier) = ''
        OR tracking_no IS NULL OR TRIM(tracking_no) = ''
        OR shipped_at IS NULL
        OR (order_status = 'completed' AND completed_at IS NULL)
      )`);
  return result.affectedRows || 0;
}

async function migrateShipmentEmail(connection) {
  const [columns] = await connection.execute(
    "SELECT COLUMN_NAME AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'orders' AND column_name IN ('shipped_at', 'completed_at', 'shipping_carrier', 'tracking_no')"
  );
  const existing = new Set(columns.map(row => row.name));
  if (!existing.has("shipped_at")) {
    await connection.query("ALTER TABLE orders ADD COLUMN shipped_at DATETIME NULL AFTER paid_at");
  }
  if (!existing.has("completed_at")) {
    await connection.query("ALTER TABLE orders ADD COLUMN completed_at DATETIME NULL AFTER shipped_at");
  }
  if (!existing.has("shipping_carrier")) {
    await connection.query("ALTER TABLE orders ADD COLUMN shipping_carrier VARCHAR(60) NULL AFTER completed_at");
  }
  if (!existing.has("tracking_no")) {
    await connection.query("ALTER TABLE orders ADD COLUMN tracking_no VARCHAR(64) NULL AFTER shipping_carrier");
  }
  await connection.query(`CREATE TABLE IF NOT EXISTS order_shipment_emails (
    order_id INT UNSIGNED NOT NULL,
    status ENUM('pending','sending','sent','failed','skipped') NOT NULL DEFAULT 'pending',
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    last_error VARCHAR(40) NULL,
    sent_at DATETIME NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (order_id),
    CONSTRAINT fk_shipment_email_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
  await backfillLegacyShipmentLogistics(connection);
}

if (require.main === module) {
  const mysql = require("mysql2/promise");
  const { readDatabaseConfig } = require("../config/database-config");
  mysql
    .createConnection(readDatabaseConfig(process.env, { initialize: true }))
    .then(async connection => {
      try {
        await migrateShipmentEmail(connection);
        console.log("发货确认邮件表及物流追踪字段升级完成。");
      } finally {
        await connection.end();
      }
    })
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}

module.exports = { migrateShipmentEmail, backfillLegacyShipmentLogistics };
