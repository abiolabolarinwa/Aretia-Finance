# Aretia Admin (Android)

A separate app for the owner: it opens https://aretiafinance.com/owner-admin to watch revenue and activity. It shows the live
page, so website changes reach it without a rebuild. The server decides who sees the numbers (ADMIN_WALLETS); the app adds no access.

Sign-in: "Sign in with Phantom" (or Solflare) opens the wallet app, you approve a free message, and the wallet opens this app
again on `aretiaadmin://wallet/...`. The sign-in is kept on the phone, so later opens go straight to the numbers. They refresh
when the app comes back to the front and every five minutes. Only Solana owner wallets work here (no Ethereum-style wallet app hand-off).

Build (Windows): keep the checkout outside OneDrive (e.g. C:\dev), then
1. `cd website && npm install`
2. in `website/admin-app`: make the link once with
   `New-Item -ItemType Junction -Path node_modules -Target ..\node_modules`, then `npx cap sync android`
3. open `website/admin-app/android` in Android Studio and Run on the phone (or Build > Generate APK).
