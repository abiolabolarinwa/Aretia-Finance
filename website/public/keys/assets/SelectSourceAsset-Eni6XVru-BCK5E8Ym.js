import{j as e,aO as f,r as i,b as o}from"./index-QN0DldmJ.js";import{e as C}from"./sanitize-amount-input-DE8xlD-I-BIlzqZA5.js";import{a as z}from"./ScreenLayout-BQM5J6cb-BCH7Kzno.js";import{C as $}from"./chevron-down-HtBMomN_.js";const J=({currency:t="usd",value:a,onChange:n,inputMode:l="decimal",autoFocus:u})=>{var x;let[p,b]=i.useState("0"),[h,w]=i.useState(null),m=i.useRef(null),g=i.useRef(null),s=a??p,v=((x=f[t])==null?void 0:x.symbol)??"$",c=s.length>9?"small":s.length>6?"compact":"default";i.useLayoutEffect((()=>{var d;let r=(d=g.current)==null?void 0:d.offsetWidth;w(r?Math.ceil(r)+2:null)}),[c,s]);let j=i.useCallback((r=>{let d=C(r.target.value)||"0";n?n(d):b(d)}),[n]),k=i.useCallback((r=>{!(["Delete","Backspace","Tab","Escape","Enter",".","ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(r.key)||(r.ctrlKey||r.metaKey)&&["a","c","v","x"].includes(r.key.toLowerCase()))&&(r.key>="0"&&r.key<="9"||r.preventDefault())}),[]);return e.jsxs(A,{$size:c,onClick:()=>{var r;return(r=m.current)==null?void 0:r.focus()},children:[e.jsx(y,{$size:c,children:v}),e.jsx(S,{ref:m,type:"text",inputMode:l,value:s,onChange:j,onKeyDown:k,autoFocus:u,placeholder:"0","aria-label":"Amount",style:h?{width:`${h}px`}:void 0}),e.jsx(E,{ref:g,"aria-hidden":"true",children:s}),e.jsx(y,{$size:c,style:{opacity:0},children:v})]})},N=({selectedAsset:t,onEditSourceAsset:a})=>{let{icon:n}=f[t];return e.jsxs(L,{onClick:a,children:[e.jsx(D,{children:n}),e.jsx(R,{children:t.toLocaleUpperCase()}),e.jsx(B,{children:e.jsx($,{})})]})};let A=o.span`
  position: relative;
  background-color: var(--privy-color-background);
  width: 100%;
  box-sizing: border-box;
  text-align: center;
  font-kerning: none;
  font-feature-settings: 'calt' off;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  cursor: pointer;

  && {
    color: var(--privy-color-foreground);
    font-size: ${({$size:t})=>t==="small"?"2.25rem":t==="compact"?"3rem":"3.75rem"};
    font-style: normal;
    font-weight: 600;
    line-height: 5.375rem;
  }
`,S=o.input`
  appearance: none;
  align-self: flex-start;
  min-width: 1ch;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: inherit;
  letter-spacing: inherit;
  text-align: left;
  caret-color: currentcolor;

  &:focus {
    outline: none !important;
    border: none !important;
    box-shadow: none !important;
  }
`,E=o.span`
  position: absolute;
  visibility: hidden;
  white-space: pre;
  pointer-events: none;
`,y=o.span`
  color: var(--privy-color-foreground);
  font-kerning: none;
  font-feature-settings: 'calt' off;
  font-size: ${({$size:t})=>t==="small"?"0.75rem":t==="compact"?"0.875rem":"1rem"};
  font-style: normal;
  font-weight: 600;
  line-height: 1.5rem;
  margin-top: 0.75rem;
`,L=o.button`
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: auto;
  gap: 0.5rem;
  border: 1px solid var(--privy-color-border-default);
  border-radius: var(--privy-border-radius-full);

  && {
    margin: auto;
    padding: 0.5rem 1rem;
  }
`,D=o.div`
  svg {
    width: 1rem;
    height: 1rem;
    border-radius: var(--privy-border-radius-full);
    overflow: hidden;
    border: solid 0.1px var(--privy-color-border-default);
  }
`,R=o.span`
  color: var(--privy-color-foreground);
  font-kerning: none;
  font-feature-settings: 'calt' off;
  font-size: 0.875rem;
  font-style: normal;
  font-weight: 500;
  line-height: 1.375rem;
`,B=o.div`
  color: var(--privy-color-foreground);

  svg {
    width: 1.25rem;
    height: 1.25rem;
  }
`;const P=({opts:t,isLoading:a,onSelectSource:n})=>e.jsx(z,{showClose:!1,showBack:!0,onBack:()=>n(t.source.selectedAsset),title:"Select currency",children:e.jsx(K,{children:t.source.assets.map((l=>{let{icon:u,name:p}=f[l];return e.jsx(M,{onClick:()=>n(l),disabled:a,children:e.jsxs(U,{children:[e.jsx(F,{children:u}),e.jsxs(H,{children:[e.jsx(O,{children:p}),e.jsx(T,{children:l.toLocaleUpperCase()})]})]})},l)}))})});let K=o.div`
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  width: 100%;
  max-height: 20.875rem;
  overflow-y: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
`,M=o.button`
  border-color: var(--privy-color-border-default);
  border-width: 1px;
  border-radius: var(--privy-border-radius-mdlg);
  border-style: solid;
  display: flex;

  && {
    padding: 0.75rem 1rem;
  }
`,U=o.div`
  display: flex;
  align-items: center;
  gap: 1rem;
  width: 100%;
`,F=o.div`
  svg {
    width: 2.25rem;
    height: 2.25rem;
    border-radius: var(--privy-border-radius-full);
    overflow: hidden;
    border: solid 0.1px var(--privy-color-border-default);
  }
`,H=o.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.125rem;
`,O=o.span`
  color: var(--privy-color-foreground);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.25rem;
`,T=o.span`
  color: var(--privy-color-foreground-3);
  font-size: 0.75rem;
  font-weight: 400;
  line-height: 1.125rem;
`;export{N as m,J as p,P as x};
