// Writes deploy-giftcard.html (TEST networks) and, with `mainnet`, deploy-giftcard-mainnet.html: a page that deploys AretiaGiftCard
// with the owner's own browser wallet. Mainnet uses a 100 USDC maximum per gift until an independent audit.
// Usage: node make-deploy-giftcard.mjs            (test networks)
//        node make-deploy-giftcard.mjs mainnet    (real networks, real gas, real USDC)
// Constructor: (Circle test USDC, 1 USDC minimum, 10,000 USDC maximum, Aretia fee wallet 0xeb87…0945), the same limits as the tests and website/src/giftcard/networks.ts.
import { readFileSync, writeFileSync } from 'node:fs';
const a = JSON.parse(readFileSync(new URL('./AretiaGiftCard.artifact.json', import.meta.url)));
const MAIN = process.argv[2] === 'mainnet';
// Circle's native USDC on each mainnet (https://developers.circle.com/stablecoins/usdc-contract-addresses); same as website/src/giftcard/networks.ts.
// Owner, 2026-12-20: GiftCard moves to Circle's Arc only (USDC is the gas token there; the ERC-20 at 0x3600... has 6 decimals).
const ARC_ADD = { chainName: 'Arc', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: ['https://rpc.mainnet.arc.io'], blockExplorerUrls: ['https://explorer.arc.io'] };
const MAINNETS = [
  ['Arc', 5042, '0x3600000000000000000000000000000000000000', 'ARC', 'https://explorer.arc.io/address/', ARC_ADD],
];
const TESTNETS = [
  ['Arc Testnet', 5042002, '0x3600000000000000000000000000000000000000', 'ARC', 'https://explorer.testnet.arc.io/address/', { chainName: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: ['https://rpc.testnet.arc.io'], blockExplorerUrls: ['https://explorer.testnet.arc.io'] }],
  ['Sepolia', 11155111, '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', 'ETHEREUM', 'https://sepolia.etherscan.io/address/'],
  ['Base Sepolia', 84532, '0x036CbD53842c5426634e7929541eC2318f3dCF7e', 'BASE', 'https://sepolia.basescan.org/address/'],
  ['Polygon Amoy', 80002, '0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582', 'POLYGON', 'https://amoy.polygonscan.com/address/'],
];
const FEE_WALLET = '0xeb8725e16e504036c2166aa47804d88ecc4d0945'; // Aretia management fee wallet: 1% of each accepted gift
const NETS = MAIN ? MAINNETS : TESTNETS;
const MAX = MAIN ? 100_000_000 : 10_000_000_000; // 100 USDC on mainnet until the audit; 10,000 on test networks
const pad = (h) => h.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const data = (usdc) => '0x' + a.gift.bytecode.replace(/^0x/, '') + pad(usdc) + pad((1_000_000).toString(16)) + pad(MAX.toString(16)) + pad(FEE_WALLET);
const opts = NETS.map(([name, chainId, usdc, key, explorer, add]) => ({ name, chainId, usdc, key, explorer, add: add ?? null, data: data(usdc) }));
const OUT = MAIN ? './deploy-giftcard-mainnet.html' : './deploy-giftcard.html';
const TITLE = MAIN ? 'Deploy Aretia GiftCard — MAINNET (real USDC)' : 'Deploy Aretia GiftCard — test networks only';
const WARN = MAIN
  ? `MAINNET. Real gas and, once live, real USDC. The contract is UNAUDITED. It is immutable: the 1% fee wallet, USDC and the ${MAX / 1e6} USDC maximum per gift cannot be changed later (redeploy to change them). Check every USDC address on Circle's page and the fee wallet before pressing Deploy.`
  : `TEST networks and Circle's test USDC only. Unaudited contract. Your wallet asks you to approve each deployment and pays the test gas.`;
