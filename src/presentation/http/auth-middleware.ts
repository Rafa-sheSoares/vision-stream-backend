import type { RequestHandler } from "express";
import { AppError } from "../../domain/errors/app-error.js";
import type { Permission, TokenClaims, TokenDenylist } from "../../domain/auth/auth-types.js";
import type { JwtService } from "../../infrastructure/auth/jwt-service.js";

declare global {
  namespace Express {
    interface Request {
      auth?: TokenClaims;
    }
  }
}

export function createAuthMiddleware(jwt: JwtService, denylist: TokenDenylist): RequestHandler {
  return async (req, _res, next) => {
    try {
      const header = req.header("authorization");
      if (!header || !header.startsWith("Bearer ")) {
        throw new AppError(401, "MISSING_TOKEN", "Authorization: Bearer <token> header is required.");
      }

      const rawToken = header.slice("Bearer ".length).trim();
      const claims = jwt.verify(rawToken);

      if (await denylist.isRevoked(claims.jti)) {
        throw new AppError(401, "TOKEN_REVOKED", "This session token has been revoked.");
      }

      req.auth = claims;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(new AppError(401, "UNAUTHENTICATED", "Authentication required."));
      return;
    }
    if (!req.auth.permissions.includes(permission)) {
      next(
        new AppError(
          403,
          "FORBIDDEN",
          `Role '${req.auth.role}' lacks required permission '${permission}'.`
        )
      );
      return;
    }
    next();
  };
}
