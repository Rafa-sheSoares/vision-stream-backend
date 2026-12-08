import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { AppError } from "../../domain/errors/app-error.js";
import {
  ROLE_PERMISSIONS,
  type TokenClaims,
  type TokenDenylist,
  type User,
  type UserRepository,
  type UserRole
} from "../../domain/auth/auth-types.js";

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64url");
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, "hex");
  const derivedBuf = scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return timingSafeEqual(keyBuf, derivedBuf);
}

export class JwtService {
  constructor(
    private readonly secret = process.env.JWT_SECRET ?? "visionstream-dev-secret-change-in-prod",
    private readonly ttlSeconds = 3600
  ) {}

  sign(user: Pick<User, "id" | "name" | "email" | "role">): { token: string; claims: TokenClaims } {
    const now = Math.floor(Date.now() / 1000);
    const claims: TokenClaims = {
      sub: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      permissions: ROLE_PERMISSIONS[user.role],
      jti: randomUUID(),
      iat: now,
      exp: now + this.ttlSeconds
    };

    const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payload = base64UrlEncode(JSON.stringify(claims));
    const signature = createHmac("sha256", this.secret)
      .update(`${header}.${payload}`)
      .digest("base64url");

    return { token: `${header}.${payload}.${signature}`, claims };
  }

  verify(token: string): TokenClaims {
    const parts = token.split(".");
    if (parts.length !== 3) {
      throw new AppError(401, "INVALID_TOKEN", "Malformed JWT token.");
    }
    const [header, payload, signature] = parts;
    const expectedSig = createHmac("sha256", this.secret)
      .update(`${header}.${payload}`)
      .digest();
    const providedSig = base64UrlDecode(signature);

    if (
      expectedSig.length !== providedSig.length ||
      !timingSafeEqual(expectedSig, providedSig)
    ) {
      throw new AppError(401, "INVALID_TOKEN", "Invalid JWT signature.");
    }

    let claims: TokenClaims;
    try {
      claims = JSON.parse(base64UrlDecode(payload).toString("utf8")) as TokenClaims;
    } catch {
      throw new AppError(401, "INVALID_TOKEN", "Invalid JWT payload.");
    }

    const now = Math.floor(Date.now() / 1000);
    if (typeof claims.exp !== "number" || claims.exp <= now) {
      throw new AppError(401, "TOKEN_EXPIRED", "JWT token has expired.");
    }

    return claims;
  }
}

export class InMemoryTokenDenylist implements TokenDenylist {
  private readonly revoked = new Map<string, number>();

  async revoke(jti: string, expiresAtUnixSec: number): Promise<void> {
    this.revoked.set(jti, expiresAtUnixSec);
  }

  async isRevoked(jti: string): Promise<boolean> {
    const exp = this.revoked.get(jti);
    if (exp === undefined) return false;
    if (exp <= Math.floor(Date.now() / 1000)) {
      this.revoked.delete(jti);
      return false;
    }
    return true;
  }
}

export const DEMO_USERS = {
  adminId: "11111111-1111-4111-8111-111111111111",
  analystId: "22222222-2222-4222-8222-222222222222",
  viewerId: "33333333-3333-4333-8333-333333333333"
};

export class InMemoryUserRepository implements UserRepository {
  private readonly byId = new Map<string, User>();

  constructor(seedDemoUsers = true) {
    if (seedDemoUsers) {
      const demoPasswordHash = hashPassword("Vision@2026");
      const now = new Date().toISOString();
      const seeds: Array<{ id: string; name: string; email: string; role: UserRole }> = [
        { id: DEMO_USERS.adminId, name: "Rafaela Admin", email: "admin@visionstream.dev", role: "admin" },
        { id: DEMO_USERS.analystId, name: "Rafaela Analyst", email: "analyst@visionstream.dev", role: "analyst" },
        { id: DEMO_USERS.viewerId, name: "Guest Viewer", email: "viewer@visionstream.dev", role: "viewer" }
      ];
      for (const s of seeds) {
        this.byId.set(s.id, { ...s, passwordHash: demoPasswordHash, createdAt: now });
      }
    }
  }

  async findByEmail(email: string): Promise<User | null> {
    const normalized = email.trim().toLowerCase();
    for (const user of this.byId.values()) {
      if (user.email.toLowerCase() === normalized) return user;
    }
    return null;
  }

  async findById(id: string): Promise<User | null> {
    return this.byId.get(id) ?? null;
  }

  async create(user: User): Promise<User> {
    this.byId.set(user.id, user);
    return user;
  }
}
