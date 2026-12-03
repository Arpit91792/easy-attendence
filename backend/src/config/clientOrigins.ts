import { env } from './env';

export const clientOrigins = Array.from(
  new Set([
    ...env.CLIENT_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean),
    'https://easy-attendence-frontend.vercel.app',
  ])
);
