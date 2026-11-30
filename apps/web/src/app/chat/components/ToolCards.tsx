"use client";
// Tool output cards — rendered inline after tool execution logs
// One card per tool type: honeypot, risk-gate, deep-analysis, token-pick, contract-trust

import { useState, useEffect, useCallback, useRef } from "react";
import { ApprovalsPanel, type AuditView } from "@/components/wallet/ApprovalsPanel";
import { ActionStrip } from "@/components/wallet/ActionStrip";
import { useAccount, useReadContracts, useBalance, useReadContract, useWriteContract, useSwitchChain, usePublicClient, useSendTransaction, useCapabilities, useSendCalls, useCallsStatus } from "wagmi";
import { createPublicClient, http, formatUnits, parseUnits, isAddress, namehash, encodeFunctionData, parseEventLogs } from "viem";
import { base } from "viem/chains";
import { QUADRA_FACTORY_V3, QUADRA_V3_ABI, QUADRA_V3_EXPECTS, BLUE_REFERRER, ETH_QUOTE, QUADRA_CRYPTO_QUOTES, resolveQuadraCryptoQuote, ERC20_MIN_ABI, coinProblem, coinContractUri, newSalt, type CoinDraft } from "@/lib/agent-coin";
import { COINBASE_BASE_STOCKS } from "@/lib/base-stocks/coinbase-list";
import { useName } from "@coinbase/onchainkit/identity";
import { YIELD_NETWORKS, ERC20_ABI, AAVE_POOL_ABI, ERC4626_ABI, WITHDRAW_ALL, supplyApyPct, VENUES, VENUE_LIST, type YieldNetwork, type VenueId } from "@/lib/yield-execution";
import { useChat } from "../ChatContext";
import { useBasename } from "@/lib/useBasename";
import { DATA_SUFFIX } from "@/constants/builderCode";
import { useSponsoredGas } from "@/hooks/useSponsoredGas";
import ManagePanel from "@/app/app/b20/ManagePanel";
import { runB20ManageLoad, type ManageData } from "@/app/app/b20/manage-action";
import { ConnectButton } from "@/components/ConnectModal";
import { useLang } from "@/lib/i18n/context";
import { B20_ENABLED, B20_USDC } from "@/lib/orders";
import { encodeTransferWithMemo, isValidMemo, MEMO_MAX_CHARS } from "@/lib/b20/encode";
import { useSpendableBalance } from "@/lib/wallet/useSpendableBalance";
import { resolveSpend } from "@/lib/wallet/read-state";
import { UnverifiedBalance } from "@/components/wallet/UnverifiedBalance";
import { RobinhoodSwapCard, type RobinhoodSwapResult } from "./RobinhoodSwapCard";
// Result shape of the `robinhood_send` marker. The RobinhoodSendCard component
// that used to declare it is DELETED (2026-09-30): chat sends through the
// wallet's own WalletSendCard, below, and by then this type-only import was the
// file's last importer. The shape lives here, the one place that reads it.
interface RobinhoodSendResult {
  kind: "robinhood_send";
  fromAddress?: string;
  toAddress?: string;
  /** ERC-20 contract 0x…, or "ETH" / "NATIVE" for native ETH. */
  token?: string;
  /** Human-readable amount (decimal string). */
  amount?: string | number;
  /** Optional display hint from the LLM. Server verifies via the token contract. */
  tokenSymbol?: string;
  /** Server-side note, e.g. "resolved via …". */
  note?: string;
  /** Server-side error to display inline (e.g. unresolved token). */
  error?: string;
}
import { RobinhoodBridgeCard, type RobinhoodBridgeResult } from "./RobinhoodBridgeCard";
// ─── The wallet's own money cards, mounted in chat (#256/#257, 2026-09-12) ────
//
// "tính năng ở wallet, đều sử dụng được ở chat" — whatever the wallet can do,
// chat can do. These four are the SAME components /app/wallet mounts, not chat
// copies of them, and that is the whole point: two implementations of "send" is
// two places a chain default, a decimals scale or a balance gate can drift, and
// the drift only shows up as money in the wrong place.
//
// It inverts the #107 split (chat cards confirm, wallet cards edit) for exactly
// these four, deliberately. The confirm-only shape assumed the sentence the user
// typed was the whole intent; in practice the model gets the chain or the token
// wrong and the only repair was to retype the sentence and hope. An editor with
// a chain dropdown and a token dropdown is the repair.
//
// What did NOT move: the seeds arm by ADDRESS or by a curated row, never by a
// bare ticker — a ticker names a different token on each chain (CLAUDE.md rule
// 2), so a miss raises a banner and arms NOTHING rather than guessing.
// Aliased because this file still declares its own `SwapCard` — the marker card
// these replace.
//
// Retirement status, MEASURED 2026-09-17 (the commit above promised one commit;
// it took two, and the second could only take part of the list):
//   • bank/RhSendCard      DELETED. Zero importers.
//   • RobinhoodSendCard    DELETED 2026-09-30. Its last importer was the
//                          type-only import here; the shape moved above.
//   • local SendCard       ALIVE, one real consumer: /pay/[address], a public
//                          payment surface. Not retirable without replacing it.
//   • local SwapCard       orphaned export, zero consumers — but it is ~200
//                          lines of money card inside a live file, so it is
//                          filed rather than swept in with an import cleanup.
// The lesson from the first attempt: a comment that promises a follow-up commit
// is not a mechanism. This block states what is measured true today instead.
import WalletSendCard from "@/app/app/bank/WalletSendCard";
import BankSwapCard from "@/app/app/bank/SwapCard";
import BankRhSwapCard from "@/app/app/bank/RhSwapCard";
import BankBridgeCard from "@/app/app/bank/BridgeCard";
import DcaCard, { type DcaResult } from "./DcaCard";
import { HoodArrowCard, type HoodArrowResult } from "./HoodArrowCard";
import { PriceAlertCard, type PriceAlertDraft } from "./PriceAlertCard";
import { DiscoveryCard, discoveryRows, type DiscoveryRow } from "./DiscoveryCard";
import { WALLET_CHAINS } from "@/lib/wallet/chains";

function truncAddr(addr: string, len = 6) {
  if (!addr || addr.length < 12) return addr;
  return `${addr.slice(0, len)}…${addr.slice(-4)}`;
}

// Forward Basename → address resolution. OnchainKit's useAddress proved
// unreliable (returned "not found" for live names like madebyshun.base.eth), so
// we read the verified Base L2 Resolver directly — proven to resolve correctly.
const BASENAME_L2_RESOLVER = "0xC6d566A56A1aFf6508b41f6c90ff131615583BCD" as const;
const RESOLVER_ADDR_ABI = [
  { name: "addr", type: "function", stateMutability: "view",
    inputs: [{ name: "node", type: "bytes32" }], outputs: [{ type: "address" }] },
] as const;
const ZERO_ADDR = "0x0000000000000000000000000000000000000000";

// "shun.base" → "shun.base.eth"; passes through "*.base.eth" / "*.eth".
function basenameToEns(input: string): string | null {
  const n = input.trim().toLowerCase();
  if (!n) return null;
  if (n.endsWith(".base")) return `${n}.eth`;
  if (n.endsWith(".base.eth") || n.endsWith(".eth")) return n;
  return null;
}
function safeNamehash(name: string | null): `0x${string}` | undefined {
  if (!name) return undefined;
  try { return namehash(name); } catch { return undefined; }
}

function ScoreBar({ score, color }: { score: number; color: string }) {
  const pct = Math.max(0, Math.min(100, score));
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1 rounded-full bg-[#1A1A2E] overflow-hidden">
        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="font-mono text-[13px] shrink-0" style={{ color }}>{pct}</span>
    </div>
  );
}

function VerdictBadge({
  verdict, colorMap,
}: {
  verdict: string;
  colorMap: Record<string, { bg: string; text: string; icon: string }>;
}) {
  const s = colorMap[verdict] ?? { bg: "#1E1E32", text: "#94a3b8", icon: "·" };
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono text-[14px] font-bold"
      style={{ background: s.bg, color: s.text }}
    >
      <span>{s.icon}</span>
      {verdict}
    </span>
  );
}

function FlagList({ flags, color }: { flags: string[]; color: string }) {
  if (!flags?.length) return null;
  return (
    <div className="flex flex-col gap-1">
      {flags.slice(0, 4).map((f, i) => (
        <div key={i} className="flex items-start gap-1.5">
          <span style={{ color }} className="mt-0.5 shrink-0 text-[13px]">›</span>
          <span className="font-mono text-[14px] text-slate-400 leading-snug">{f}</span>
        </div>
      ))}
    </div>
  );
}

// ── Shared card wrapper ───────────────────────────────────────────────────────

function Card({ children, accentColor = "#4FC3F7" }: { children: React.ReactNode; accentColor?: string }) {
  return (
    <div
      className="rounded-xl border overflow-hidden my-3"
      style={{ borderColor: `${accentColor}25`, background: `${accentColor}06` }}
    >
      {children}
    </div>
  );
}

function CardHeader({ children, accentColor }: { children: React.ReactNode; accentColor: string }) {
  return (
    <div
      className="flex items-center justify-between px-4 py-3 border-b"
      style={{ borderColor: `${accentColor}20`, background: `${accentColor}10` }}
    >
      {children}
    </div>
  );
}

function CardBody({ children }: { children: React.ReactNode }) {
  return <div className="px-4 py-3 space-y-3">{children}</div>;
}

// ── HoneypotCard ─────────────────────────────────────────────────────────────

interface HoneypotResult {
  verdict?: string;
  confidence?: number;
  /** True when the tax was not read, so `confidence` was capped in the handler. */
  confidence_capped?: boolean;
  is_honeypot?: boolean;
  /** 🔴 `null` when the tax was NOT read — it used to be the string "unknown",
   *  which rendered in a tax field and read as a measurement. A `null` here is
   *  falsy, so a naive `{x && …}` would silently DROP the row and leave the card
   *  looking like a clean scan; the row below renders an explicit unverified
   *  state instead. Do not narrow these back to `string`. */
  sell_tax_estimate?: string | null;
  buy_tax_estimate?: string | null;
  /** "template" = read off the contract. Anything else = not read. */
  tax_read?: "template" | "failed" | "not_applicable";
  has_blacklist?: boolean | null;
  token_template?: string | null;
  red_flags?: string[];
  green_flags?: string[];
  assessment?: string;
  token?: { name?: string; symbol?: string; verified?: boolean; url?: string };
  address?: string;
  /** Appended by the handler when the address has bytecode on RH 4663. */
  hint?: { found_on_chain?: number; chain?: string; explorer?: string; note?: string };
}

const HONEYPOT_COLORS: Record<string, { bg: string; text: string; icon: string }> = {
  SAFE:        { bg: "#16a34a15", text: "#4ade80", icon: "✓" },
  SUSPICIOUS:  { bg: "#d9770615", text: "#fb923c", icon: "⚠" },
  HONEYPOT:    { bg: "#dc262615", text: "#f87171", icon: "✕" },
  NOT_A_TOKEN: { bg: "#1E1E3215", text: "#94a3b8", icon: "·" },
  // The tax could not be read: no measured basis to call it safe or not (W0-19).
  UNKNOWN:     { bg: "#1E1E3215", text: "#cbd5e1", icon: "?" },
};

