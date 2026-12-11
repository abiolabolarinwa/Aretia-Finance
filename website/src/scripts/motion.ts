import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import Lenis from 'lenis';

gsap.registerPlugin(ScrollTrigger, SplitText);

export { gsap, ScrollTrigger, SplitText };

export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const finePointer = (): boolean => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
export const isDesktop = (): boolean => window.matchMedia('(min-width: 1024px)').matches;

let lenis: Lenis | null = null;
export const getLenis = (): Lenis | null => lenis;

/** Inertial smooth scrolling on fine-pointer devices only; touch keeps native scrolling. */
function initSmoothScroll(): void {
  if (reducedMotion() || !finePointer()) return;
  // The wallet is an app, not a scrolling story: its lists grow and redraw with live data and it has its own scroll areas, and smooth
  // scrolling there pulled the page back down after the person scrolled up. It keeps the browser's own scrolling.
  // (The wallet also answers at its clean addresses, /discover, /perps and so on: the wallet page itself is what counts.)
  if (location.pathname.startsWith('/wallet') || document.querySelector('[data-wapp]')) return;
  lenis = new Lenis({ duration: 1.1, easing: (t) => 1 - Math.pow(1 - t, 4), smoothWheel: true,
    // A panel that scrolls on its own (perps positions, lists, menus) takes the wheel itself: without this only dragging its bar moved it.
    prevent: (node) => {
      if (node === document.documentElement || node === document.body) return false;
      const oy = getComputedStyle(node).overflowY;
      return (oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight + 1;
    },
  });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => lenis?.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
  document.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link || link.getAttribute('href') === '#') return;
    const target = document.querySelector(link.getAttribute('href')!);
    if (!target) return;
    event.preventDefault();
    lenis?.scrollTo(target as HTMLElement, { offset: -80 });
  });
}

/** [data-reveal]: fade/translate in once, batched so siblings stagger together. */
function initReveals(): void {
  ScrollTrigger.batch('[data-reveal]', {
    start: 'top 88%',
    once: true,
    onEnter: (batch) =>
      gsap.to(batch, { opacity: 1, y: 0, scale: 1, duration: 0.7, ease: 'expo.out', stagger: 0.05, overwrite: true }),
  });
}

/** [data-split]: masked line-by-line heading reveal. `data-split="load"` plays immediately (hero). */
function initSplitHeadings(): void {
  document.querySelectorAll<HTMLElement>('[data-split]').forEach((el) => {
    const onLoad = el.dataset.split === 'load';
    const delay = Number(el.dataset.splitDelay ?? 0);
    SplitText.create(el, {
      type: 'lines',
      mask: 'lines',
      linesClass: 'split-line',
      autoSplit: true,
      onSplit(self) {
        return gsap.from(self.lines, {
          yPercent: 110,
          duration: 0.8,
          ease: 'expo.out',
          stagger: 0.04,
          delay,
          scrollTrigger: onLoad ? undefined : { trigger: el, start: 'top 85%', once: true },
        });
      },
    });
  });
}

/** [data-parallax="0.15"]: drift against scroll by that fraction of the element's height. */
function initParallax(): void {
  document.querySelectorAll<HTMLElement>('[data-parallax]').forEach((el) => {
    const speed = Number(el.dataset.parallax ?? 0.15);
    gsap.fromTo(
      el,
      { yPercent: speed * 50 },
      { yPercent: -speed * 50, ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: true } },
    );
  });
}

/** [data-count="1000000000"]: count up once visible. Only for real, documented figures. */
function initCounters(): void {
  document.querySelectorAll<HTMLElement>('[data-count]').forEach((el) => {
    const target = Number(el.dataset.count);
    const decimals = Number(el.dataset.decimals ?? 0);
    const suffix = el.dataset.suffix ?? '';
    const format = (v: number) =>
      v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix;
    el.textContent = format(0);
    const state = { value: 0 };
    gsap.to(state, {
      value: target,
      duration: 2.2,
      ease: 'expo.out',
      onUpdate: () => (el.textContent = format(state.value)),
      scrollTrigger: { trigger: el, start: 'top 90%', once: true },
    });
  });
}

