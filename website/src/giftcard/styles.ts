/**
 * GiftCard's look: black, white and grey only (the owner's choice for this product, not the indigo used elsewhere). It reads the
 * site's own ink/paper variables, so it follows the light and dark themes, and uses the site's fonts. Motion is short and stops
 * entirely for people who ask for reduced motion.
 */
const CSS = `
.gc { --gc-ink: var(--color-strong, #0a0a0a); --gc-paper: var(--color-surface, #fff); --gc-mute: var(--color-muted, #6b6b6b); --gc-line: var(--color-border, #e5e5e5); --gc-soft: color-mix(in srgb, var(--gc-ink) 5%, var(--gc-paper));
  display: grid; gap: 16px; max-width: 760px; margin: 0 auto; color: var(--gc-ink); font-family: var(--font-body); }
.gc-kicker { display: none; font-size: 11px; letter-spacing: .18em; font-weight: 700; color: var(--gc-mute); }
.gc-section-title { margin-top: 12px; }
.gc-hero__art { display: grid; justify-items: center; width: 100%; }
.gc-hero__back { display: none; }
.gc-hero__front { width: 100%; display: grid; justify-items: center; }
.gc-hero__text { display: grid; gap: 14px; justify-items: center; }
.gc-top { display: grid; gap: 16px; }
.gc-top__stats { display: grid; gap: 8px; align-content: start; }
.gc :is(button, a, input, textarea) { font: inherit; color: inherit; }
.gc :focus-visible { outline: 2px solid var(--gc-ink); outline-offset: 2px; }
.gc-h1 { font-family: var(--font-display); font-size: 28px; line-height: 1.15; letter-spacing: -0.02em; margin: 0; }
.gc-h2 { font-size: 20px; margin: 0; letter-spacing: -0.01em; }
.gc-h3 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--gc-mute); margin: 8px 0 0; font-weight: 600; }
.gc-sub, .gc-lead, .gc-muted, .gc-hint, .gc-fine { color: var(--gc-mute); margin: 0; }
.gc-lead { font-size: 16px; max-width: 46ch; }
.gc-hint { font-size: 13px; }
.gc-fine { font-size: 12px; }
.gc-note { margin: 0; padding: 12px 14px; border-radius: 14px; background: var(--gc-soft); font-size: 14px; }
.gc-error { margin: 0; padding: 12px 14px; border-radius: 14px; border: 1px solid var(--gc-ink); font-size: 14px; }
.gc-head { display: grid; grid-template-columns: auto 1fr auto; gap: 14px; align-items: center; }
.gc-head__icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 14px; background: var(--gc-ink); color: var(--gc-paper); }
.gc svg { fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.gc-icon-btn { position: relative; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 12px; border: 1px solid var(--gc-line); background: var(--gc-paper); cursor: pointer; }
.gc-dot { position: absolute; top: -6px; right: -6px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: var(--gc-ink); color: var(--gc-paper); font-size: 11px; font-weight: 700; display: grid; place-items: center; }
.gc-bar { display: flex; align-items: center; gap: 12px; }
.gc-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.gc-action { display: grid; gap: 4px; justify-items: start; text-align: left; padding: 18px; border-radius: 20px; border: 1px solid var(--gc-line); background: var(--gc-paper); cursor: pointer; transition: transform .15s ease, box-shadow .15s ease; }
.gc-action:hover { transform: translateY(-1px); box-shadow: 0 6px 20px color-mix(in srgb, var(--gc-ink) 10%, transparent); }
.gc-action strong { font-size: 16px; margin-top: 8px; }
.gc-action small { color: var(--gc-mute); }
.gc-action--dark { background: var(--gc-ink); color: var(--gc-paper); border-color: var(--gc-ink); }
.gc-action--dark small { color: color-mix(in srgb, var(--gc-paper) 70%, transparent); }
.gc button.gc-action--dark, .gc button.gc-action--dark strong { color: var(--gc-paper) !important; }
.gc button.gc-action--dark small { color: color-mix(in srgb, var(--gc-paper) 70%, transparent) !important; }
.gc-stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
.gc-stat { display: grid; gap: 2px; padding: 14px; border-radius: 16px; background: var(--gc-soft); min-height: 56px; }
.gc-stat span { font-family: var(--font-numbers); font-variant-numeric: tabular-nums; font-size: 18px; font-weight: 600; }
.gc-stat small { color: var(--gc-mute); font-size: 12px; }
.gc-tabs { display: flex; gap: 4px; padding: 4px; border-radius: 14px; background: var(--gc-soft); }
.gc-tab { flex: 1; padding: 9px; border: 0; border-radius: 10px; background: transparent; cursor: pointer; color: var(--gc-mute); font-weight: 600; }
.gc-tab[aria-selected='true'] { background: var(--gc-paper); color: var(--gc-ink); box-shadow: 0 1px 3px color-mix(in srgb, var(--gc-ink) 12%, transparent); }
.gc-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.gc-chip { padding: 8px 14px; border-radius: 999px; border: 1px solid var(--gc-line); background: var(--gc-paper); cursor: pointer; }
.gc-chip:is([aria-pressed='true'], [aria-checked='true']) { background: var(--gc-ink); color: var(--gc-paper); border-color: var(--gc-ink); }
.gc-list { display: grid; gap: 8px; }
.gc-row { display: grid; grid-template-columns: auto 1fr auto; gap: 12px; align-items: center; width: 100%; padding: 12px 14px; border-radius: 16px; border: 1px solid var(--gc-line); background: var(--gc-paper); text-align: left; cursor: pointer; min-height: 64px; }
.gc-row:disabled { opacity: .5; cursor: default; }
.gc-row--new { border-color: var(--gc-ink); }
.gc-row__main { display: grid; gap: 2px; min-width: 0; }
.gc-row__main small { color: var(--gc-mute); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gc-row__end { display: grid; gap: 4px; justify-items: end; font-variant-numeric: tabular-nums; }
.gc-avatar { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 50%; background: var(--gc-soft); font-weight: 700; font-size: 13px; }
.gc-pill { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--gc-line); color: var(--gc-mute); }
.gc-pill--pending, .gc-pill--funding { border-color: var(--gc-ink); color: var(--gc-ink); }
.gc-pill--redeemed { background: var(--gc-ink); color: var(--gc-paper); border-color: var(--gc-ink); }
.gc-empty { display: grid; justify-items: center; gap: 8px; padding: 32px 16px; color: var(--gc-mute); text-align: center; border: 1px dashed var(--gc-line); border-radius: 18px; }
.gc-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 13px 18px; border-radius: 14px; cursor: pointer; text-decoration: none; font-weight: 600; min-height: 48px; }
.gc-btn--solid { background: var(--gc-ink); color: var(--gc-paper); border: 1px solid var(--gc-ink); }
/* The wallet page styles its own buttons' text colour; a solid GiftCard button keeps the paper colour so it is never white on white. */
.gc button.gc-btn--solid { color: var(--gc-paper) !important; }
.gc-btn--line { background: var(--gc-paper); border: 1px solid var(--gc-line); }
.gc-btn:disabled { opacity: .4; cursor: not-allowed; }
.gc-next { width: 100%; margin-top: 8px; }
.gc-panel, .gc-hero, .gc-done { display: grid; gap: 14px; padding: 20px; border-radius: 24px; border: 1px solid var(--gc-line); background: var(--gc-paper); }
.gc-hero, .gc-done { justify-items: center; text-align: center; padding: 28px 20px; }
.gc-wallets { display: grid; gap: 8px; width: 100%; max-width: 360px; }
.gc-input { width: 100%; box-sizing: border-box; padding: 13px 14px; border-radius: 14px; border: 1px solid var(--gc-line); background: var(--gc-paper); font-size: 16px; }
.gc-text { resize: vertical; min-height: 84px; }
.gc-at { display: flex; align-items: center; gap: 6px; font-size: 18px; }
.gc-label { font-size: 13px; color: var(--gc-mute); }
.gc-count { justify-self: end; color: var(--gc-mute); font-size: 12px; }
.gc-amount-row { display: flex; align-items: baseline; gap: 8px; font-family: var(--font-numbers); }
.gc-amount-row > span { font-size: 40px; color: var(--gc-mute); }
.gc-amount { flex: 1; min-width: 0; border: 0; background: transparent; font-size: 48px; font-weight: 600; font-variant-numeric: tabular-nums; outline: none; }
.gc-amount-row small { color: var(--gc-mute); font-weight: 600; }
.gc-steps { display: flex; gap: 6px; list-style: none; margin: 0; padding: 0; overflow-x: auto; }
.gc-steps li { flex: 1; min-width: 72px; padding-top: 8px; border-top: 3px solid var(--gc-line); font-size: 12px; color: var(--gc-mute); }
.gc-steps li.done { border-color: var(--gc-mute); }
.gc-steps li.now { border-color: var(--gc-ink); color: var(--gc-ink); font-weight: 600; }
.gc-nets { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; }
.gc-net { display: grid; gap: 2px; text-align: left; padding: 12px 14px; border-radius: 14px; border: 1px solid var(--gc-line); background: var(--gc-paper); cursor: pointer; }
.gc-net small { color: var(--gc-mute); font-size: 12px; }
.gc-net[aria-pressed='true'] { border-color: var(--gc-ink); box-shadow: inset 0 0 0 1px var(--gc-ink); }
.gc-net:disabled { opacity: .45; cursor: not-allowed; }
.gc-walletbox { display: grid; gap: 8px; padding: 12px 14px; border-radius: 14px; background: var(--gc-soft); }
.gc-walletbox p { margin: 0; }
.gc-topup { display: grid; gap: 8px; margin-top: 6px; }
.gc-topup .gc-h3 { margin: 4px 0 0; }
.gc-topup__list { display: grid; gap: 8px; }
.gc-topup__row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-radius: 12px; background: var(--gc-bg, #fff); }
.gc-topup__row > span { font-weight: 600; }
.gc-topup__card { display: grid; gap: 8px; justify-items: end; flex: 1 1 220px; }
.gc-topup__card .wdep__card { width: 100%; }
.gc-themes { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.gc-theme { display: grid; gap: 6px; justify-items: center; padding: 8px; border-radius: 14px; border: 1px solid var(--gc-line); background: var(--gc-paper); cursor: pointer; }
.gc-theme[aria-pressed='true'] { border-color: var(--gc-ink); box-shadow: inset 0 0 0 1px var(--gc-ink); }
.gc-swatch { display: grid; place-items: center; width: 100%; height: 40px; border-radius: 10px; color: #fff; }
.gc-preview { display: grid; justify-items: center; }
.gc-kvs { display: grid; width: 100%; border-top: 1px solid var(--gc-line); text-align: left; }
.gc-kv { display: flex; justify-content: space-between; gap: 16px; padding: 10px 0; border-bottom: 1px solid var(--gc-line); font-size: 14px; }
.gc-kv span { color: var(--gc-mute); }
.gc-kv strong { text-align: right; overflow-wrap: anywhere; }
.gc-tick { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; }
.gc-shop__item--locked { opacity: .45; cursor: not-allowed; filter: grayscale(.6); }
.gc-actions-row { display: flex; flex-wrap: wrap; gap: 8px; }
.gc-actions-row > * { flex: 1 1 160px; }
.gc-progress { list-style: none; padding: 0; margin: 0; display: grid; gap: 12px; }
.gc-progress li { display: flex; gap: 12px; align-items: center; color: var(--gc-mute); }
.gc-progress__dot { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; border: 2px solid var(--gc-line); }
.gc-progress__doing { color: var(--gc-ink); font-weight: 600; }
.gc-progress__doing .gc-progress__dot { border-color: var(--gc-ink); border-top-color: transparent; animation: gc-spin 0.8s linear infinite; }
.gc-progress__done { color: var(--gc-ink); }
.gc-progress__done .gc-progress__dot, .gc-progress__failed .gc-progress__dot { background: var(--gc-ink); color: var(--gc-paper); border-color: var(--gc-ink); }
.gc-history { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; border-left: 2px solid var(--gc-line); }
.gc-history li { display: grid; gap: 2px; padding-left: 14px; font-size: 14px; }
.gc-history small, .gc-history a { color: var(--gc-mute); font-size: 12px; }
/* The card itself. */
.gc-card { position: relative; display: grid; align-content: space-between; gap: 12px; width: 100%; max-width: 380px; aspect-ratio: 1.586; box-sizing: border-box; padding: 20px 22px; border-radius: 22px; color: #fafafa; background: #0b0b0b; overflow: hidden; text-align: left; box-shadow: 0 18px 40px -18px rgba(0,0,0,.55); animation: gc-rise .35s cubic-bezier(.2,.8,.2,1); }
.gc-card--sm { max-width: 300px; padding: 16px 18px; border-radius: 18px; }
.gc-card::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(120deg, rgba(255,255,255,.14), transparent 40%); }
.gc-card__top, .gc-card__foot { display: flex; justify-content: space-between; align-items: center; position: relative; z-index: 1; }
.gc-card__brand { font-size: 11px; letter-spacing: .18em; font-weight: 700; opacity: .85; }
.gc-card__amount { position: relative; z-index: 1; display: flex; align-items: baseline; gap: 8px; font-family: var(--font-numbers); }
.gc-card__amount span { font-size: 40px; font-weight: 600; letter-spacing: -0.02em; }
.gc-card--sm .gc-card__amount span { font-size: 28px; }
.gc-card__amount small { opacity: .7; font-weight: 600; }
.gc-card__msg { position: relative; z-index: 1; margin: 0; font-size: 14px; opacity: .9; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.gc-card__foot { font-size: 12px; opacity: .75; }
.gc-card--classic { background: #0b0b0b; }
.gc-card--celebration { background: radial-gradient(circle at 100% 0%, #2e2e2e 0 22%, transparent 23%), radial-gradient(circle at 0% 100%, #222 0 26%, transparent 27%), #111; }
.gc-card--birthday { background: repeating-linear-gradient(135deg, #161616 0 14px, #1f1f1f 14px 28px); }
.gc-card--thank-you { background: linear-gradient(160deg, #2a2a2a, #0b0b0b); }
.gc-card--congratulations { background: conic-gradient(from 200deg at 80% 0%, #4a4a4a, #0b0b0b 40%, #1a1a1a); }
.gc-card--love { background: radial-gradient(circle at 70% 30%, #3d3d3d, #0d0d0d 60%); }
.gc-card--festive { background: radial-gradient(#3a3a3a 1.2px, transparent 1.6px) 0 0/16px 16px, #121212; }
.gc-card--minimal { background: #f4f4f4; color: #0b0b0b; box-shadow: inset 0 0 0 1px #d4d4d4, 0 18px 40px -22px rgba(0,0,0,.35); }
.gc-card--minimal::after { display: none; }
/* The card shop's fixed-value cards: the only colour in GiftCard, one finish per tier. */
.gc-card--silver { background: linear-gradient(135deg, #f1f3f5 0%, #b9bec5 38%, #eef0f3 52%, #9aa0a8 100%); color: #15181c; }
.gc-card--jade { background: radial-gradient(circle at 85% 10%, rgba(255,255,255,.18), transparent 35%), linear-gradient(140deg, #0c4a30, #1f8a5b 55%, #08341f); }
.gc-card--sapphire { background: radial-gradient(circle at 85% 10%, rgba(160,200,255,.28), transparent 38%), linear-gradient(140deg, #0a1f5c, #2453c9 55%, #071640); }
.gc-card--ruby { background: radial-gradient(circle at 85% 10%, rgba(255,170,190,.25), transparent 38%), linear-gradient(140deg, #5e0b1c, #c41f43 55%, #430713); }
.gc-card--platinum { background: repeating-linear-gradient(115deg, rgba(255,255,255,.0) 0 18px, rgba(255,255,255,.35) 18px 19px), linear-gradient(135deg, #fbfbfc, #cfd3d9 40%, #ffffff 55%, #aeb4bd); color: #1a1d22; }
.gc-card--gold { background: radial-gradient(circle at 80% 0%, rgba(255,250,220,.55), transparent 40%), linear-gradient(135deg, #6b4a08 0%, #c9971f 30%, #f7da78 50%, #c08b17 68%, #5e4107 100%); color: #1d1503; }
.gc-card--diamond { background: conic-gradient(from 210deg at 75% 20%, rgba(255,255,255,.75), rgba(190,225,255,.2) 25%, rgba(255,255,255,.6) 40%, rgba(200,190,255,.25) 60%, rgba(255,255,255,.7) 80%, rgba(180,235,255,.3)), linear-gradient(135deg, #e6f7ff, #a9d6f5 35%, #ffffff 52%, #b8c3ff 70%, #e9f9ff); color: #0b1d33; box-shadow: 0 18px 40px -16px rgba(80,140,220,.55), inset 0 0 0 1px rgba(255,255,255,.7); }
.gc-card--diamond::before { content: ''; position: absolute; inset: 0; background: radial-gradient(circle at 22% 30%, #fff 0 1.5px, transparent 2.5px), radial-gradient(circle at 70% 70%, #fff 0 1.2px, transparent 2.2px), radial-gradient(circle at 88% 38%, #fff 0 1px, transparent 2px); opacity: .9; pointer-events: none; }
.gc-card--gold .gc-card__brand, .gc-card--diamond .gc-card__brand, .gc-card--platinum .gc-card__brand, .gc-card--silver .gc-card__brand { opacity: .9; }
/* The shop. */
.gc-card--custom { background: var(--gc-soft); color: var(--gc-ink); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--gc-ink) 22%, transparent); }
.gc-card--custom::after { display: none; }
.gc-card--custom .gc-card__amount span { letter-spacing: .02em; opacity: .85; }
.gc-shop { display: grid; gap: 12px; margin-top: 8px; }
.gc-shop__head { display: grid; gap: 2px; }
.gc-shop__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
.gc-shop__item { display: grid; gap: 10px; padding: 10px; border: 1px solid var(--gc-line); border-radius: 22px; background: var(--gc-paper); color: var(--gc-ink); text-align: left; cursor: pointer; transition: transform .15s ease, box-shadow .15s ease; }
.gc-shop__item:hover { transform: translateY(-2px); box-shadow: 0 12px 28px -18px rgba(0,0,0,.45); }
.gc-shop__item:focus-visible { outline: 2px solid var(--gc-ink); outline-offset: 2px; }
.gc-shop__item .gc-card { max-width: none; animation: none; }
.gc-shop__meta { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 0 4px 2px; }
.gc-shop__meta strong { display: block; font-size: 15px; }
.gc-shop__meta small { display: block; color: var(--gc-mute); font-size: 12.5px; }
.gc-shop__price { font-family: var(--font-numbers); font-weight: 700; font-size: 15px; white-space: nowrap; }
@media (max-width: 640px) { .gc-shop__grid { grid-auto-flow: column; grid-auto-columns: 82%; grid-template-columns: none; overflow-x: auto; scroll-snap-type: x mandatory; padding-bottom: 6px; } .gc-shop__item { scroll-snap-align: start; } }
.gc-skel { background: linear-gradient(90deg, var(--gc-soft), color-mix(in srgb, var(--gc-ink) 9%, var(--gc-paper)), var(--gc-soft)) 0 0/200% 100%; animation: gc-shimmer 1.2s linear infinite; border-color: transparent; min-height: 64px; }
.gc-stats.gc-skel { background: none; animation: none; }
.gc-stats.gc-skel .gc-stat { background: linear-gradient(90deg, var(--gc-soft), color-mix(in srgb, var(--gc-ink) 9%, var(--gc-paper)), var(--gc-soft)) 0 0/200% 100%; animation: gc-shimmer 1.2s linear infinite; }
@keyframes gc-spin { to { transform: rotate(360deg); } }
@keyframes gc-rise { from { opacity: 0; transform: translateY(6px) scale(.98); } }
@keyframes gc-shimmer { to { background-position: -200% 0; } }
@media (max-width: 640px) { .gc-stats { grid-template-columns: repeat(2, 1fr); } .gc-stats > :last-child { grid-column: span 2; } .gc-themes { grid-template-columns: repeat(2, 1fr); } .gc-card__amount span { font-size: 34px; } .gc-actions { gap: 10px; } .gc-action { padding: 14px; border-radius: 18px; } .gc-action strong { font-size: 15px; margin-top: 6px; } .gc-action small { font-size: 12px; line-height: 1.35; } }
/* Computers: the dashboard and the welcome page use the full width (Apple-store style: one strong band, then a generous grid);
   the step-by-step screens keep a comfortable reading width. Phones are unchanged. */
@media (min-width: 1024px) {
  .gc { max-width: 1280px; gap: 22px; padding: 4px 8px 32px; }
  .gc:is([data-screen='send'], [data-screen='progress'], [data-screen='sent'], [data-screen='gift'], [data-screen='notices'], [data-screen='username']) { max-width: 760px; }
  .gc-h1 { font-size: 40px; }
  .gc-hero { grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); align-items: center; justify-items: stretch; text-align: left; gap: 48px; padding: 56px 64px; border-radius: 32px; background: radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, var(--gc-ink) 6%, var(--gc-paper)), var(--gc-paper) 60%); }
  .gc-hero__text { order: -1; justify-items: start; gap: 16px; }
  .gc-kicker { display: block; }
  .gc-hero__text .gc-lead { font-size: 18px; }
  .gc-hero__art { position: relative; min-height: 300px; place-items: center; }
  .gc-hero__front, .gc-hero__back { position: absolute; width: min(400px, 100%); display: grid; justify-items: center; }
  .gc-hero__back { display: grid; }
  .gc-hero__back--2 { transform: translate(64px, -46px) rotate(9deg) scale(.9); opacity: .9; }
  .gc-hero__back--1 { transform: translate(30px, -20px) rotate(4deg) scale(.95); }
  .gc-hero__front { transform: rotate(-3deg); }
  .gc-hero .gc-wallets { max-width: 380px; }
  .gc-head .gc-h1 { font-size: 32px; }
  .gc-top { grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); align-items: stretch; gap: 20px; }
  .gc-top .gc-actions { grid-template-columns: 1fr; gap: 12px; }
  .gc-top .gc-action { padding: 22px 24px; border-radius: 24px; min-height: 120px; align-content: start; }
  .gc-top .gc-action strong { font-size: 20px; }
  .gc-top__stats { padding: 20px; border-radius: 24px; border: 1px solid var(--gc-line); background: var(--gc-paper); }
  .gc-top .gc-stats { grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .gc-top .gc-stat { padding: 18px; min-height: 84px; align-content: center; }
  .gc-top .gc-stat span { font-size: 26px; }
  .gc-shop__grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; }
  .gc-tabs { max-width: 520px; }
  .gc-list { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .gc[data-screen='notices'] .gc-list { grid-template-columns: 1fr; }
  .gc-list > .gc-empty { grid-column: 1 / -1; }
}
@media (min-width: 1320px) { .gc-shop__grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (prefers-reduced-motion: reduce) { .gc *, .gc { animation: none !important; transition: none !important; } }
/* The home page entry (src/giftcard/home.ts). */
.gc-home { display: grid; grid-template-columns: 1fr auto; gap: 16px; align-items: center; width: 100%; padding: 12px 16px; border-radius: 18px; border: 0; background: #0b0b0b; color: #fafafa; text-align: left; cursor: pointer; position: relative; overflow: hidden; }
.gc-home::after { content: ''; position: absolute; inset: 0; background: linear-gradient(120deg, rgba(255,255,255,.12), transparent 45%); pointer-events: none; }
.gc-home__kicker { font-size: 11px; letter-spacing: .18em; font-weight: 700; color: #60a5fa; }
.gc-home strong { display: block; font-size: 16px; line-height: 1.25; margin: 2px 0 1px; }
.gc-home small { display: block; font-size: 12.5px; line-height: 1.3; opacity: .75; }
.gc-home__cta { display: inline-block; margin-top: 8px; padding: 5px 11px; border-radius: 999px; background: #fafafa; color: #0b0b0b; font-weight: 600; font-size: 12.5px; }
.gc-home { background: radial-gradient(120% 140% at 100% 0%, #222, #111 60%); border: 1px solid rgba(255,255,255,.08); }
.gc-home__art { position: relative; width: 150px; height: 104px; }
.gc-home__mini { position: absolute; right: 0; top: 10px; width: 132px; aspect-ratio: 1.586; border-radius: 10px; padding: 9px 10px; display: grid; align-content: space-between; box-shadow: 0 10px 24px rgba(0,0,0,.45), inset 0 0 0 1px rgba(255,255,255,.12); }
.gc-home__mini--diamond { background: linear-gradient(135deg, #f1f5ff, #c9d4f2 55%, #e9e4ff); color: #2a3550; transform: translate(10px, -12px) rotate(10deg) scale(.9); }
.gc-home__mini--gold { background: linear-gradient(135deg, #f7d77c, #b98a2a 55%, #6b4a12); color: #3a2a08; transform: translate(4px, -6px) rotate(5deg) scale(.95); }
.gc-home__mini--front { background: radial-gradient(90% 120% at 100% 0%, #3a3a3a, #141414 55%); color: #fafafa; transform: rotate(-4deg); }
.gc-home__mini-brand { font-size: 6.5px; font-weight: 700; letter-spacing: .16em; white-space: nowrap; overflow: hidden; }
.gc-home__mini-amount { font-size: 20px; font-weight: 700; letter-spacing: -.02em; }
.gc-home__mini-amount small { display: inline; margin-left: 4px; font-size: 7px; font-weight: 600; opacity: .8; }
.gc-home__badge { position: absolute; top: 12px; right: 12px; z-index: 1; padding: 2px 8px; border-radius: 999px; background: #fafafa; color: #0b0b0b; font-size: 12px; font-weight: 700; }

/* Invites: a gift for someone not on Aretia yet. */
.gc-invite-cta{display:flex;align-items:center;gap:12px;width:100%;margin-top:14px;padding:14px 16px;text-align:left;color:inherit;font:inherit;background:rgba(59,130,246,.08);border:1px dashed rgba(59,130,246,.55);border-radius:14px;cursor:pointer}
.gc-invite-cta:hover{background:rgba(59,130,246,.14)}
.gc-invite-cta svg{flex:none;color:#3b82f6}
.gc-invite-hero{display:grid;grid-template-columns:minmax(0,340px) minmax(0,1fr);gap:28px;align-items:center;margin-bottom:22px;padding:28px;border-radius:24px;background:linear-gradient(135deg,rgba(59,130,246,.18),rgba(59,130,246,.04));border:1px solid rgba(59,130,246,.3)}
.gc-invite-hero__text{display:grid;gap:10px}
.gc-invite-hero__skel{height:180px;grid-column:1/-1;border-radius:16px}
.gc-kicker{font-size:12px;font-weight:700;letter-spacing:.14em;color:#60a5fa}
@media (max-width:720px){.gc-invite-hero{grid-template-columns:1fr;padding:20px}}
.gc-invite-share{display:grid;gap:10px;width:100%;max-width:520px}
.gc-invite-link{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}
.gc-invite-acts{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}
.gc-invite-acts .gc-btn{width:auto;flex:1 1 auto;text-decoration:none;text-align:center}
.gc-invites{margin-top:28px}
.gc-invites__head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.gc-invites__head .gc-btn{width:auto}
.gc-invite-row{display:flex;align-items:center;gap:12px;cursor:default}
.gc-invite-row .gc-btn{width:auto;flex:none;padding-inline:14px}
.gc-invite-row.is-joined{border-color:rgba(34,197,94,.5);background:rgba(34,197,94,.06)}
`;

export function installGiftStyles(): void {
  if (document.getElementById('aretia-giftcard-css')) return;
  const style = document.createElement('style');
  style.id = 'aretia-giftcard-css';
  style.textContent = CSS;
  document.head.append(style);
}