export function HoneypotCard({ result }: { result: HoneypotResult }) {
  const verdict   = result.verdict ?? "SUSPICIOUS";
  const color     = HONEYPOT_COLORS[verdict]?.text ?? "#94a3b8";
  const accentColor = verdict === "SAFE" ? "#4ade80" : verdict === "HONEYPOT" ? "#f87171" : verdict === "NOT_A_TOKEN" ? "#64748b" : "#fb923c";
  const url       = result.token?.url ?? (result.address ? `https://basescan.org/address/${result.address}` : undefined);
  // A tax is shown only when it was measured. `tax_read` is authoritative;
  // the string fallback covers a response cached before this field existed.
  const taxWasRead =
    result.tax_read === "template" ||
    (result.tax_read === undefined && typeof result.sell_tax_estimate === "string" && result.sell_tax_estimate !== "unknown");

  return (
    <Card accentColor={accentColor}>
      <CardHeader accentColor={accentColor}>
        <div className="flex items-center gap-3">
          <span className="text-sm">🛡</span>
          <span className="font-mono text-[14px] text-slate-500 tracking-widest uppercase">Honeypot Check</span>
        </div>
        <div className="flex items-center gap-2">
          <VerdictBadge verdict={verdict} colorMap={HONEYPOT_COLORS} />
          {result.confidence !== undefined && (
            <span className="font-mono text-[13px] text-slate-600">{result.confidence}% confidence</span>
          )}
        </div>
      </CardHeader>
      <CardBody>
        {/* Token info */}
        {result.token?.name && (
          <div className="flex items-center gap-2">
            <span className="font-mono text-[14px] text-slate-400">
              {result.token.symbol && <span style={{ color: accentColor }} className="font-bold">${result.token.symbol}</span>}
              {result.token.name && ` · ${result.token.name}`}
            </span>
            {result.address && (
              <span className="font-mono text-[13px] text-slate-600">{truncAddr(result.address)}</span>
            )}
          </div>
        )}

        {/* Tax row. Three distinct states, and the unread one is VISIBLE —
            hiding it is what made a capped scan look like a clean one. */}
        {result.tax_read === "not_applicable" ? null : taxWasRead ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[14px]">
            <span>Buy tax: <span className="text-slate-300">{result.buy_tax_estimate}</span></span>
            <span>Sell tax: <span style={{ color: result.sell_tax_estimate === "0%" ? "#4ade80" : "#fb923c" }}>
              {result.sell_tax_estimate}
            </span></span>
            {result.has_blacklist === true && (
              <span style={{ color: "#fb923c" }}>blacklist: present</span>
            )}
            {result.token_template && (
              <span className="text-slate-600">read from {result.token_template}</span>
            )}
          </div>
        ) : (
          <div className="font-mono text-[14px]" style={{ color: "#fb923c" }}>
            Buy/sell tax: not read — this contract does not expose the tax selectors.
            {result.confidence_capped && <span className="text-slate-600"> Confidence capped.</span>}
          </div>
        )}

        {/* Flags */}
        {!!result.red_flags?.length && <FlagList flags={result.red_flags} color="#f87171" />}
        {!!result.green_flags?.length && <FlagList flags={result.green_flags} color="#4ade80" />}

        {/* Assessment */}
        {result.assessment && (
          <p className="font-mono text-[14px] text-slate-500 leading-relaxed border-t pt-2" style={{ borderColor: `${accentColor}15` }}>
            {result.assessment}
          </p>
        )}

        {/* Cross-chain pointer. The verdict above is about Base and stays that
            way — this only says the address has code on RH 4663. */}
        {result.hint?.explorer && (
          <div className="flex pt-1">
            <a href={result.hint.explorer} target="_blank" rel="noopener noreferrer"
              className="font-mono text-[13px] hover:underline transition-colors"
              style={{ color: "#60a5fa" }}>
              Has bytecode on Robinhood Chain {result.hint.found_on_chain ?? 4663} — view there ↗
            </a>
          </div>
        )}

        {/* Footer */}
        {url && (
          <div className="flex pt-1">
            <a href={url} target="_blank" rel="noopener noreferrer"
              className="font-mono text-[13px] hover:underline transition-colors"
              style={{ color: accentColor }}>
              View on Basescan ↗
            </a>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

// ── RiskGateCard ─────────────────────────────────────────────────────────────

interface RiskGateResult {
  verdict?: string;
  action?: string;
  /** Measured reasons the verdict had (W0-19). */
  verdict_basis?: string[];
  /** A bucket of the verdict; null when nothing was measured. */
  risk_score?: number | null;
  risk_level?: string;
  red_flags?: string[];
  aml_signals?: string[];
  assessment?: string;
  transaction?: { action?: string; to?: string; hasCalldata?: boolean };
  target?: { isContract?: boolean; verified?: boolean; contractName?: string; url?: string };
  community?: { known_drainer?: boolean; known_phishing?: boolean; risk_signals?: string[] };
}

const RISKGATE_COLORS: Record<string, { bg: string; text: string; icon: string }> = {
  PROCEED: { bg: "#16a34a15", text: "#4ade80", icon: "✓" },
  CAUTION: { bg: "#d9770615", text: "#fb923c", icon: "⚠" },
  ABORT:   { bg: "#dc262615", text: "#f87171", icon: "✕" },
  // Nothing was measured that could decide it (W0-19).
  UNKNOWN: { bg: "#1E1E3215", text: "#cbd5e1", icon: "?" },
};

export function RiskGateCard({ result }: { result: RiskGateResult }) {
  const verdict     = result.verdict ?? "UNKNOWN";
  const score       = typeof result.risk_score === "number" ? result.risk_score : null;
  const accentColor = verdict === "PROCEED" ? "#4ade80" : verdict === "ABORT" ? "#f87171" : verdict === "UNKNOWN" ? "#cbd5e1" : "#fb923c";
  const url         = result.target?.url;

  return (
    <Card accentColor={accentColor}>
      <CardHeader accentColor={accentColor}>
        <div className="flex items-center gap-3">
          <span className="text-sm">⚠️</span>
          <span className="font-mono text-[14px] text-slate-500 tracking-widest uppercase">Risk Gate</span>
        </div>
        <VerdictBadge verdict={verdict} colorMap={RISKGATE_COLORS} />
      </CardHeader>
      <CardBody>
        {/* Transaction info */}
        <div className="flex flex-wrap gap-3 font-mono text-[14px]">
          {result.transaction?.action && (
            <span className="text-slate-400">Action: <span className="text-slate-200 capitalize">{result.transaction.action}</span></span>
          )}
          {result.transaction?.to && (
            <span className="text-slate-400">To: <span className="text-slate-300">{truncAddr(result.transaction.to)}</span></span>
          )}
          {result.target?.contractName && (
            <span className="text-slate-400">Contract: <span className="text-slate-300">{result.target.contractName}</span></span>
          )}
        </div>

        {/* Risk level — a bucket of the measured verdict; no bar when nothing
            was measured, because a middling bar would read as a measurement. */}
        <div className="space-y-1">
          <div className="flex justify-between font-mono text-[13px] text-slate-600">
            <span>Risk</span>
            <span style={{ color: accentColor }}>{result.risk_level ?? "unknown"}</span>
          </div>
          {score !== null && <ScoreBar score={score} color={accentColor} />}
        </div>

        {/* Why — the measured facts the verdict came from. The old "Known
            drainer" / "Phishing" badges were a model's guess with no list behind
            it, rendered as a finding; they are gone (W0-19). */}
        {!!result.verdict_basis?.length && <FlagList flags={result.verdict_basis} color={accentColor} />}

        {/* Flags */}
        {!!result.red_flags?.length && <FlagList flags={result.red_flags} color="#f87171" />}
        {!!result.aml_signals?.length && <FlagList flags={result.aml_signals} color="#fb923c" />}

        {/* Assessment */}
        {result.assessment && (
          <p className="font-mono text-[14px] text-slate-500 leading-relaxed border-t pt-2" style={{ borderColor: `${accentColor}15` }}>
            {result.assessment}
          </p>
        )}

        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer"
            className="font-mono text-[13px] hover:underline" style={{ color: accentColor }}>
            View on Basescan ↗
          </a>
        )}
      </CardBody>
    </Card>
  );
}

// ── DeepAnalysisCard ──────────────────────────────────────────────────────────

interface DeepAnalysisResult {
  verdict?: string;
  composite_score?: number;
  action?: string;
  address?: string;
  token?: { name?: string; symbol?: string; verified?: boolean; isProxy?: boolean; isContract?: boolean; isToken?: boolean; contractName?: string; url?: string };
  security?: { score?: number; critical_risks?: string[]; positive_signals?: string[]; summary?: string };
  market?: { score?: number; community_trust?: string; narrative?: string; summary?: string };
  fundamentals?: { score?: number; activity_level?: string; age_signal?: string; summary?: string };
}

const DEEP_VERDICT_COLORS: Record<string, { bg: string; text: string; icon: string }> = {
  BULLISH: { bg: "#16a34a15", text: "#4ade80", icon: "↑" },
  NEUTRAL: { bg: "#1e40af15", text: "#60a5fa", icon: "→" },
  BEARISH: { bg: "#dc262615", text: "#f87171", icon: "↓" },
};

export function DeepAnalysisCard({ result }: { result: DeepAnalysisResult }) {
  // EOA or non-token contract (pool/router/multisig): token scoring doesn't
  // apply — render a clean note, not misleading 0/0/0 bars or a BEARISH verdict.
  const notAnalyzable =
    result.verdict === "NOT_A_CONTRACT" ||
    result.verdict === "NOT_A_TOKEN" ||
    result.token?.isContract === false ||
    (result.token?.isContract === true && result.token?.isToken === false);
  if (notAnalyzable) {
    const url = result.token?.url ?? (result.address ? `https://basescan.org/address/${result.address}` : undefined);
    const isEOA = result.verdict === "NOT_A_CONTRACT" || result.token?.isContract === false;
    const chip = isEOA ? "NOT A CONTRACT" : "NOT A TOKEN";
    const fallback = isEOA
      ? "This address is a wallet (EOA), not a smart contract or token — there is no code to audit."
      : "This is a non-token contract (pool / router / multisig) — token-level analysis doesn't apply.";
    return (
      <Card accentColor="#64748b">
        <CardHeader accentColor="#64748b">
          <div className="flex items-center gap-3">
            <span className="text-sm">🔬</span>
            <span className="font-mono text-[14px] text-slate-500 tracking-widest uppercase">Deep Analysis</span>
          </div>
          <span className="font-mono text-[13px] px-2 py-0.5 rounded-full bg-slate-800/60 text-slate-400 border border-slate-700/50">{chip}</span>
        </CardHeader>
        <CardBody>
          {result.token?.contractName && (
            <div className="font-mono text-[14px] text-slate-300">{result.token.contractName}{result.token?.verified ? " · verified ✓" : ""}</div>
          )}
          <p className="font-mono text-[14px] text-slate-400 leading-relaxed">
            {result.security?.summary ?? fallback}
          </p>
          {url && (
            <a href={url} target="_blank" rel="noopener noreferrer"
              className="font-mono text-[13px] hover:underline text-slate-400">
              View on Basescan ↗
            </a>
          )}
        </CardBody>
      </Card>
    );
  }

  const verdict     = result.verdict ?? "NEUTRAL";
  const composite   = result.composite_score ?? 50;
  const accentColor = verdict === "BULLISH" ? "#4ade80" : verdict === "BEARISH" ? "#f87171" : "#60a5fa";
  const secScore    = result.security?.score ?? 0;
  const mktScore    = result.market?.score ?? 0;
  const fundScore   = result.fundamentals?.score ?? 0;
  const url         = result.token?.url ?? (result.address ? `https://basescan.org/address/${result.address}` : undefined);

  return (
    <Card accentColor={accentColor}>
      <CardHeader accentColor={accentColor}>
        <div className="flex items-center gap-3">
          <span className="text-sm">🔬</span>
          <div className="flex flex-col">
            <span className="font-mono text-[14px] text-slate-500 tracking-widest uppercase">Deep Analysis</span>
            {result.token?.symbol && (
              <span className="font-mono text-[15px] font-bold" style={{ color: accentColor }}>
                ${result.token.symbol}
                {result.token?.name ? ` · ${result.token.name}` : ""}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <VerdictBadge verdict={verdict} colorMap={DEEP_VERDICT_COLORS} />
          <span className="font-mono text-[13px] text-slate-600">Score {composite}/100</span>
        </div>
      </CardHeader>
      <CardBody>
        {/* Score bars */}
        <div className="space-y-2">
          <div className="space-y-1">
            <div className="flex justify-between font-mono text-[13px] text-slate-600">
              <span>Security</span>
            </div>
            <ScoreBar score={secScore} color={secScore >= 70 ? "#4ade80" : secScore >= 45 ? "#fb923c" : "#f87171"} />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between font-mono text-[13px] text-slate-600">
              <span>Market</span>
            </div>
            <ScoreBar score={mktScore} color={mktScore >= 70 ? "#4ade80" : mktScore >= 45 ? "#fb923c" : "#f87171"} />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between font-mono text-[13px] text-slate-600">
              <span>Onchain</span>
            </div>
            <ScoreBar score={fundScore} color={fundScore >= 70 ? "#4ade80" : fundScore >= 45 ? "#fb923c" : "#f87171"} />
          </div>
        </div>

        {/* Tags row */}
        <div className="flex flex-wrap gap-1.5">
          {result.token?.verified && (
            <span className="font-mono text-[13px] px-2 py-0.5 rounded-full bg-green-950/40 text-green-400 border border-green-900/40">Verified</span>
          )}
          {result.token?.isProxy && (
            <span className="font-mono text-[13px] px-2 py-0.5 rounded-full bg-yellow-950/40 text-yellow-400 border border-yellow-900/40">Proxy</span>
          )}
          {result.market?.narrative && result.market.narrative !== "unknown" && (
            <span className="font-mono text-[13px] px-2 py-0.5 rounded-full border" style={{ borderColor: `${accentColor}30`, color: accentColor, background: `${accentColor}10` }}>
              {result.market.narrative}
            </span>
          )}
          {result.fundamentals?.activity_level && result.fundamentals.activity_level !== "unknown" && (
            <span className="font-mono text-[13px] px-2 py-0.5 rounded-full border border-slate-700/50 text-slate-500">
              activity: {result.fundamentals.activity_level}
            </span>
          )}
        </div>

        {/* Critical risks */}
        {!!result.security?.critical_risks?.length && (
          <FlagList flags={result.security.critical_risks} color="#f87171" />
        )}

        {/* Security summary */}
        {result.security?.summary && (
          <p className="font-mono text-[14px] text-slate-500 leading-relaxed border-t pt-2" style={{ borderColor: `${accentColor}15` }}>
            {result.security.summary}
          </p>
        )}

        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer"
            className="font-mono text-[13px] hover:underline" style={{ color: accentColor }}>
            View on Basescan ↗
          </a>
        )}
      </CardBody>
    </Card>
  );
}

// ── TokenPickCard ─────────────────────────────────────────────────────────────

interface TokenPickRow {
  token?: string; price?: string; change_24h?: string; change_1h?: string;
  market_cap?: string; cap_tier?: string; liquidity?: string; volume_24h?: string;
  score?: number; signal_type?: string; caution?: string[]; summary?: string; url?: string | null;
}
interface TokenPickResult {
  no_pick?: boolean;
  facts_only?: boolean;
  pick?: TokenPickRow | null;
  near_misses?: { token?: string; score?: number; signal_type?: string; cap_tier?: string; caution?: string[] }[];
  note?: string;
}

/**
 * Facts only (2026-09-30, plan §3 fix 3). This card used to render a trade —
 * thesis, entry, target, size, a red "kill switch" and a conviction badge. The
 * tool no longer returns any of that, so nothing here can look like a call.
 */
export function TokenPickCard({ result }: { result: TokenPickResult }) {
  const accentColor = "#4FC3F7";
  const p = result.pick;

  return (
    <Card accentColor={accentColor}>
      <CardHeader accentColor={accentColor}>
        <div className="flex items-center gap-3">
          <span className="text-sm">📊</span>
          <div>
            <span className="font-mono text-[14px] text-slate-500 tracking-widest uppercase">Top by quality score · Base</span>
            {p?.token && <p className="font-mono text-[16px] font-bold" style={{ color: accentColor }}>${p.token}</p>}
          </div>
        </div>
        {typeof p?.score === "number" && (
          <span className="font-mono text-[13px] px-2.5 py-1 rounded-full border" style={{ color: accentColor, borderColor: `${accentColor}40` }}>
            score {p.score}/100
          </span>
        )}
      </CardHeader>
      <CardBody>
        {result.no_pick || !p ? (
          <p className="font-mono text-[14px] text-slate-500 leading-relaxed">{result.note ?? "No Base token passes the quality filters right now."}</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 font-mono text-[14px]">
              {p.price && <div><span className="text-slate-600">Price</span> <span className="text-slate-300">{p.price}</span></div>}
              {p.change_24h && <div><span className="text-slate-600">24h</span> <span className="text-slate-300">{p.change_24h}</span></div>}
              {p.market_cap && <div><span className="text-slate-600">Mcap</span> <span className="text-slate-300">{p.market_cap}{p.cap_tier ? ` · ${p.cap_tier}` : ""}</span></div>}
              {p.liquidity && <div><span className="text-slate-600">Liquidity</span> <span className="text-slate-300">{p.liquidity}</span></div>}
              {p.volume_24h && <div><span className="text-slate-600">Vol 24h</span> <span className="text-slate-300">{p.volume_24h}</span></div>}
              {p.signal_type && <div><span className="text-slate-600">Signal</span> <span className="text-slate-300">{p.signal_type}</span></div>}
            </div>
            {!!p.caution?.length && <FlagList flags={p.caution} color="#fb923c" />}
            {!!result.near_misses?.length && (
              <p className="font-mono text-[13px] text-slate-500">
                Next: {result.near_misses.map(n => `${n.token} (${n.score})`).join(" · ")}
              </p>
            )}
            {p.url && (
              <a href={p.url} target="_blank" rel="noopener noreferrer" className="font-mono text-[13px] hover:underline" style={{ color: accentColor }}>
                Pool ↗
              </a>
            )}
          </>
        )}
        <p className="font-mono text-[12px] text-slate-600">Facts from live Base pools — not a recommendation to buy or sell.</p>
      </CardBody>
    </Card>
  );
}

// ── ContractTrustCard ─────────────────────────────────────────────────────────

interface ContractTrustResult {
  verdict?: string;
  confidence?: number | null;
  /** Measured reasons the verdict had (W0-19). */
  verdict_basis?: string[];
  headline?: string;
  action?: string;
  summary?: string;
  checklist?: string[];
  address?: string;
  basescan?: { verified?: boolean; contractName?: string; isProxy?: boolean; url?: string };
  security?: { score?: number | null; red_flags?: string[]; green_flags?: string[]; assessment?: string };
  community?: { trust?: string; recognition?: string; verdict?: string };
}

const TRUST_COLORS: Record<string, { bg: string; text: string; icon: string }> = {
  SAFE:     { bg: "#16a34a15", text: "#4ade80", icon: "✓" },
  CAUTION:  { bg: "#d9770615", text: "#fb923c", icon: "⚠" },
  RED_FLAG: { bg: "#dc262615", text: "#f87171", icon: "✕" },
  UNKNOWN:  { bg: "#1E1E3215", text: "#cbd5e1", icon: "?" },
};

export function ContractTrustCard({ result }: { result: ContractTrustResult }) {
  const verdict     = result.verdict ?? "UNKNOWN";
  const accentColor = TRUST_COLORS[verdict]?.text ?? "#94a3b8";
  const url         = result.basescan?.url ?? (result.address ? `https://basescan.org/address/${result.address}` : undefined);

  return (
    <Card accentColor={accentColor}>
      <CardHeader accentColor={accentColor}>
        <div className="flex items-center gap-3">
          <span className="text-sm">🔐</span>
          <div>
            <span className="font-mono text-[14px] text-slate-500 tracking-widest uppercase">Contract Trust</span>
            {result.basescan?.contractName && (
              <p className="font-mono text-[15px] font-bold text-slate-200">{result.basescan.contractName}</p>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <VerdictBadge verdict={verdict} colorMap={TRUST_COLORS} />
          {typeof result.confidence === "number" && (
            <span className="font-mono text-[13px] text-slate-600">{result.confidence}% confidence</span>
          )}
        </div>
      </CardHeader>
      <CardBody>
        {result.headline && (
          <p className="font-mono text-[15px] text-slate-200 font-medium">{result.headline}</p>
        )}

        {/* Why — the measured facts behind the verdict (W0-19). The model's
            "security score" bar is gone: it was the model's own number, drawn
            as if it had been measured. */}
        {!!result.verdict_basis?.length && <FlagList flags={result.verdict_basis} color={accentColor} />}

        {/* Tags */}
        <div className="flex flex-wrap gap-1.5">
          {result.basescan?.verified && (
            <span className="font-mono text-[13px] px-2 py-0.5 rounded-full bg-green-950/40 text-green-400 border border-green-900/40">Verified</span>
          )}
          {result.basescan?.isProxy && (
            <span className="font-mono text-[13px] px-2 py-0.5 rounded-full bg-yellow-950/40 text-yellow-400 border border-yellow-900/40">Proxy</span>
          )}
          {result.community?.recognition && result.community.recognition !== "unknown" && (
            <span className="font-mono text-[13px] px-2 py-0.5 rounded-full border border-slate-700/50 text-slate-500">
              {result.community.recognition.replace(/_/g, " ")}
            </span>
          )}
        </div>

        {/* Red flags */}
        {!!result.security?.red_flags?.length && <FlagList flags={result.security.red_flags} color="#f87171" />}
        {!!result.security?.green_flags?.length && <FlagList flags={result.security.green_flags} color="#4ade80" />}

        {/* Summary */}
        {result.summary && (
          <p className="font-mono text-[14px] text-slate-500 leading-relaxed border-t pt-2" style={{ borderColor: `${accentColor}15` }}>
            {result.summary}
          </p>
        )}

        {/* Checklist */}
        {!!result.checklist?.length && (
          <div className="space-y-1">
            <span className="font-mono text-[13px] text-slate-600 uppercase tracking-wider">Before interacting</span>
            <FlagList flags={result.checklist.slice(0, 3)} color="#94a3b8" />
          </div>
        )}

        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer"
            className="font-mono text-[13px] hover:underline" style={{ color: accentColor }}>
            View on Basescan ↗
          </a>
        )}
      </CardBody>
    </Card>
  );
}

// ── MarketFitCard ─────────────────────────────────────────────────────────────

const VERDICT_COLORS: Record<string, { bg: string; text: string; icon: string }> = {
  GO:    { bg: "#16a34a15", text: "#4ade80", icon: "✓" },
  WAIT:  { bg: "#d9770615", text: "#fb923c", icon: "⏸" },
  PIVOT: { bg: "#dc262615", text: "#f87171", icon: "↻" },
};

function MarketFitCard({ result }: { result: Record<string, unknown> }) {
  const verdict  = String(result.verdict ?? "");
  const score    = Number(result.score ?? result.market_fit_score ?? 0);
  const summary  = String(result.summary ?? result.suggested_change ?? "");
  const risks    = Array.isArray(result.risks) ? result.risks as string[] : [];
  const brief    = result.brief as Record<string, string> | undefined;
  const color    = verdict === "GO" ? "#4ade80" : verdict === "WAIT" ? "#fb923c" : "#f87171";
  return (
    <Card accentColor={color}>
      <CardHeader accentColor={color}>
        <span className="font-mono text-[14px] font-bold text-slate-300">Market Fit</span>
        <div className="flex items-center gap-2">
          <VerdictBadge verdict={verdict || "—"} colorMap={VERDICT_COLORS} />
          {score > 0 && <span className="font-mono text-[13px]" style={{ color }}>{score}/100</span>}
        </div>
      </CardHeader>
      <CardBody>
        {score > 0 && <ScoreBar score={score} color={color} />}
        {brief && (
          <div className="grid grid-cols-1 gap-1.5">
            {Object.entries(brief).slice(0, 3).map(([k, v]) => (
              <div key={k}>
                <p className="font-mono text-[12px] text-slate-600 uppercase tracking-wider">{k}</p>
                <p className="font-mono text-[14px] text-slate-300 leading-snug">{v}</p>
              </div>
            ))}
          </div>
        )}
        {risks.length > 0 && <FlagList flags={risks} color="#fb923c" />}
        {summary && <p className="font-mono text-[14px] text-slate-400 leading-snug">{summary}</p>}
      </CardBody>
    </Card>
  );
}

// ── KeyExposureCard ───────────────────────────────────────────────────────────
//
// Was `QuantumCard`, dispatched on the tool id `hub_quantum` — an id that
// exists nowhere in this repo (not in HUB_TOOLS, TOOL_ENDPOINT, AGENT_TOOLS or
// HANDLERS), so the card could never render. The live tool is `key-exposure`,
// and the old card's field names missed it on EVERY read:
//   vulnerabilityScore / score / quantum_score → riskScore
//   verdict / risk_level                       → riskLevel
//   keyExposed / key_exposed                   → exposed
//   recommendations[]                          → recommendation (a string)
// Wiring the card as-written would therefore have drawn an empty shell over a
// perfectly good EXPOSED/SAFE verdict. Names below match the handler's return.
//
// Deliberately NOT a danger meter: riskScore is a fixed 55/5 and the handler's
// own disclaimer says EXPOSED means "the public key is visible", not "funds are
// at risk". `exposed` is read as tri-state — undefined stays "unknown" instead
// of collapsing into a reassuring "No", since absent data is not a safe result.
function KeyExposureCard({ result }: { result: Record<string, unknown> }) {
  const exposed  = typeof result.exposed === "boolean" ? result.exposed : undefined;
  const verdict  = String(result.riskLevel ?? "");
  const txCount  = typeof result.txCount === "number" ? result.txCount : null;
  const firstAt  = typeof result.firstExposureDate === "string" ? result.firstExposureDate : "";
  const urgency  = String(result.migrationUrgency ?? "");
  const explain  = String(result.explanation ?? "");
  const recommend = String(result.recommendation ?? "");
  const disclaimer = String(result.disclaimer ?? "");
  const color = exposed === undefined ? "#94a3b8" : exposed ? "#fb923c" : "#4ade80";

  return (
    <Card accentColor={color}>
      <CardHeader accentColor={color}>
        <div className="flex items-center gap-3">
          <span className="text-sm">🔑</span>
          <span className="font-mono text-[14px] text-slate-500 tracking-widest uppercase">Key Exposure</span>
        </div>
        {verdict && <span className="font-mono text-[14px] font-bold" style={{ color }}>{verdict}</span>}
      </CardHeader>
      <CardBody>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="font-mono text-[12px] text-slate-600 uppercase">Public key exposed</p>
            <p className="font-mono text-[15px]" style={{ color }}>
              {exposed === undefined ? "unknown" : exposed ? "Yes" : "No"}
            </p>
          </div>
          {txCount !== null && (
            <div>
              <p className="font-mono text-[12px] text-slate-600 uppercase">Transactions sent</p>
              <p className="font-mono text-[15px] text-slate-300">{txCount}</p>
            </div>
          )}
        </div>

        {(firstAt || urgency) && (
          <div className="grid grid-cols-2 gap-3">
            {firstAt && (
              <div>
                <p className="font-mono text-[12px] text-slate-600 uppercase">First send</p>
                <p className="font-mono text-[14px] text-slate-300">{firstAt}</p>
              </div>
            )}
            {urgency && (
              <div>
                <p className="font-mono text-[12px] text-slate-600 uppercase">Migration</p>
                <p className="font-mono text-[14px] text-slate-300">{urgency.replace(/_/g, " ").toLowerCase()}</p>
              </div>
            )}
          </div>
        )}

        {explain && <p className="font-mono text-[14px] text-slate-400 leading-snug">{explain}</p>}
        {recommend && <FlagList flags={[recommend]} color={color} />}
        {disclaimer && (
          <p className="font-mono text-[12px] text-slate-600 leading-snug border-t border-slate-800 pt-2">{disclaimer}</p>
        )}
      </CardBody>
    </Card>
  );
}

// ── BlueStreamCard — live trending/new-pool feed (Base or Robinhood Chain) ────

function BlueStreamCard({ result }: { result: Record<string, unknown> }) {
  const chain = String(result.chain ?? "base");
  const isRobinhood = chain === "robinhood";
  const trending = Array.isArray(result.trending) ? (result.trending as Record<string, unknown>[]) : [];
  const newPools = Array.isArray(result.new_pools) ? (result.new_pools as Record<string, unknown>[]) : [];
  const tvl = result.base_tvl as Record<string, unknown> | null | undefined;
  const errorMsg = typeof result.error === "string" ? result.error : "";

  const renderRow = (p: Record<string, unknown>, i: number) => {
    const change = String(p.change_24h ?? p.change_1h ?? "");
    const isUp = change.startsWith("+");
    const isDown = change.startsWith("-");
    return (
      <a
        key={i}
        href={typeof p.url === "string" ? p.url : undefined}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-between py-1.5 border-b border-slate-800 last:border-0 hover:bg-slate-800/30 -mx-1 px-1 rounded"
      >
        <div className="min-w-0">
          <p className="font-mono text-[14px] text-slate-200 truncate">{String(p.token ?? "")}</p>
          <p className="font-mono text-[12px] text-slate-600 truncate">{String(p.pool ?? "")}</p>
        </div>
        <div className="text-right shrink-0 pl-2">
          <p className="font-mono text-[14px] text-slate-300">{p.price_usd != null ? `$${p.price_usd}` : ""}</p>
          <p className={`font-mono text-[13px] ${isUp ? "text-[#34D399]" : isDown ? "text-red-400" : "text-slate-500"}`}>
            {change || "—"}
          </p>
        </div>
      </a>
    );
  };

  return (
    <Card accentColor={isRobinhood ? "#34D399" : "#4FC3F7"}>
      <CardHeader accentColor={isRobinhood ? "#34D399" : "#4FC3F7"}>
        <span className="font-mono text-[14px] font-bold text-slate-300">
          {isRobinhood ? "🟢 Robinhood Chain Stream" : "🔵 Base Stream"}
        </span>
        {tvl?.usd != null && (
          <span className="font-mono text-[13px] text-slate-500">
            TVL ${Number(tvl.usd).toLocaleString()} {tvl.change_1d ? `(${tvl.change_1d} 1d)` : ""}
          </span>
        )}
      </CardHeader>
      <CardBody>
        {errorMsg && <p className="font-mono text-[14px] text-slate-400">{errorMsg}</p>}
        {trending.length > 0 && (
          <div className="mb-2">
            <p className="font-mono text-[12px] text-slate-600 uppercase mb-1">Trending</p>
            {trending.slice(0, 5).map(renderRow)}
          </div>
        )}
        {newPools.length > 0 && (
          <div>
            <p className="font-mono text-[12px] text-slate-600 uppercase mb-1">New Pools</p>
            {newPools.slice(0, 5).map(renderRow)}
          </div>
        )}
        {!errorMsg && trending.length === 0 && newPools.length === 0 && (
          <p className="font-mono text-[14px] text-slate-500">No live data right now.</p>
        )}
      </CardBody>
    </Card>
  );
}

// ── Router — pick the right card for a tool ───────────────────────────────────

// ── Portfolio card (live, client-side) ────────────────────────────────────────
// Rendered for the `show_portfolio` marker tool. Reads the connected wallet's
// Base balances directly via wagmi (read-only, no signing) so the number is
// live rather than a server snapshot. Mirrors the dashboard's token set.

const PORTFOLIO_TOKENS = [
  { sym: "BLUEAGENT", address: "0xf895783b2931c919955e18b5e3343e7c7c456ba3", decimals: 18, color: "#4FC3F7" },
  { sym: "USDC",  address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6,  color: "#22C55E" },
  { sym: "WETH",  address: "0x4200000000000000000000000000000000000006", decimals: 18, color: "#A78BFA" },
  { sym: "cbBTC", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8,  color: "#F59E0B" },
  { sym: "AERO",  address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", decimals: 18, color: "#F472B6" },
] as const;

const ERC20_BALANCE_ABI = [
  { name: "balanceOf", type: "function", stateMutability: "view",
    inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

function fmtTokenAmt(n: number, decimals: number): string {
  if (n === 0) return "0";
  if (decimals <= 6)  return n.toFixed(2);
  if (n >= 1_000)     return (n / 1_000).toFixed(2) + "K";
  if (n >= 1)         return n.toFixed(4);
  return n.toFixed(6);
}

function PortfolioCard() {
  const { address, isConnected } = useAccount();
  // Both queries are bound WHOLE. Destructuring `{ data }` alone throws away the
  // difference between "still reading" and "could not read", and this card then
  // spent both of them the same way: a greyed-out cell that reads as "you hold
  // none of this". It signs nothing, so no funds were at risk — but it is the
  // same defect as the spend gates below, one severity down, and the footer was
  // calling the result "Live on-chain balances" either way.
  const nativeQ = useBalance({ address });
  const tokensQ = useReadContracts({
    contracts: PORTFOLIO_TOKENS.map(t => ({
      address:      t.address as `0x${string}`,
      abi:          ERC20_BALANCE_ABI,
      functionName: "balanceOf",
      args:         address ? [address] : undefined,
    })),
    query: { enabled: !!address },
  });
  const native = nativeQ.data;
  // `isPending`, not `isLoading`. `isLoading` is `isPending && isFetching`, so it
  // goes FALSE the moment a read errors out — which would put a failed read back
  // in the same bucket as a finished one. Both queries are enabled here (the
  // no-address case returns above), so `isPending` means exactly "no answer yet".
  const reading = nativeQ.isPending || tokensQ.isPending;

  if (!isConnected || !address) {
    return (
      <div className="mt-2 rounded-xl border border-[#1A1A2E] bg-[#0a0a0f] p-3 font-mono text-[14px] text-slate-500">
        Connect a wallet to see your Base portfolio.
      </div>
    );
  }

  // Scale comes from the response, not from a literal. `useBalance` reports the
  // coin's own decimals; the fallback is only ever read when `native` is absent,
  // in which case `amt` is null and no formatting happens.
  const ethDec = native?.decimals ?? base.nativeCurrency.decimals;
  const eth = native ? Number(formatUnits(native.value, ethDec)) : null;
  const rows = [
    { sym: "ETH", color: "#627EEA", decimals: ethDec, amt: eth },
    ...PORTFOLIO_TOKENS.map((t, i) => {
      const raw = tokensQ.data?.[i]?.result as bigint | undefined;
      return { sym: t.sym, color: t.color, decimals: t.decimals,
               amt: raw !== undefined ? Number(formatUnits(raw, t.decimals)) : null };
    }),
  ];
  // How much of this portfolio we actually read. Counted, not assumed — the
  // footer below is the card's claim about itself and it has to be true.
  const unread = rows.filter(r => r.amt === null).length;

  return (
    <div className="mt-2 rounded-xl border border-[#1A1A2E] bg-[#0a0a0f] p-3.5">
      <div className="flex items-center justify-between mb-3">
        <span className="font-mono text-[13px] text-slate-500 tracking-widest font-bold">PORTFOLIO · BASE</span>
        <span className="font-mono text-[12px] text-slate-700">{truncAddr(address)}</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {rows.map(t => {
          // An UNREAD balance is not a zero one. `!t.amt` treated them alike, so
          // a failed read got the dimmed "you hold none of this" styling while
          // the value beside it honestly said "—".
          const isZero = t.amt !== null && t.amt === 0;
          return (
            <div key={t.sym}
              className={`rounded-lg border p-2 ${isZero ? "border-[#1A1A2E]/40 bg-[#0a0a0f]/40 opacity-50" : "border-[#1A1A2E] bg-[#0d0d12]"}`}>
              <div className="font-mono text-[12px] tracking-widest font-bold mb-0.5" style={{ color: t.color }}>{t.sym}</div>
              <div className="font-mono text-[15px] font-bold text-white leading-none truncate">
                {reading && t.amt === null ? "…" : t.amt === null ? "—" : fmtTokenAmt(t.amt, t.decimals)}
              </div>
            </div>
          );
        })}
      </div>
      <p className="font-mono text-[12px] text-slate-700 mt-2.5">
        {reading
          ? "Reading on-chain balances…"
          : unread > 0
          ? `${rows.length - unread}/${rows.length} balances read · ${unread} unread, shown as —`
          : "Live on-chain balances · read-only"}
      </p>
    </div>
  );
}

// Rendered for the `prepare_yield` marker. NON-custodial move-to-yield: the user
// signs supply/withdraw on the chosen venue (Aave v3 or Morpho) from their OWN
// wallet via wagmi. Verified addresses (see lib/yield-execution). Best-rate
// router: pick a venue, the card builds the right protocol calls.
// ── B20 Manage (reuses ManagePanel: full mint/burn/pause/policy/role/cap) ──────
// check_memo result — server-read of the B20 Memo(address,bytes32) event on a tx.
// Inline, read-only card (no signing): shows the decoded memo + caller + tx link.
interface MemoResultData {
  found?:   boolean;
  memo?:    string;
  caller?:  string | null;
  txHash?:  string;
  network?: string;
  txUrl?:   string;
  status?:  "found" | "no_memo" | "pending" | "invalid";
}

function MemoResultCard({ result }: { result: MemoResultData }) {
  const found  = !!result.found;
  const status = result.status ?? (found ? "found" : "no_memo");
  const caller = (result.caller ?? "").trim();
  const txUrl  = result.txUrl;

  const label =
    status === "invalid" ? "Invalid transaction hash"
    : status === "pending" ? "Transaction not found or not yet mined"
    : !found ? "No memo found in this transaction"
    : null;

  return (
    <div className="mt-2 rounded-xl border border-[#1A1A2E] bg-[#0a0a0f] px-3.5 py-3">
      {found ? (
        <>
          <div className="flex items-center gap-2">
            <span className="text-base leading-none">🔖</span>
            <span className="font-mono text-[13px] text-slate-500 tracking-widest font-bold">MEMO</span>
            <span className="font-mono text-[16px] text-[#4FC3F7] break-all">{result.memo}</span>
          </div>
          {caller && (
            <div className="font-mono text-[14px] text-slate-500 mt-1.5">
              Caller {caller.slice(0, 6)}…{caller.slice(-4)}
            </div>
          )}
          {txUrl && (
            <a
              href={txUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block font-mono text-[14px] text-slate-400 hover:text-[#4FC3F7] mt-1.5"
            >
              View tx ↗
            </a>
          )}
        </>
      ) : (
        <div className="flex items-center gap-2">
          <span className="text-base leading-none">{status === "invalid" ? "⚠️" : "∅"}</span>
          <span className="font-mono text-xs text-slate-400">{label}</span>
          {txUrl && status !== "invalid" && (
            <a
              href={txUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-[14px] text-slate-500 hover:text-[#4FC3F7]"
            >
              tx ↗
            </a>
          )}
        </div>
      )}
    </div>
  );
}

// check_authorization result — server-read of a B20 token's policy: is `account`
// allowed for a scope (sender/receiver/executor/mint_receiver)? Inline, read-only.
interface AuthorizationResultData {
  authorized?:           boolean | null;
  token?:                string;
  account?:              string;
  accountInput?:         string;
  resolvedFromBasename?: boolean;
  scope?:                string;
  scopeLabel?:           string;
  policyId?:             string;
  policyKind?:           "open" | "blocked" | "custom" | "unknown";
  network?:              string;
  status?:               string;
  message?:              string;
  explorerUrl?:          string;
}

function AuthorizationResultCard({ result }: { result: AuthorizationResultData }) {
  const determined = result.status === "authorized" || result.status === "denied";
  const allowed    = result.authorized === true;
  const accent     = !determined ? "#64748b" : allowed ? "#22C55E" : "#EF4444";
  const icon       = !determined ? "ℹ" : allowed ? "✓" : "✗";
  const acct       = (result.account ?? "").trim();
  const acctShort  = /^0x[a-fA-F0-9]{40}$/.test(acct) ? `${acct.slice(0, 6)}…${acct.slice(-4)}` : acct;
  const headline   = !determined
    ? "Authorization unknown"
    : allowed ? "Authorized" : "Not authorized";

  return (
    <div className="mt-2 rounded-xl border bg-[#0a0a0f] px-3.5 py-3"
      style={{ borderColor: `${accent}35` }}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-mono text-sm font-bold shrink-0" style={{ color: accent }}>{icon}</span>
        <span className="font-mono text-[16px] font-bold" style={{ color: accent }}>{headline}</span>
        {result.scopeLabel && (
          <span className="font-mono text-[13px] px-1.5 py-0.5 rounded-full border text-slate-400 border-[#1A1A2E]">
            {result.scopeLabel}
          </span>
        )}
        {result.policyKind && result.policyKind !== "unknown" && (
          <span className="font-mono text-[13px] text-slate-500">
            {result.policyKind === "open" ? "ALWAYS_ALLOW"
              : result.policyKind === "blocked" ? "ALWAYS_BLOCK"
              : `policy #${result.policyId ?? "?"}`}
          </span>
        )}
      </div>
      {acctShort && (
        <div className="font-mono text-[14px] text-slate-400 mt-1.5 break-all">
          {acctShort}
          {result.resolvedFromBasename && result.accountInput && (
            <span className="text-slate-600"> · {result.accountInput}</span>
          )}
        </div>
      )}
      {result.message && (
        <p className="font-mono text-[14px] text-slate-500 leading-relaxed mt-1.5">{result.message}</p>
      )}
      {result.explorerUrl && result.status !== "invalid_token" && (
        <a href={result.explorerUrl} target="_blank" rel="noopener noreferrer"
          className="inline-block font-mono text-[14px] text-slate-400 hover:text-[#4FC3F7] mt-1.5">
          Token on Basescan ↗
        </a>
      )}
    </div>
  );
}

// Read-only wallet balance — connected wallet's live ETH + major token amounts
// on Base. No signing, no price feed (honest: raw on-chain amounts only).
interface WalletHoldingView {
  symbol:    string;
  name?:     string;
  address:   string;
  amount:    string;
  raw:       string;
  decimals?: number;
  isNative?: boolean;
  isB20?:    boolean;
  usdValue?: number;
  logo?:     string;
}
interface WalletResultData {
  connected?:  boolean;
  address?:    string;
  network?:    "mainnet" | "sepolia";
  explorer?:   string;
  addressUrl?: string;
  source?:     "moralis" | "discovery" | "rpc";
  partial?:    boolean;
  /** Why the list may be short, in the reader's own words. Rendered verbatim —
   *  the card cannot tell which of three sources answered, and only one of them
   *  is "majors only" or has anything to do with Moralis. */
  partialReason?: string;
  holdings?:   WalletHoldingView[];
  /** Robinhood Chain holdings — added by the check_wallet handler (Blockscout). */
  robinhoodHoldings?: WalletHoldingView[];
  error?:      string;
}

function fmtUsdSmall(n?: number): string | null {
  if (n == null || !Number.isFinite(n) || n <= 0) return null;
  if (n >= 1000) return "$" + (n / 1000).toFixed(1) + "K";
  if (n >= 1)    return "$" + n.toFixed(2);
  return "$" + n.toFixed(4);
}

// Connected-wallet portfolio card (check_wallet). Lists tokens held (balance > 0)
// on BOTH Base (Moralis) AND Robinhood Chain (Blockscout). Small-dust filter:
// tokens with usdValue < $1 are hidden by default — user can toggle "show all"
// to see the long tail (airdrop dust, illiquid tokens, unknown-price tokens).
// Honest: only real holdings, never fabricates. B20 tokens badged + linked.
const DUST_USD_THRESHOLD = 1;

/**
 * Keep the row when EITHER:
 *  - it's the native chain currency (ETH — always relevant), OR
 *  - it has a known USD value >= threshold.
 * Tokens with unknown USD (rate missing) are dust-filtered too — the user's
 * screenshot showed those as the majority of noise (airdrops without indexed price).
 */
function isDust(h: WalletHoldingView): boolean {
  if (h.isNative) return false;
  if (typeof h.usdValue === "number" && h.usdValue >= DUST_USD_THRESHOLD) return false;
  return true;
}

function WalletCard({ result }: { result: WalletResultData }) {
  const { t } = useLang();
  const [showAll, setShowAll] = useState(false);
  const baseLabel = result.network === "mainnet" ? "Base Mainnet" : "Base Sepolia";
  const addr = (result.address ?? "").trim();

  if (result.connected === false) {
    return (
      <div className="mt-2 rounded-xl border border-[#1A1A2E] bg-[#0a0a0f] px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="text-base leading-none">🔌</span>
          <span className="font-mono text-xs text-slate-400">{t("balance_card.connect_first")}</span>
        </div>
      </div>
    );
  }

  const baseHoldings = result.holdings ?? [];
  const rhHoldings   = result.robinhoodHoldings ?? [];
  const totalCount   = baseHoldings.length + rhHoldings.length;

  if (result.error && totalCount === 0) {
    return (
      <div className="mt-2 rounded-xl border border-[#EF444430] bg-[#0a0a0f] px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="text-base leading-none">⚠️</span>
          <span className="font-mono text-xs text-[#EF4444]">{result.error}</span>
        </div>
      </div>
    );
  }

  // Apply dust filter unless user toggled off.
  const visibleBase = showAll ? baseHoldings : baseHoldings.filter(h => !isDust(h));
  const visibleRh   = showAll ? rhHoldings   : rhHoldings.filter(h => !isDust(h));
  const hiddenCount = (baseHoldings.length - visibleBase.length) + (rhHoldings.length - visibleRh.length);

  function renderHolding(h: WalletHoldingView, i: number) {
    const usd = fmtUsdSmall(h.usdValue);
    const sym = (
      <span className="font-mono text-[14px] text-slate-300 flex items-center gap-1">
        {h.symbol}
        {h.isB20 && (
          <span className="text-[12px] px-1 py-px rounded bg-[#4FC3F715] text-[#4FC3F7] border border-[#4FC3F730]">🟦 B20</span>
        )}
      </span>
    );
    return (
      <div key={`${h.address}-${i}`} className="flex items-center justify-between">
        {h.isB20 && h.address ? (
          <a href={`/app/b20?address=${h.address}`} className="hover:opacity-80">{sym}</a>
        ) : sym}
        <span className="font-mono text-[16px] text-slate-200 flex items-baseline gap-2">
          {usd && <span className="text-[12px] text-slate-600">{usd}</span>}
          {h.amount}
        </span>
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-xl border border-[#1A1A2E] bg-[#0a0a0f] px-3.5 py-3">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-base leading-none">💰</span>
        {addr && (
          <span className="font-mono text-[14px] text-slate-400">{addr.slice(0, 6)}…{addr.slice(-4)}</span>
        )}
        {hiddenCount > 0 && (
          <button
            onClick={() => setShowAll(v => !v)}
            className="ml-auto font-mono text-[12px] text-slate-500 hover:text-slate-300 underline decoration-dotted underline-offset-2"
          >
            {showAll ? `Hide dust (<$${DUST_USD_THRESHOLD})` : `Show ${hiddenCount} more`}
          </button>
        )}
      </div>

      {/* Base chain leg */}
      <div className="flex items-center gap-1.5 mb-1">
        <span className="w-1.5 h-1.5 rounded-full bg-[#0052FF]" />
        <span className="font-mono text-[13px] text-slate-500">{baseLabel}</span>
        <span className="font-mono text-[12px] text-slate-700">· {baseHoldings.length} token{baseHoldings.length === 1 ? "" : "s"}</span>
      </div>
      {visibleBase.length === 0 ? (
        <div className="font-mono text-[13px] text-slate-600 py-0.5 mb-2">
          {baseHoldings.length === 0 ? `No tokens on ${baseLabel}.` : `All ${baseHoldings.length} token(s) filtered as dust.`}
        </div>
      ) : (
        <div className="space-y-1 mb-3">
          {visibleBase.map(renderHolding)}
        </div>
      )}

      {/* Robinhood Chain leg */}
      <div className="flex items-center gap-1.5 mb-1">
        <span className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
        <span className="font-mono text-[13px] text-slate-500">Robinhood Chain</span>
        <span className="font-mono text-[12px] text-slate-700">· {rhHoldings.length} token{rhHoldings.length === 1 ? "" : "s"}</span>
      </div>
      {visibleRh.length === 0 ? (
        <div className="font-mono text-[13px] text-slate-600 py-0.5">
          {rhHoldings.length === 0 ? "No tokens on Robinhood Chain." : `All ${rhHoldings.length} token(s) filtered as dust.`}
        </div>
      ) : (
        <div className="space-y-1">
          {visibleRh.map(renderHolding)}
        </div>
      )}

      {result.partial && (
        <p className="font-mono text-[12px] text-slate-600 mt-2">
          Base: {result.partialReason ?? "this list may be incomplete — other tokens may be held here."}
        </p>
      )}
      {result.addressUrl && (
        <div className="flex items-center gap-3 mt-2">
          <a
            href={result.addressUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block font-mono text-[13px] text-slate-500 hover:text-[#4FC3F7]"
          >
            Base ↗
          </a>
          {addr && (
            <a
              href={`https://robinhoodchain.blockscout.com/address/${addr}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block font-mono text-[13px] text-slate-500 hover:text-[#34D399]"
            >
              Robinhood ↗
            </a>
          )}
        </div>
      )}
    </div>
  );
}

// Anti-pattern killer: chat "mint X" must open a wallet-signing panel, never
// emit cast / --private-key / Basescan-write text. Loads on-chain state + the
// connected wallet's roles, then renders the SAME role-gated ManagePanel as
// /app/b20 (compact mode). Every action is signed in the user's own wallet.
interface B20ManageResult { address?: string; network?: string; memo?: string }

function B20ManageCard({ result }: { result: B20ManageResult }) {
  const token = (result.address ?? "").trim();
  const network: "mainnet" | "sepolia" = result.network === "sepolia" ? "sepolia" : "mainnet";
  const validToken = /^0x[a-fA-F0-9]{40}$/.test(token);

  const { address } = useAccount();
  const [data,    setData]    = useState<ManageData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState("");

  const load = useCallback(() => {
    if (!validToken || !address) return;
    setLoading(true); setError("");
    runB20ManageLoad(token, address, network)
      .then((d) => setData(d))
      .catch((e) => setError((e as Error)?.message ?? "Load failed"))
      .finally(() => setLoading(false));
  }, [token, address, network, validToken]);

  useEffect(() => { load(); }, [load]);

  const netLabel = network === "mainnet" ? "BASE" : "SEPOLIA";

  return (
    <div className="mt-2 rounded-xl border border-[#1A1A2E] bg-[#0a0a0f] p-3.5">
      <div className="font-mono text-[13px] text-slate-500 tracking-widest font-bold mb-2">
        B20 MANAGE · {netLabel}
      </div>
      <div className="font-mono text-[14px] text-slate-400 mb-3 break-all">
        {validToken ? token : <span className="text-[#EF4444]">No token address provided</span>}
      </div>

      {/* Connect gate */}
      {validToken && !address && (
        <div className="rounded-xl border border-[#1A1A2E] bg-[#070710] px-4 py-5 text-center">
          <p className="font-mono text-xs text-slate-500 mb-3">Connect your wallet to manage this token</p>
          <div className="flex justify-center">
            <ConnectButton label="Connect Wallet" />
          </div>
        </div>
      )}

      {/* Loading */}
      {validToken && address && loading && (
        <div className="flex items-center gap-2 px-1 py-3">
          <span className="w-1.5 h-1.5 rounded-full bg-[#4FC3F7] animate-pulse shrink-0" />
          <span className="font-mono text-xs text-slate-500">Loading roles + on-chain state…</span>
        </div>
      )}

      {/* Error */}
      {validToken && address && error && !loading && (
        <div className="rounded-xl border border-[#EF444430] bg-[#EF444408] px-4 py-3">
          <p className="font-mono text-xs text-[#EF4444]">{error}</p>
          <button onClick={load} className="font-mono text-[13px] text-slate-500 hover:text-slate-300 mt-2 transition-colors">
            Retry
          </button>
        </div>
      )}

      {/* Not a B20 token */}
      {validToken && address && data && !loading && !data.inspect.isB20 && (
        <div className="rounded-xl border border-[#F59E0B30] bg-[#F59E0B08] px-4 py-3">
          <p className="font-mono text-xs text-[#F59E0B]">
            Not a B20 token on {network}. Check the address or switch network.
          </p>
        </div>
      )}

      {/* Role-gated manage panel — wallet-signed. compact=true → mint/burn/pause in chat;
          policy/role/cap/metadata live in the full /app/b20 Manage tab. */}
      {validToken && address && data && !loading && data.inspect.isB20 && (
        <ManagePanel
          token={token}
          network={network}
          inspect={data.inspect}
          roles={data.roles}
          scopeHashes={data.scopeHashes}
          balance={data.balance}
          onRefresh={load}
          compact={true}
          initialMemo={result.memo}
        />
      )}
    </div>
  );
}

interface YieldMoveResult { action?: string; amount?: number | string; network?: string }

export function MoveToYieldCard({ result, account, withdrawOnly = false }: { result: YieldMoveResult; account?: `0x${string}`; withdrawOnly?: boolean }) {
  // `account` is the connected wallet, passed in by the host (chat dispatcher
  // reads it from useChat; the /app/bank dashboard reads it from useAccount) so
  // the card works both inside and outside the chat. wagmi hooks below still
  // drive the actual signing.
  //
  // `withdrawOnly` locks the card to the exit: the Supply/Withdraw toggle is not
  // rendered and `action` can never leave "withdraw". The Wallet passes it
  // because new yield deposits are deferred to phase 2 while existing positions
  // must stay withdrawable; chat's prepare_yield tool leaves it off.
  const address = account;
  const isConnected = !!account;
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();

  const [venue,   setVenue]   = useState<VenueId>("aave");
  const [action,  setAction]  = useState<"supply" | "withdraw">(withdrawOnly || result.action === "withdraw" ? "withdraw" : "supply");
  const [network, setNetwork] = useState<YieldNetwork>(result.network === "base" ? "base" : "baseSepolia");
  const [amount,  setAmount]  = useState<string>(
    result.amount != null && (typeof result.amount === "number" || typeof result.amount === "string") ? String(result.amount) : "");
  const [all,  setAll]  = useState(false);
  const [step, setStep] = useState<"idle" | "switching" | "approving" | "supplying" | "withdrawing" | "done" | "error">("idle");
  const [err,  setErr]  = useState("");
  const [txHash, setTxHash] = useState<string>("");

  // #4 Best-rate routing — live curated USDC lending APYs across Base venues from
  // DefiLlama. Drives both the comparison panel and the per-venue APY display.
  type Rate = { project: string; label: string; apy: number; executable: boolean };
  const [rates, setRates] = useState<Rate[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/yield/rates")
      .then(r => r.json())
      .then(d => { if (!cancelled) setRates((d?.rates as Rate[]) ?? []); })
      .catch(() => { if (!cancelled) setRates([]); });
    return () => { cancelled = true; };
  }, []);

  const net = YIELD_NETWORKS[network];
  const chainId = net.chainId;
  const vcfg = VENUES[venue];
  const vnet = vcfg.nets[network];            // venue addresses on this network (or undefined)
  const isAave = vcfg.protocol === "aave";
  const publicClient = usePublicClient({ chainId });

  // Picking a venue not on the current network auto-switches the network.
  function pickVenue(v: VenueId) {
    setVenue(v); setStep("idle"); setErr("");
    if (!VENUES[v].nets[network]) setNetwork(Object.keys(VENUES[v].nets)[0] as YieldNetwork);
  }
  // Switching to a network the venue doesn't support falls back to Aave.
  useEffect(() => { if (!VENUES[venue].nets[network]) setVenue("aave"); }, [network, venue]);

  // #1 Position — Aave: aToken.balanceOf (rebases). Morpho: vault.maxWithdraw
  // (USDC-equivalent of your shares). Both in the underlying's units.
  //
  // These are POSITION reads, not wallet-balance reads, so they stay hand-rolled
  // rather than going through useSpendableBalance. What they do NOT get to keep
  // is the half-answer: a withdraw is gated on the position, so the whole query
  // is bound here and its pending/error state is read, not just `.data`.
  const aaveQ = useReadContract({
    address: vnet?.receipt, abi: ERC20_ABI, functionName: "balanceOf",
    args: address ? [address] : undefined, chainId,
    query: { enabled: !!address && isAave && !!vnet },
  });
  // APY only — this one gates nothing, so a failed read degrades to "—".
  const { data: reserve } = useReadContract({
    address: vnet?.target, abi: AAVE_POOL_ABI, functionName: "getReserveData",
    args: vnet ? [vnet.usdc] : undefined, chainId,
    query: { enabled: isAave && !!vnet },
  });
  const morphoQ = useReadContract({
    address: vnet?.target, abi: ERC4626_ABI, functionName: "maxWithdraw",
    args: address ? [address] : undefined, chainId,
    query: { enabled: !!address && !isAave && !!vnet },
  });
  const morphoSharesQ = useReadContract({
    address: vnet?.receipt, abi: ERC20_ABI, functionName: "balanceOf",
    args: address ? [address] : undefined, chainId,
    query: { enabled: !!address && !isAave && !!vnet },
  });

  // Basename identity + spendable wallet USDC. The hook also supplies the USDC
  // SCALE, read from the token — which retires the three written-down copies
  // this card used to carry (two bare `6`s below and a `usdcDecimals ?? 6`).
  // Position and wallet share that scale, so a decimals read that failed makes
  // both unknown, which is exactly right: neither is a quantity without it.
  const { name: fromName } = useBasename(address);
  const bal = useSpendableBalance({ holder: address, native: false, token: vnet?.usdc, chainId });
  const walletUsdc = bal.balance;
  const usdcDec = bal.decimals;

  const position = usdcDec == null ? null : isAave
    ? (aaveQ.data != null ? Number(formatUnits(aaveQ.data as bigint, usdcDec)) : null)
    : (morphoQ.data != null ? Number(formatUnits(morphoQ.data as bigint, usdcDec)) : null);
  const venueRate = rates?.find(r => r.project === vcfg.llamaProject)?.apy ?? null;
  const apy = isAave && reserve
    ? supplyApyPct((reserve as { currentLiquidityRate: bigint }).currentLiquidityRate)
    : venueRate;

  const posQ = isAave ? aaveQ : morphoQ;
  const refetchPos = () => { void posQ.refetch(); if (!isAave) void morphoSharesQ.refetch(); void bal.refetch(); };

  const maxFor = action === "supply" ? walletUsdc : position; // supply caps at wallet, withdraw at position
  function setMax() { if (maxFor != null) setAmount(String(maxFor)); } // the Max chip only renders when maxFor != null

  const amt = parseFloat(amount);
  const withdrawAll = action === "withdraw" && all;
  // Supply spends the WALLET, withdraw spends the POSITION — different reads,
  // one gate. "Withdraw all" names no amount so it can never be over, but it
  // still needs a position that was actually read: `redeem` against an unread
  // share balance is the same signature on the same missing evidence.
  const gate = resolveSpend({
    loading:  action === "supply" ? bal.loading  : bal.loading || posQ.isLoading,
    received: action === "supply" ? bal.received : bal.received && !posQ.isPending,
    failed:   action === "supply" ? bal.failed
      : bal.failed || posQ.isError || (!posQ.isPending && position == null),
    over: !withdrawAll && maxFor != null && amt > maxFor,
  });
  const overMax = gate === "insufficient";
  const valid = !!vnet && gate === "ok" && (withdrawAll || amt > 0);
  const busy = step === "switching" || step === "approving" || step === "supplying" || step === "withdrawing";

  async function run() {
    if (!address) { setErr("Connect your wallet first"); setStep("error"); return; }
    if (!vnet)    { setErr(`${vcfg.short} isn't available on ${net.short}`); setStep("error"); return; }
    // Gate BEFORE the form check, and before anything is signed. It runs ahead
    // of `!valid` on purpose: "we couldn't read your position" is a truer thing
    // to say than "enter an amount", and `valid` folds the gate in, so checking
    // it first would leave nothing here to narrow.
    if (gate !== "ok" || usdcDec == null) {
      setErr(gate === "insufficient"
          ? (action === "supply" ? "Exceeds your wallet USDC" : "Exceeds your position")
        : gate === "reading" ? "Still reading your balance — one moment"
        : `Couldn't read your ${action === "supply" ? "wallet USDC" : "position"} — refusing to sign against a figure we don't have`);
      setStep("error"); return;
    }
    if (!valid)   { setErr("Enter an amount"); setStep("error"); return; }
    setErr(""); setTxHash("");
    try {
      setStep("switching");
      await switchChainAsync({ chainId });
      // Scale read from the token, not from config — same number the balance
      // above was scaled by, so the amount checked and the amount signed agree.
      const value = withdrawAll ? WITHDRAW_ALL : parseUnits(String(amt), usdcDec);

      if (action === "supply") {
        setStep("approving");
        const approveHash = await writeContractAsync({
          address: vnet.usdc, abi: ERC20_ABI, functionName: "approve",
          args: [vnet.spender, value], chainId,
        });
        await publicClient?.waitForTransactionReceipt({ hash: approveHash });
        setStep("supplying");
        const supplyHash = isAave
          ? await writeContractAsync({ address: vnet.target, abi: AAVE_POOL_ABI, functionName: "supply",  args: [vnet.usdc, value, address, 0], chainId })
          : await writeContractAsync({ address: vnet.target, abi: ERC4626_ABI,   functionName: "deposit", args: [value, address], chainId });
        setTxHash(supplyHash); setStep("done");
      } else {
        setStep("withdrawing");
        let wHash: `0x${string}`;
        if (isAave) {
          wHash = await writeContractAsync({ address: vnet.target, abi: AAVE_POOL_ABI, functionName: "withdraw", args: [vnet.usdc, value, address], chainId });
        } else if (withdrawAll) {
          // ERC-4626 has no "max" sentinel — redeem the full share balance.
          // `?? 0n` used to collapse "read it, you have none" into "couldn't
          // read it", and reported the first. Separate them: only one of the
          // two is a statement about the user.
          if (morphoSharesQ.data == null) throw new Error("Couldn't read your vault shares — not signing a redeem against a balance we never saw");
          const shares = morphoSharesQ.data as bigint;
          if (shares === 0n) throw new Error("No position to withdraw");
          wHash = await writeContractAsync({ address: vnet.target, abi: ERC4626_ABI, functionName: "redeem", args: [shares, address, address], chainId });
        } else {
          wHash = await writeContractAsync({ address: vnet.target, abi: ERC4626_ABI, functionName: "withdraw", args: [value, address, address], chainId });
        }
        setTxHash(wHash); setStep("done");
      }
      setTimeout(refetchPos, 4000); // best-effort refresh once the tx is in
    } catch (e) {
      setErr(((e as Error).message || String(e)).slice(0, 160)); setStep("error");
    }
  }

  if (step === "done") {
    const msg = action === "supply"
      ? `Supplied to ${vcfg.short} — earning as it confirms.`
      : "Withdraw submitted — USDC is returning to your wallet.";
    return (
      <div className="mt-2 rounded-xl border p-3.5" style={{ borderColor: "#22C55E40", background: "#22C55E08" }}>
        <div className="font-mono text-[14px] font-bold mb-1" style={{ color: "#22C55E" }}>
          ✓ {action === "supply" ? "Supply" : "Withdraw"} submitted · {vcfg.short} · {net.short}
        </div>
        <div className="font-mono text-[13px] text-slate-400 mb-2">{msg}</div>
        {txHash && (
          <a href={`${net.explorer}/tx/${txHash}`} target="_blank" rel="noopener noreferrer"
             className="font-mono text-[13px] px-2.5 py-1 rounded-lg border border-[#4FC3F730] text-[#4FC3F7]">
            View tx ↗
          </a>
        )}
      </div>
    );
  }

  const btnLabel = busy
    ? (step === "switching" ? "Switching network…" : step === "approving" ? "Approve in wallet…" : step === "supplying" ? "Supply in wallet…" : "Withdraw in wallet…")
    : action === "supply" ? `🌾 Supply${amt > 0 ? ` ${amt}` : ""} USDC → ${vcfg.short}` : `↩︎ Withdraw${withdrawAll ? " all" : amt > 0 ? ` ${amt}` : ""} USDC`;

  return (
    <div className="mt-2 rounded-xl border border-[#1A1A2E] bg-[#0a0a0f] p-3.5">
      <div className="font-mono text-[13px] text-slate-500 tracking-widest font-bold mb-3">
        {withdrawOnly ? "WITHDRAW FROM YIELD · BASE" : "MOVE TO YIELD · BASE"}
      </div>

      {/* Network risk banner */}
      <div className="rounded-lg px-2.5 py-1.5 mb-3 font-mono text-[13px] leading-relaxed"
           style={net.testnet
             ? { background: "#F59E0B0a", border: "1px solid #F59E0B30", color: "#fcd9a3" }
             : { background: "#EF44440a", border: "1px solid #EF444440", color: "#fca5a5" }}>
        {net.testnet
          ? <>⚠️ <b>Testnet (Base Sepolia)</b> — safe to experiment with fake funds.</>
          : <>🔴 <b>Mainnet — real funds.</b> You sign; this is irreversible. Double-check the amount.</>}
      </div>

      {/* Account identity — Basename if set */}
      {address && (
        <div className="font-mono text-[12px] text-slate-600 mb-3">
          ACCOUNT <span className="text-slate-300">{fromName || truncAddr(address)}</span>
        </div>
      )}

      {/* Venue selector — the router */}
      <div className="mb-3">
        <div className="font-mono text-[12px] text-slate-600 mb-1.5">VENUE</div>
        <div className="flex gap-1">
          {VENUE_LIST.map(v => {
            const active = venue === v.id;
            const vr = rates?.find(r => r.project === v.llamaProject)?.apy ?? null;
            return (
              <button key={v.id} onClick={() => pickVenue(v.id)}
                className="flex-1 font-mono text-[13px] py-1.5 rounded-md transition-colors"
                style={active
                  ? { background: "#4FC3F715", color: "#4FC3F7", border: "1px solid #4FC3F730" }
                  : { color: "#64748b", border: "1px solid #1A1A2E" }}>
                {v.short}{vr != null && <span className={active ? "text-[#22C55E]" : "text-slate-500"}> {vr.toFixed(1)}%</span>}
              </button>
            );
          })}
        </div>
        <div className="font-mono text-[12px] text-slate-700 mt-1">
          {vcfg.label}{!isAave && " · mainnet only"}
        </div>
      </div>

      {/* #1 Position + #2 live APY — real on-chain reads (per venue) */}
      <div className="flex items-center justify-between mb-3 px-2.5 py-2 rounded-lg border border-[#1A1A2E] bg-[#0d0d12] font-mono text-[13px]">
        <div>
          <div className="text-slate-600 mb-0.5">YOUR POSITION</div>
          <div className="text-slate-200">{position != null ? `${position.toFixed(2)} USDC` : (isConnected ? (vnet ? "—" : "—") : "connect to view")}</div>
        </div>
        <div className="text-right">
          <div className="text-slate-600 mb-0.5">SUPPLY APY</div>
          <div className="text-[#22C55E]">{apy != null ? `~${apy.toFixed(2)}%` : "—"}</div>
        </div>
      </div>

      {/* #4 Best rate on Base — live curated comparison (DefiLlama) */}
      {rates && rates.length > 0 && (
        <div className="mb-3 rounded-lg border border-[#1A1A2E] bg-[#0d0d12] p-2.5">
          <div className="flex items-center justify-between mb-1.5">
            <span className="font-mono text-[12px] text-slate-600">BEST USDC RATE · BASE</span>
            <span className="font-mono text-[12px] text-slate-700">live · DefiLlama</span>
          </div>
          {rates.slice(0, 4).map((r, i) => (
            <div key={r.project} className="flex items-center justify-between py-[2px] font-mono text-[13px]">
              <span className={i === 0 ? "text-[#22C55E]" : "text-slate-400"}>
                {i === 0 ? "★ " : "  "}{r.label}
                {!r.executable && <span className="text-slate-700"> · view-only</span>}
              </span>
              <span className={i === 0 ? "text-[#22C55E]" : "text-slate-300"}>{r.apy.toFixed(2)}%</span>
            </div>
          ))}
        </div>
      )}

      {/* Supply / Withdraw toggle — omitted entirely when the host locked the
          card to withdraw, so there is no control that re-opens supply. */}
      {!withdrawOnly && (
        <div className="flex gap-1 mb-3">
          {(["supply", "withdraw"] as const).map(a => {
            const active = action === a;
            return (
              <button key={a} onClick={() => setAction(a)}
                className="flex-1 font-mono text-[14px] py-1.5 rounded-md transition-colors"
                style={active
                  ? { background: "#4FC3F715", color: "#4FC3F7", border: "1px solid #4FC3F730" }
                  : { color: "#64748b", border: "1px solid #1A1A2E" }}>
                {a === "supply" ? "Supply" : "Withdraw"}
              </button>
            );
          })}
        </div>
      )}

      {/* Network */}
      <label className="block mb-3">
        <span className="font-mono text-[12px] text-slate-600 block mb-1">NETWORK</span>
        <select value={network} onChange={e => setNetwork(e.target.value as YieldNetwork)}
          className="w-full bg-[#050508] border border-[#1A1A2E] focus:border-[#4FC3F7]/40 rounded-lg px-2.5 py-1.5 font-mono text-[14px] text-slate-200 outline-none">
          <option value="baseSepolia" disabled={!VENUES[venue].nets.baseSepolia}>Base Sepolia (testnet)</option>
          <option value="base">Base mainnet</option>
        </select>
      </label>

      {/* Amount + balance-aware Max */}
      <label className="block mb-2">
        <div className="flex items-center justify-between mb-1">
          <span className="font-mono text-[12px] text-slate-600">AMOUNT (USDC)</span>
          {maxFor != null && !withdrawAll && (
            <span className="font-mono text-[12px] text-slate-600">
              {action === "supply" ? "Wallet" : "Position"} {maxFor.toFixed(2)}
              <button type="button" onClick={setMax} className="text-[#4FC3F7] ml-1">Max</button>
            </span>
          )}
        </div>
        <input type="number" min="0" step="0.01" value={amount} disabled={withdrawAll}
          onChange={e => setAmount(e.target.value)} placeholder="e.g. 5"
          className="w-full bg-[#050508] border border-[#1A1A2E] focus:border-[#4FC3F7]/40 rounded-lg px-2.5 py-1.5 font-mono text-[14px] text-slate-200 placeholder:text-slate-700 outline-none transition-colors disabled:opacity-40" />
        {overMax && <span className="font-mono text-[12px] text-red-500 mt-1 block">{action === "supply" ? "Exceeds your wallet USDC" : "Exceeds your position"}</span>}
      </label>

      {action === "withdraw" && (
        <label className="flex items-center gap-2 mb-2 font-mono text-[13px] text-slate-500 cursor-pointer">
          <input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} className="w-auto" />
          Withdraw all (full position)
        </label>
      )}

      <p className="font-mono text-[12px] text-slate-600 mb-2 leading-relaxed">
        {action === "supply"
          ? <>Supplies USDC into <span className="text-slate-400">{vcfg.label}</span> — you sign {isAave ? "approve + supply" : "approve + deposit"} and hold a yield-bearing receipt. Non-custodial; funds stay in your control.</>
          : <>Pulls USDC back out of <span className="text-slate-400">{vcfg.short}</span> to your wallet — you sign one {isAave ? "withdraw" : withdrawAll ? "redeem" : "withdraw"} call.</>}
      </p>

      {step === "error" && <p className="font-mono text-[13px] text-amber-400 mb-2">{err}</p>}

      {/* Names the side that actually failed — the wallet on a supply, the
          position on a withdraw — and retries exactly that read. */}
      {isConnected && !busy && gate === "unverified" && (
        <UnverifiedBalance
          symbol={action === "supply" ? "wallet USDC" : `${vcfg.short} position`}
          onRetry={refetchPos}
          busy={bal.refetching || posQ.isFetching || (!isAave && morphoSharesQ.isFetching)} />
      )}

      <button onClick={run} disabled={busy || !valid || !isConnected}
        className="w-full font-mono text-[15px] font-bold py-2 rounded-lg transition-all disabled:opacity-50"
        style={action === "supply"
          ? { background: "#F59E0B15", color: "#F59E0B", border: "1px solid #F59E0B40" }
          : { background: "#4FC3F710", color: "#4FC3F7", border: "1px solid #4FC3F730" }}>
        {!isConnected ? "Connect your wallet to continue"
          : !busy && gate === "unverified" ? "Balance unread — held"
          : btnLabel}
      </button>
      <p className="font-mono text-[12px] text-slate-700 mt-1.5">
        {vcfg.label} · {net.label} · you sign every transaction · withdraw anytime.
      </p>
    </div>
  );
}

// Rendered for the `prepare_send` marker. NON-custodial send/pay: the user signs
// a USDC ERC-20 transfer (or native ETH send) to an address or Basename, from
// their OWN wallet. Basenames resolve via OnchainKit (Base L2 resolver).
interface SendResult { to?: string; amount?: number | string; asset?: string; network?: string }

export function SendCard({ result, account }: { result: SendResult; account?: `0x${string}` }) {
  const fromAddr = account;
  const isConnected = !!account;
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  const { sendTransactionAsync } = useSendTransaction();
  // EIP-5792 gasless path — only engages for a Smart Wallet whose paymaster
  // capability is present (see gaslessSupported below). Everything else falls
  // through to the unchanged writeContract / sendTransaction path.
  const { sendCallsAsync } = useSendCalls();
  const { data: walletCapabilities } = useCapabilities({ account, query: { enabled: !!account } });
  const [callsId, setCallsId] = useState<string>("");

  // B20 native settlement token (supports transferWithMemo). Only offered as a
  // send asset when enabled + a verified address is configured — Circle USDC and
  // ETH have no memo, so the memo field only appears for this asset.
  const b20Available = B20_ENABLED && isAddress(B20_USDC);
  const initialAsset: "USDC" | "ETH" | "B20" =
    result.asset === "ETH" ? "ETH" : (result.asset === "B20" && b20Available) ? "B20" : "USDC";

  const [asset,     setAsset]     = useState<"USDC" | "ETH" | "B20">(initialAsset);
  // Mainnet unless a caller ASKS for Sepolia by name (#256/#257). This used to
  // read `result.network === "base" ? "base" : "baseSepolia"` — anything the
  // caller left out landed on a TESTNET, so the same sentence that armed Base
  // mainnet in the wallet armed Sepolia here, and the card said "Base Sepolia"
  // in small grey type under a green Send button. Chat no longer reaches this
  // card at all; /pay/[address] does, and it always passes an explicit value, so
  // this flip is belt-and-braces rather than the fix. The fix was the dispatch.
  const [network,   setNetwork]   = useState<YieldNetwork>(
    initialAsset === "B20" ? "base" : (result.network === "baseSepolia" ? "baseSepolia" : "base"));
  const [recipient, setRecipient] = useState<string>(typeof result.to === "string" ? result.to : "");
  const [amount,    setAmount]    = useState<string>(
    result.amount != null && (typeof result.amount === "number" || typeof result.amount === "string") ? String(result.amount) : "");
  const [memo,      setMemo]      = useState<string>("");

  const isB20Asset = asset === "B20";
  // B20 USDC is mainnet-only and fixed at 6 decimals. Picking it forces Base mainnet.
  function pickAsset(a: "USDC" | "ETH" | "B20") {
    setAsset(a);
    if (a === "B20") setNetwork("base");
  }
  const [step, setStep] = useState<"idle" | "switching" | "sending" | "done" | "error">("idle");
  const [err,  setErr]  = useState("");
  const [txHash, setTxHash] = useState<string>("");
  const [isEoa, setIsEoa] = useState(false);

  const net = YIELD_NETWORKS[network];
  const chainId = net.chainId;
  // Smart Wallet + paymaster present for this chain, AND the SIWE-signed-in
  // wallet is this one with sponsorship budget left (the paymaster is gated
  // since 2026-09-30) → we sponsor. A send the paymaster refuses anyway is
  // retried user-paid and drops the badge (`sendSponsored`, useSponsoredGas).
  const walletSupportsPaymaster = Boolean(
    (walletCapabilities as Record<number, { paymasterService?: { supported?: boolean } }> | undefined)?.[chainId]?.paymasterService?.supported,
  );
  const { sponsored: gaslessSupported, sendCalls: sendSponsored } =
    useSponsoredGas(network, account, walletSupportsPaymaster);
  // Resolve the on-chain tx hash from an EIP-5792 batch once it confirms.
  const { data: callsStatus } = useCallsStatus({
    id: callsId,
    query: { enabled: !!callsId, refetchInterval: ({ state }) => (state.data?.status === "success" ? false : 1500) },
  });
  // When the sponsored batch confirms, surface its tx hash like a normal send.
  useEffect(() => {
    if (callsStatus?.status === "success") {
      const hash = callsStatus.receipts?.[0]?.transactionHash;
      if (hash) { setTxHash(hash); setStep("done"); }
    }
  }, [callsStatus]);
  const recip = recipient.trim();
  const recipIsAddr = isAddress(recip);
  const recipIsName = /\.(base|eth)$/i.test(recip);

  // Forward-resolve a Basename → address via the Base L2 Resolver (always on Base
  // mainnet; the resolved address is valid on whichever network you send from).
  const node = recipIsName ? safeNamehash(basenameToEns(recip)) : undefined;
  const { data: resolvedRaw, isLoading: resolving } = useReadContract({
    address: BASENAME_L2_RESOLVER, abi: RESOLVER_ADDR_ABI, functionName: "addr",
    args: node ? [node] : undefined, chainId: base.id,
    query: { enabled: !!node },
  });
  const resolvedAddr = resolvedRaw && resolvedRaw !== ZERO_ADDR ? (resolvedRaw as `0x${string}`) : undefined;
  // Reverse-name for a pasted address (nice confirmation label).
  const { data: revName } = useName(
    { address: recipIsAddr ? (recip as `0x${string}`) : undefined, chain: base }, { enabled: recipIsAddr });

  const toAddress = (recipIsAddr ? recip : (recipIsName ? (resolvedAddr ?? undefined) : undefined)) as `0x${string}` | undefined;

  // Basename as account identity + spendable balance (Tier 1 #3, balance-aware).
  const { name: fromName } = useBasename(fromAddr);
  // ONE read for all three assets. Was three hand-rolled queries that each
  // destructured only `.data`, so "still reading" and "could not read" were the
  // same `null` and the guard below was FAIL-OPEN — a failed read enabled Send.
  // B20 native is Base-mainnet-only, so it pins base.id regardless of `network`;
  // when B20 is switched off the token is undefined and nothing is read, which
  // leaves the gate at "reading" and the button disabled. Fail-closed by default.
  const bal = useSpendableBalance({
    holder: fromAddr,
    native: asset === "ETH",
    token: asset === "USDC" ? net.usdc : (isB20Asset && b20Available) ? B20_USDC : undefined,
    chainId: isB20Asset ? base.id : chainId,
  });
  const balance = bal.balance;
  function setMax() {
    if (balance == null) return; // unreachable — the whole "Bal … Max" line is behind `balance != null`
    setAmount(String(asset === "ETH" ? Math.max(0, balance - 0.00005) : balance)); // leave a little ETH for gas
  }

  const amt = parseFloat(amount);
  // `balance != null && amt > balance` is fine HERE and only here: it answers
  // "are we over", which is genuinely unknown on an unread balance. What it must
  // never do is answer "may we sign" — resolveSpend supplies that half.
  const gate = resolveSpend({
    loading: bal.loading, received: bal.received, failed: bal.failed,
    over: balance != null && amt > balance,
  });
  const overBalance = gate === "insufficient";
  const memoTooLong = isB20Asset && memo.trim().length > MEMO_MAX_CHARS;
  const valid = !!toAddress && amt > 0 && gate === "ok" && !memoTooLong;
  const busy = step === "switching" || step === "sending";

  // Build the value-transfer call for the selected asset. The scale is passed
  // IN — read off the token by useSpendableBalance — so the quantity signed and
  // the balance it was checked against can never be at different exponents. The
  // three literals that used to live here (net.usdcDecimals, 6, and parseEther's
  // implicit 18) were three chances to disagree with the read. B20 native routes
  // through transferWithMemo when a memo is present, else a plain transfer.
  function buildTransferCall(to: `0x${string}`, dec: number): { to: `0x${string}`; data?: `0x${string}`; value?: bigint } {
    if (asset === "USDC") {
      return { to: net.usdc, data: encodeFunctionData({ abi: ERC20_ABI, functionName: "transfer", args: [to, parseUnits(amount, dec)] }) };
    }
    if (asset === "ETH") {
      return { to, value: parseUnits(amount, dec) };
    }
    // B20 native
    const data = isValidMemo(memo)
      ? encodeTransferWithMemo({ to, amount, decimals: dec, memo })
      : encodeFunctionData({ abi: ERC20_ABI, functionName: "transfer", args: [to, parseUnits(amount, dec)] });
    return { to: B20_USDC as `0x${string}`, data };
  }

  async function send() {
    if (!fromAddr)  { setErr("Connect your wallet first"); setStep("error"); return; }
    if (!toAddress) { setErr(recipIsName ? "Couldn't resolve that name" : "Enter a valid address or .base name"); setStep("error"); return; }
    if (!(amt > 0)) { setErr("Enter an amount"); setStep("error"); return; }
    // `valid` guards the CLICK; this guards the SIGNATURE. They read the same
    // gate on purpose — the button can be re-enabled by a stale render, a
    // keyboard submit, or a balance that went unreadable between paint and
    // click, and none of those should reach a wallet prompt.
    if (gate !== "ok" || bal.decimals == null) {
      setErr(gate === "insufficient" ? `Amount exceeds your ${asset} balance`
        : gate === "reading" ? "Still reading your balance — one moment"
        : "Couldn't read your balance — refusing to sign a transfer that may not settle");
      setStep("error"); return;
    }
    const dec = bal.decimals;
    setErr(""); setTxHash(""); setCallsId("");
    try {
      setStep("switching");
      await switchChainAsync({ chainId });
      setStep("sending");

      // EIP-5792 path — route every 5792-capable wallet (Coinbase Smart Wallet,
      // recent MetaMask) through wallet_sendCalls so we can attach the ERC-8021
      // builder-code `dataSuffix`. Coinbase Smart Wallet appends it to the
      // executeBatch calldata (attributed); wallets that don't support the
      // capability ignore it (optional: true → never blocks the send). The
      // paymaster is added only when we sponsor this wallet (gasless), with a
      // fresh token per send — none → the wallet asks for gas — and a send it
      // refuses is retried once without it, user-paid, instead of failing.
      // The status hook resolves the on-chain tx hash for both.
      const supportsSendCalls = !!walletCapabilities;
      if (supportsSendCalls) {
        const call = buildTransferCall(toAddress, dec);
        const res = await sendSponsored(
          (capabilities) => sendCallsAsync({ calls: [call], chainId, capabilities }),
          { value: DATA_SUFFIX, optional: true },
        );
        setCallsId(typeof res === "string" ? res : res.id); // status hook → done
        return;
      }

      // Legacy fallback — wallets without EIP-5792 (older EOAs). Unattributed:
      // builder-code attribution needs the sendCalls dataSuffix capability above.
      setIsEoa(true);
      const call = buildTransferCall(toAddress, dec);
      const hash = asset === "USDC"
        ? await writeContractAsync({ address: net.usdc, abi: ERC20_ABI, functionName: "transfer", args: [toAddress, parseUnits(amount, dec)], chainId })
        : await sendTransactionAsync({ to: call.to, value: call.value, data: call.data, chainId });
      setTxHash(hash); setStep("done");
    } catch (e) {
      setErr(((e as Error).message || String(e)).slice(0, 160)); setStep("error");
    }
  }

  if (step === "done") {
    return (
      <div className="mt-2 rounded-xl border p-3.5" style={{ borderColor: "#22C55E40", background: "#22C55E08" }}>
        <div className="font-mono text-[14px] font-bold mb-1" style={{ color: "#22C55E" }}>
          ✓ Sent {amt} {asset} · {net.short}
        </div>
        <div className="font-mono text-[13px] text-slate-400 mb-2 break-all">
          to {revName || (recipIsName ? recip : truncAddr(toAddress ?? ""))}
        </div>
        {txHash && (
          <a href={`${net.explorer}/tx/${txHash}`} target="_blank" rel="noopener noreferrer"
             className="font-mono text-[13px] px-2.5 py-1 rounded-lg border border-[#4FC3F730] text-[#4FC3F7]">
            View tx ↗
          </a>
        )}
      </div>
    );
  }

  // Recipient resolution status line
  let resolveLine: React.ReactNode = null;
  if (recipIsName && resolving) resolveLine = <span className="text-slate-500">resolving {recip}…</span>;
  else if (recipIsName && toAddress) resolveLine = <span className="text-[#22C55E]">→ {truncAddr(toAddress)}</span>;
  else if (recipIsName && recip.length > 3) resolveLine = <span className="text-red-500">name not found on Base</span>;
  else if (recipIsAddr) resolveLine = <span className="text-[#22C55E]">✓ {revName ? `${revName} · ${truncAddr(recip)}` : "valid address"}</span>;
  else if (recip.length > 0) resolveLine = <span className="text-slate-600">enter a 0x… address or name.base</span>;

  const btnLabel = busy ? (step === "switching" ? "Switching network…" : "Confirm in wallet…")
    : `Send${amt > 0 ? ` ${amt}` : ""} ${asset}${toAddress ? ` → ${recipIsName ? recip : truncAddr(toAddress)}` : ""}`;

  return (
    <div className="mt-2 rounded-xl border border-[#1A1A2E] bg-[#0a0a0f] p-3.5">
      <div className="flex items-center justify-between mb-3">
        <span className="font-mono text-[13px] text-slate-500 tracking-widest font-bold">SEND / PAY · BASE</span>
        {gaslessSupported && (
          <span className="font-mono text-[12px] px-2 py-0.5 rounded-full" style={{ background: "#A78BFA15", color: "#A78BFA", border: "1px solid #A78BFA40" }}>
            ⚡ Gasless
          </span>
        )}
      </div>

      {/* Network risk banner */}
      <div className="rounded-lg px-2.5 py-1.5 mb-3 font-mono text-[13px] leading-relaxed"
           style={net.testnet
             ? { background: "#F59E0B0a", border: "1px solid #F59E0B30", color: "#fcd9a3" }
             : { background: "#EF44440a", border: "1px solid #EF444440", color: "#fca5a5" }}>
        {net.testnet
          ? <>⚠️ <b>Testnet (Base Sepolia)</b> — safe to experiment with fake funds.</>
          : <>🔴 <b>Mainnet — real funds.</b> Sending is irreversible. Double-check the recipient + amount.</>}
      </div>

      {/* Account identity — Basename if set */}
      {fromAddr && (
        <div className="font-mono text-[12px] text-slate-600 mb-3">
          FROM <span className="text-slate-300">{fromName || truncAddr(fromAddr)}</span>
        </div>
      )}

      {/* Asset toggle — B20 native appears only when a settlement token is configured */}
      <div className="flex gap-1 mb-3">
        {(b20Available ? (["USDC", "ETH", "B20"] as const) : (["USDC", "ETH"] as const)).map(a => {
          const active = asset === a;
          return (
            <button key={a} onClick={() => pickAsset(a)}
              className="flex-1 font-mono text-[14px] py-1.5 rounded-md transition-colors"
              style={active
                ? { background: "#4FC3F715", color: "#4FC3F7", border: "1px solid #4FC3F730" }
                : { color: "#64748b", border: "1px solid #1A1A2E" }}>
              {a}
            </button>
          );
        })}
      </div>

      {/* Recipient */}
      <label className="block mb-1">
        <span className="font-mono text-[12px] text-slate-600 block mb-1">RECIPIENT</span>
        <input value={recipient} onChange={e => setRecipient(e.target.value)}
          placeholder="0x… or name.base"
          className="w-full bg-[#050508] border border-[#1A1A2E] focus:border-[#4FC3F7]/40 rounded-lg px-2.5 py-1.5 font-mono text-[14px] text-slate-200 placeholder:text-slate-700 outline-none transition-colors" />
      </label>
      <div className="font-mono text-[12px] mb-3 h-3">{resolveLine}</div>

      {/* Amount + balance-aware Max */}
      <label className="block mb-3">
        <div className="flex items-center justify-between mb-1">
          <span className="font-mono text-[12px] text-slate-600">AMOUNT ({asset})</span>
          {balance != null && (
            <span className="font-mono text-[12px] text-slate-600">
              Bal {balance.toFixed(asset === "ETH" ? 4 : 2)}
              <button type="button" onClick={setMax} className="text-[#4FC3F7] ml-1">Max</button>
            </span>
          )}
        </div>
        <input type="number" min="0" step={asset === "ETH" ? "0.0001" : "0.01"} value={amount}
          onChange={e => setAmount(e.target.value)} placeholder={asset === "ETH" ? "e.g. 0.01" : "e.g. 5"}
          className="w-full bg-[#050508] border border-[#1A1A2E] focus:border-[#4FC3F7]/40 rounded-lg px-2.5 py-1.5 font-mono text-[14px] text-slate-200 placeholder:text-slate-700 outline-none transition-colors" />
        {overBalance && <span className="font-mono text-[12px] text-red-500 mt-1 block">Amount exceeds your {asset} balance</span>}
      </label>

      {/* Memo (B20 native only — transferWithMemo attaches a bytes32 reference) */}
      {isB20Asset && (
        <label className="block mb-3">
          <div className="flex items-center justify-between mb-1">
            <span className="font-mono text-[12px] text-slate-600">MEMO (OPTIONAL)</span>
            <span className={`font-mono text-[12px] ${memoTooLong ? "text-red-500" : "text-slate-600"}`}>
              {memo.trim().length}/{MEMO_MAX_CHARS}
            </span>
          </div>
          <input value={memo} onChange={e => setMemo(e.target.value)}
            placeholder="INV-2026-001"
            className="w-full bg-[#050508] border border-[#1A1A2E] focus:border-[#4FC3F7]/40 rounded-lg px-2.5 py-1.5 font-mono text-[14px] text-slate-200 placeholder:text-slate-700 outline-none transition-colors" />
          <span className="font-mono text-[12px] text-slate-600 mt-1 block">
            Attached onchain — order ID / payment ref. {memoTooLong && <span className="text-red-500">Max {MEMO_MAX_CHARS} chars.</span>}
          </span>
        </label>
      )}

      {/* Network */}
      <label className="block mb-3">
        <span className="font-mono text-[12px] text-slate-600 block mb-1">NETWORK</span>
        <select value={network} onChange={e => setNetwork(e.target.value as YieldNetwork)}
          className="w-full bg-[#050508] border border-[#1A1A2E] focus:border-[#4FC3F7]/40 rounded-lg px-2.5 py-1.5 font-mono text-[14px] text-slate-200 outline-none">
          <option value="baseSepolia">Base Sepolia (testnet)</option>
          <option value="base">Base mainnet</option>
        </select>
      </label>

      <p className="font-mono text-[12px] text-slate-600 mb-2 leading-relaxed">
        Sends {asset} directly from your wallet — you sign one {asset === "USDC" ? "transfer" : "send"}. Non-custodial; Blue Agent never touches the funds.
        {gaslessSupported && <span className="text-[#A78BFA]"> Gas is sponsored — no ETH needed.</span>}
      </p>

      {step === "error" && <p className="font-mono text-[13px] text-amber-400 mb-2">{err}</p>}

      {/* The read failed — say so, and hand back the way out. Rendered only once
          there IS a wallet, since a disconnected card has nothing to read yet. */}
      {isConnected && !busy && gate === "unverified" && (
        <UnverifiedBalance symbol={asset} onRetry={() => { void bal.refetch(); }} busy={bal.refetching} />
      )}

      <button onClick={send} disabled={busy || !valid || !isConnected}
        className="w-full font-mono text-[15px] font-bold py-2 rounded-lg transition-all disabled:opacity-50"
        style={{ background: "#34D39915", color: "#34D399", border: "1px solid #34D39940" }}>
        {!isConnected ? "Connect your wallet to continue"
          : !busy && gate === "unverified" ? "Balance unread — held"
          : btnLabel}
      </button>
      <p className="font-mono text-[12px] text-slate-700 mt-1.5">
        {net.label} · you sign every transaction · sends are final.
      </p>
      {/* Notice when falling back to EOA — builder code requires Smart Wallet */}
      {(!walletCapabilities || isEoa) && (
        <p className="font-mono text-[12px] text-slate-600 mt-1">
          💡 Builder attribution requires Coinbase Smart Wallet
        </p>
      )}
    </div>
  );
}

// ── prepare_swap result shape ─────────────────────────────────────────────────
// The TYPE only. The card that used to live here — a second, self-contained 0x
// swap implementation with its own quote fetch, its own decimals read and its
// own approve/sign flow — was DELETED 2026-09-17 (#262). It had been an
// orphaned export since `prepare_swap` switched to `ConvertPanel`: reachable by
// import, rendered by nobody. Measured before removal — zero consumers in all
// of `src/`. Only three files import from ToolCards (BankClient →
// MoveToYieldCard, ChatMessages → ToolResultCard, pay/[address] → SendCard) and
// none took `SwapCard`; nothing inside this file referenced it either.
//
// Why a dead money card was worth a commit rather than a shrug: while it sat
// there it was a live signing path one import away from being mounted, and it
// did NOT carry the fixes the rendered cards got. #256 (the testnet/mainnet
// default) and #215/#261 (fail-open spend gates) were fixed where the app
// renders — not here. Dead code that can sign is not inert; it is an unowned
// fork of the signing path, which is exactly the gap between "stopped
// maintaining" and "stopped exposing" that CLAUDE.md's retirement law exists to
// close.
//
// The type stays: the `prepare_swap` case in the dispatcher below reads it to
// seed `ConvertPanel`, which is now the only Base swap implementation in chat.
/** USD value of a dollar-stablecoin amount, for the silent-sign limit; null
 *  (keep the wallet's prompt) for anything else or an amount word. */
function stableUsd(symbol: string | undefined, amount: unknown): number | null {
  const n = Number(amount);
  return /^(USDC|USDG|USDBC)$/i.test((symbol ?? "").trim()) && Number.isFinite(n) && n > 0 ? n : null;
}

type SwapResult = {
  tokenIn?: string; tokenOut?: string; amountIn?: string;
  tokenInAddress?: string; tokenOutAddress?: string; network?: string;
  /** USD value of what is sold, priced server-side (null = unpriced). */
  usdEstimate?: number | null;
};

// ── CONVERT in chat — the venue switch the two swap cards cannot make alone ───
//
// Neither swap card can host the other's chain, by construction: the Base card
// force-switches the wallet to 8453 before it signs, and the RH card speaks 4663
// and nothing else. So each exposes its chain dropdown as a CALLBACK (`onChain`)
// rather than a value — "choose Robinhood" does not reconfigure the Base card,
// it REPLACES it. Something has to own that state. In the wallet it is
// BankClient's `convertChain`; in chat it is this.
//
// It is a wrapper and not a third swap implementation on purpose. The moment
// chat gets its own quote fetch or its own decimals read, the two surfaces can
// disagree about the same swap, and the disagreement is denominated in the
// user's money.
//
// ─── Why the seed dies on the first chain change ─────────────────────────────
//
// `armed` is the load-bearing part, not bookkeeping. The seeds are ADDRESSES,
// and an address is only meaningful with its chain (CLAUDE.md rule 2): the RH
// address the model resolved for "$VEX" names some unrelated contract on Base,
// or nothing at all. Letting a seed survive the switch would arm the other
// chain's card with a token from this one — the exact shape of #219/#280, but
// pointed at a swap the user is about to sign.
//
// So: the seed applies to the chain it came from, once. Any real change of
// venue spends it permanently, and the replacement card opens on its own
// defaults, which are honest about knowing nothing.
function ConvertPanel({
  account, seedChain,
  initialSell, initialBuy, initialAmount,
  rhDirection, rhToken, rhSymbol, rhNote,
}: {
  account?: `0x${string}`;
  /** The venue the tool call named — where the seeds below are valid. */
  seedChain: "base" | "robinhood";
  /** Base-side seeds (prepare_swap): 0x addresses or a curated major's symbol. */
  initialSell?: string;
  initialBuy?: string;
  initialAmount?: string | number;
  /** RH-side seeds (robinhood_swap). `rhToken` is an address; `rhSymbol` is
   *  display only and never used to find a token. */
  rhDirection?: "buy" | "sell";
  rhToken?: string;
  rhSymbol?: string;
  rhNote?: string;
}) {
  const [chain, setChain] = useState<"base" | "robinhood">(seedChain);
  const [armed, setArmed] = useState(true);

  // `NetworkPicker` fires `onChange` even when the row clicked is the row already
  // selected, so re-picking the current venue must NOT count as a change — it
  // would disarm a seed the user never moved away from.
  const pick = (c: string) => {
    const next = c === "robinhood" ? "robinhood" : "base";
    if (next === chain) return;
    setArmed(false);
    setChain(next);
  };

  if (chain === "robinhood") {
    return (
      <BankRhSwapCard account={account} onChain={pick}
        initialDirection={armed ? rhDirection : undefined}
        initialToken={armed ? rhToken : undefined}
        initialSymbol={armed ? rhSymbol : undefined}
        initialAmount={armed ? initialAmount : undefined}
        initialNote={armed ? rhNote : undefined} />
    );
  }
  return (
    <BankSwapCard account={account} onChain={pick}
      initialSell={armed ? initialSell : undefined}
      initialBuy={armed ? initialBuy : undefined}
      initialAmount={armed ? initialAmount : undefined} />
  );
}

/**
 * The swap a discovery row opens (G0). Armed with the row's chain + contract,
 * never its ticker. Base rows open the Convert card buying that token; a
 * Robinhood Chain row opens the card for its pool's quote asset — USDG → token
 * for a dollar-anchored pool (the norm for stock tokens), ETH → token when the
 * tool read a WETH pool. No amount is passed on any path — a row states none —
 * so every card here renders its own amount field (RobinhoodSwapCard does so
 * exactly when it is given no amount; see its `editableAmount`).
 */
function DiscoverySwap({ row, account }: { row: DiscoveryRow; account?: `0x${string}` }) {
  if (!row.address) return null;
  const note = `From discovery — ${row.label ?? row.symbol}. Review the amount and route before signing.`;
  if (row.chain === "base") {
    return <ConvertPanel account={account} seedChain="base" initialBuy={row.address} />;
  }
  if (row.quoteVia === "ETH") {
    return <ConvertPanel account={account} seedChain="robinhood" rhDirection="buy" rhToken={row.address} rhSymbol={row.symbol} rhNote={note} />;
  }
  const usdg = WALLET_CHAINS.robinhood.stable;
  return (
    <RobinhoodSwapCard result={{
      kind: "robinhood_swap", direction: "buy",
      token_address: row.address, token_symbol: row.symbol,
      token_in_address: usdg, token_in_symbol: WALLET_CHAINS.robinhood.stableSymbol,
      note,
    }} />
  );
}

const shortAddr = (a?: string) => (a && /^0x[a-fA-F0-9]{40}$/.test(a) ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || "?");
const amt = (v: unknown) => (v === undefined || v === null || v === "" ? "" : String(v));

/** Read tools whose result is text only (see ToolResultCard). */
interface QuadraLaunchResult {
  kind?: "quadra_launch";
  name?: string;
  symbol?: string;
  pair?: string;
  pairAddress?: string;
  description?: string;
  launchUrl?: string;
}

interface QuadraPair { address: `0x${string}`; symbol: string; decimals: number; category: "crypto" | "stock" }
const QUADRA_ETH_PAIR: QuadraPair = { address: ETH_QUOTE, symbol: "ETH", decimals: 18, category: "crypto" };
const quadraPub = createPublicClient({ chain: base, transport: http() });

async function runQuadraPreflight(extraPairAddress?: string): Promise<{ ok: boolean; why: string[]; pairs: QuadraPair[] }> {
  const why: string[] = [];
  const [low, high, creator, ref, eth, cryptos, stocks] = await Promise.all([
    quadraPub.readContract({ address: QUADRA_FACTORY_V3, abi: QUADRA_V3_ABI, functionName: "FEE_LOW" }),
    quadraPub.readContract({ address: QUADRA_FACTORY_V3, abi: QUADRA_V3_ABI, functionName: "FEE_HIGH" }),
    quadraPub.readContract({ address: QUADRA_FACTORY_V3, abi: QUADRA_V3_ABI, functionName: "CREATOR_SHARE_BPS" }),
    quadraPub.readContract({ address: QUADRA_FACTORY_V3, abi: QUADRA_V3_ABI, functionName: "REFERRER_SHARE_BPS" }),
    quadraPub.readContract({ address: QUADRA_FACTORY_V3, abi: QUADRA_V3_ABI, functionName: "quotes", args: [ETH_QUOTE] }),
    quadraPub.multicall({ contracts: QUADRA_CRYPTO_QUOTES.map((q) => ({ address: QUADRA_FACTORY_V3, abi: QUADRA_V3_ABI, functionName: "quotes", args: [q.address] } as const)) }),
    quadraPub.multicall({ contracts: COINBASE_BASE_STOCKS.map((st) => ({ address: QUADRA_FACTORY_V3, abi: QUADRA_V3_ABI, functionName: "quotes", args: [st.token] } as const)) }),
  ]);
  const pairs: QuadraPair[] = [
    ...(eth[0] ? [QUADRA_ETH_PAIR] : []),
    ...QUADRA_CRYPTO_QUOTES.filter((_, i) => cryptos[i].status === "success" && (cryptos[i].result as readonly [boolean, number])[0])
      .map((q) => ({ address: q.address, symbol: q.symbol, decimals: q.decimals, category: "crypto" as const })),
    ...COINBASE_BASE_STOCKS.filter((_, i) => stocks[i].status === "success" && (stocks[i].result as readonly [boolean, number])[0])
      .map((st) => ({ address: st.token, symbol: st.symbol, decimals: 8, category: "stock" as const })),
  ];
  const extra = extraPairAddress?.trim();
  if (extra && isAddress(extra) && !pairs.some((p) => p.address.toLowerCase() === extra.toLowerCase())) {
    try {
      const q = await quadraPub.readContract({ address: QUADRA_FACTORY_V3, abi: QUADRA_V3_ABI, functionName: "quotes", args: [extra] });
      if (q[0]) {
        const [sym, dec] = await Promise.all([
          quadraPub.readContract({ address: extra, abi: ERC20_MIN_ABI, functionName: "symbol" }).catch(() => shortAddr(extra)),
          quadraPub.readContract({ address: extra, abi: ERC20_MIN_ABI, functionName: "decimals" }),
        ]);
        const idx = pairs.findIndex((p) => p.category === "stock");
        pairs.splice(idx === -1 ? pairs.length : idx, 0, {
          address: extra,
          symbol: String(sym),
          decimals: Number(dec),
          category: "crypto",
        });
      }
    } catch { /* ignore unreadable custom quote */ }
  }
  if (low !== QUADRA_V3_EXPECTS.feeLow || high !== QUADRA_V3_EXPECTS.feeHigh) why.push(`fees read ${low}/${high}`);
  if (creator !== QUADRA_V3_EXPECTS.creatorShareBps) why.push(`creator share ${creator} bps`);
  if (ref !== QUADRA_V3_EXPECTS.referrerShareBps) why.push(`referrer share ${ref} bps`);
  if (pairs.length === 0) why.push("no pair enabled on factory");
  return { ok: why.length === 0, why, pairs };
}

function QuadraLaunchCard({ result, account }: { result: QuadraLaunchResult; account?: `0x${string}` }) {
  const { address: wagmiAddr, chainId, isConnected } = useAccount();
  const wallet = account ?? wagmiAddr;
  const connected = Boolean(wallet) || isConnected;
  const { switchChainAsync } = useSwitchChain();
  const { sendTransactionAsync } = useSendTransaction();

  const [draft, setDraft] = useState<CoinDraft>({
    name: (result.name ?? "").trim().slice(0, 32),
    symbol: (result.symbol ?? "").trim().replace(/^\$/, "").toUpperCase().slice(0, 11),
    description: (result.description ?? "").trim().slice(0, 280),
    image: "",
    agentId: "",
  });
  const [fee, setFee] = useState<10_000 | 30_000>(10_000);
  const [buy, setBuy] = useState("0");
  const [pairAddr, setPairAddr] = useState<string>(ETH_QUOTE);
  const [pairNotice, setPairNotice] = useState<string>("");
  const [copiedCa, setCopiedCa] = useState(false);
  const [check, setCheck] = useState<{ ok: boolean; why: string[]; pairs: QuadraPair[] } | null>(null);
  const [step, setStep] = useState<{ s: "idle" | "busy" | "done" | "error"; msg?: string; hash?: string; token?: string }>({ s: "idle" });

  useEffect(() => {
    let alive = true;
    const extraAddr = result.pairAddress && isAddress(result.pairAddress)
      ? result.pairAddress
      : result.pair && isAddress(result.pair)
        ? result.pair
        : undefined;
    runQuadraPreflight(extraAddr)
      .then((c) => {
        if (!alive) return;
        setCheck(c);
        const rawWanted = (result.pairAddress || result.pair || "").trim();
        const wanted = rawWanted.toLowerCase();
        if (wanted && wanted !== "eth") {
          const aliasHit = resolveQuadraCryptoQuote(rawWanted)?.address.toLowerCase();
          const hit = c.pairs.find(
            (p) =>
              p.address.toLowerCase() === wanted ||
              (aliasHit !== undefined && p.address.toLowerCase() === aliasHit) ||
              p.symbol.toLowerCase() === wanted ||
              p.symbol.toLowerCase() === `${wanted}c`,
          );
          if (hit) {
            setPairAddr(hit.address);
            setPairNotice("");
          } else {
            setPairNotice(`${(result.pair || wanted).toUpperCase()} is not enabled on the Quadra factory right now — defaulted to ETH.`);
          }
        }
      })
      .catch(() => {
        if (alive) setCheck({ ok: false, why: ["could not read Quadra factory on Base"], pairs: [] });
      });
    return () => { alive = false; };
  }, [result.pair, result.pairAddress]);

  const pair = check?.pairs.find((p) => p.address === pairAddr) ?? check?.pairs[0] ?? QUADRA_ETH_PAIR;
  const isEth = pair.address === ETH_QUOTE;
  const problem = coinProblem(draft);
  let buyWei = 0n;
  let buyBad = false;
  try { buyWei = parseUnits(buy || "0", pair.decimals); } catch { buyBad = true; }

  const bal = useSpendableBalance({ holder: wallet ?? "", native: isEth, token: isEth ? undefined : pair.address, chainId: base.id });
  const gate = resolveSpend({ loading: bal.loading, received: bal.received, failed: bal.failed, over: bal.raw != null && buyWei > bal.raw });

  async function onLaunch() {
    if (!wallet) return;
    setStep({ s: "busy", msg: "Confirm in your wallet..." });
    try {
      if (chainId !== base.id) await switchChainAsync({ chainId: base.id });
      if (!isEth && buyWei > 0n) {
        const allowance = await quadraPub.readContract({ address: pair.address, abi: ERC20_MIN_ABI, functionName: "allowance", args: [wallet, QUADRA_FACTORY_V3] });
        if (allowance < buyWei) {
          setStep({ s: "busy", msg: `1 of 2 · approve ${buy} ${pair.symbol} in your wallet...` });
          const ah = await sendTransactionAsync({
            to: pair.address,
            data: encodeFunctionData({ abi: ERC20_MIN_ABI, functionName: "approve", args: [QUADRA_FACTORY_V3, buyWei] }),
            chainId: base.id,
          });
          const arc = await quadraPub.waitForTransactionReceipt({ hash: ah });
          if (arc.status !== "success") throw new Error(`approve reverted (${ah})`);
          setStep({ s: "busy", msg: "2 of 2 · sign launch in your wallet..." });
        }
      }
      const data = encodeFunctionData({
        abi: QUADRA_V3_ABI,
        functionName: "launch",
        args: [draft.name.trim(), draft.symbol.trim(), coinContractUri(draft), newSalt(), pair.address, buyWei, fee, BLUE_REFERRER],
      });
      const hash = await sendTransactionAsync({ to: QUADRA_FACTORY_V3, data, value: isEth ? buyWei : 0n, chainId: base.id });
      setStep({ s: "busy", msg: "Waiting for Base confirmation...", hash });
      const rc = await quadraPub.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error(`launch reverted (${hash})`);
      const ev = parseEventLogs({ abi: QUADRA_V3_ABI, logs: rc.logs, eventName: "Launched" })[0];
      setStep({ s: "done", hash, token: ev?.args.token, msg: `${draft.symbol.trim().toUpperCase()} launched on Base.` });
    } catch (e) {
      setStep({ s: "error", msg: ((e as Error).message || "Launch failed").split("\n")[0].slice(0, 180) });
    }
  }

  const inputCls = "w-full rounded-lg border border-[#1A1A2E] bg-[#050508] px-2.5 py-1.5 text-[13px] text-[#E2E8F0] outline-none focus:border-[#4FC3F7]/40";
  const sym = draft.symbol.trim().toUpperCase() || "TOKEN";
  const balText = bal.balance != null ? `${bal.balance.toLocaleString("en-US", { maximumFractionDigits: isEth ? 5 : 4 })} ${pair.symbol}` : null;

  const liveLaunchUrl = (() => {
    const qp = new URLSearchParams();
    if (draft.name.trim()) qp.set("name", draft.name.trim());
    if (draft.symbol.trim()) qp.set("symbol", draft.symbol.trim().toUpperCase());
    if (pair.address !== ETH_QUOTE) qp.set("pair", pair.address);
    if (draft.description.trim()) qp.set("description", draft.description.trim());
    const qs = qp.toString();
    return `/markets/launch${qs ? `?${qs}` : ""}`;
  })();

  const quickPairs = (check?.pairs ?? []).filter((p) =>
    ["ETH", "VVV", "VIRTUAL", "USDC", "NVDAC"].includes(p.symbol.toUpperCase()),
  );

  function copyTokenAddress(addr: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard.writeText(addr).then(() => {
      setCopiedCa(true);
      setTimeout(() => setCopiedCa(false), 1800);
    }).catch(() => {});
  }

  return (
    <div className="mt-2 rounded-xl border border-[#1A1A2E] bg-[#0a0a0f] p-3.5 font-mono">
      <div className="flex items-center justify-between gap-2 mb-3">
        <span className="text-[12px] tracking-[0.14em] text-[#64748B] font-semibold">QUADRA V3 LAUNCHPAD · BASE 8453</span>
        <span className="text-[11px] px-2 py-0.5 rounded-full border border-[#4FC3F7]/30 text-[#4FC3F7]">{step.s === "done" ? "LIVE ON BASE" : `${sym} / ${pair.symbol} · ${fee === 30_000 ? "3%" : "1%"}`}</span>
      </div>

      {step.s === "done" ? (
        <div className="space-y-2.5">
          <p className="text-[14px] font-semibold text-[#34D399]">{step.msg}</p>
          {step.token && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#1A1A2E] bg-[#050508] px-2.5 py-1.5">
              <span className="text-[12px] text-[#94A3B8] break-all">{step.token}</span>
              <button type="button" onClick={() => copyTokenAddress(step.token!)} className="shrink-0 rounded-md border border-[#4FC3F7]/30 px-2 py-0.5 text-[11px] text-[#4FC3F7] hover:bg-[#4FC3F7]/10">{copiedCa ? "Copied" : "Copy CA"}</button>
            </div>
          )}
          <div className="flex flex-wrap gap-3 text-[12px]">
            {step.token && (
              <>
                <a href={`https://basescan.org/token/${step.token}`} target="_blank" rel="noreferrer" className="text-[#4FC3F7] hover:underline">Basescan</a>
                <a href={`/markets/base/${step.token}`} className="text-[#4FC3F7] hover:underline">Markets page</a>
                <a href={`https://dexscreener.com/base/${step.token}`} target="_blank" rel="noreferrer" className="text-[#4FC3F7] hover:underline">DexScreener</a>
                <a href={`https://x.com/intent/tweet?text=${encodeURIComponent(`Just launched ${draft.name.trim() || sym} (${sym}) paired with ${pair.symbol} on Base via @blueagent_ × Quadra v3\n\nhttps://app.blueagent.dev/markets/base/${step.token}`)}`} target="_blank" rel="noreferrer" className="text-[#4FC3F7] hover:underline">Share on X</a>
                <a href="/markets/launch" className="text-[#94A3B8] hover:text-[#E2E8F0] hover:underline">Route fees</a>
              </>
            )}
            {step.hash && (
              <a href={`https://basescan.org/tx/${step.hash}`} target="_blank" rel="noreferrer" className="text-[#94A3B8] hover:text-[#E2E8F0] hover:underline">Deploy tx</a>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-[1.4fr_1fr] gap-2">
            <label className="grid gap-1">
              <span className="text-[11px] text-[#64748B] uppercase">Token name</span>
              <input className={inputCls} value={draft.name} maxLength={32} placeholder="BlueBot" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] text-[#64748B] uppercase">Symbol</span>
              <input className={inputCls} value={draft.symbol} maxLength={11} placeholder="BLUEBOT" onChange={(e) => setDraft({ ...draft, symbol: e.target.value.toUpperCase() })} />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="grid gap-1">
              <span className="text-[11px] text-[#64748B] uppercase">Paired asset</span>
              <select className={inputCls} value={pair.address} onChange={(e) => { setPairAddr(e.target.value); setBuy("0"); setPairNotice(""); }} disabled={!check}>
                {(() => {
                  const all = check?.pairs.length ? check.pairs : [QUADRA_ETH_PAIR];
                  const cryptos = all.filter((p) => p.category === "crypto");
                  const stocks = all.filter((p) => p.category === "stock");
                  return (
                    <>
                      <optgroup label={`Base Crypto (${cryptos.length})`}>
                        {cryptos.map((p) => <option key={p.address} value={p.address}>{p.symbol}</option>)}
                      </optgroup>
                      {stocks.length > 0 && (
                        <optgroup label={`Base Stocks (${stocks.length})`}>
                          {stocks.map((p) => <option key={p.address} value={p.address}>{p.symbol}</option>)}
                        </optgroup>
                      )}
                    </>
                  );
                })()}
              </select>
              {quickPairs.length > 1 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {quickPairs.map((qp) => {
                    const active = qp.address === pair.address;
                    return (
                      <button key={qp.address} type="button" onClick={() => { setPairAddr(qp.address); setBuy("0"); setPairNotice(""); }} className="rounded-md border px-1.5 py-0.5 text-[10px] transition-colors" style={active ? { color: "#050508", background: "#4FC3F7", borderColor: "#4FC3F7", fontWeight: 600 } : { color: "#94A3B8", borderColor: "#1A1A2E" }}>{qp.symbol}</button>
                    );
                  })}
                </div>
              )}
            </label>
            <div className="grid gap-1">
              <span className="text-[11px] text-[#64748B] uppercase">Pool fee</span>
              <div className="flex gap-1.5">
                {([[10_000, "1%"], [30_000, "3%"]] as const).map(([v, l]) => (
                  <button key={v} type="button" onClick={() => setFee(v)} className="flex-1 rounded-lg border py-1.5 text-[12px]"
                    style={fee === v ? { color: "#050508", background: "#4FC3F7", borderColor: "#4FC3F7", fontWeight: 600 } : { color: "#94A3B8", borderColor: "#1A1A2E" }}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {pairNotice && <p className="text-[12px] text-[#FBBF24]">{pairNotice}</p>}

          <label className="grid gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#64748B] uppercase">First buy in {pair.symbol} (0 = none)</span>
              {balText && (
                <span className="text-[11px] text-[#64748B]">
                  Bal {balText} <button type="button" onClick={() => setBuy(String(bal.balance))} className="text-[#4FC3F7] ml-1">Max</button>
                </span>
              )}
            </div>
            <input className={inputCls} value={buy} inputMode="decimal" onChange={(e) => setBuy(e.target.value.trim())} />
          </label>

          <label className="grid gap-1">
            <span className="text-[11px] text-[#64748B] uppercase">Description (optional)</span>
            <input className={inputCls} value={draft.description} maxLength={280} placeholder="Short summary" onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
          </label>

          <dl className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg border border-[#1A1A2E] bg-[#050508] px-2.5 py-1.5">
              <dt className="text-[#64748B]">Fixed supply</dt>
              <dd className="text-[#E2E8F0]">1,000,000,000 · no admin</dd>
            </div>
            <div className="rounded-lg border border-[#1A1A2E] bg-[#050508] px-2.5 py-1.5">
              <dt className="text-[#64748B]">Fee split</dt>
              <dd className="text-[#E2E8F0]">80% creator · 15% Quadra · 5% Blue</dd>
            </div>
          </dl>

          {problem && draft.name && <p className="text-[12px] text-[#F87171]">{problem}</p>}
          {buyBad && <p className="text-[12px] text-[#F87171]">Invalid {pair.symbol} amount.</p>}
          {connected && buyWei > 0n && (bal.failed
            ? <UnverifiedBalance symbol={pair.symbol} onRetry={() => { void bal.refetch(); }} busy={bal.refetching} />
            : gate === "insufficient" && <p className="text-[12px] text-[#F87171]">Exceeds your {pair.symbol} balance on Base.</p>)}

          {check === null ? (
            <p className="text-[12px] text-[#64748B]">Reading Quadra v3 factory on Base...</p>
          ) : !check.ok ? (
            <p className="text-[12px] text-[#F87171]">Factory preflight failed ({check.why.join("; ")}).</p>
          ) : !connected ? (
            <ConnectButton label="Connect wallet to launch" />
          ) : (
            <button
              type="button"
              onClick={onLaunch}
              disabled={Boolean(problem) || buyBad || (buyWei > 0n && gate !== "ok") || step.s === "busy"}
              className="w-full rounded-lg bg-[#4FC3F7] px-3 py-2 text-[14px] font-semibold text-[#050508] hover:bg-[#29ABE2] disabled:opacity-40 transition-colors"
            >
              {step.s === "busy" ? (step.msg || "Launching...") : `Launch $${sym} / ${pair.symbol}${buyWei > 0n ? ` (+ ${buy} ${pair.symbol} buy)` : ""}`}
            </button>
          )}

          {step.s === "error" && step.msg && <p className="text-[12px] text-[#F87171]">{step.msg}</p>}
          {step.s === "busy" && step.hash && (
            <p className="text-[12px] text-[#94A3B8]">
              Tx submitted: <a href={`https://basescan.org/tx/${step.hash}`} target="_blank" rel="noreferrer" className="text-[#4FC3F7] hover:underline">{truncAddr(step.hash)}</a>
            </p>
          )}

          <div className="flex items-center justify-between text-[11px] text-[#64748B] pt-1">
            <span>You sign directly on Base 8453 · locked Uniswap v4 LP</span>
            <a href={liveLaunchUrl} className="text-[#4FC3F7] hover:underline">Full launchpad (logo &amp; agent ID) ↗</a>
          </div>
        </div>
      )}
    </div>
  );
}

const TEXT_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "hub_honeypot", "hub_risk_gate", "hub_deep_analysis", "hub_token_pick", "hub_contract_trust",
  "hub_market_fit", "hub_key_exposure", "blue_stream", "hub_hood_arrow",
  "check_memo", "check_authorization", "check_wallet", "wallet_brief", "stock_brief", "explain_tx",
  "hub_rh_movers", "hub_rh_new_listings", "hub_rh_search", "hub_rh_quote", "hub_rh_index", "hub_safe_trending",
  "hub_jobs_board", "hub_agent_exchange",
]);

export function ToolResultCard({ tool, result }: { tool: string; result: Record<string, unknown> }) {
  // Always called inside the chat (ChatMessages) — read the canonical wallet
  // here and hand it to the action cards as a prop so they don't depend on chat.
  const { walletAddr } = useChat();
  const account = walletAddr as `0x${string}` | undefined;
  if (!result || typeof result !== "object") return null;
  // Since 2026-10-13 a READ tool answers in text, not with a card: the
  // discovery lists and the wallet are written by code (lib/chat/card-replies),
  // the rest by the model from the tool's own data. Cards remain only where the
  // user ACTS (sign, revoke, arm).
  if (TEXT_ONLY_TOOLS.has(tool)) return null;
  const r = result;

  switch (tool) {
    case "hub_honeypot":      return <HoneypotCard    result={r as HoneypotResult} />;
    case "hub_risk_gate":     return <RiskGateCard    result={r as RiskGateResult} />;
    case "hub_contract_trust": return <ContractTrustCard result={r as ContractTrustResult} />;
    case "hub_approvals": {
      if (!Array.isArray((r as { grants?: unknown }).grants)) return null;
      const a = r as unknown as AuditView;
      const parts = [`${a.counts.live} open approval${a.counts.live === 1 ? "" : "s"}`,
        a.counts.block ? `${a.counts.block} to revoke now` : "", a.counts.warn ? `${a.counts.warn} to review` : ""].filter(Boolean).join(" · ");
      return (
        <ActionStrip summary={parts} chain={a.chain} cta="Review & revoke">
          <ApprovalsPanel audit={a} />
        </ActionStrip>
      );
    }
    // No "hub_b20_launch" case — the tool was retired 2026-09-08 along with its
    // card. Chat has no token-deploy path; /app/b20 is the one that exists.
    case "hub_hood_arrow":       return <HoodArrowCard   result={r as unknown as HoodArrowResult} />;
    case "set_price_alert": {
      if (r.kind !== "price_alert_draft") return null;
      const d = r as unknown as PriceAlertDraft;
      return (
        <ActionStrip summary={d.rule} chain={null} cta={d.automation ? "Review & arm automation" : "Review & arm"} confirmable verb="arm">
          <PriceAlertCard result={d} account={account} />
        </ActionStrip>
      );
    }

    // ── The four money cards: chat mounts the WALLET's own editors ───────────
    //
    // Read together, because the rule behind them is one rule. Each case's only
    // job is to translate a marker's fields into the editor's `initial*` props —
    // no defaulting, no ticker resolution, no chain guessing happens here. The
    // cards own all of that, and they own it in one place so the wallet and chat
    // cannot drift apart on a decimals scale or a chain id.
    //
    // Two cases deliberately do NOT get an editor, because the editor cannot do
    // what the marker asked for and pretending otherwise would move money
    // somewhere the user did not name. Both are called out below.

    case "robinhood_swap": {
      const s = r as unknown as RobinhoodSwapResult;
      // token→token stays on the confirm card. RhSwapCard is ETH↔token only, so
      // mounting it for a token→token intent would silently drop `token_in` and
      // quote a DIFFERENT trade — the user asked to spend token A and would be
      // shown a card spending ETH. Porting token→token into RhSwapCard is the
      // follow-up that retires this branch.
      const rhSummary = `${s.direction === "sell" ? "Sell" : "Buy"} ${amt(s.amount)} ${s.token_symbol || shortAddr(s.token_address)}`.replace(/\s+/g, " ");
      const rhCheck = { chain: "robinhood" as const, kind: "swap" as const, token: s.direction === "sell" ? "ETH" : s.token_address };
      if (s.token_in_address) return <ActionStrip summary={rhSummary} chain="robinhood" check={rhCheck} confirmable><RobinhoodSwapCard result={s} /></ActionStrip>;
      return (
        <ActionStrip summary={rhSummary} chain="robinhood" check={rhCheck} confirmable>
        <ConvertPanel account={account} seedChain="robinhood"
          rhDirection={s.direction === "sell" ? "sell" : s.direction === "buy" ? "buy" : undefined}
          rhToken={s.token_address}
          rhSymbol={s.token_symbol}
          rhNote={s.note}
          initialAmount={s.amount} />
        </ActionStrip>
      );
    }

    case "robinhood_send": {
      const s = r as unknown as RobinhoodSendResult;
      // `fromAddress` is dropped on purpose and nothing is lost: no card can sign
      // from an address the connected wallet does not control, so it was only ever
      // a hint. WalletSendCard uses the connected wallet, which is the only
      // address that can actually produce a signature.
      return (
        <ActionStrip summary={`Send ${amt(s.amount)} ${s.tokenSymbol || shortAddr(s.token) || "ETH"} → ${shortAddr(s.toAddress)}`} chain="robinhood" confirmable usd={stableUsd(s.tokenSymbol, s.amount)}
          check={{ chain: "robinhood", kind: "send", token: s.token || "ETH", recipient: s.toAddress }}>
        <WalletSendCard account={account} initialNetwork="robinhood"
          initialTo={s.toAddress}
          initialAmount={s.amount}
          initialAsset={s.token || undefined} />
        </ActionStrip>
      );
    }

    case "robinhood_bridge": {
      const s = r as unknown as RobinhoodBridgeResult;
      // A bridge to SOMEONE ELSE keeps the confirm card. The wallet's BridgeCard
      // has no recipient field — Relay delivers to the sender — while the confirm
      // card plumbs `recipient` all the way to bridge-prepare and prints it when
      // it differs. Mounting the editor here would quietly redirect the delivery
      // to the connected wallet: same amount, same token, wrong person.
      const from = s.fromChain === "robinhood" ? "Robinhood" : "Base", to = s.fromChain === "robinhood" ? "Base" : "Robinhood";
      const bChain = s.fromChain === "robinhood" ? "robinhood" as const : "base" as const;
      const bSummary = `Bridge ${amt(s.amount)} ${s.tokenSymbol || shortAddr(s.token) || "ETH"} ${from} → ${to}${s.recipient ? ` (to ${shortAddr(s.recipient)})` : ""}`;
      const bUsd = stableUsd(s.tokenSymbol, s.amount);
      if (s.recipient) return <ActionStrip summary={bSummary} chain={bChain} confirmable usd={bUsd}><RobinhoodBridgeCard result={s} /></ActionStrip>;
      return (
        <ActionStrip summary={bSummary} chain={bChain} confirmable usd={bUsd}>
        <BankBridgeCard account={account}
          initialFromChain={s.fromChain}
          initialToken={s.token}
          initialSymbol={s.tokenSymbol}
          initialAmount={s.amount}
          // Straight to the quote when the server accepted the whole intent —
          // that is the old confirm-card behaviour, preserved. On an error the
          // fields are incomplete by definition, so the editor opens instead of
          // auto-advancing into a quote it cannot build. "← Change" reopens the
          // editor either way.
          autoReview={!s.error} />
        </ActionStrip>
      );
    }

    case "blue_dca":             return <ActionStrip summary="Recurring buy schedule" chain="base" cta="Review"><DcaCard data={r as unknown as DcaResult} /></ActionStrip>;
    case "hub_b20_manage":       return <ActionStrip summary="B20 token management" chain="base" cta="Review & sign"><B20ManageCard result={r as B20ManageResult} /></ActionStrip>;
    case "check_memo":           return <MemoResultCard  result={r as MemoResultData} />;
    case "check_authorization":  return <AuthorizationResultCard result={r as AuthorizationResultData} />;
    case "check_wallet":         return <WalletCard      result={r as WalletResultData} />;
    case "prepare_yield": {
      const y = r as YieldMoveResult;
      const yTitle = `${y.action === "withdraw" ? "Withdraw" : "Supply"}${y.amount ? ` ${y.amount}` : ""} USDC yield`;
      return (
        <ActionStrip summary={yTitle} chain="base" cta="Review & sign">
          <MoveToYieldCard result={y} account={account} />
        </ActionStrip>
      );
    }

    case "prepare_send": {
      const s = r as SendResult;
      // `network` is "base" | "robinhood" from the schema — both MAINNET. The old
      // marker card read anything-but-"base" as Base Sepolia, so an omitted
      // network armed a TESTNET send while the wallet armed mainnet from the same
      // words (#256). There is no testnet branch left to fall into.
      return (
        <ActionStrip summary={`Send ${amt(s.amount)} ${s.asset || "USDC"} → ${shortAddr(s.to)}`} chain={s.network === "robinhood" ? "robinhood" : "base"} confirmable usd={stableUsd(s.asset || "USDC", s.amount)}
          check={/^0x[a-fA-F0-9]{40}$/.test(s.to ?? "") ? { chain: s.network === "robinhood" ? "robinhood" : "base", kind: "send", token: /^0x[a-fA-F0-9]{40}$/.test(s.asset ?? "") ? s.asset : (s.asset ?? "").toUpperCase() === "ETH" ? "ETH" : null, recipient: s.to } : undefined}>
        <WalletSendCard account={account}
          initialNetwork={s.network === "robinhood" ? "robinhood" : "base"}
          initialTo={s.to}
          initialAmount={s.amount}
          initialAsset={s.asset || undefined} />
        </ActionStrip>
      );
    }

    // Discovery tools (G0) — one card, a Swap button per row.
    case "hub_rh_movers":
    case "hub_rh_quote":
    case "hub_safe_trending": {
      const d = discoveryRows(tool, r as Record<string, unknown>);
      if (!d) return null;
      return <DiscoveryCard title={d.title} rows={d.rows} more={d.more} note={d.note}
        renderSwap={(row) => <DiscoverySwap row={row} account={account} />} />;
    }

    case "prepare_quadra_launch": {
      const q = r as QuadraLaunchResult;
      const sym = (q.symbol ?? "").trim().toUpperCase();
      const title = sym ? `Launch $${sym} / ${q.pair || "ETH"}` : `Launch ${q.name || "token"} / ${q.pair || "ETH"}`;
      return (
        <ActionStrip summary={title} chain="base" cta="Review & sign" defaultOpen>
          <QuadraLaunchCard result={q} account={account} />
        </ActionStrip>
      );
    }

    case "prepare_swap": {
      const s = r as SwapResult;
      // Prefer the resolved ADDRESS; fall back to the raw string the user said so
      // the card can name it in its "couldn't arm this" banner. `resolveSwapToken`
      // returns "" for anything it cannot verify, and "" must not become a token.
      return (
        <ActionStrip summary={`Swap ${amt(s.amountIn)} ${s.tokenIn || "?"} → ${s.tokenOut || "?"}`} chain="base" confirmable
          usd={typeof s.usdEstimate === "number" ? s.usdEstimate : null}
          check={{ chain: "base", kind: "swap", token: s.tokenOutAddress || ((s.tokenOut ?? "").toUpperCase() === "ETH" ? "ETH" : null) }}>
        <ConvertPanel account={account} seedChain="base"
          initialSell={s.tokenInAddress || s.tokenIn}
          initialBuy={s.tokenOutAddress || s.tokenOut}
          initialAmount={s.amountIn} />
        </ActionStrip>
      );
    }

    // A tool WITHOUT a case above renders NO card, deliberately.
    //
    // This used to fall through to a `GenericCard` that dumped the first six
    // non-skipped fields of whatever the handler returned. It looked like a
    // card and carried none of the value of one: no buttons, no `onClick`, no
    // `href` — a read-only key/value dump, truncated at 200 chars per field
    // (objects at 120), in whatever order `Object.entries` happened to yield.
    //
    // 26 of the ~48 registered tools landed here, so most "cards" in chat were
    // that dump. `hub_b20_inspect` is the one ShunTr pointed at: a box reading
    // ADDRESS / NETWORK / ISB20 / INITIALIZED / NAME / SYMBOL, sitting directly
    // under a paragraph where the model had already written the same six facts
    // in a sentence. The dump is a strict SUBSET of the prose above it — the
    // model gets the whole result object, the card got six arbitrary fields —
    // so it added length and zero information.
    //
    // ⚠️ KNOW WHAT THIS COSTS, IN-APP: the ⚡ tool-exec chip is already gone
    // from the in-app transcript for every tool (ChatMessages.tsx — #139
    // dropped it for action cards, then it was dropped for all of them). So
    // for a tool that lands here, this `null` means the in-app message renders
    // NOTHING but prose. Progress while the tool runs is still the streaming
    // dots, and the result is in the model's context, so the prose carries it.
    //
    // ⚠️ WHAT IS *NOT* LOST — check this before "restoring" a marker here.
    // The audit trail that distinguishes a tool that RAN from a tool the model
    // merely narrated is a SEPARATE code path, and it survives untouched:
    //
    //   route.ts    emits `tool_start`/`tool_done` ONLY inside the branch that
    //               actually calls callHubTool()/callMcpConnectorTool() — a
    //               fabricated tool produces no event at all
    //   ChatContext builds `toolLogs` from those SSE events (not from text)
    //   api/chat/share persists toolLogs as {tool, status, ms} — the name and
    //               duration, NOT the result, so it never needed this card
    //   share/[id]/page.tsx renders "⚡ Blue Agent · <tool> ✓ 20.0s" and
    //               imports NOTHING from this file
    //
    // MEASURED 2026-09-06 against the live share link that exposed #204: the
    // page still renders `⚡ … b20 inspect ✓` today, from that path. #204 —
    // the fake-receipt bug — was caught in a SHARE LOG, and the share log is
    // exactly what is preserved here. Deleting GenericCard cannot blind it.
    //
    // So the honest split: in-app loses the per-tool marker for the tools
    // without a case; the externally-visible, server-emitted receipt keeps it
    // for all of them. Don't re-add a card here to prove execution — a card
    // rendered from the result cannot prove the result is real anyway.
    //
    // Adding a tool to chat therefore does NOT require touching this file. If a
    // tool needs a real card — one with an action the prose cannot perform, i.e.
    // a button that signs, links out, or mutates state — add an explicit case.
    // Don't reintroduce a generic renderer: the failure mode isn't a missing
    // card, it's a card that repeats the answer with less of it.
    default:                  return null;
  }
}
