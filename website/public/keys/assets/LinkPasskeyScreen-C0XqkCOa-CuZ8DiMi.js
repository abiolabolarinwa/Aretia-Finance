import{b as n,O as I,bI as P,l as N,L as A,r as m,j as e,t as b,i as v,az as L,bJ as S}from"./index-QN0DldmJ.js";import{a as z,c as g}from"./TodoList-DnyULl18-Cylt9gMm.js";import{a as j}from"./ScreenLayout-BQM5J6cb-BCH7Kzno.js";import{C as M}from"./circle-check-big-zLWI95M-.js";import{F as C}from"./fingerprint-pattern-Cy9JAHS7.js";import{c as U}from"./createLucideIcon-6NwTXbxZ.js";import"./x-BpxnCNCK.js";import"./check-CWXR3cgz.js";import"./ModalHeader-B2GufAOu-BoG9ibNW.js";import"./Screen-BtnmuRv2-D-Itv5n9.js";import"./index-CWARkn2w-DBvGGDQz.js";/**
 * @license lucide-react v0.554.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const B=[["path",{d:"M10 11v6",key:"nco0om"}],["path",{d:"M14 11v6",key:"outv1u"}],["path",{d:"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6",key:"miytrc"}],["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",key:"e791ji"}]],W=U("trash-2",B),$=({passkeys:i,name:c,isLoading:u,errorReason:y,success:o,expanded:a,onLinkPasskey:f,onUnlinkPasskey:t,onExpand:r,onBack:s,onClose:l})=>o?e.jsx(j,{title:"Passkeys updated",icon:M,iconVariant:"success",primaryCta:{label:"Done",onClick:l},onClose:l,watermark:!0}):a?e.jsx(j,{icon:C,title:"Your passkeys",onBack:s,onClose:l,watermark:!0,children:e.jsx(E,{passkeys:i,expanded:a,onUnlink:t,onExpand:r})}):e.jsxs(j,{icon:C,title:"Set up passkey verification",subtitle:"Verify with passkey",primaryCta:{label:"Add new passkey",onClick:f,loading:u},onClose:l,watermark:!0,helpText:y||void 0,children:[i.length===0?e.jsx(D,{}):e.jsx(T,{children:e.jsx(E,{passkeys:i,expanded:a,onUnlink:t,onExpand:r})}),c?e.jsxs(_,{children:[e.jsx(O,{children:"New Passkey Name"}),e.jsx(V,{children:c})]}):null]});let T=n.div`
  margin-bottom: 0.75rem;
`,_=n.div`
  margin-top: 0.25rem;
`,O=n.div`
  color: var(--privy-color-foreground-2);
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1rem;
  margin-bottom: 0.25rem;
`,V=n.div`
  color: var(--privy-color-foreground);
  font-size: 0.875rem;
  line-height: 1.25rem;
`,E=({passkeys:i,expanded:c,onUnlink:u,onExpand:y})=>{let[o,a]=m.useState([]),f=c?i.length:2;return e.jsxs("div",{children:[e.jsx(K,{children:"Your passkeys"}),e.jsxs(Y,{children:[i.slice(0,f).map((t=>{var s;return e.jsxs(H,{children:[e.jsxs("div",{children:[e.jsx(q,{children:(r=t,r.authenticatorName?r.createdWithBrowser?`${r.authenticatorName} on ${r.createdWithBrowser}`:r.authenticatorName:r.createdWithBrowser?r.createdWithOs?`${r.createdWithBrowser} on ${r.createdWithOs}`:`${r.createdWithBrowser}`:"Unknown device")}),e.jsxs(G,{children:["Last used:"," ",((s=t.latestVerifiedAt??t.firstVerifiedAt)==null?void 0:s.toLocaleString())??"N/A"]})]}),e.jsx(Q,{disabled:o.includes(t.credentialId),onClick:()=>(async l=>{a((d=>d.concat([l]))),await u(l),a((d=>d.filter((x=>x!==l))))})(t.credentialId),children:o.includes(t.credentialId)?e.jsx(S,{}):e.jsx(W,{size:16})})]},t.credentialId);var r})),i.length>2&&!c&&e.jsx(R,{onClick:y,children:"View all"})]})]})},D=()=>e.jsxs(z,{style:{color:"var(--privy-color-foreground)"},children:[e.jsx(g,{children:"Verify with Touch ID, Face ID, PIN, or hardware key"}),e.jsx(g,{children:"Takes seconds to set up and use"}),e.jsx(g,{children:"Use your passkey to verify transactions and login to your account"})]});const ce={component:()=>{var w;let{user:i}=I(),{unlink:c}=P(),{linkWithPasskey:u,closePrivyModal:y}=N(),{data:o}=A(),a=i==null?void 0:i.linkedAccounts.filter((p=>p.type==="passkey")),[f,t]=m.useState(!1),[r,s]=m.useState(""),[l,d]=m.useState(!1),[x,k]=m.useState(!1);return m.useEffect((()=>{a.length===0&&k(!1)}),[a.length]),e.jsx($,{passkeys:a,name:(w=o==null?void 0:o.passkeyAuthModalData)==null?void 0:w.name,isLoading:f,errorReason:r,success:l,expanded:x,onLinkPasskey:()=>{var p;t(!0),u({name:(p=o==null?void 0:o.passkeyAuthModalData)==null?void 0:p.name}).then((()=>d(!0))).catch((h=>{if(h instanceof b){if(h.privyErrorCode===v.CANNOT_LINK_MORE_OF_TYPE)return void s("Cannot link more passkeys to account.");if(h.privyErrorCode===v.PASSKEY_NOT_ALLOWED)return void s("Passkey request timed out or rejected by user.")}s("Unknown error occurred.")})).finally((()=>{t(!1)}))},onUnlinkPasskey:async p=>(t(!0),await c({credentialId:p}).then((()=>d(!0))).catch((h=>{h instanceof b&&h.privyErrorCode===v.MISSING_MFA_CREDENTIALS?s("Cannot unlink a passkey enrolled in MFA"):s("Unknown error occurred.")})).finally((()=>{t(!1)}))),onExpand:()=>k(!0),onBack:()=>k(!1),onClose:()=>y()})}},de=n.div`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 180px;
  height: 90px;
  border-radius: 50%;
  svg + svg {
    margin-left: 12px;
  }
  > svg {
    z-index: 2;
    color: var(--privy-color-accent) !important;
    stroke: var(--privy-color-accent) !important;
    fill: var(--privy-color-accent) !important;
  }
`;let F=L`
  && {
    width: 100%;
    font-size: 0.875rem;
    line-height: 1rem;

    /* Tablet and Up */
    @media (min-width: 440px) {
      font-size: 14px;
    }

    display: flex;
    gap: 12px;
    justify-content: center;

    padding: 6px 8px;
    background-color: var(--privy-color-background);
    transition: background-color 200ms ease;
    color: var(--privy-color-accent) !important;

    :focus {
      outline: none;
      box-shadow: none;
    }
  }
