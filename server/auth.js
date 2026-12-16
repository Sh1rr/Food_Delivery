import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import jwt from "jsonwebtoken";

const derive = promisify(scrypt);
const sessionName = "delivery_session";
const ttl = 30 * 60;
const configuredKey = process.env.AUTH_SECRET;
if (configuredKey && configuredKey.length < 32) throw new Error("AUTH_SECRET должен содержать не менее 32 символов");
const secret = configuredKey || randomBytes(32);

const cookieOptions = {
  httpOnly: true,
  secure: process.env.AUTH_SECURE_COOKIE === "true",
  sameSite: "strict",
  path: "/api",
};

export async function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = await derive(password, salt, 64);
  return `${salt}:${hash.toString("hex")}`;
}

export async function checkPassword(password, saved) {
  const [salt] = saved.split(":");
  const candidate = Buffer.from(await hashPassword(password, salt));
  const expected = Buffer.from(saved);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function startSession(response, user) {
  const token = jwt.sign({ username: user.username }, secret,
    { algorithm: "HS256", subject: String(user.id), expiresIn: ttl });
  response.cookie(sessionName, token, { ...cookieOptions, maxAge: ttl * 1000 });
}

export function endSession(response) {
  response.clearCookie(sessionName, cookieOptions);
}

export function requireSession(request, response, next) {
  const cookie = (request.headers.cookie ?? "").split(/;\s*/).find((part) => part.startsWith(sessionName + "="));
  const token = request.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ??
    cookie?.slice(sessionName.length + 1);
  try {
    const claims = jwt.verify(token, secret, { algorithms: ["HS256"] });
    const id = Number(claims.sub);
    if (!Number.isInteger(id) || id < 1 || typeof claims.username !== "string") {
      return response.status(401).json({ message: "Войдите в аккаунт." });
    }
    request.user = { id, username: claims.username };
    return next();
  } catch {
    return response.status(401).json({ message: "Войдите в аккаунт." });
  }
}
