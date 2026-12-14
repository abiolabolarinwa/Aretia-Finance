/**
 * The phone launch screen (owner 2026-12-14: "users should love it"). One design, used twice so the two never differ:
 *  - wallet/index.astro draws it with the page (the early screen, before the app's code loads);
 *  - walletEmail.ts puts the same hero in the working sign-in screen that replaces it.
 * A large wordmark and a short promise at the top, the Aretia icon as a glowing tile with network coins drifting round it in the
 * middle, and two clear buttons at the bottom. Calm motion only (a slow float), none for people who ask for less.
 */

const COINS = ['solana', 'ethereum', 'bnb', 'polygon', 'base', 'robinhood'];

/** The hero: wordmark, promise and the icon on its stage. Decorative parts are hidden from screen readers. */
export const LAUNCH_HERO_HTML =
  '<div class="alh">' +
  '<div class="alh__top"><h1 class="alh__word">aretia</h1><p class="alh__tag">trade, launch and pay<br>in one simple app</p></div>' +
  '<div class="alh__stage" aria-hidden="true"><div class="alh__halo"></div>' +
  COINS.map((c, i) => `<img class="alh__coin alh__coin--${i + 1} alh__coin--${c}" src="/assets/chains/${c}.png" alt="" width="44" height="44" />`).join('') +
  '<div class="alh__icon"><img src="/assets/logo-mark-white-inside.svg" alt="" width="96" height="84" /></div></div>' +
  '</div>';

/**
 * The look of the full launch screen on phones: the early screen (.aew-boot) and the working one (.aew-screen) share every rule.
 * Placed in the page head, so it applies from the first paint.
 */
