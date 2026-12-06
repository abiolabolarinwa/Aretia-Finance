# Export keys page (/keys)

Privy only allows wallet key export through its React library; the rest of Aretia uses Privy's plain JavaScript library.
This small React page is built separately, with its own packages, into `website/public/keys`, and the built files are
committed, so the website build never installs React or Privy's React library.

Rebuild after changing it (from this folder): `npm install`, then `npx vite build`.
