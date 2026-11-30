/**
 * Property-Based Regression & Formal Invariant Verifier for Blue Chat Routing.
 *
 * Turns every production bug fixed across Blue Chat into parametric property
 * checks and verifies 7 implicit invariants across 500+ generated test cases.
 *
 * Run: npx tsx scripts/chat-invariants-property-test.ts
 */
import assert from "node:assert/strict";
import { forcedToolFor } from "../src/lib/chat/intents";
import { isQuadraLaunchIntent, parseQuadraLaunchArgs } from "../src/lib/chat/launch-intent";
import { marketCallsFor } from "../src/lib/chat/market-intents";
import {
  ALL_DOMAIN_SKILL_IDS,
  DOMAIN_SKILLS,
  buildSelectedSkillsPrompt,
  selectDomainSkills,
  selectToolSubset,
} from "../src/lib/chat/skill-router";
import { resolveQuadraCryptoQuote } from "../src/lib/agent-coin";
import { CONFIRMABLE_TOOLS } from "../src/lib/chat/confirm";

let totalChecks = 0;
function check(cond: unknown, msg: string): void {
  totalChecks++;
  assert.ok(cond, `INVARIANT VIOLATION: ${msg}`);
}

const msg = (content: string) => [{ role: "user", content }];

// ── I1: Launch Routing Completeness & Zero-LLM Parsing (Screenshots 1-3) ─────
{
  const verbs = ["launch", "create", "deploy", "issue"];
  const benef = ["", "me ", "us "];
  const dets = ["", "a ", "my ", "new ", "a new "];
  const nouns = ["token", "coin", "memecoin"];
  const suffixes = ["", " on base", " on Base 8453"];

  for (const v of verbs) {
    for (const b of benef) {
      for (const d of dets) {
        for (const n of nouns) {
          for (const s of suffixes) {
            const prompt = `${v} ${b}${d}${n}${s}`.replace(/\s+/g, " ").trim();
            const m = msg(prompt);
            check(isQuadraLaunchIntent(m), `isQuadraLaunchIntent failed on "${prompt}"`);
            check(forcedToolFor(m) === "prepare_quadra_launch", `forcedToolFor != prepare_quadra_launch on "${prompt}"`);
            check(marketCallsFor(m) === null, `marketCallsFor hijacked "${prompt}"`);
            const skills = selectDomainSkills(m);
            check(skills.includes("quadra-launchpad"), `selectDomainSkills missed quadra-launchpad on "${prompt}"`);
            const tools = selectToolSubset(skills);
            check(tools.has("prepare_quadra_launch"), `selectToolSubset dropped prepare_quadra_launch on "${prompt}"`);
          }
        }
      }
    }
  }

  // Exact production repros from Screenshots 1, 2, 3
  const prodRepro1 = "launch me a token\nToken name BLUE ON VVV\nTicker symbol $BOV\nPair token VVV";
  check(forcedToolFor(msg(prodRepro1)) === "prepare_quadra_launch", "Prod repro 1 not forced");
  check(marketCallsFor(msg(prodRepro1)) === null, "Prod repro 1 hijacked by marketCallsFor");
  const args1 = parseQuadraLaunchArgs(prodRepro1);
  check(args1.name === "BLUE ON VVV", `Prod repro 1 name got "${args1.name}"`);
  check(args1.symbol === "BOV", `Prod repro 1 symbol got "${args1.symbol}"`);
  check(args1.pair === "VVV", `Prod repro 1 pair got "${args1.pair}"`);

  const prodRepro3FollowUp = [
    { role: "user", content: "launch me a token on base" },
    { role: "assistant", content: "Prepared Quadra v3 launch for AGENT BY VIRTUALS ($ABV) paired with VIRTUAL on Base (8453)" },
    { role: "user", content: "Token name BLUE ON VIRTUALS\nTicker symbol $BOV\nPair token VIRTUALS" },
  ];
  check(forcedToolFor(prodRepro3FollowUp) === "prepare_quadra_launch", "Prod repro 3 follow-up not forced");
  const args3 = parseQuadraLaunchArgs(prodRepro3FollowUp[2].content);
  check(args3.name === "BLUE ON VIRTUALS", `Prod repro 3 name got "${args3.name}"`);
  check(args3.symbol === "BOV", `Prod repro 3 symbol got "${args3.symbol}"`);
  check(resolveQuadraCryptoQuote(args3.pair ?? "")?.symbol === "VIRTUAL", `VIRTUALS alias failed: ${args3.pair}`);

  // Parametric colon / equals / dash / space variations
  const seps = [" ", ": ", " = ", " - "];
  for (const sep of seps) {
    const p = `Token name${sep}Agent Zero\nTicker symbol${sep}$AZERO\nPair token${sep}USDC`;
    check(forcedToolFor(msg(p)) === "prepare_quadra_launch", `Structured fields failed with sep "${sep}"`);
    const parsed = parseQuadraLaunchArgs(p);
    check(parsed.name === "Agent Zero" && parsed.symbol === "AZERO" && parsed.pair === "USDC", `Bad parse for sep "${sep}": ${JSON.stringify(parsed)}`);
  }

  // Vietnamese launch phrasings
  for (const vi of [
    "tạo token trên base",
    "tạo giúp tôi 1 token tên BLUE ($BOV) ghép với VVV",
    "phát hành coin mới trên Base",
  ]) {
    check(forcedToolFor(msg(vi)) === "prepare_quadra_launch", `VI launch failed on "${vi}"`);
  }

  // Slash pair follow-up & natural single-line phrasing
  const slashArgs = parseQuadraLaunchArgs("$ABV/VIRTUALS");
  check(slashArgs.symbol === "ABV" && slashArgs.pair === "VIRTUALS", `Slash parse failed: ${JSON.stringify(slashArgs)}`);
  const inlineArgs = parseQuadraLaunchArgs("launch a token called BlueBot ($BLUEBOT) paired with VVV on Base");
  check(inlineArgs.name === "BlueBot" && inlineArgs.symbol === "BLUEBOT" && inlineArgs.pair === "VVV", `Inline parse failed: ${JSON.stringify(inlineArgs)}`);

  // Bankr-style conversational follow-up after asking name/ticker + fee/firstBuy + confirmable
  const bankrFollowUp = [
    { role: "user", content: "launch me a token on base" },
    { role: "assistant", content: "What name and ticker do you want for the token? Let me know if you also want a description or a specific pairing like ETH, VVV, VIRTUAL, USDC, or a Base stock." },
    { role: "user", content: "BLUE ON VVV ($BOV) paired with VVV, 3% fee, first buy 10 VVV" },
  ];
  check(forcedToolFor(bankrFollowUp) === "prepare_quadra_launch", "Bankr-style follow-up not forced");
  const bankrArgs = parseQuadraLaunchArgs(bankrFollowUp[2].content);
  check(bankrArgs.name === "BLUE ON VVV" && bankrArgs.symbol === "BOV" && bankrArgs.pair === "VVV", `Bankr follow-up parse failed: ${JSON.stringify(bankrArgs)}`);
  check(bankrArgs.fee === 30_000 && bankrArgs.firstBuy === "10", `Fee/firstBuy parse failed: ${JSON.stringify(bankrArgs)}`);
  check(CONFIRMABLE_TOOLS.has("prepare_quadra_launch"), "prepare_quadra_launch missing from CONFIRMABLE_TOOLS");
}