/** [data-magnetic]: subtle pull toward the pointer (max ~6px). */
function initMagnetic(): void {
  if (!finePointer()) return;
  document.querySelectorAll<HTMLElement>('[data-magnetic]').forEach((el) => {
    const strength = Number(el.dataset.magnetic || 0.25);
    const xTo = gsap.quickTo(el, 'x', { duration: 0.6, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.6, ease: 'power3.out' });
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      xTo(Math.max(-6, Math.min(6, (e.clientX - r.left - r.width / 2) * strength)));
      yTo(Math.max(-6, Math.min(6, (e.clientY - r.top - r.height / 2) * strength)));
    });
    el.addEventListener('pointerleave', () => {
      xTo(0);
      yTo(0);
    });
  });
}

/** [data-tilt]: gentle 3D tilt toward the pointer (wallet mockups, cards). */
function initTilt(): void {
  if (!finePointer()) return;
  document.querySelectorAll<HTMLElement>('[data-tilt]').forEach((el) => {
    const max = Number(el.dataset.tilt || 6);
    const rx = gsap.quickTo(el, 'rotationX', { duration: 0.8, ease: 'power3.out' });
    const ry = gsap.quickTo(el, 'rotationY', { duration: 0.8, ease: 'power3.out' });
    gsap.set(el, { transformPerspective: 1200 });
    const zone = el.closest<HTMLElement>('[data-tilt-zone]') ?? el;
    zone.addEventListener('pointermove', (e) => {
      const r = zone.getBoundingClientRect();
      ry(((e.clientX - r.left) / r.width - 0.5) * max * 2);
      rx(-((e.clientY - r.top) / r.height - 0.5) * max * 2);
    });
    zone.addEventListener('pointerleave', () => {
      rx(0);
      ry(0);
    });
  });
}

/** [data-stack] / [data-stack-item]: sticky "deck" cards (position:sticky already
    stacks and covers them; this adds the scale-down-and-settle motion as the
    next card slides over, like a physical deck being worked through). */
function initStackDeck(): void {
  // Below the desktop breakpoint, fold cards switch to auto height (one
  // column, variable content length), so a settling card underneath shows a
  // ragged wall of faded text rather than a clean depth cue. Desktop only.
  if (!isDesktop()) return;
  // --nav-height is a calc() expression (nav bar + the fee-notice banner,
  // which can toggle on/off), so the CSS custom property's raw string isn't
  // parseFloat-able. Measure the real rendered nav instead.
  const navEl = document.querySelector<HTMLElement>('[data-nav]');
  document.querySelectorAll<HTMLElement>('[data-stack]').forEach((stack) => {
    const items = [...stack.querySelectorAll<HTMLElement>('[data-stack-item]')];
    items.forEach((item, i) => {
      const next = items[i + 1];
      const card = item.querySelector<HTMLElement>('.fold__card');
      if (!next || !card) return;
      // `next` is itself position:sticky, so its live rect.top freezes once
      // pinned -- using it directly as a scrub trigger's start/end position
      // (GSAP's usual "top bottom" / "top Npx" strings) gives a correct
      // reading only at the instant of the first refresh, then goes stale
      // and never completes on any later refresh. Compute absolute scroll
      // positions instead from `stack` (plain position:relative, never
      // sticky itself) plus `next.offsetTop` (static layout geometry,
      // unaffected by scroll or sticky state) -- stable at every refresh.
      gsap.to(card, {
        scale: 0.95,
        opacity: 0.82,
        ease: 'none',
        scrollTrigger: {
          start: () => stack.getBoundingClientRect().top + window.scrollY + next.offsetTop - window.innerHeight,
          end: () => stack.getBoundingClientRect().top + window.scrollY + next.offsetTop - (navEl?.getBoundingClientRect().height ?? 0),
          scrub: true,
          invalidateOnRefresh: true,
        },
      });
    });
  });
}

let started = false;
export function initMotion(): void {
  if (started) return;
  started = true;
  (window as unknown as { __aretiaMotion?: boolean }).__aretiaMotion = true;
  if (reducedMotion()) {
    document.documentElement.classList.remove('motion-ok');
    return;
  }
  initSmoothScroll();
  initReveals();
  initSplitHeadings();
  initParallax();
  initCounters();
  initMagnetic();
  initTilt();
  initStackDeck();
  window.addEventListener('load', () => ScrollTrigger.refresh());
}
