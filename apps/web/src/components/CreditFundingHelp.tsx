import React from "react";
import { BASE_CHAIN_ID, USDC_BASE } from "../lib/payments";

// These markets deliver native USDC on Base. Keep the URLs independent of the
// connected wallet and the treasury, even if the credit payment asset changes.
export function CreditFundingHelp({ chainId, ready }: { chainId?: number; ready: boolean }) {
  if (
    process.env.NEXT_PUBLIC_CREDIT_FUNDING !== "bitpont" ||
    !ready ||
    chainId !== BASE_CHAIN_ID ||
    BASE_CHAIN_ID !== 8453 ||
    USDC_BASE.toLowerCase() !== "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"
  ) return null;

  return (
    <details className="mt-3 px-4 font-mono text-[13px] text-slate-300">
      <summary className="cursor-pointer text-[#4FC3F7]">Need USDC on Base?</summary>
      <p className="mt-2">
        Fund your own wallet on Bitpont. Check the recipient, minimum received and fees. Bitpont may earn a fee.
        Come back to choose a credit pack after the USDC arrives.
      </p>
      <a className="block py-2 underline" target="_blank" rel="noopener noreferrer"
        href="https://www.bitpont.com/swap/base/eth/usdc/#swap-workspace">
        Swap ETH on Base ↗
      </a>
      <a className="block py-2 underline" target="_blank" rel="noopener noreferrer"
        href="https://www.bitpont.com/bridge/solana/usdc/base/usdc/#bridgeTicket">
        Bridge USDC from Solana ↗
      </a>
      <a className="block py-2 underline" target="_blank" rel="noopener noreferrer"
        href="https://www.bitpont.com/bridge/arbitrum/usdc/base/usdc/#bridgeTicket">
        Bridge Arbitrum USDC ↗
      </a>
      <a className="block py-2 underline" target="_blank" rel="noopener noreferrer"
        href="https://www.bitpont.com/bridge/evm-56/usdc/base/usdc/#bridgeTicket">
        Bridge Binance-Peg USDC on BNB Smart Chain ↗
      </a>
    </details>
  );
}
