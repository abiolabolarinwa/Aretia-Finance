/**
 * The project's own links on a token page, as small round icons (owner 2026-12-18): which kind a link is, from its name and address,
 * and a simple inline picture for it. Anything not recognised gets a plain link icon.
 */

export type LinkKind = 'website' | 'docs' | 'x' | 'telegram' | 'discord' | 'github' | 'youtube' | 'instagram' | 'tiktok' | 'linkedin' | 'medium' | 'reddit' | 'facebook' | 'blog' | 'link';

const HOSTS: [RegExp, LinkKind][] = [
  [/(^|\.)(x|twitter)\.com$/, 'x'],
  [/(^|\.)(t\.me|telegram\.(me|org))$/, 'telegram'],
  [/(^|\.)discord\.(gg|com)$/, 'discord'],
  [/(^|\.)github\.com$/, 'github'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)linkedin\.com$/, 'linkedin'],
  [/(^|\.)medium\.com$/, 'medium'],
  [/(^|\.)reddit\.com$/, 'reddit'],
  [/(^|\.)facebook\.com$/, 'facebook'],
];

const NAMES: [RegExp, LinkKind][] = [
  [/^(x|twitter)$/i, 'x'],
  [/telegram/i, 'telegram'],
  [/discord/i, 'discord'],
  [/github/i, 'github'],
  [/youtube/i, 'youtube'],
  [/instagram/i, 'instagram'],
  [/tiktok/i, 'tiktok'],
  [/linkedin/i, 'linkedin'],
  [/medium/i, 'medium'],
  [/reddit/i, 'reddit'],
  [/facebook/i, 'facebook'],
  [/\b(docs?|documentation|whitepaper|gitbook)\b/i, 'docs'],
  [/\bblog\b/i, 'blog'],
  [/^website$/i, 'website'],
];

/** Which kind of link this is: the address decides first (a link named "Website" that goes to x.com is X), then the name. */
export function linkKind(label: string, url: string): LinkKind {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    // not a usable address: the name decides
  }
  for (const [re, kind] of HOSTS) if (host && re.test(host)) return kind;
  for (const [re, kind] of NAMES) if (re.test(label.trim())) return kind;
  return 'link';
}

const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const F = 'fill="currentColor"';

const SVG: Record<LinkKind, string> = {
  website: `<circle cx="12" cy="12" r="9" ${S}/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" ${S}/>`,
  docs: `<path d="M6 3h8l4 4v14H6z" ${S}/><path d="M14 3v4h4M9 12h6M9 16h6" ${S}/>`,
  blog: `<path d="M4 20h4L19 9l-4-4L4 16z" ${S}/><path d="M13 7l4 4" ${S}/>`,
  x: `<path d="M4 4h4.5l11.5 16h-4.5zM20 4l-6.6 7.4M4 20l6.6-7.4" ${S}/>`,
  telegram: `<path d="M21 4L3 11l6 2 2 6 3-4 5 4z" ${S}/><path d="M9 13l12-9" ${S}/>`,
  discord: `<path d="M7 7c3-1.3 7-1.3 10 0l2 9c-1.6 1.4-3.3 2.2-5 2.6l-1-2c-.7.1-1.3.1-2 0l-1 2c-1.7-.4-3.4-1.2-5-2.6z" ${S}/><circle cx="9.5" cy="12.5" r="1.2" ${F}/><circle cx="14.5" cy="12.5" r="1.2" ${F}/>`,
  github: `<path d="M9 19c-4 1.3-4-2-6-2.5M15 21v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12 12 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" ${S}/>`,
  youtube: `<rect x="2.5" y="5.5" width="19" height="13" rx="4" ${S}/><path d="M10 9l5 3-5 3z" ${F}/>`,
  instagram: `<rect x="3" y="3" width="18" height="18" rx="5" ${S}/><circle cx="12" cy="12" r="4" ${S}/><circle cx="17.5" cy="6.5" r="1" ${F}/>`,
  tiktok: `<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5M14 3c.5 2.8 2.3 4.5 5 4.8" ${S}/>`,
  linkedin: `<rect x="3" y="3" width="18" height="18" rx="3" ${S}/><path d="M8 10v7M8 7v.01M12 17v-7M12 13a3 3 0 0 1 6 0v4" ${S}/>`,
  medium: `<circle cx="7.5" cy="12" r="4.5" ${F}/><ellipse cx="16" cy="12" rx="2.2" ry="4.3" ${F}/><ellipse cx="20.5" cy="12" rx="0.9" ry="3.8" ${F}/>`,
  reddit: `<ellipse cx="12" cy="14.5" rx="8" ry="5.5" ${S}/><circle cx="18.5" cy="5.5" r="1.5" ${S}/><path d="M12 9l1.5-5 5 1.5" ${S}/><circle cx="9" cy="14" r="1" ${F}/><circle cx="15" cy="14" r="1" ${F}/>`,
  facebook: `<path d="M14 21v-8h3l.5-3.5H14V7.5c0-1 .4-1.7 1.8-1.7H18V2.7A24 24 0 0 0 15.3 2.5C12.6 2.5 10.8 4 10.8 7v2.5H8V13h2.8v8" ${S}/>`,
  link: `<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" ${S}/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" ${S}/>`,
};

/** The inline picture for a kind of link (an `<svg>`, 24-unit box, drawn in the text colour). */
export function linkIconSvg(kind: LinkKind): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${SVG[kind]}</svg>`;
}
