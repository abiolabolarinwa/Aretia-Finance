import{r as c,j as e,b as r}from"./index-QN0DldmJ.js";import{b as p}from"./ModalHeader-B2GufAOu-BoG9ibNW.js";import{e as f}from"./ErrorMessage-D8VaAP5m-qLiWze4h.js";import{r as x}from"./LabelXs-oqZNqbm_-D5E2daWt.js";import{p as h}from"./Address-CMil2hOW-DYkYooQf.js";import{d as j}from"./shared-FM0rljBt-CTx3JfYB.js";import{C as g}from"./check-CWXR3cgz.js";import{C as u}from"./copy-DCWGGDXp.js";let v=r(j)`
  && {
    padding: 0.75rem;
    height: 56px;
  }
`,y=r.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
`,C=r.div`
  display: flex;
  flex-direction: column;
  gap: 0;
`,b=r.div`
  font-size: 12px;
  line-height: 1rem;
  color: var(--privy-color-foreground-3);
`,w=r(x)`
  text-align: left;
  margin-bottom: 0.5rem;
`,z=r(f)`
  margin-top: 0.25rem;
`,E=r(p)`
  && {
    gap: 0.375rem;
    font-size: 14px;
  }
`;const R=({errMsg:t,balance:s,address:n,className:m,title:a,showCopyButton:d=!1})=>{let[o,l]=c.useState(!1);return c.useEffect((()=>{if(o){let i=setTimeout((()=>l(!1)),3e3);return()=>clearTimeout(i)}}),[o]),e.jsxs("div",{children:[a&&e.jsx(w,{children:a}),e.jsx(v,{className:m,$state:t?"error":void 0,children:e.jsxs(y,{children:[e.jsxs(C,{children:[e.jsx(h,{address:n,showCopyIcon:!1}),s!==void 0&&e.jsx(b,{children:s})]}),d&&e.jsx(E,{onClick:function(i){i.stopPropagation(),navigator.clipboard.writeText(n).then((()=>l(!0))).catch(console.error)},size:"sm",children:e.jsxs(e.Fragment,o?{children:["Copied",e.jsx(g,{size:14})]}:{children:["Copy",e.jsx(u,{size:14})]})})]})}),t&&e.jsx(z,{children:t})]})};export{R as j};
