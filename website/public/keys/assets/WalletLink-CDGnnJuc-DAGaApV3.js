import{k as j,j as n,M as g,b as s}from"./index-QN0DldmJ.js";import{l as k,i as a,o as d,m as h}from"./ethers-P9w5yygA-4P--sOxy.js";import{r as $}from"./getFormattedUsdFromLamports-De3U9GlO-C446pzMl.js";import{t as y}from"./transaction-BNTP-bFm-CrebgH-D.js";const O=({weiQuantities:e,tokenPrice:t,tokenSymbol:l})=>{let i=a(e),r=t?d(i,t):void 0,o=h(i,l);return n.jsx(c,{children:r||o})},P=({weiQuantities:e,tokenPrice:t,tokenSymbol:l})=>{let i=a(e),r=t?d(i,t):void 0,o=h(i,l);return n.jsx(c,{children:r?n.jsxs(n.Fragment,{children:[n.jsx(S,{children:"USD"}),r==="<$0.01"?n.jsxs(x,{children:[n.jsx(p,{children:"<"}),"$0.01"]}):r]}):o})},D=({quantities:e,tokenPrice:t,tokenSymbol:l="SOL",tokenDecimals:i=9})=>{let r=e.reduce(((u,f)=>u+f),0n),o=t&&l==="SOL"&&i===9?$(r,t):void 0,m=l==="SOL"&&i===9?y(r):`${j(r,i)} ${l}`;return n.jsx(c,{children:o?n.jsx(n.Fragment,{children:o==="<$0.01"?n.jsxs(x,{children:[n.jsx(p,{children:"<"}),"$0.01"]}):o}):m})};let c=s.span`
  font-size: 14px;
  line-height: 140%;
  display: flex;
  gap: 4px;
  align-items: center;
`,S=s.span`
  font-size: 12px;
  line-height: 12px;
  color: var(--privy-color-foreground-3);
`,p=s.span`
  font-size: 10px;
`,x=s.span`
  display: flex;
  align-items: center;
`;function b(e,t){return`https://explorer.solana.com/account/${e}?chain=${t}`}const F=e=>n.jsx(v,{href:e.chainType==="ethereum"?k(e.chainId,e.walletAddress):b(e.walletAddress,e.chainId),target:"_blank",children:g(e.walletAddress)});let v=s.a`
  &:hover {
    text-decoration: underline;
  }
`;export{F as S,D as f,P as h,O as p};
