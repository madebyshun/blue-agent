# Blue Agent — Founder Console

> AI-native founder console for Base builders 🔵

**blueagent.dev** — the web interface for Blue Agent CLI.

## Optional credit funding

Set `NEXT_PUBLIC_CREDIT_FUNDING=bitpont` at build time to show a separate wallet funding step in the credit picker. The default is off. A connected Base user can swap ETH or bridge USDC from Solana on Bitpont. The links include no address, order or pack data. Bitpont can earn route fees. A credit purchase still requires the existing transfer and receipt verification.

## CLI

```bash
npm install -g @blueagent/cli

blue idea "your idea"   # direct command
blueagent               # interactive TUI
```

## Stack

- **Next.js 15** (App Router)
- **TypeScript**
- **Tailwind CSS v4**

## Tokens

- **$BLUEAGENT**: `0xf895783b2931c919955e18b5e3343e7c7c456ba3` — Base · Uniswap v4

## Dev

```bash
npm install
npm run dev
```

## Deploy

```bash
vercel --prod
```

---

Built by [Blocky Studio](https://x.com/blueagent_) · Base 🔵
