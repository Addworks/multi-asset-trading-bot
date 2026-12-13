import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const configSchema = z.object({
  PORT: z.coerce.number().default(4000),
  DEFAULT_ASSET_CLASS: z.enum(['CRYPTO', 'EQUITY', 'FOREX', 'COMMODITY']).default('CRYPTO'),
  
  // Crypto (CCXT)
  CRYPTO_EXCHANGE: z.string().default('binance'),
  CRYPTO_API_KEY: z.string().optional().default(''),
  CRYPTO_API_SECRET: z.string().optional().default(''),
  CRYPTO_PASSWORD: z.string().optional().default(''),
  CRYPTO_SANDBOX: z.coerce.boolean().default(true),

  // Equities (Alpaca)
  ALPACA_API_KEY: z.string().optional().default(''),
  ALPACA_SECRET_KEY: z.string().optional().default(''),
  ALPACA_IS_PAPER: z.coerce.boolean().default(true),

  // Forex (OANDA)
  OANDA_ACCOUNT_ID: z.string().optional().default(''),
  OANDA_API_TOKEN: z.string().optional().default(''),
  OANDA_IS_PRACTICE: z.coerce.boolean().default(true),

  // Default Risk Parameters
  MAX_POSITION_SIZE_USD: z.coerce.number().default(2500),
  MAX_DRAWDOWN_PERCENT: z.coerce.number().default(10),
  RISK_PER_TRADE_PERCENT: z.coerce.number().default(1.5),
  DAILY_LOSS_LIMIT_USD: z.coerce.number().default(500),
  DEFAULT_STOP_LOSS_PCT: z.coerce.number().default(2.5),
  DEFAULT_TAKE_PROFIT_PCT: z.coerce.number().default(5.0),
  SLIPPAGE_TOLERANCE_PCT: z.coerce.number().default(0.5)
});

export type BotConfig = z.infer<typeof configSchema>;

export function loadConfig(): BotConfig {
  const result = configSchema.safeParse(process.env);
  if (!result.success) {
    console.error('Configuration validation failed:', result.error.format());
    throw new Error('Invalid bot configuration');
  }
  return result.data;
}

export const botConfig = loadConfig();