export const LAUNCH_CSS = `
@media (max-width:720px){
html[data-signin-boot],html[data-signin-boot] body,html[data-signin],html[data-signin] body{background:#05060a}
html[data-signin-boot] .aew-boot,html[data-signin] .aew-screen{position:fixed;inset:0;z-index:301;display:flex;flex-direction:column;align-items:stretch;gap:0;text-align:center;padding:calc(28px + env(safe-area-inset-top)) 22px calc(18px + env(safe-area-inset-bottom));color:#fff;overflow:auto;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:radial-gradient(90% 42% at 50% 104%,rgba(37,99,235,.55),rgba(37,99,235,.12) 55%,transparent 75%),radial-gradient(70% 34% at 50% 0%,rgba(99,102,241,.16),transparent 70%),#05060a}
html[data-signin] .aew-screen>.aew__brand,html[data-signin] .aew-screen>.aew-show,html[data-signin] .aew-screen>.aew__title{display:none!important}
.alh{display:flex;flex-direction:column;flex:1 1 auto;min-height:0}
.alh__top{display:grid;justify-items:center;gap:6px;padding-top:2vh;animation:alh-in .7s cubic-bezier(.2,.8,.2,1) both}
.alh__word{margin:0;font-size:clamp(64px,21vw,104px);line-height:.9;font-weight:800;letter-spacing:-.055em;background:linear-gradient(180deg,#fff 30%,#c7d2fe);-webkit-background-clip:text;background-clip:text;color:transparent}
.alh__tag{margin:0;font-size:clamp(20px,6.2vw,27px);line-height:1.18;font-weight:500;letter-spacing:-.02em;color:#9a9cab}
.alh__stage{position:relative;flex:1 1 auto;min-height:220px;display:grid;place-items:center;animation:alh-in .8s .12s cubic-bezier(.2,.8,.2,1) both}
.alh__halo{position:absolute;width:min(78vw,340px);aspect-ratio:1;border-radius:50%;background:radial-gradient(closest-side,rgba(59,130,246,.42),rgba(59,130,246,.08) 62%,transparent)}
.alh__icon{position:relative;display:grid;place-items:center;width:min(40vw,156px);aspect-ratio:1;border-radius:28%;background:linear-gradient(155deg,#252a3a 0%,#11131b 55%,#0a0b10 100%);border:1px solid rgba(255,255,255,.16);box-shadow:inset 0 1px 0 rgba(255,255,255,.22),inset 0 -12px 24px rgba(0,0,0,.45),0 30px 70px -12px rgba(37,99,235,.6),0 0 0 8px rgba(255,255,255,.025);animation:alh-float 6s ease-in-out infinite}
.alh__icon::after{content:'';position:absolute;inset:0;border-radius:inherit;background:linear-gradient(160deg,rgba(255,255,255,.18),transparent 42%);pointer-events:none}
.alh__icon img{width:60%;height:auto;filter:drop-shadow(0 6px 14px rgba(0,112,192,.55))}
.alh__coin{position:absolute;width:40px;height:40px;border-radius:50%;object-fit:cover;box-shadow:0 10px 24px rgba(0,0,0,.55),0 0 0 2px rgba(255,255,255,.08);animation:alh-drift 7s ease-in-out infinite}
.alh__coin--1{top:12%;left:14%;animation-delay:-1s}
.alh__coin--2{top:8%;right:16%;width:46px;height:46px;animation-delay:-3s}
.alh__coin--3{bottom:16%;left:10%;width:34px;height:34px;animation-delay:-5s}
.alh__coin--4{bottom:10%;right:12%;animation-delay:-2s}
.alh__coin--5{top:44%;right:3%;width:38px;height:38px;animation-delay:-4s}
.alh__coin--6{top:42%;left:2%;width:38px;height:38px;animation-delay:-6s}
.alh__coin--base{border-radius:24%}
.alh__coin--robinhood{background:#0b0d0b;padding:7px;box-sizing:border-box}
html[data-signin] .aew-screen>.aew__actions,html[data-signin-boot] .aew-boot__actions{display:grid;gap:12px;width:min(440px,100%);margin:8px auto 0;animation:alh-in .7s .22s cubic-bezier(.2,.8,.2,1) both}
html[data-signin] .aew-screen .aew__btn,.aew-boot__btn{display:flex;align-items:center;justify-content:center;gap:12px;width:100%;min-height:58px;padding:0 18px;font:inherit;font-size:17px;font-weight:600;letter-spacing:-.01em;border-radius:18px;cursor:pointer;transition:transform .12s ease,filter .12s ease}
html[data-signin] .aew-screen .aew__btn:active,.aew-boot__btn:active{transform:scale(.98)}
html[data-signin] .aew-screen .aew__btn--google,.aew-boot__btn--google{background:#fff;color:#111827;border:0}
html[data-signin] .aew-screen .aew__btn--mail,.aew-boot__btn--mail{background:rgba(255,255,255,.07);color:#fff;border:1px solid rgba(255,255,255,.14);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
html[data-signin] .aew-screen .aew__more,.aew-boot__more{display:flex;justify-content:center;align-items:center;gap:6px;margin-top:10px}
html[data-signin] .aew-screen .aew__more .aew__link,.aew-boot__link{font:inherit;font-size:15px;font-weight:600;color:#c7d2fe;background:none;border:0;width:auto;min-height:44px;padding:0 10px;border-radius:12px;cursor:pointer}
html[data-signin] .aew-screen .aew__more .aew__link--quiet,.aew-boot__link--quiet{color:#8b8d9b;font-weight:500}
.aew__more-dot{color:#3f4150}
html[data-signin] .aew-screen .aew__fine,.aew-boot__fine{margin:6px auto 0;max-width:38ch;font-size:12px;line-height:1.45;color:#6b6e7d}
}
.aew__more{display:flex;justify-content:center;align-items:center;gap:6px;flex-wrap:wrap}
.aew__more-dot{color:var(--color-faint,#9ca3af)}
@keyframes alh-in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes alh-float{0%,100%{transform:translateY(0) rotate(-2deg)}50%{transform:translateY(-10px) rotate(2deg)}}
@keyframes alh-drift{0%,100%{transform:translate(0,0)}50%{transform:translate(4px,-9px)}}
@media (prefers-reduced-motion:reduce){.alh__top,.alh__stage,.alh__icon,.alh__coin,html[data-signin] .aew-screen>.aew__actions,.aew-boot__actions{animation:none!important}}
`;