`;const R=n.button`
  ${F}
`;let Y=n.div`
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0.8rem;
  padding: 0.5rem 0 0;
  flex-grow: 1;
  width: 100%;
`,K=n.div`
  line-height: 20px;
  height: 20px;
  font-size: 1em;
  font-weight: 450;
  display: flex;
  justify-content: flex-start;
  width: 100%;
`,q=n.div`
  font-size: 1em;
  line-height: 1.3em;
  font-weight: 500;
  color: var(--privy-color-foreground-2);
  padding: 0.2em 0;
`,G=n.div`
  font-size: 0.875rem;
  line-height: 1rem;
  color: var(--privy-color-foreground-2);
  padding: 0.2em 0;
`,H=n.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 1em;
  gap: 10px;
  font-size: 0.875rem;
  line-height: 1rem;
  text-align: left;
  border-radius: 8px;
  border: 1px solid var(--privy-color-border-default) !important;
  width: 100%;
  height: 5em;
`,J=L`
  :focus,
  :hover,
  :active {
    outline: none;
  }
  display: flex;
  width: 2em;
  height: 2em;
  justify-content: center;
  align-items: center;
  svg {
    color: var(--privy-color-error);
  }
  svg:hover {
    color: var(--privy-color-foreground-3);
  }
`,Q=n.button`
  ${J}
`;export{de as DoubleIconWrapper,R as LinkButton,ce as LinkPasskeyScreen,$ as LinkPasskeyView,ce as default};
