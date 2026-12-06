import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  MONGODB_URI: z.string().optional(),
  LOCAL_AUTH_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  LOCAL_ADMIN_EMAIL: z.string().email().default('at0585969@gmail.com'),
  LOCAL_ADMIN_NAME: z.string().min(1).max(120).default('Arpit'),
  LOCAL_ADMIN_PASSWORD: z.string().optional(),
  JWT_SECRET: z.string().default('dev_only_change_in_production_secret_key'),
  JWT_REFRESH_SECRET: z.string().default('dev_only_change_in_production_refresh_key'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  STUDENT_SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(10080).default(120),
  BCRYPT_ROUNDS: z.coerce.number().int().min(8).max(14).default(12),
  BLE_SERVICE_UUID: z.string().default('7b9e4c10-4b2a-4d3e-9a8f-1c2d3e4f5a6b'),
  DEFAULT_RSSI_THRESHOLD: z.coerce.number().int().default(-75),
  MAX_GPS_ACCURACY_METERS: z.coerce.number().positive().default(30),
  GPS_LOCATION_MAX_AGE_MS: z.coerce.number().int().positive().default(120000),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

if (
  parsed.data.NODE_ENV === 'production' &&
  (!process.env.JWT_SECRET ||
    process.env.JWT_SECRET.length < 32 ||
    !process.env.JWT_REFRESH_SECRET ||
    process.env.JWT_REFRESH_SECRET.length < 32)
) {
  throw new Error('Production JWT_SECRET and JWT_REFRESH_SECRET must each be at least 32 characters.');
}

export const env = parsed.data;

if (env.LOCAL_AUTH_ENABLED && env.NODE_ENV !== 'development') {
  throw new Error('LOCAL_AUTH_ENABLED is only supported in development.');
}
