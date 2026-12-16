import { transaction } from "./db.js";

export class ApiError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

export const maxQuantity = 20;
const shippingKopecks = 14900;
const freeDeliveryKopecks = 180000;

const cartQuery = `SELECT cart_items.dish_id AS id, dishes.name, dishes.image, dishes.price_kopecks,
    dishes.available, cart_items.quantity
  FROM cart_items JOIN dishes ON dishes.id = cart_items.dish_id
  WHERE cart_items.user_id = $1 ORDER BY cart_items.dish_id`;

export async function getCart(client, userId) {
  const { rows } = await client.query(cartQuery, [userId]);
  return rows;
}

export const cartDto = (lines) => ({
  items: lines.map((line) => ({
    id: line.id, name: line.name, image: line.image,
    price: line.price_kopecks / 100, quantity: line.quantity, available: line.available,
  })),
  subtotal: lines.reduce((sum, line) => sum + line.price_kopecks * line.quantity, 0) / 100,
});

function withCartLock(userId, work) {
  return transaction(async (client) => {
    const user = await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    if (user.rowCount !== 1) throw new ApiError(401, "Войдите в аккаунт.");
    return work(client);
  });
}

export function modifyCart(userId, id, operation, quantity = 1) {
  return withCartLock(userId, async (client) => {
    if (operation === "remove") {
      const removed = await client.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2", [userId, id]);
      if (!removed.rowCount) throw new ApiError(404, "Позиция не найдена.");
      return cartDto(await getCart(client, userId));
    }
    const { rows: [dish] } = await client.query("SELECT available FROM dishes WHERE id = $1", [id]);
    if (!dish) throw new ApiError(404, "Блюдо не найдено.");
    if (!dish.available) throw new ApiError(409, "Блюдо временно недоступно.");
    const { rows: [previous] } = await client.query(
      "SELECT quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2", [userId, id],
    );
    if (operation === "set" && !previous) throw new ApiError(404, "Позиция не найдена.");
    const next = operation === "add" ? (previous?.quantity ?? 0) + quantity : quantity;
    if (next > maxQuantity) throw new ApiError(409, `До ${maxQuantity} порций одного блюда.`);
    await client.query(
      `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
      [userId, id, next],
    );
    return cartDto(await getCart(client, userId));
  });
}

function formatOrder(order, lines) {
  return {
    id: order.id,
    date: order.created_at,
    method: order.method,
    lines: lines.map((line) => ({
      id: line.id,
      name: line.name,
      quantity: line.quantity,
      price: line.price_kopecks / 100,
    })),
    subtotal: order.subtotal_kopecks / 100,
    shipping: order.shipping_kopecks / 100,
  };
}

export async function listOrders(client, userId, orderId) {
  const { rows } = await client.query(
    `SELECT orders.id, orders.created_at, orders.method, orders.subtotal_kopecks, orders.shipping_kopecks,
       jsonb_agg(jsonb_build_object(
           'id', order_items.dish_id, 'name', order_items.dish_name,
           'quantity', order_items.quantity, 'price_kopecks', order_items.unit_price_kopecks
       ) ORDER BY order_items.dish_id) AS lines
     FROM orders JOIN order_items ON order_items.order_id = orders.id
     WHERE orders.user_id = $1 AND ($2::integer IS NULL OR orders.id = $2)
     GROUP BY orders.id ORDER BY orders.id DESC`,
    [userId, orderId ?? null],
  );
  return rows.map((row) => formatOrder(row, row.lines));
}

export function createOrder(userId, form) {
  return withCartLock(userId, async (client) => {
    const lines = await getCart(client, userId);
    if (!lines.length) throw new ApiError(409, "Корзина пуста.");
    if (lines.some((line) => !line.available)) throw new ApiError(409, "Удалите недоступные блюда из корзины.");
    const subtotal = lines.reduce((sum, line) => sum + line.price_kopecks * line.quantity, 0);
    const shipping = form.method === "delivery" && subtotal < freeDeliveryKopecks ? shippingKopecks : 0;
    const { rows: [order] } = await client.query(
      `INSERT INTO orders (user_id, method, contact_name, phone, delivery_address, subtotal_kopecks, shipping_kopecks)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, method, created_at, subtotal_kopecks, shipping_kopecks`,
      [userId, form.method, form.contact, form.phone, form.address, subtotal, shipping],
    );
    for (const line of lines) {
      await client.query(
        `INSERT INTO order_items (order_id, dish_id, dish_name, quantity, unit_price_kopecks)
         VALUES ($1, $2, $3, $4, $5)`,
        [order.id, line.id, line.name, line.quantity, line.price_kopecks],
      );
    }
    await client.query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
    return formatOrder(order, lines);
  });
}

export function repeatOrder(userId, id) {
  return withCartLock(userId, async (client) => {
    const [order] = await listOrders(client, userId, id);
    if (!order) throw new ApiError(404, "Заказ не найден.");
    const { rows: [result] } = await client.query(
      `WITH candidates AS (
         SELECT items.dish_id, LEAST(items.quantity, $3 - COALESCE(cart.quantity, 0)) AS quantity
         FROM order_items AS items JOIN dishes ON dishes.id = items.dish_id
         LEFT JOIN cart_items AS cart ON cart.user_id = $1 AND cart.dish_id = items.dish_id
         WHERE items.order_id = $2 AND dishes.available
       ), updated AS (
         INSERT INTO cart_items (user_id, dish_id, quantity)
         SELECT $1, dish_id, quantity FROM candidates WHERE quantity > 0
         ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity
         RETURNING dish_id
       )
       SELECT COALESCE(SUM(candidates.quantity), 0)::integer AS added
       FROM candidates JOIN updated USING (dish_id)`,
      [userId, id, maxQuantity],
    );
    if (!result.added) throw new ApiError(409, "Проверьте наличие блюд и количество порций в корзине.");
    return { ...cartDto(await getCart(client, userId)), added: result.added };
  });
}
