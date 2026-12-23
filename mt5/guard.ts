// Demo-only and Algo Trading gates. Checked on startup and before every order.

export const ACCOUNT_TRADE_MODE_DEMO = 0;
export const ACCOUNT_TRADE_MODE_CONTEST = 1;
export const ACCOUNT_TRADE_MODE_REAL = 2;

export const LIVE_REFUSAL =
  "Refusing to trade a live MT5 account. Set MT5_ALLOW_LIVE=YES only if you explicitly intend to leave demo.";
export const ALGO_REFUSAL =
  "Algo Trading is off. Enable AutoTrading in the MT5 terminal so terminal_info().trade_allowed is True.";

export type AccountSnapshot = {
  trade_mode: number;
  trade_mode_name?: string;
  trade_allowed?: boolean;
  balance?: number;
  equity?: number;
};

export type TerminalSnapshot = {
  trade_allowed: boolean;
};

export function tradeModeName(tradeMode: number): string {
  if (tradeMode === ACCOUNT_TRADE_MODE_DEMO) return "demo";
  if (tradeMode === ACCOUNT_TRADE_MODE_CONTEST) return "contest";
  if (tradeMode === ACCOUNT_TRADE_MODE_REAL) return "live";
  return "unknown";
}

export function accountGuard(input: {
  tradeMode: number | null | undefined;
  tradeAllowed: boolean | null | undefined;
  allowLive: boolean;
  requireAlgo: boolean;
}): string | null {
  if (input.tradeMode == null || !Number.isFinite(input.tradeMode)) {
    return "MT5 account_info() is unavailable. No order was sent.";
  }
  if (input.tradeMode !== ACCOUNT_TRADE_MODE_DEMO && !input.allowLive) {
    return `${LIVE_REFUSAL} Account trade_mode is ${input.tradeMode} (${tradeModeName(input.tradeMode)}).`;
  }
  if (input.requireAlgo && input.tradeAllowed !== true) {
    return ALGO_REFUSAL;
  }
  return null;
}

export function startupGuard(input: {
  account: AccountSnapshot | null;
  terminal: TerminalSnapshot | null;
  allowLive: boolean;
  dryRun: boolean;
}): string | null {
  if (!input.account) return "MT5 account_info() is unavailable.";
  const live = accountGuard({
    tradeMode: input.account.trade_mode,
    tradeAllowed: input.terminal?.trade_allowed,
    allowLive: input.allowLive,
    requireAlgo: !input.dryRun,
  });
  return live;
}

export function orderGuard(input: {
  account: AccountSnapshot | null;
  terminal: TerminalSnapshot | null;
  allowLive: boolean;
}): string | null {
  if (!input.account) return "MT5 account_info() is unavailable. No order was sent.";
  return accountGuard({
    tradeMode: input.account.trade_mode,
    tradeAllowed: input.terminal?.trade_allowed,
    allowLive: input.allowLive,
    requireAlgo: true,
  });
}
