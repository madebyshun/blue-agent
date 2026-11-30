/**
 * Canonical Quadra v3 token launch intent detection + deterministic zero-LLM
 * parameter extraction for Blue Chat.
 *
 * Single source of truth imported by:
 *   - lib/chat/intents.ts        (forcedToolFor)
 *   - lib/chat/skill-router.ts   (quadra-launchpad skill selection)
 *   - lib/chat/market-intents.ts (prevent market-intent hijack)
 *   - app/api/chat/route.ts      (zero-LLM fast-path -> prepare_quadra_launch)
 */
import { parseLaunchSymbolAndPair } from "@/lib/agent-coin";

/** Matches natural EN/VI imperative token-launch phrases, including "launch me a token". */
export const LAUNCH_EXPLICIT_RE =
  /\b(launch|create|deploy|issue)\s+(?:(?:me|us)\s+)?(?:(?:a|an|my|new|one|1)\s+){0,2}(token|coin|memecoin)\b|(?:tạo|phát hành|launch)\s+(?:(?:giúp|cho)\s+(?:mình|tôi|em)\s+)?(?:(?:một|1)\s+)?(?:token|coin|memecoin)\b/i;

export interface ParsedQuadraLaunchArgs {
  name?: string;
  symbol?: string;
  pair?: string;
  description?: string;
  fee?: 10_000 | 30_000;
  firstBuy?: string;
}

const NAME_LINE_RE =
  /(?:^|\n)\s*(?:[-*•]\s*)?(?:token\s+name|name|tên(?:\s+token)?)\s*(?:[:=\-–]\s*|\s+)([^\n]+)/i;
const SYMBOL_LINE_RE =
  /(?:^|\n)\s*(?:[-*•]\s*)?(?:ticker(?:\s+symbol)?|symbol|ký hiệu)\s*(?:[:=\-–]\s*|\s+)([^\n]+)/i;
const PAIR_LINE_RE =
  /(?:^|\n)\s*(?:[-*•]\s*)?(?:pair(?:\s+token|\s+asset|\s+with)?|paired(?:\s+with)?|quote(?:\s+token)?|cặp(?:\s+ghép)?)\s*(?:[:=\-–]\s*|\s+)([^\n]+)/i;
const DESC_LINE_RE =
  /(?:^|\n)\s*(?:[-*•]\s*)?(?:description|desc|mô tả)\s*(?:[:=\-–]\s*|\s+)([^\n]+)/i;

