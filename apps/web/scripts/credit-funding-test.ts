import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CreditFundingHelp } from "../src/components/CreditFundingHelp";

const render = (ready: boolean, chainId?: number) =>
  renderToStaticMarkup(createElement(CreditFundingHelp, { ready, chainId }));

const original = process.env.NEXT_PUBLIC_CREDIT_FUNDING;
try {
  delete process.env.NEXT_PUBLIC_CREDIT_FUNDING;
  assert.equal(render(true, 8453), "");
  process.env.NEXT_PUBLIC_CREDIT_FUNDING = "other";
  assert.equal(render(true, 8453), "");
  process.env.NEXT_PUBLIC_CREDIT_FUNDING = "bitpont";
  assert.equal(render(false, 8453), "");
  assert.equal(render(true), "");
  assert.equal(render(true, 84532), "");
  assert.equal(render(true, 1), "");
  const html = render(true, 8453);
  assert.deepEqual(Array.from(html.matchAll(/href="([^"]+)"/g), m => m[1]), [
    "https://www.bitpont.com/swap/base/eth/usdc/#swap-workspace",
    "https://www.bitpont.com/bridge/solana/usdc/base/usdc/#bridgeTicket",
    "https://www.bitpont.com/bridge/arbitrum/usdc/base/usdc/#bridgeTicket",
    "https://www.bitpont.com/bridge/evm-56/usdc/base/usdc/#bridgeTicket",
  ]);
  assert.equal(html.match(/rel="noopener noreferrer"/g)?.length, 4);
  assert.doesNotMatch(html, /0x[a-f0-9]{40}|<form|<button/i);
} finally {
  if (original === undefined) delete process.env.NEXT_PUBLIC_CREDIT_FUNDING;
  else process.env.NEXT_PUBLIC_CREDIT_FUNDING = original;
}
