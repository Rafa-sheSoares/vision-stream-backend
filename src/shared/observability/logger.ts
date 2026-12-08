import winston from "winston";

const SENSITIVE_KEYS = new Set([
  "password",
  "passwordhash",
  "token",
  "accesstoken",
  "refreshtoken",
  "authorization",
  "cookie",
  "secret"
]);

export function sanitizeMetadata(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitizeMetadata);
  }
  if (value !== null && typeof value === "object") {
    const cleaned: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        cleaned[key] = "[REDACTED]";
      } else {
        cleaned[key] = sanitizeMetadata(item);
      }
    }
    return cleaned;
  }
  return value;
}

const redactFormat = winston.format((info) => {
  for (const key of Object.keys(info)) {
    if (key === "level" || key === "message" || key === "timestamp" || key === "component") {
      continue;
    }
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      info[key] = "[REDACTED]";
    } else {
      info[key] = sanitizeMetadata(info[key]);
    }
  }
  return info;
});

export function createLogger(component: string, silent = process.env.LOG_SILENT === "true") {
  return winston.createLogger({
    level: process.env.LOG_LEVEL ?? "info",
    silent,
    defaultMeta: { component },
    format: winston.format.combine(
      winston.format.timestamp(),
      redactFormat(),
      winston.format.json()
    ),
    transports: [new winston.transports.Console()]
  });
}
