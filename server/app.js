import express from "express";
import { pool, prepareDatabase } from "./db.js";
import { checkPassword, endSession, hashPassword, requireSession, startSession } from "./auth.js";
import { ApiError, cartDto, createOrder, getCart, listOrders, maxQuantity, modifyCart, repeatOrder } from "./orders.js";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "16kb" }));
app.use("/api", (_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
});

const demoHash = await hashPassword("invalid-account-password");

function authInput(body) {
  const username = typeof body?.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!/^[a-z0-9_]{3,32}$/.test(username) || password.length < 8 || password.length > 128) {
    throw new ApiError(422, "Логин: 3–32 латинских буквы, цифры или подчёркивания. Пароль: от 8 до 128 символов.");
  }
  return { username, password };
}

function integer(value, max, label) {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new ApiError(422, `Проверьте поле «${label}».`);
  }
  return value;
}

function readOrderForm(body) {
  const { method, contact, phone, address } = body ?? {};
  if (!["delivery", "pickup"].includes(method)) throw new ApiError(422, "Выберите способ получения.");
  const name = typeof contact === "string" ? contact.trim() : "";
  const number = typeof phone === "string" ? phone.trim() : "";
  const location = typeof address === "string" ? address.trim() : "";
  const fields = {};
  if (name.length < 2 || name.length > 80) fields.contact = "Введите имя длиной от 2 до 80 символов.";
  if (number.length > 24 ||
      !/^\+?[0-9() .\-]+$/.test(number) || !/^\d{7,15}$/.test(number.replace(/\D/g, ""))) {
    fields.phone = "Укажите телефон с 7–15 цифрами.";
  }
  if (method === "delivery" && (location.length < 8 || location.length > 180)) {
    fields.address = "Введите адрес длиной от 8 до 180 символов.";
  }
  if (Object.keys(fields).length) throw new ApiError(422, "Проверьте выделенные поля.", fields);
  return { method, contact: name, phone: number, address: method === "delivery" ? location : null };
}

const idFromPath = (request) => integer(Number(request.params.id), 2147483647, "идентификатор");
const quantityFromBody = (request) => integer(request.body?.quantity, maxQuantity, "количество");

app.get("/api/health", async (_request, response) => {
  try {
    await pool.query("SELECT 1");
    response.json({ status: "ok", database: "postgresql" });
  } catch {
    response.status(503).json({ status: "unavailable", database: "postgresql" });
  }
});

app.get("/api/menu", async (_request, response) => {
  const { rows } = await pool.query(
    `SELECT id, name, category, portion, description, ingredients, image, alt,
       price_kopecks::double precision / 100 AS price FROM dishes WHERE available ORDER BY id`,
  );
  response.json(rows);
});

app.post("/api/auth/register", async (request, response) => {
  const { username, password } = authInput(request.body);
  const { rows: [user] } = await pool.query(
    `INSERT INTO users (username, password_hash) VALUES ($1, $2)
     ON CONFLICT (username) DO NOTHING RETURNING id, username`,
    [username, await hashPassword(password)],
  );
  if (!user) throw new ApiError(409, "Этот логин уже занят.");
  startSession(response, user);
  response.status(201).json({ username: user.username });
});

app.post("/api/auth/login", async (request, response) => {
  const { username, password } = authInput(request.body);
  const { rows: [user] } = await pool.query("SELECT id, username, password_hash FROM users WHERE username = $1", [username]);
  const matches = await checkPassword(password, user?.password_hash ?? demoHash);
  if (!user || !matches) throw new ApiError(401, "Неверный логин или пароль.");
  startSession(response, user);
  response.json({ username: user.username });
});

app.get("/api/auth/session", requireSession, (request, response) => response.json({ username: request.user.username }));
app.post("/api/auth/logout", (_request, response) => {
  endSession(response);
  response.status(204).end();
});

app.get("/api/cart", requireSession, async (request, response) => {
  response.json(cartDto(await getCart(pool, request.user.id)));
});

app.post("/api/cart/items", requireSession, async (request, response) => {
  const id = integer(request.body?.id, 2147483647, "блюдо");
  response.status(201).json(await modifyCart(request.user.id, id, "add", quantityFromBody(request)));
});

app.patch("/api/cart/items/:id", requireSession, async (request, response) => {
  response.json(await modifyCart(request.user.id, idFromPath(request), "set", quantityFromBody(request)));
});

app.delete("/api/cart/items/:id", requireSession, async (request, response) => {
  await modifyCart(request.user.id, idFromPath(request), "remove");
  response.status(204).end();
});

app.post("/api/orders", requireSession, async (request, response) => {
  response.status(201).json(await createOrder(request.user.id, readOrderForm(request.body)));
});

app.get("/api/orders", requireSession, async (request, response) => {
  response.json(await listOrders(pool, request.user.id));
});

app.get("/api/orders/:id", requireSession, async (request, response) => {
  const [order] = await listOrders(pool, request.user.id, idFromPath(request));
  if (!order) throw new ApiError(404, "Заказ не найден.");
  response.json(order);
});

app.post("/api/orders/:id/repeat", requireSession, async (request, response) => {
  response.json(await repeatOrder(request.user.id, idFromPath(request)));
});

app.use((_request, response) => response.status(404).json({ message: "Маршрут не найден." }));
app.use((error, _request, response, _next) => {
  if (error instanceof ApiError) {
    response.status(error.status).json({ message: error.message, fields: error.fields });
  } else if (error.type === "entity.parse.failed" || error.type === "entity.too.large") {
    response.status(error.status).json({ message: "Некорректное тело запроса." });
  } else {
    console.error("Сбой API:", error.code ?? error.message);
    response.status(500).json({ message: "Сбой сервера. Повторите попытку." });
  }
});

try {
  await prepareDatabase();
  const address = process.env.API_HOST || "0.0.0.0";
  const port = Number(process.env.API_PORT ?? 3000);
  const server = app.listen(port, address, () => {
    console.log(`API запущен на ${address}:${port}. Схема и каталог PostgreSQL готовы.`);
  });
  const stop = () => server.close(() => void pool.end());
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
} catch (error) {
  console.error("Не удалось подготовить PostgreSQL:", error.code ?? error.message);
  await pool.end();
  process.exitCode = 1;
}
