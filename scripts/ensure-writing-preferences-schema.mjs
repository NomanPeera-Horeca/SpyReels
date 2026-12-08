import mysql from "mysql2/promise";

// "How SpyReels writes" v3: a new table only. Never blocks start-up.
const databaseUrl = process.env.DATABASE_URL?.trim();

if (databaseUrl) {
  let connection;
  try {
    connection = await mysql.createConnection(databaseUrl);
    await connection.query(`
      CREATE TABLE IF NOT EXISTS writing_preferences (
        userId INT NOT NULL PRIMARY KEY,
        voice VARCHAR(24) NULL,
        style VARCHAR(24) NULL,
        pillarsJson JSON NULL,
        examplesKey VARCHAR(200) NULL,
        examplesJson JSON NULL,
        createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    console.info("[writingPreferences.db] schema_ready");
  } catch (err) {
    console.warn("[writingPreferences.db] schema_check_failed", err instanceof Error ? err.message : String(err));
  } finally {
    await connection?.end().catch(() => {});
  }
} else {
  console.info("[writingPreferences.db] preflight_skipped_no_database_url");
}
