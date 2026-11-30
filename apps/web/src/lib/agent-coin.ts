/**
 * An agent's coin, launched on Quadra's launchpad (v3) on Base 8453 — the
 * /exchange/tokenize & /markets/launch pages and Blue Chat QuadraLaunchCard.
 * Quadra is a separate product (~/projects/quadra, read-only from here); this
 * module only BUILDS the calls its deployed factory already accepts, the way
 * the factory was designed to be used by Blue Agent (contracts/README.md,
 * "Referrals", owner 2026-10-22). The user's wallet signs.
 *
 * What one launch is (all enforced by the factory, read 2026-10-28, quotes re-read 2026-11-30):
 *   - a fixed-supply token with NO admin: 1,000,000,000 supply minted once, no
 *     mint, pause, seize or rename, ever;
 *   - a Uniswap v4 pool against ETH, an enabled Base crypto ERC-20 (USDC,
 *     VIRTUAL, VVV, AERO, CLANKER, TOSHI, BLOCKY, WETH), or an enabled Coinbase
 *     B20 stock on Base (`quotes(asset).enabled`, read live on-chain), holding
 *     the whole supply as liquidity no function can remove; the launcher may
 *     buy first in the same tx;
 *   - the pool's fee (1% or 3%, chosen) split by `collect`: 80% to the
 *     launcher's recipient, 5% to an APPROVED referrer, the rest to Quadra.
 *     Blue Agent's referrer 0x884f…7a9b read `approvedReferrers == true`.
 *   - Quadra v3 is NOT audited (its README says so). ShunTr decided 2026-11-04 to
 *     show no audit line on the launch page. Do not write "audited" anywhere until
 *     an audit report exists; the RevenueShare staking copy still says it is not.
 *
 * Revenue share to HOLDERS: the factory has none. Fees go to one recipient,
 * which the launcher can point at the agent's wallet (`setCreatorRecipient`).
 * Paying holders would need a new contract; none is built, none is implied.
 */
import { parseAbi, toHex } from "viem";

export const QUADRA_FACTORY_V3 = "0x006Da367654a487bb277fe25ff54f0fE0f741377" as const;
/** Blue Agent's approved referrer on the factory (the ACP seller wallet). */
export const BLUE_REFERRER = "0x884fbdd5cf193e7f87cba76419e526d8f4df7a9b" as const;
export const ETH_QUOTE = "0x0000000000000000000000000000000000000000" as const;

export interface QuadraCryptoQuote {
  readonly address: `0x${string}`;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  readonly aliases?: readonly string[];
}

/**
 * Verified Base (8453) ERC-20 crypto quote candidates on QUADRA_FACTORY_V3
 * (all 8 verified via `QuoteSet` + `quotes(address)` + ERC-20 metadata on
 * Base mainnet 2026-11-30). Always gated live by `quotes(address).enabled`
 * in preflight before offering — never assumed enabled.
 */