// ── I2: No False Positives on Robinhood / Questions / Explanations ───────────
{
  const negatives = [
    "launch me a token on robinhood",
    "launch a coin on rh chain 4663",
    "how do I launch a token on Base?",
    "what is a token launch?",
    "explain how to deploy a token",
    "can i launch a token on base?",
    "is 0xacfE6019Ed1A7Dc6f7B508C02d1b04ec88cC21bf safe?",
  ];
  for (const p of negatives) {
    check(forcedToolFor(msg(p)) !== "prepare_quadra_launch", `False positive launch on "${p}"`);
  }
}

// ── I3: Crypto-First vs Stock Ticker Collision (VVV / DIEM vs Valvoline) ─────
{
  const cryptoFirst = ["VVV", "DIEM", "ETH", "BTC", "VIRTUAL", "AERO", "DEGEN", "USDC", "USDG"];
  for (const sym of cryptoFirst) {
    const calls = marketCallsFor(msg(`price of ${sym}`));
    check(calls?.length === 1 && calls[0].name === "hub_token_price", `Crypto ${sym} misrouted: ${JSON.stringify(calls)}`);
  }
  const vvvStock = marketCallsFor(msg("price of VVVc on Base"));
  check(vvvStock?.[0]?.name === "stock_quote" && vvvStock[0].args.ticker === "VVV", `VVVc should route to stock_quote: ${JSON.stringify(vvvStock)}`);
}

