// Writes deploy-giftcard.html (TEST networks) and, with `mainnet`, deploy-giftcard-mainnet.html: a page that deploys AretiaGiftCard
// with the owner's own browser wallet. Mainnet uses a 100 USDC maximum per gift until an independent audit.
// Usage: node make-deploy-giftcard.mjs            (test networks)
//        node make-deploy-giftcard.mjs mainnet    (real networks, real gas, real USDC)
// Constructor: (Circle test USDC, 1 USDC minimum, 10,000 USDC maximum, Aretia fee wallet 0xeb87…0945), the same limits as the tests and website/src/giftcard/networks.ts.
import { readFileSync, writeFileSync } from 'node:fs';
const a = JSON.parse(readFileSync(new URL('./AretiaGiftCard.artifact.json', import.meta.url)));
const MAIN = process.argv[2] === 'mainnet';
// Circle's native USDC on each mainnet (https://developers.circle.com/stablecoins/usdc-contract-addresses); same as website/src/giftcard/networks.ts.
const MAINNETS = [
  ['Ethereum', 1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'ETHEREUM', 'https://etherscan.io/address/'],
  ['Base', 8453, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'BASE', 'https://basescan.org/address/'],
  ['Polygon', 137, '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 'POLYGON', 'https://polygonscan.com/address/'],
  ['Arbitrum', 42161, '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 'ARBITRUM', 'https://arbiscan.io/address/'],
  ['Optimism', 10, '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', 'OPTIMISM', 'https://optimistic.etherscan.io/address/'],
  ['Avalanche', 43114, '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 'AVALANCHE', 'https://snowtrace.io/address/'],
];
const TESTNETS = [
  ['Sepolia', 11155111, '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', 'ETHEREUM', 'https://sepolia.etherscan.io/address/'],
  ['Base Sepolia', 84532, '0x036CbD53842c5426634e7929541eC2318f3dCF7e', 'BASE', 'https://sepolia.basescan.org/address/'],
  ['Polygon Amoy', 80002, '0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582', 'POLYGON', 'https://amoy.polygonscan.com/address/'],
  ['Arbitrum Sepolia', 421614, '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d', 'ARBITRUM', 'https://sepolia.arbiscan.io/address/'],
  ['OP Sepolia', 11155420, '0x5fd84259d66Cd46123540766Be93DFE6D43130D7', 'OPTIMISM', 'https://sepolia-optimism.etherscan.io/address/'],
  ['Avalanche Fuji', 43113, '0x5425890298aed601595a70AB815c96711a31Bc65', 'AVALANCHE', 'https://testnet.snowtrace.io/address/'],
];
const FEE_WALLET = '0xeb8725e16e504036c2166aa47804d88ecc4d0945'; // Aretia management fee wallet: 1% of each accepted gift
const NETS = MAIN ? MAINNETS : TESTNETS;
const MAX = MAIN ? 100_000_000 : 10_000_000_000; // 100 USDC on mainnet until the audit; 10,000 on test networks
const pad = (h) => h.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const data = (usdc) => '0x' + a.gift.bytecode.replace(/^0x/, '') + pad(usdc) + pad((1_000_000).toString(16)) + pad(MAX.toString(16)) + pad(FEE_WALLET);
const opts = NETS.map(([name, chainId, usdc, key, explorer]) => ({ name, chainId, usdc, key, explorer, data: data(usdc) }));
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
const SAVE = 'aretia-giftcard-deploy-' + (OPTS[0].chainId === 1 ? 'mainnet' : 'test');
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
      catch { throw new Error('Add ' + o.name + ' to your wallet, then try again.'); }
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
