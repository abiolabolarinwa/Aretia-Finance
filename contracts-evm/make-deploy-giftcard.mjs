// Writes deploy-giftcard.html: a page that deploys AretiaGiftCard on the TEST networks with the owner's own browser wallet.
// Constructor: (Circle test USDC, 1 USDC minimum, 10,000 USDC maximum, Aretia fee wallet 0xeb87…0945), the same limits as the tests and website/src/giftcard/networks.ts.
import { readFileSync, writeFileSync } from 'node:fs';
const a = JSON.parse(readFileSync(new URL('./AretiaGiftCard.artifact.json', import.meta.url)));
const NETS = [
  ['Sepolia', 11155111, '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', 'ETHEREUM', 'https://sepolia.etherscan.io/address/'],
  ['Base Sepolia', 84532, '0x036CbD53842c5426634e7929541eC2318f3dCF7e', 'BASE', 'https://sepolia.basescan.org/address/'],
  ['Polygon Amoy', 80002, '0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582', 'POLYGON', 'https://amoy.polygonscan.com/address/'],
  ['Arbitrum Sepolia', 421614, '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d', 'ARBITRUM', 'https://sepolia.arbiscan.io/address/'],
  ['OP Sepolia', 11155420, '0x5fd84259d66Cd46123540766Be93DFE6D43130D7', 'OPTIMISM', 'https://sepolia-optimism.etherscan.io/address/'],
  ['Avalanche Fuji', 43113, '0x5425890298aed601595a70AB815c96711a31Bc65', 'AVALANCHE', 'https://testnet.snowtrace.io/address/'],
];
const FEE_WALLET = '0xeb8725e16e504036c2166aa47804d88ecc4d0945'; // Aretia management fee wallet: 1% of each accepted gift
const pad = (h) => h.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const data = (usdc) => '0x' + a.gift.bytecode.replace(/^0x/, '') + pad(usdc) + pad((1_000_000).toString(16)) + pad((10_000_000_000).toString(16)) + pad(FEE_WALLET);
const opts = NETS.map(([name, chainId, usdc, key, explorer]) => ({ name, chainId, usdc, key, explorer, data: data(usdc) }));
writeFileSync(new URL('./deploy-giftcard.html', import.meta.url), `<!doctype html><meta charset="utf-8"><title>Deploy Aretia GiftCard (TEST networks)</title>
<style>body{font:15px system-ui;max-width:760px;margin:2rem auto;padding:0 1rem}button{font:inherit;padding:.5rem .9rem;margin:.2rem}td,th{padding:.35rem .5rem;text-align:left;border-bottom:1px solid #ddd}code{word-break:break-all}.warn{background:#fff4e0;border:1px solid #e0b060;padding:.6rem .8rem;border-radius:8px}</style>
<h1>Deploy Aretia GiftCard — test networks only</h1>
<p class="warn">TEST networks and Circle's test USDC only. Unaudited contract. Your wallet asks you to approve each deployment and pays the test gas.
Constructor: (network's Circle test USDC, 1 USDC minimum, 10,000 USDC maximum, Aretia fee wallet 0xeb87…0945). Built with ${a.compiler}.</p>
<table><thead><tr><th>Network</th><th>Test USDC</th><th></th><th>Contract</th></tr></thead><tbody id="rows"></tbody></table>
<h2>Cloudflare settings</h2><p>Copy these lines back to Claude when every network you want is done:</p><pre id="env"></pre>
<script>
const OPTS = ${JSON.stringify(opts)};
const done = {};
const eth = () => { if (!window.ethereum) throw new Error('No browser wallet found.'); return window.ethereum; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function env() { document.getElementById('env').textContent = 'GIFTCARD_TESTNET=1\n' + Object.entries(done).map(([k, v]) => 'GIFTCARD_CONTRACT_' + k + '=' + v).join('\n'); }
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
  document.getElementById('rows').append(tr);
});
env();
</script>
`);
console.log('wrote deploy-giftcard.html', opts.length, 'networks');