// ── I4: Multi-Ticker Oracle Drift & Risk Audit Non-Hijack ────────────────────
{
  const pairs: [string, string][] = [
    ["NVDA", "MSFT"],
    ["NVDA", "AMD"],
    ["TSLA", "AAPL"],
    ["PLTR", "COIN"],
  ];
  for (const [a, b] of pairs) {
    const calls = marketCallsFor(msg(`compare ${a}, ${b} on Oracle Drift`));
    check(calls?.[0]?.name === "hub_stock_screen", `Multi-ticker compare failed for ${a}/${b}: ${JSON.stringify(calls)}`);
  }

  for (const riskPrompt of [
    "audit my NVDAc & MSFTc risk",
    "check NVDAc honeypot risk on Base",
    "is MSFTc safe?",
  ]) {
    const calls = marketCallsFor(msg(riskPrompt));
    check(!calls?.some((c) => c.name === "stock_quote"), `Risk prompt hijacked by stock_quote: "${riskPrompt}"`);
  }
}

// ── I5: Tool-Free Honesty Invariant (Zero Tool IDs When hasTools=false) ──────
{
  const factsOnly = buildSelectedSkillsPrompt(ALL_DOMAIN_SKILL_IDS, false);
  const allToolIds = new Set<string>();
  for (const id of ALL_DOMAIN_SKILL_IDS) {
    for (const t of DOMAIN_SKILLS[id].tools) allToolIds.add(t);
  }
  for (const toolId of allToolIds) {
    check(!factsOnly.includes(toolId), `Tool-free prompt leaked tool ID "${toolId}"`);
  }
}

// ── I6: Symbol & Pair Normalization Property (Never $ prefix, <=11 chars) ────
{
  const dirtySymbols = ["$bov", "$$SUPERLONGTOKENNAME", "abv/virtuals", "  $nvda  "];
  for (const s of dirtySymbols) {
    const parsed = parseQuadraLaunchArgs(`Ticker symbol ${s}`);
    check(parsed.symbol !== undefined && !parsed.symbol.startsWith("$"), `Symbol kept $ prefix: ${parsed.symbol}`);
    check((parsed.symbol?.length ?? 0) <= 11, `Symbol exceeded 11 chars: ${parsed.symbol}`);
    check(parsed.symbol === parsed.symbol?.toUpperCase(), `Symbol not uppercased: ${parsed.symbol}`);
  }
}

// ── I7: Performance Benchmark (>100x faster than 3.2s LLM Phase 1) ───────────
{
  const sample = msg("launch me a token\nToken name BLUE ON VVV\nTicker symbol $BOV\nPair token VVV");
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) {
    const f = forcedToolFor(sample);
    if (f === "prepare_quadra_launch") parseQuadraLaunchArgs(sample[0].content);
  }
  const elapsedMs = performance.now() - t0;
  check(elapsedMs < 100, `Zero-LLM launch router too slow: ${elapsedMs.toFixed(2)}ms for 1000 runs`);
  console.log(`ALL_INVARIANTS_PASS (${totalChecks} property assertions, 1000x zero-LLM launch parses in ${elapsedMs.toFixed(2)}ms = ${(elapsedMs / 1000).toFixed(4)}ms/req)`);
}
