require("../config/environment");
const mysql = require("mysql2/promise");
const { readDatabaseConfig } = require("../config/database-config");
const { migrateBonus } = require("./migrate-bonus");
const { migratePromotions } = require("./migrate-promotions");
const { migrateShipmentEmail } = require("./migrate-shipment-email");

async function migrateAll() {
  const connection = await mysql.createConnection(readDatabaseConfig(process.env, { initialize: true }));
  try {
    await migrateBonus(connection);
    await migratePromotions(connection);
    await migrateShipmentEmail(connection);
    console.log("全部数据库表结构与索引增量升级完成。");
  } finally {
    await connection.end();
  }
}

if (require.main === module) {
  migrateAll().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { migrateAll };