export const QUADRA_CRYPTO_QUOTES: readonly QuadraCryptoQuote[] = [
  { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC",    name: "USD Coin",         decimals: 6 },
  { address: "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", symbol: "VIRTUAL", name: "Virtual Protocol", decimals: 18, aliases: ["VIRTUALS"] },
  { address: "0xacfE6019Ed1A7Dc6f7B508C02d1b04ec88cC21bf", symbol: "VVV",     name: "Venice Token",     decimals: 18, aliases: ["VENICE"] },
  { address: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", symbol: "AERO",    name: "Aerodrome",        decimals: 18 },
  { address: "0x1bc0c42215582d5A085795f4baDbaC3ff36d1Bcb", symbol: "CLANKER", name: "tokenbot",         decimals: 18 },
  { address: "0xAC1Bd2486aAf3B5C0fc3Fd868558b082a531B2B4", symbol: "TOSHI",   name: "Toshi",            decimals: 18 },
  { address: "0xE72A0C42b584a3E7A4503a82D1337dEB52adE885", symbol: "BLOCKY",  name: "BLOCKY",           decimals: 18 },
  { address: "0x4200000000000000000000000000000000000006", symbol: "WETH",    name: "Wrapped Ether",    decimals: 18 },
] as const;

/** Resolve a Base crypto quote candidate by symbol, alias (e.g. VIRTUALS → VIRTUAL), or 0x address. */
export function resolveQuadraCryptoQuote(input: string): QuadraCryptoQuote | undefined {
  const clean = input.trim().replace(/^\$/, "");
  if (!clean) return undefined;
  const low = clean.toLowerCase();
  const up = clean.toUpperCase();
  return QUADRA_CRYPTO_QUOTES.find(
    (q) => q.address.toLowerCase() === low || q.symbol === up || (q.aliases?.includes(up) ?? false),
  );
}

/**
 * Split pair-suffixed symbols like "$ABV/VIRTUALS" into { symbol: "ABV", pair: "VIRTUALS" }
 * when the caller put the pair inside the ticker field. Preserves explicit `rawPair` if given.
 */
export function parseLaunchSymbolAndPair(rawSymbol: string, rawPair: string): { symbol: string; pair: string } {
  const symClean = rawSymbol.trim().replace(/^\$+/, "");
  const pairClean = rawPair.trim().replace(/^\$+/, "");
  const slash = symClean.indexOf("/");
  if (slash > 0 && slash < symClean.length - 1) {
    const left = symClean.slice(0, slash).trim().replace(/^\$+/, "");
    const right = symClean.slice(slash + 1).trim().replace(/^\$+/, "");
    return {
      symbol: left.toUpperCase().slice(0, 11),
      pair: pairClean || right,
    };
  }
  return {
    symbol: symClean.toUpperCase().slice(0, 11),
    pair: pairClean,
  };
}

/** Mirrors ~/projects/quadra/src/config/launchpad.ts LAUNCHPAD_V3_ABI (the subset used here). */
export const QUADRA_V3_ABI = parseAbi([
  "function launch(string name, string symbol, string contractURI, bytes32 salt, address quote, uint256 quoteIn, uint24 fee, address referrer) payable returns (address token)",
  "function predictToken(address caller, bytes32 salt) view returns (address)",
  "function setCreatorRecipient(address token, address recipient)",
  "function collect(address token) returns (uint256 amount0, uint256 amount1)",
  "function FEE_LOW() view returns (uint24)",
  "function FEE_HIGH() view returns (uint24)",
  "function CREATOR_SHARE_BPS() view returns (uint16)",
  "function REFERRER_SHARE_BPS() view returns (uint16)",
  "function approvedReferrers(address referrer) view returns (bool)",
  "function quotes(address quote) view returns (bool enabled, int24 startTick)",
  "function launches(address token) view returns ((address creator, address creatorRecipient, (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key))",
  "event Launched(address indexed token, address indexed creator, bytes32 indexed poolId, uint256 devBuyIn, uint256 devBuyTokens)",
]);

/** What the deployed factory must answer before the page lets anyone sign (Quadra's LAUNCHPAD_V3_EXPECTS). */
export const QUADRA_V3_EXPECTS = { feeLow: 10_000, feeHigh: 30_000, creatorShareBps: 8_000, referrerShareBps: 500 } as const;

export interface CoinDraft {
  name: string;
  symbol: string;
  description: string;
  image: string;
  agentId: string;      // ERC-8004 id on Base, "" = none
}

const HTTPS = /^https:\/\/[^\s]+$/;

/** Why a draft cannot launch, or null. Limits follow Quadra's own form. */
export function coinProblem(d: CoinDraft): string | null {
  if (!d.name.trim() || d.name.trim().length > 32) return "Name: 1 to 32 characters.";
  if (!/^[A-Za-z0-9$]{1,11}$/.test(d.symbol.trim())) return "Symbol: 1 to 11 letters or digits, no spaces.";
  if (d.description.trim().length > 280) return "Description: 280 characters at most.";
  if (d.image.trim() && !HTTPS.test(d.image.trim())) return "Image must be an https:// link.";
  if (d.agentId.trim() && !/^\d{1,12}$/.test(d.agentId.trim())) return "Agent id is a number.";
  return null;
}

/**
 * ERC-7572 metadata as a data: URI, stored by the token itself (Quadra's shape),
 * plus the agent it belongs to: `external_link` → its Exchange page and an
 * `erc8004` pointer, so a reader can go from the coin to the agent.
 */
export function coinContractUri(d: CoinDraft): string {
  const json: Record<string, unknown> = { name: d.name.trim(), symbol: d.symbol.trim() };
  if (d.description.trim()) json.description = d.description.trim();
  if (d.image.trim()) json.image = d.image.trim();
  const id = d.agentId.trim();
  if (id) {
    json.external_link = `https://erc-8004.quicknode.com/agents/base-mainnet/${id}`;
    json.erc8004 = { agentRegistry: "eip155:8453:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432", agentId: Number(id) };
  }
  const utf8 = new TextEncoder().encode(JSON.stringify(json));
  let bin = "";
  for (const b of utf8) bin += String.fromCharCode(b);
  return `data:application/json;base64,${btoa(bin)}`;
}

export function newSalt(): `0x${string}` {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

// ── Sharing the launcher's fees with stakers (Quadra RevenueShare) ───────────
//
// Deployed by ShunTr 2026-10-28 at the address below (tx 0x7a533a21…0d49,
// Base block 53,193,024), Sourcify
// exact_match, read back the same day: launchpad() == QUADRA_FACTORY_V3.
// One RevenueShare per (coin, agent, agentBps): the agent gets agentBps of what
// arrives, the rest streams over 7 days to whoever STAKES the coin. No owner,
// no upgrade. Pointing a coin's creator recipient at it CANNOT be undone.
// Wording below is Quadra's integration note, verbatim in substance: never
// yield, APY, dividends or a projected figure. Not audited.

export const REVENUE_SHARE_DEPLOYER = "0xfBd49864EaE71C3Db22265C46A98e0768EA08141" as const;
export const REVENUE_SHARE_DEPLOY_BLOCK = 53_193_024n;   // the deploy tx; Created logs start here

export const REVENUE_SHARE_DEPLOYER_ABI = parseAbi([
  "function launchpad() view returns (address)",
  "function create(address token, address agent, uint16 agentBps) returns (address share)",
  "function predict(address token, address agent, uint16 agentBps) view returns (address)",
  "event Created(address indexed token, address indexed share, address indexed agent, uint16 agentBps)",
]);

export const REVENUE_SHARE_ABI = parseAbi([
  "function launchpad() view returns (address)",
  "function token() view returns (address)",
  "function currency0() view returns (address)",
  "function currency1() view returns (address)",
  "function agent() view returns (address)",
  "function agentBps() view returns (uint16)",
  "function isActive() view returns (bool)",
  "function totalStaked() view returns (uint256)",
  "function stakedOf(address staker) view returns (uint256)",
  "function claimable(address staker) view returns (uint256 amount0, uint256 amount1)",
  "function stake(uint256 amount)",
  "function unstake(uint256 amount)",
  "function claim(address to) returns (uint256 paid0, uint256 paid1)",
  "function payAgent()",
  "function harvest()",
]);

export const ERC20_MIN_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

export const MAX_AGENT_BPS = 9_000;

/** The approved user-facing sentence (Quadra REVENUE_SHARE_INTEGRATION.md, "Wording"). */
export function stakerWording(symbol: string, quote: string): string {
  return `Stakers of $${symbol} receive a share of the trading fees this coin's pool collects, while staked. ` +
    `Fees depend on trading and may be zero. They are paid in $${symbol} and ${quote}, whose prices change. ` +
    `Not an investment product; no return is promised. Unstake at any time.`;
}
