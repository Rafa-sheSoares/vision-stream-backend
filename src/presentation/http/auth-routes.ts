import { randomUUID } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { AppError } from "../../domain/errors/app-error.js";
import type { TokenDenylist, UserRepository, UserRole } from "../../domain/auth/auth-types.js";
import { hashPassword, verifyPassword, type JwtService } from "../../infrastructure/auth/jwt-service.js";

export function createAuthRoutes(
  users: UserRepository,
  jwt: JwtService,
  denylist: TokenDenylist,
  requireAuth: RequestHandler
): Router {
  const router = Router();

  router.post("/register", async (req, res, next) => {
    try {
      const { name, email, password, role } = (req.body ?? {}) as Record<string, unknown>;
      if (typeof name !== "string" || name.trim().length < 2) {
        throw new AppError(400, "INVALID_NAME", "Name must have at least 2 characters.");
      }
      if (typeof email !== "string" || !email.includes("@")) {
        throw new AppError(400, "INVALID_EMAIL", "A valid email address is required.");
      }
      if (typeof password !== "string" || password.length < 6) {
        throw new AppError(400, "WEAK_PASSWORD", "Password must be at least 6 characters.");
      }

      const assignedRole: UserRole =
        role === "admin" || role === "analyst" || role === "viewer" ? role : "analyst";

      const existing = await users.findByEmail(email);
      if (existing) {
        throw new AppError(409, "EMAIL_ALREADY_EXISTS", "An account with this email already exists.");
      }

      const user = await users.create({
        id: randomUUID(),
        name: name.trim(),
        email: email.trim().toLowerCase(),
        passwordHash: hashPassword(password),
        role: assignedRole,
        createdAt: new Date().toISOString()
      });

      const signed = jwt.sign(user);
      res.status(201).json({
        token: signed.token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          permissions: signed.claims.permissions
        }
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/login", async (req, res, next) => {
    try {
      const { email, password } = (req.body ?? {}) as Record<string, unknown>;
      if (typeof email !== "string" || typeof password !== "string") {
        throw new AppError(400, "INVALID_CREDENTIALS", "Email and password are required.");
      }

      const user = await users.findByEmail(email);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }

      const signed = jwt.sign(user);
      res.status(200).json({
        token: signed.token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          permissions: signed.claims.permissions
        },
        expiresAt: new Date(signed.claims.exp * 1000).toISOString()
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/logout", requireAuth, async (req, res, next) => {
    try {
      const claims = req.auth!;
      await denylist.revoke(claims.jti, claims.exp);
      res.status(200).json({ status: "revoked", jti: claims.jti });
    } catch (err) {
      next(err);
    }
  });

  router.get("/me", requireAuth, (req, res) => {
    const claims = req.auth!;
    res.status(200).json({
      id: claims.sub,
      name: claims.name,
      email: claims.email,
      role: claims.role,
      permissions: claims.permissions,
      expiresAt: new Date(claims.exp * 1000).toISOString()
    });
  });

  return router;
}
