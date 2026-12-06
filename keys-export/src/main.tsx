/**
 * Aretia's key export page (/keys). Privy only allows key export through its React library, so this small page uses it;
 * the rest of Aretia uses Privy's plain JavaScript library. The wallet app sends people here after the warnings.
 * Privy's own window shows the key: it never passes through Aretia's code.
 */
import { PrivyProvider, usePrivy } from '@privy-io/react-auth';
import { useExportWallet as useSolanaExport } from '@privy-io/react-auth/solana';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';

const APP_ID = 'cmxaxfh4w00ni0gl580ohew9c';
const chain = new URLSearchParams(location.search).get('chain') === 'solana' ? 'solana' : 'ethereum';

function Page() {
  const { ready, authenticated, user, login, exportWallet } = usePrivy();
  const sol = useSolanaExport();
  const [err, setErr] = useState('');
  if (!ready) return <p className="muted">Loading…</p>;
  if (!authenticated)
    return (
      <>
        <p>Sign in with the email or Google account of the wallet you want to export.</p>
        <button onClick={login}>Sign in</button>
      </>
    );
  const evm = user?.wallet?.walletClientType === 'privy' ? user.wallet.address : undefined;
  const open = async (which: 'ethereum' | 'solana') => {
    setErr('');
    try {
      if (which === 'ethereum') await exportWallet(evm ? { address: evm } : undefined);
      else await sol.exportWallet();
    } catch (e) {
      console.warn('[keys] export failed', e);
      setErr(`The export could not be opened (${(e as Error)?.message ?? e}).`);
    }
  };
  return (
    <>
      <p>Choose which wallet key to see. Privy's secure window shows it with a copy button.</p>
      <button className={chain === 'ethereum' ? '' : 'alt'} onClick={() => void open('ethereum')}>
        Ethereum wallet key
      </button>
      <button className={chain === 'solana' ? '' : 'alt'} onClick={() => void open('solana')}>
        Solana wallet key
      </button>
      {err && <p className="err">{err}</p>}
      <a href="/wallet#/settings">Back to Aretia</a>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PrivyProvider
      appId={APP_ID}
      config={{
        loginMethods: ['email', 'google'],
        appearance: { theme: 'light', accentColor: '#4f46e5', logo: '/favicon.svg' },
        embeddedWallets: { ethereum: { createOnLogin: 'off' }, solana: { createOnLogin: 'off' } },
      }}
    >
      <main>
        <h1>Export keys</h1>
        <p className="warn">Anyone with your private key can take everything in the wallet. Never share it or paste it into a website. Aretia will never ask for it.</p>
        <Page />
      </main>
    </PrivyProvider>
  </StrictMode>,
);