writeFileSync(new URL(OUT, import.meta.url), `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${TITLE}</title>
<style>body{font:15px system-ui;max-width:760px;margin:2rem auto;padding:0 1rem}button{font:inherit;padding:.5rem .9rem;margin:.2rem}td,th{padding:.35rem .5rem;text-align:left;border-bottom:1px solid #ddd}code{word-break:break-all}.warn{background:#fff4e0;border:1px solid #e0b060;padding:.6rem .8rem;border-radius:8px}</style>
<h1>${TITLE}</h1>
<p class="warn">${WARN}
Constructor: (network's Circle USDC, 1 USDC minimum, ${(MAX / 1e6).toLocaleString('en-US')} USDC maximum, Aretia fee wallet ${FEE_WALLET}). Built with ${a.compiler}.</p>
<table><thead><tr><th>Network</th><th>${MAIN ? 'USDC' : 'Test USDC'}</th><th></th><th>Contract</th></tr></thead><tbody id="rows"></tbody></table>
<h2>Cloudflare settings</h2><p>When every network you want shows an address, press Copy and paste the lines to Claude. They are kept in this browser, so closing the page loses nothing.</p><pre id="env"></pre><button id="copy">Copy lines</button>
<script>
const OPTS = ${JSON.stringify(opts)};
const SAVE = 'aretia-giftcard-deploy-' + (OPTS[0].chainId === 5042 ? 'mainnet-arc' : 'test');
const done = JSON.parse(localStorage.getItem(SAVE) || '{}');
const eth = () => { if (!window.ethereum) throw new Error('No browser wallet found.'); return window.ethereum; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function env() { localStorage.setItem(SAVE, JSON.stringify(done)); document.getElementById('env').textContent = (${MAIN} ? '' : 'GIFTCARD_TESTNET=1\\n') + Object.entries(done).map(([k, v]) => 'GIFTCARD_CONTRACT_' + k + '=' + v).join('\\n'); }
OPTS.forEach((o) => {
  const tr = document.createElement('tr');
  tr.innerHTML = '<td>' + o.name + ' (' + o.chainId + ')</td><td><code>' + o.usdc + '</code></td><td><button>Deploy</button></td><td class="out">—</td>';
  const out = tr.querySelector('.out');
  tr.querySelector('button').onclick = async (ev) => {
    const b = ev.target; b.disabled = true;
    try {
      const w = eth();
      const [from] = await w.request({ method: 'eth_requestAccounts' });
      const hex = '0x' + o.chainId.toString(16);
      try { await w.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] }); }
      catch (e) {
        if (!o.add) throw new Error('Add ' + o.name + ' to your wallet, then try again.');
        await w.request({ method: 'wallet_addEthereumChain', params: [Object.assign({ chainId: hex }, o.add)] });
        await w.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
      }
      if ((await w.request({ method: 'eth_chainId' })).toLowerCase() !== hex) throw new Error('Wallet is not on ' + o.name + '.');
      out.textContent = 'Approve in your wallet…';
      const hash = await w.request({ method: 'eth_sendTransaction', params: [{ from, data: o.data }] });
      out.textContent = 'Sent ' + hash + ', waiting…';
      let r = null; while (!r) { await sleep(3000); r = await w.request({ method: 'eth_getTransactionReceipt', params: [hash] }); }
      if (r.status !== '0x1' || !r.contractAddress) throw new Error('Deployment failed on-chain: ' + hash);
      done[o.key] = r.contractAddress; env();
      out.innerHTML = '<a target="_blank" href="' + o.explorer + r.contractAddress + '"><code>' + r.contractAddress + '</code></a>';
    } catch (e) { out.textContent = String(e.message || e); b.disabled = false; }
  };
  if (done[o.key]) { out.innerHTML = '<a target="_blank" href="' + o.explorer + done[o.key] + '"><code>' + done[o.key] + '</code></a>'; tr.querySelector('button').disabled = true; }
  document.getElementById('rows').append(tr);
});
env();
document.getElementById('copy').onclick = async (ev) => { await navigator.clipboard.writeText(document.getElementById('env').textContent); ev.target.textContent = 'Copied'; };
</script>
`);
if (MAIN) writeFileSync(new URL('../website/public/giftcard-deploy.html', import.meta.url), readFileSync(new URL(OUT, import.meta.url)));
console.log('wrote', OUT, opts.length, 'networks, max', MAX / 1e6, 'USDC');
