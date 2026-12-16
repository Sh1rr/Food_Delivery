import { readFile } from "node:fs/promises";
import pg from "pg";

export const pool = new pg.Pool({ connectionTimeoutMillis: 4000 });
pool.on("error", (error) => console.error("Свободное соединение PostgreSQL закрыто:", error.code ?? error.message));

export async function transaction(work) {
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    const result = await work(connection);
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
}

export async function prepareDatabase() {
  const schema = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
  const catalog = JSON.parse(await readFile(new URL("../assets/menu.json", import.meta.url), "utf8"));
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(193184)");
    await client.query(schema);
    for (const dish of catalog) {
      await client.query(
        `INSERT INTO dishes (id, name, category, portion, description, ingredients, image, alt, price_kopecks)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (id) DO NOTHING`,
        [dish.id, dish.name, dish.category, dish.portion, dish.description, dish.ingredients,
          dish.image, dish.alt, Math.round(dish.price * 100)],
      );
    }
  });
}
