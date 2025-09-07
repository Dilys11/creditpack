"use client";
// Creditpack — standalone prepaid credit-pack (punchcard) dApp. Dark SaaS look. Self-contained:
// own wallet connect + own contract logic inline, no shared shell/panel/connect components.
import { useEffect, useMemo, useState } from "react";
import { useAccount, useConnect, useDisconnect, useChainId, useReadContract, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { parseEther, formatEther, parseUnits, formatUnits } from "viem";

const C = (process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || "0x0") as `0x${string}`;
const EURC = (process.env.NEXT_PUBLIC_EURC_ADDRESS || "0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a") as `0x${string}`;
const ED = Number(process.env.NEXT_PUBLIC_EURC_DECIMALS || "6");
const CHAIN = 5042002, HEX = "0x4CEF52";

const PACK_ABI = [
  { name: "create", type: "function", stateMutability: "nonpayable", inputs: [{ name: "name", type: "string" }, { name: "uses", type: "uint256" }, { name: "price", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { name: "buy", type: "function", stateMutability: "payable", inputs: [{ name: "id", type: "uint256" }], outputs: [] },
  { name: "punch", type: "function", stateMutability: "nonpayable", inputs: [{ name: "id", type: "uint256" }], outputs: [] },
  { name: "remaining", type: "function", stateMutability: "view", inputs: [{ name: "", type: "uint256" }, { name: "", type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "get", type: "function", stateMutability: "view", inputs: [{ name: "id", type: "uint256" }], outputs: [{ type: "tuple", components: [{ name: "merchant", type: "address" }, { name: "name", type: "string" }, { name: "uses", type: "uint256" }, { name: "price", type: "uint256" }, { name: "sold", type: "uint256" }] }] },
  { name: "total", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { name: "reserves", type: "function", stateMutability: "view", inputs: [], outputs: [{ name: "usdc", type: "uint256" }, { name: "eurc", type: "uint256" }, { name: "lp", type: "uint256" }] },
  { name: "lpOf", type: "function", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "quote", type: "function", stateMutability: "view", inputs: [{ name: "u", type: "bool" }, { name: "a", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { name: "swapUsdcToEurc", type: "function", stateMutability: "payable", inputs: [{ name: "minOut", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { name: "addLiquidity", type: "function", stateMutability: "payable", inputs: [{ name: "eurcAmt", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { name: "removeLiquidity", type: "function", stateMutability: "nonpayable", inputs: [{ name: "lp", type: "uint256" }], outputs: [] },
] as const;
const ERC = [
  { name: "allowance", type: "function", stateMutability: "view", inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "approve", type: "function", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "a", type: "uint256" }], outputs: [{ type: "bool" }] },
] as const;

const money = (w?: bigint, d = 2) => w === undefined ? "0.00" : Number(formatEther(w)).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const tiny = (a?: string) => a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "";

async function switchArc() {
  const e = (window as any).ethereum; if (!e) return;
  try { await e.request({ method: "wallet_addEthereumChain", params: [{ chainId: HEX, chainName: "Arc Testnet", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: ["https://rpc.testnet.arc.network"], blockExplorerUrls: ["https://testnet.arcscan.app"] }] }); }
  catch { try { await e.request({ method: "wallet_switchEthereumChain", params: [{ chainId: HEX }] }); } catch {} }
}

const TABS = [["packs", "Packs"], ["swap", "Swap"], ["pool", "Liquidity"]] as const;
type Tab = typeof TABS[number][0];

export default function App() {
  const acct = useAccount();
  const me = acct.address; const online = acct.isConnected;
  const net = useChainId();
  const { connectors, connect } = useConnect();
  const { disconnect } = useDisconnect();
  const [menu, setMenu] = useState(false);
  const [tab, setTab] = useState<Tab>("packs");

  const [form, setForm] = useState({ name: "", uses: "10", price: "" });
  const [swap, setSwap] = useState("");
  const [liq, setLiq] = useState({ usdc: "", eurc: "" });
  const [rm, setRm] = useState("");

  const tx = useWriteContract();
  const rcpt = useWaitForTransactionReceipt({ hash: tx.data, query: { enabled: !!tx.data } });
  const working = tx.isPending || rcpt.isLoading;
  useEffect(() => { if (rcpt.isSuccess) { tx.reset(); setForm({ name: "", uses: "10", price: "" }); setSwap(""); setLiq({ usdc: "", eurc: "" }); setRm(""); } }, [rcpt.isSuccess]); // eslint-disable-line

  const total = useReadContract({ address: C, abi: PACK_ABI, functionName: "total" });
  const res = useReadContract({ address: C, abi: PACK_ABI, functionName: "reserves", query: { refetchInterval: 9000 } });
  const lp = useReadContract({ address: C, abi: PACK_ABI, functionName: "lpOf", args: me ? [me] : undefined, query: { enabled: !!me } });
  const alw = useReadContract({ address: EURC, abi: ERC, functionName: "allowance", args: me ? [me, C] : undefined, query: { enabled: !!me } });
  const swapWei = useMemo(() => { try { return parseEther(swap || "0"); } catch { return 0n; } }, [swap]);
  const out = useReadContract({ address: C, abi: PACK_ABI, functionName: "quote", args: [true, swapWei], query: { enabled: swapWei > 0n } });

  const n = total.data !== undefined ? Number(total.data) : 0;
  const r = res.data as readonly [bigint, bigint, bigint] | undefined;
  const eurcWei = (() => { try { return parseUnits(liq.eurc || "0", ED); } catch { return 0n; } })();
  const needApprove = eurcWei > 0n && (alw.data === undefined || (alw.data as bigint) < eurcWei);
  const wrong = online && net !== CHAIN;

  const write = (fn: string, args: any[], value?: bigint) => tx.writeContract({ address: C, abi: PACK_ABI, functionName: fn as any, args, value });

  return (
    <div style={{ minHeight: "100vh", background: "#0b0a14", color: "#e9e7f5", fontFamily: '"Inter","Segoe UI",sans-serif' }}>
      <nav style={{ display: "flex", alignItems: "center", gap: 24, padding: "16px 6vw", borderBottom: "1px solid #1d1a30" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
          <span style={{ width: 30, height: 30, borderRadius: 8, background: "linear-gradient(135deg,#8b5cf6,#6d28d9)", display: "grid", placeItems: "center" }}>💳</span>
          <b style={{ fontSize: 17, letterSpacing: "-.01em" }}>Creditpack</b>
        </div>
        <div style={{ display: "flex", gap: 4, marginLeft: 8 }}>
          {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k as Tab)} style={{ padding: "7px 14px", borderRadius: 8, border: 0, fontSize: 13, fontWeight: 600, cursor: "pointer", background: tab === k ? "#241d3d" : "transparent", color: tab === k ? "#c4b5fd" : "#8b86a8" }}>{l}</button>)}
        </div>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
          {wrong && <button onClick={switchArc} style={{ background: "#dc2626", color: "#fff", border: 0, padding: "8px 13px", borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>Switch to Arc</button>}
          <div style={{ position: "relative" }}>
            <button onClick={() => setMenu(m => !m)} style={{ background: online ? "#241d3d" : "linear-gradient(135deg,#8b5cf6,#6d28d9)", color: "#fff", border: 0, padding: "9px 16px", borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>{online ? `${tiny(me)} ▾` : "Connect"}</button>
            {menu && <div style={{ position: "absolute", right: 0, top: "118%", background: "#15122a", border: "1px solid #2a2545", borderRadius: 10, padding: 6, minWidth: 190, zIndex: 20 }}>
              {online ? <button onClick={() => { disconnect(); setMenu(false); }} style={ditem("#f87171")}>Disconnect</button>
                : connectors.map(c => <button key={c.uid} onClick={() => { connect({ connector: c }); setMenu(false); }} style={ditem("#e9e7f5")}>{c.name}</button>)}
            </div>}
          </div>
        </div>
      </nav>

      <header style={{ padding: "44px 6vw 24px", textAlign: "center" }}>
        <div style={{ display: "inline-block", fontSize: 12, fontWeight: 600, color: "#c4b5fd", background: "#1c1733", border: "1px solid #2e2750", padding: "5px 13px", borderRadius: 999 }}>Prepaid credit packs · pay once, use many</div>
        <h1 style={{ fontSize: 44, fontWeight: 800, margin: "18px 0 0", background: "linear-gradient(90deg,#fff,#c4b5fd)", WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" }}>Sell usage in packs.</h1>
        <p style={{ color: "#8b86a8", maxWidth: 460, margin: "14px auto 0" }}>Merchants mint credit packs; customers buy once and punch a use at a time. Liquidity & swap built in — on Arc.</p>
        <div style={{ display: "inline-flex", gap: 28, marginTop: 22, color: "#8b86a8", fontSize: 14 }}>
          <span><b style={{ color: "#fff", fontSize: 18 }}>{n}</b> packs</span>
          <span><b style={{ color: "#fff", fontSize: 18 }}>${r ? Number(formatEther(r[0])).toLocaleString(undefined, { maximumFractionDigits: 0 }) : "0"}</b> pool</span>
        </div>
      </header>

      <main style={{ padding: "8px 6vw 70px", maxWidth: 640, margin: "0 auto" }}>
        {tab === "packs" && <div style={{ display: "grid", gap: 14 }}>
          <div style={panel}>
            <div style={ptitle}>Mint a credit pack</div>
            <input value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} placeholder="Pack name (e.g. 10x Coffee)" style={field} />
            <div style={{ display: "flex", gap: 10 }}>
              <input value={form.uses} onChange={e => setForm(v => ({ ...v, uses: e.target.value }))} type="number" placeholder="Uses" style={field} />
              <input value={form.price} onChange={e => setForm(v => ({ ...v, price: e.target.value }))} type="number" placeholder="Price USDC" style={field} />
            </div>
            <button disabled={!online || working || !form.name || !(Number(form.uses) > 0) || !(Number(form.price) > 0)} onClick={() => write("create", [form.name, BigInt(form.uses || "0"), parseEther(form.price || "0")])} style={cta(working)}>{working ? "…" : "Mint pack 💳"}</button>
          </div>
          {n === 0 && <div style={{ ...panel, textAlign: "center", color: "#6b6688" }}>No packs yet</div>}
          {Array.from({ length: n }, (_, i) => BigInt(n - 1 - i)).map(id => <PackRow key={id.toString()} id={id} me={me} working={working} onBuy={(p) => write("buy", [id], p)} onPunch={() => write("punch", [id])} />)}
        </div>}

        {tab === "swap" && <div style={panel}>
          <div style={ptitle}>Swap USDC -&gt; EURC</div>
          <input value={swap} onChange={e => setSwap(e.target.value)} type="number" placeholder="USDC amount" style={field} />
          <div style={{ color: "#8b86a8", fontSize: 14, margin: "2px 0 12px" }}>Receive ≈ <b style={{ color: "#c4b5fd" }}>{out.data !== undefined ? Number(formatUnits(out.data as bigint, ED)).toLocaleString(undefined, { maximumFractionDigits: 4 }) : "0"} EURC</b></div>
          <button disabled={!online || working || !(swapWei > 0n)} onClick={() => write("swapUsdcToEurc", [0n], swapWei)} style={cta(working)}>{working ? "…" : "Swap"}</button>
        </div>}

        {tab === "pool" && <div style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "flex", gap: 10 }}>
            <div style={stat}><div style={slabel}>Pool USDC</div><div style={sval}>${r ? Number(formatEther(r[0])).toLocaleString(undefined, { maximumFractionDigits: 0 }) : "0"}</div></div>
            <div style={stat}><div style={slabel}>Pool EURC</div><div style={sval}>€{r ? Number(formatUnits(r[1], ED)).toLocaleString(undefined, { maximumFractionDigits: 0 }) : "0"}</div></div>
            <div style={stat}><div style={slabel}>Your LP</div><div style={{ ...sval, color: "#c4b5fd" }}>{money(lp.data as bigint)}</div></div>
          </div>
          <div style={panel}>
            <div style={ptitle}>Add liquidity</div>
            <input value={liq.usdc} onChange={e => setLiq(v => ({ ...v, usdc: e.target.value }))} type="number" placeholder="USDC" style={field} />
            <input value={liq.eurc} onChange={e => setLiq(v => ({ ...v, eurc: e.target.value }))} type="number" placeholder="EURC" style={field} />
            <button disabled={!online || working || !(Number(liq.usdc) > 0) || !(eurcWei > 0n)} onClick={() => needApprove ? tx.writeContract({ address: EURC, abi: ERC, functionName: "approve", args: [C, eurcWei] }) : write("addLiquidity", [eurcWei], parseEther(liq.usdc || "0"))} style={cta(working)}>{working ? "…" : needApprove ? "Approve EURC" : "Add liquidity"}</button>
          </div>
          <div style={panel}>
            <div style={ptitle}>Remove liquidity</div>
            <input value={rm} onChange={e => setRm(e.target.value)} type="number" placeholder="LP amount" style={field} />
            <button disabled={!online || working || !(Number(rm) > 0)} onClick={() => write("removeLiquidity", [parseEther(rm || "0")])} style={{ ...cta(working), background: "#241d3d" }}>{working ? "…" : "Remove"}</button>
          </div>
        </div>}
      </main>

      <footer style={{ borderTop: "1px solid #1d1a30", padding: "20px 6vw", color: "#6b6688", fontSize: 13, textAlign: "center" }}>Built on <a href="https://arc.network" target="_blank" rel="noopener noreferrer" style={{ color: "#a78bfa", textDecoration: "none" }}>Arc Network</a></footer>
    </div>
  );
}

function PackRow({ id, me, working, onBuy, onPunch }: { id: bigint; me?: string; working: boolean; onBuy: (p: bigint) => void; onPunch: () => void }) {
  const g = useReadContract({ address: C, abi: PACK_ABI, functionName: "get", args: [id] });
  const rem = useReadContract({ address: C, abi: PACK_ABI, functionName: "remaining", args: me ? [id, me] : undefined, query: { enabled: !!me } });
  if (!g.data) return null;
  const it = g.data as any;
  const left = rem.data !== undefined ? Number(rem.data) : 0;
  return (
    <div style={panel}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{it.name || `Pack #${id}`}</div>
          <div style={{ color: "#6b6688", fontSize: 12.5, marginTop: 2 }}>{Number(it.uses)} uses · ${money(it.price)} · {Number(it.sold)} sold</div>
        </div>
        {left > 0 && <span style={{ background: "#1c2e22", color: "#86efac", fontSize: 12, fontWeight: 600, padding: "4px 10px", borderRadius: 999 }}>{left} left</span>}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button disabled={working} onClick={() => onBuy(it.price as bigint)} style={{ ...cta(working), marginTop: 0 }}>{working ? "…" : `Buy · $${money(it.price)}`}</button>
        {left > 0 && <button disabled={working} onClick={onPunch} style={{ ...cta(working), marginTop: 0, background: "#241d3d", width: "auto", padding: "0 22px" }}>Punch</button>}
      </div>
    </div>
  );
}

const panel: React.CSSProperties = { background: "#13112a", border: "1px solid #221d3d", borderRadius: 16, padding: "18px 20px" };
const ptitle: React.CSSProperties = { fontSize: 15, fontWeight: 700, marginBottom: 12 };
const field: React.CSSProperties = { width: "100%", boxSizing: "border-box", background: "#0e0c1e", border: "1px solid #2a2545", borderRadius: 11, padding: "12px 14px", color: "#e9e7f5", fontSize: 15, outline: "none", marginBottom: 10 };
const cta = (d?: boolean): React.CSSProperties => ({ width: "100%", marginTop: 4, background: "linear-gradient(135deg,#8b5cf6,#6d28d9)", color: "#fff", border: 0, borderRadius: 11, padding: "12px 0", fontSize: 14.5, fontWeight: 700, cursor: d ? "not-allowed" : "pointer", opacity: d ? .55 : 1 });
const ditem = (color: string): React.CSSProperties => ({ display: "block", width: "100%", textAlign: "left", background: "none", border: 0, padding: "9px 12px", borderRadius: 7, color, fontWeight: 600, fontSize: 13.5, cursor: "pointer" });
const stat: React.CSSProperties = { flex: 1, background: "#13112a", border: "1px solid #221d3d", borderRadius: 13, padding: "12px 14px" };
const slabel: React.CSSProperties = { color: "#6b6688", fontSize: 11.5 };
const sval: React.CSSProperties = { fontWeight: 700, fontSize: 16, marginTop: 2 };