function cleanField(v: string | undefined): string {
  return (v ?? "").trim().replace(/^["'`]+|["'`]+$/g, "").trim();
}

/**
 * Deterministic <0.1ms parser for Quadra v3 launch parameters.
 * Handles:
 *   - Multi-line fields with OR without colons ("Token name BLUE ON VVV\nTicker symbol $BOV\nPair token VVV")
 *   - Natural single-line prompts ("launch a token called BlueBot ($BLUEBOT) paired with VVV on Base")
 *   - Conversational follow-ups ("BLUE ON VVV ($BOV) paired with VVV", "BLUE ON VVV, $BOV, pair VVV")
 *   - Bare slash follow-ups ("$ABV/VIRTUALS")
 *   - Optional fee ("3% fee") and first buy ("first buy 10 VVV")
 */
export function parseQuadraLaunchArgs(raw: string): ParsedQuadraLaunchArgs {
  const text = (raw ?? "").trim();
  if (!text) return {};

  let name = cleanField(text.match(NAME_LINE_RE)?.[1]);
  let rawSymbol = cleanField(text.match(SYMBOL_LINE_RE)?.[1]);
  let rawPair = cleanField(text.match(PAIR_LINE_RE)?.[1]);
  const description = cleanField(text.match(DESC_LINE_RE)?.[1]).slice(0, 280);

  // Bare slash form: "$ABV/VIRTUALS" or "BOV / VVV"
  if (!rawSymbol && !rawPair) {
    const bareSlash = text.match(/^\s*\$?([A-Za-z0-9]{2,11})\s*\/\s*\$?([A-Za-z0-9]{2,11})\s*$/);
    if (bareSlash) {
      rawSymbol = bareSlash[1];
      rawPair = bareSlash[2];
    }
  }

  // Inline natural phrasing fallbacks when line-anchored fields weren't present
  if (!name) {
    const called = text.match(
      /\b(?:called|named|tên(?:\s+là)?)\s+["']?([A-Za-z0-9][A-Za-z0-9 _-]{0,31}?)["']?(?=\s*(?:\(|\$|,|\bpaired\b|\bpair\b|\bon\s+base\b|\btrên\s+base\b|$))/i,
    );
    if (called) name = cleanField(called[1]);
  }

  if (!rawSymbol) {
    const parenSym = text.match(/\(\s*\$([A-Za-z0-9]{1,11}(?:\s*\/\s*\$?[A-Za-z0-9]{2,11})?)\s*\)/);
    if (parenSym) {
      rawSymbol = parenSym[1];
    } else {
      const dollarSym = text.match(/(?:^|\s|,)\$([A-Za-z0-9]{2,11}(?:\/\$?[A-Za-z0-9]{2,11})?)(?=\s|$|[.,)])/);
      if (dollarSym) rawSymbol = dollarSym[1];
    }
  }

  // Short conversational reply like "BLUE ON VVV ($BOV) paired with VVV" or "BLUE ON VVV, $BOV, pair VVV"
  if (!name && rawSymbol && !LAUNCH_EXPLICIT_RE.test(text)) {
    const beforeSym = text.match(/^([A-Za-z0-9][A-Za-z0-9 _-]{1,31}?)(?:\s*\(\s*\$|\s*,\s*\$|\s+\$)/);
    if (beforeSym) name = cleanField(beforeSym[1]);
  }

  if (!rawPair) {
    const pairInline = text.match(
      /\b(?:paired\s+with|pair\s+(?:it\s+)?with|pair\s+with|pair\s+to|change\s+pair\s+to|đổi\s+pair\s+(?:sang|thành)|ghép\s+với|pair)\s+\$?(0x[a-fA-F0-9]{40}|[A-Za-z0-9]{2,12})\b/i,
    );
    if (pairInline && !/^(token|asset|with|to)$/i.test(pairInline[1])) {
      rawPair = pairInline[1];
    }
  }

  // Optional pool fee ("3% fee" / "fee 3%")
  const fee: 10_000 | 30_000 | undefined =
    /\b3%\s*(?:fee|pool)?\b|\bfee\s*[:=]?\s*3%\b/i.test(text) ? 30_000
      : /\b1%\s*(?:fee|pool)?\b|\bfee\s*[:=]?\s*1%\b/i.test(text) ? 10_000
        : undefined;

  // Optional first buy ("first buy 10 VVV" / "dev buy 0.05 ETH")
  const firstBuyMatch = text.match(/\b(?:first\s+buy|dev\s+buy|initial\s+buy)\s*(?:of\s+)?(\d+(?:\.\d+)?)\b/i);
  const firstBuy = firstBuyMatch ? firstBuyMatch[1] : undefined;

  // Strip trailing "on base" / "trên base" noise from freeform pair or name captures
  rawPair = rawPair.replace(/\s+(?:on|trên)\s+base\b.*$/i, "").trim();
  name = name.replace(/\s+(?:on|trên)\s+base\b.*$/i, "").trim();

  const { symbol, pair } = parseLaunchSymbolAndPair(rawSymbol, rawPair);
  const out: ParsedQuadraLaunchArgs = {};
  if (name) out.name = name.slice(0, 32);
  if (symbol) out.symbol = symbol;
  if (pair) out.pair = pair;
  if (description) out.description = description;
  if (fee) out.fee = fee;
  if (firstBuy) out.firstBuy = firstBuy;
  return out;
}

/**
 * True when the message contains structured launch fields (at least 2 of
 * name / ticker-symbol / pair — with or without colons).
 */
export function hasStructuredLaunchFields(raw: string): boolean {
  let count = 0;
  if (NAME_LINE_RE.test(raw)) count++;
  if (SYMBOL_LINE_RE.test(raw)) count++;
  if (PAIR_LINE_RE.test(raw)) count++;
  return count >= 2;
}

/**
 * Canonical detector for whether the current turn asks to open/update the
 * Quadra v3 non-custodial launch flow on Base (8453).
 */
export function isQuadraLaunchIntent(
  messages: readonly { role: string; content: unknown }[],
): boolean {
  const last = messages[messages.length - 1];
  if (last?.role !== "user" || typeof last.content !== "string") return false;
  const raw = last.content;
  const t = raw.toLowerCase().trim();
  if (!t || t.length > 320) return false;
  if (/\?$/.test(t)) return false;
  if (/^(why|how does|how do|explain|what does|what is a |what's a |can i )/.test(t)) return false;
  if (/\b(robinhood|rh chain|on rh|4663)\b/.test(t)) return false;

  const hasAddr = /0x[a-f0-9]{40}\b/.test(t);
  const isSafetyCheck = hasAddr && /\b(safe|scam|rug|honeypot|legit|risky|trust|simulate|dry[- ]?run|verdict|forensics)\b|an toàn|lừa đảo|mô phỏng/.test(t);
  if (isSafetyCheck) return false;

  if (LAUNCH_EXPLICIT_RE.test(t)) return true;
  if (hasStructuredLaunchFields(raw)) return true;

  const recentLaunchContext = messages.slice(-5, -1).some((m) => {
    const c = typeof m.content === "string" ? m.content : "";
    return (
      /quadra\s*v3\s*launch|what name and ticker do you want for the token|got the name .* what ticker|got the ticker .* what full token name/i.test(c) ||
      LAUNCH_EXPLICIT_RE.test(c) ||
      hasStructuredLaunchFields(c)
    );
  });
  if (!recentLaunchContext) return false;

  return (
    NAME_LINE_RE.test(raw) ||
    SYMBOL_LINE_RE.test(raw) ||
    PAIR_LINE_RE.test(raw) ||
    /\b(pair\s+(with|it\s+with|sang|với)|paired\s+with|change\s+pair\s+to|đổi\s+pair)\b/i.test(t) ||
    /^\s*\$?[A-Za-z0-9]{2,11}\s*\/\s*\$?[A-Za-z0-9]{2,11}\s*$/.test(raw) ||
    /(?:^|\s|\()\$[A-Za-z0-9]{2,11}\b/.test(raw)
  );
}
