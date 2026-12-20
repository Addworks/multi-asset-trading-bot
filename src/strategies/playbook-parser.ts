import { TimeFrame } from '../core/types.js';

export type MacdRuleType =
  | 'NONE'
  | 'SIGNAL_BUY'
  | 'SIGNAL_SELL'
  | 'TWIST_BUY'
  | 'TWIST_SELL'
  | 'SIGNAL_OR_TWIST_BUY'
  | 'SIGNAL_OR_TWIST_SELL'
  | 'PRE_TWIST_BUY'
  | 'PRE_TWIST_SELL';

export type HistogramZoneRule = 'ANY' | 'BELOW_ZERO' | 'ABOVE_ZERO';

export type SuperTrendRuleType = 'NONE' | 'BUY' | 'SELL';

export type TdiRuleType =
  | 'NONE'
  | 'OVERBOUGHT_CROSS_YELLOW_BUY'
  | 'OVERSOLD_CROSS_YELLOW_BUY'
  | 'OVERSOLD_CROSS_YELLOW_SELL'
  | 'OVERBOUGHT_CROSS_YELLOW_SELL'
  | 'CROSS_BELOW_YELLOW'
  | 'CROSS_ABOVE_YELLOW'
  | 'CROSS_YELLOW';

export type HorizontalLineRuleType = 'NONE' | 'MARK' | 'CLOSE_ABOVE' | 'CLOSE_BELOW';

export interface TimeframeRuleSpec {
  enabled: boolean;
  macd: MacdRuleType;
  histogramZone: HistogramZoneRule;
  supertrend: SuperTrendRuleType;
  tdi: TdiRuleType;
  horizontalLine: HorizontalLineRuleType;
}

export interface CustomPlaybookRuleset {
  name: string;
  rawText: string;
  buy: Record<TimeFrame, TimeframeRuleSpec>;
  sell: Record<TimeFrame, TimeframeRuleSpec>;
  counterTrendEnabled: boolean;
  counterTrendTargetPoints: number;
}

const ALL_TFS: TimeFrame[] = ['1d', '4h', '1h', '15m', '5m', '1m'];

function emptyTfRule(): TimeframeRuleSpec {
  return {
    enabled: false,
    macd: 'NONE',
    histogramZone: 'ANY',
    supertrend: 'NONE',
    tdi: 'NONE',
    horizontalLine: 'NONE'
  };
}

function emptySideMap(): Record<TimeFrame, TimeframeRuleSpec> {
  return {
    '1d': emptyTfRule(),
    '4h': emptyTfRule(),
    '1h': emptyTfRule(),
    '15m': emptyTfRule(),
    '5m': emptyTfRule(),
    '1m': emptyTfRule()
  };
}

export const DEFAULT_FOREX_STOCKS_PLAYBOOK_TEXT = `D1 - Buy
MACD signal line buy histogram below zero, super trend signal buy

H4. H1
super trend signal buy, MACD signal buy

M15 MACD twist from bottom to top buy
Super trend signals buy

M5 MACD signal line buy or twists
Super trend signal buy

M1 MACD twist
Super trend signal buy
TDI overbought then green line cross over yellow line Entry

D1. - SELL
MACD signal line sell histogram above zero

H4. - H1
Super trend signal sell MACD signal sell

M15 MACD signal line sell
Super trend signal sell

M5 MACD signal line sell
Super trend signal sell

M1 MACD signal line sell or twists
Super trend signal sell
TDI oversold the crossover yellow line Entry`;

export const DEFAULT_GOLD_PLAYBOOK_TEXT = `Scalping BUY
D1 MACD trend Buy
H1 Must follow trend Buy
M15 MACD twist from bottom to top Buy
Super trend signal mark Vertical and Horizontal lines on M15
M1 MACD twist BUY
Super trend signal candle close above M15 Horizontal Line
Entry TDI oversold then crossover yellow line

Scalping SELL
D1 MACD trend Sell
H1 MACD signal or twist to follow trend Sell
M15 MACD signalling Sell signal line
Super trend signal mark Vertical and Horizontal lines on M15
M1 MACD signal sell
Super trend signal candle close below M15 Horizontal Line
Entry TDI overbought then crossover yellow line
NB. counter trend +/- 1000 points`;

