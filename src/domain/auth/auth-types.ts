export type UserRole = "admin" | "analyst" | "viewer";

export type Permission =
  | "projects:read"
  | "projects:write"
  | "projects:delete"
  | "media:read"
  | "media:upload"
  | "media:reprocess"
  | "system:diagnostics";

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  admin: [
    "projects:read",
    "projects:write",
    "projects:delete",
    "media:read",
    "media:upload",
    "media:reprocess",
    "system:diagnostics"
  ],
  analyst: [
    "projects:read",
    "projects:write",
    "projects:delete",
    "media:read",
    "media:upload",
    "media:reprocess"
  ],
  viewer: ["projects:read", "media:read"]
};

export interface User {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  createdAt: string;
}

export interface TokenClaims {
  sub: string;
  name: string;
  email: string;
  role: UserRole;
  permissions: Permission[];
  jti: string;
  iat: number;
  exp: number;
}

export interface TokenDenylist {
  revoke(jti: string, expiresAtUnixSec: number): Promise<void>;
  isRevoked(jti: string): Promise<boolean>;
}

export interface UserRepository {
  findByEmail(email: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
  create(user: User): Promise<User>;
}