export const DEFAULT_SUPERTREND_REVERSAL_PLAYBOOK_TEXT = `D1 - BUY
Super trend signal buy TREND

M15 Super trend signal buy to follow TREND

M1 Super trend signal buy place buy order
close buy order when super trend signal sell
then counter trend place sell order
close counter trend sell order when super trend signal buy
place buy order after counter trend when super trend signal buy

D1 - SELL
Super trend signal sell TREND

M15 Super trend signal sell to follow TREND

M1 Super trend signal sell place sell order
close sell order when super trend signal buy
then counter trend place buy order
close counter trend buy order when super trend signal sell
place sell order after counter trend when super trend signal sell`;

export class PlaybookParser {
  private static readonly TF_TOKEN_MAP: Record<string, TimeFrame> = {
    D1: '1d',
    '1D': '1d',
    H4: '4h',
    '4H': '4h',
    H1: '1h',
    '1H': '1h',
    M15: '15m',
    '15M': '15m',
    M5: '5m',
    '5M': '5m',
    M1: '1m',
    '1M': '1m'
  };

  /**
   * Parse human-written multi-timeframe trading rules (such as D1/H4/H1/M15/M5/M1 notes)
   * into a structured BUY & SELL ruleset.
   */
  public static parse(rawText: string, name: string = 'Custom_MTF_Playbook'): CustomPlaybookRuleset {
    const ruleset: CustomPlaybookRuleset = {
      name,
      rawText,
      buy: emptySideMap(),
      sell: emptySideMap(),
      counterTrendEnabled: false,
      counterTrendTargetPoints: 1000
    };

    const lines = rawText.split(/\r?\n/);
    let currentSide: 'BUY' | 'SELL' = 'BUY';
    let activeTfs: TimeFrame[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      const lower = line.toLowerCase();

      // Detect counter-trend NB note
      if (lower.startsWith('nb.') || lower.includes('counter') || lower.includes('1000 points')) {
        if (lower.includes('counter') || lower.includes('1000')) {
          ruleset.counterTrendEnabled = true;
          const ptMatch = lower.match(/(\d{3,5})\s*points?/);
          if (ptMatch) {
            ruleset.counterTrendTargetPoints = parseInt(ptMatch[1], 10);
          }
        }
      }

      // Detect explicit top-level BUY / SELL section headers
      if (/^(scalping\s+)?buy\b/i.test(line) || /\bd1[\s.\-:]*buy\b/i.test(line)) {
        currentSide = 'BUY';
      } else if (/^(scalping\s+)?sell\b/i.test(line) || /\bd1[\s.\-:]*sell\b/i.test(line)) {
        currentSide = 'SELL';
      }

      // Extract leading timeframe tokens (e.g., "D1.", "H4. H1", "H4 - H1", "M15", "M5", "M1")
      let remaining = line;
      const detectedTfs: TimeFrame[] = [];
      const tfRegex = /^[\s*.\-]*(D1|1D|H4|4H|H1|1H|M15|15M|M5|5M|M1|1M)\b[\s.\-:,/]*/i;

      while (true) {
        const match = remaining.match(tfRegex);
        if (!match) break;
        const tf = PlaybookParser.TF_TOKEN_MAP[match[1].toUpperCase()];
        if (tf && !detectedTfs.includes(tf)) {
          detectedTfs.push(tf);
        }
        remaining = remaining.slice(match[0].length);
      }

      if (detectedTfs.length > 0) {
        activeTfs = detectedTfs;
        // Strip standalone "- Buy" / "- Sell" suffix on header lines like "D1 - Buy" or "D1. - SELL"
        if (/^(buy|sell)$/i.test(remaining.trim())) {
          currentSide = remaining.trim().toUpperCase() as 'BUY' | 'SELL';
          continue;
        }
      }

      if (activeTfs.length === 0) continue;

      const remLower = remaining.toLowerCase();
      const targetMap = currentSide === 'BUY' ? ruleset.buy : ruleset.sell;

      // Determine clause direction override if explicitly stated in phrase
      const hasBuyWord = /\bbuy\b/.test(remLower);
      const hasSellWord = /\bsell\b/.test(remLower);
      const lineDir: 'BUY' | 'SELL' =
        hasBuyWord && !hasSellWord ? 'BUY' :
        hasSellWord && !hasBuyWord ? 'SELL' :
        currentSide;

      for (const tf of activeTfs) {
        const spec = targetMap[tf];

        // 1. MACD rule parsing
        if (remLower.includes('macd')) {
          spec.enabled = true;
          if (remLower.includes('before twist') || remLower.includes('5 lines')) {
            spec.macd = lineDir === 'BUY' ? 'PRE_TWIST_BUY' : 'PRE_TWIST_SELL';
          } else if (remLower.includes('or twist')) {
            spec.macd = lineDir === 'BUY' ? 'SIGNAL_OR_TWIST_BUY' : 'SIGNAL_OR_TWIST_SELL';
          } else if (remLower.includes('twist')) {
            spec.macd = lineDir === 'BUY' ? 'TWIST_BUY' : 'TWIST_SELL';
          } else {
            spec.macd = lineDir === 'BUY' ? 'SIGNAL_BUY' : 'SIGNAL_SELL';
          }

          if (remLower.includes('below zero') || remLower.includes('below 0')) {
            spec.histogramZone = 'BELOW_ZERO';
          } else if (remLower.includes('above zero') || remLower.includes('above 0')) {
            spec.histogramZone = 'ABOVE_ZERO';
          }
        }

        // 2. SuperTrend rule parsing
        if (/super\s*trend/.test(remLower)) {
          spec.enabled = true;
          // Check direction close to "super trend"
          const stMatch = remLower.match(/super\s*trend[^,;.]*/);
          const stPhrase = stMatch ? stMatch[0] : remLower;
          const stDir: 'BUY' | 'SELL' =
            /\bbuy\b/.test(stPhrase) ? 'BUY' :
            /\bsell\b/.test(stPhrase) ? 'SELL' :
            lineDir;
          spec.supertrend = stDir;
        }

        // 3. M15 Horizontal / Vertical line rules
        if (remLower.includes('horizontal line') || remLower.includes('h-line')) {
          spec.enabled = true;
          if (remLower.includes('mark')) {
            spec.horizontalLine = 'MARK';
          } else if (remLower.includes('close above')) {
            spec.horizontalLine = 'CLOSE_ABOVE';
          } else if (remLower.includes('close below')) {
            spec.horizontalLine = 'CLOSE_BELOW';
          }
        }

        // 4. TDI rule parsing
        if (remLower.includes('tdi')) {
          spec.enabled = true;
          const isOverbought = remLower.includes('overbought') || remLower.includes('overbot') || remLower.includes('over bot');
          const isOversold = remLower.includes('oversold');
          const mentionsYellow = remLower.includes('yellow');

          if (isOverbought && mentionsYellow) {
            spec.tdi = currentSide === 'BUY' ? 'OVERBOUGHT_CROSS_YELLOW_BUY' : 'OVERBOUGHT_CROSS_YELLOW_SELL';
          } else if (isOversold && mentionsYellow) {
            spec.tdi = currentSide === 'BUY' ? 'OVERSOLD_CROSS_YELLOW_BUY' : 'OVERSOLD_CROSS_YELLOW_SELL';
          } else if (remLower.includes('below yellow')) {
            spec.tdi = 'CROSS_BELOW_YELLOW';
          } else if (remLower.includes('above yellow')) {
            spec.tdi = 'CROSS_ABOVE_YELLOW';
          } else if (mentionsYellow) {
            spec.tdi = 'CROSS_YELLOW';
          }
        }
      }
    }

    return ruleset;
  }

  public static summarize(ruleset: CustomPlaybookRuleset): Array<{
    timeframe: TimeFrame;
    buySummary: string;
    sellSummary: string;
  }> {
    return ALL_TFS.map(tf => ({
      timeframe: tf,
      buySummary: PlaybookParser.formatRule(ruleset.buy[tf]),
      sellSummary: PlaybookParser.formatRule(ruleset.sell[tf])
    }));
  }

  private static formatRule(spec: TimeframeRuleSpec): string {
    if (!spec.enabled) return 'Not required';
    const parts: string[] = [];
    if (spec.macd !== 'NONE') {
      const hist = spec.histogramZone === 'BELOW_ZERO' ? ' (Hist < 0)' : spec.histogramZone === 'ABOVE_ZERO' ? ' (Hist > 0)' : '';
      parts.push(`MACD: ${spec.macd}${hist}`);
    }
    if (spec.supertrend !== 'NONE') parts.push(`SuperTrend: ${spec.supertrend}`);
    if (spec.horizontalLine !== 'NONE') parts.push(`M15 H-Line: ${spec.horizontalLine}`);
    if (spec.tdi !== 'NONE') parts.push(`TDI: ${spec.tdi}`);
    return parts.join(' + ');
  }
}
