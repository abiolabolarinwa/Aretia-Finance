import{r as a,O,l as T,L as _,j as e,a$ as E,b0 as I,ap as U,b as p,az as W}from"./index-QN0DldmJ.js";import{F as N}from"./ShieldCheckIcon-Ck4dn6F9.js";import{n as V}from"./ModalHeader-B2GufAOu-BoG9ibNW.js";import{l as z}from"./Layouts-CaU-iybi-DMYgGXvT.js";import{g as F,h as H,y as B,w as D,k as L}from"./shared-DHCXBpBN-YUupaa0_.js";import{w as s}from"./Screen-BtnmuRv2-D-Itv5n9.js";import"./index-CWARkn2w-DBvGGDQz.js";const re={component:()=>{let[o,y]=a.useState(!0),{authenticated:m,user:j}=O(),{walletProxy:i,closePrivyModal:v,createAnalyticsEvent:x,client:b}=T(),{navigate:k,data:A,onUserCloseViaDialogOrKeybindRef:C}=_(),[l,S]=a.useState(void 0),[f,d]=a.useState(""),[c,w]=a.useState(!1),{entropyId:u,entropyIdVerifier:P,onCompleteNavigateTo:g,onSuccess:h,onFailure:R}=A.recoverWallet,n=(r="User exited before their wallet could be recovered")=>{v({shouldCallAuthOnSuccess:!1}),R(typeof r=="string"?new U(r):r)};return C.current=n,a.useEffect((()=>{if(!m)return n("User must be authenticated and have a Privy wallet before it can be recovered")}),[m]),e.jsxs(s,{children:[e.jsx(s.Header,{icon:N,title:"Enter your password",subtitle:"Please provision your account on this new device. To continue, enter your recovery password.",showClose:!0,onClose:n}),e.jsx(s.Body,{children:e.jsx(M,{children:e.jsxs("div",{children:[e.jsxs(F,{children:[e.jsx(H,{type:o?"password":"text",onChange:r=>(t=>{t&&S(t)})(r.target.value),disabled:c,style:{paddingRight:"2.3rem"}}),e.jsx(B,{style:{right:"0.75rem"},children:o?e.jsx(D,{onClick:()=>y(!1)}):e.jsx(L,{onClick:()=>y(!0)})})]}),!!f&&e.jsx(K,{children:f})]})})}),e.jsxs(s.Footer,{children:[e.jsx(s.HelpText,{children:e.jsxs(z,{children:[e.jsx("h4",{children:"Why is this necessary?"}),e.jsx("p",{children:"You previously set a password for this wallet. This helps ensure only you can access it"})]})}),e.jsx(s.Actions,{children:e.jsx(Y,{loading:c||!i,disabled:!l,onClick:async()=>{w(!0);let r=await b.getAccessToken(),t=E(j,u);if(!r||!t||l===null)return n("User must be authenticated and have a Privy wallet before it can be recovered");try{x({eventName:"embedded_wallet_recovery_started",payload:{walletAddress:t.address}}),await(i==null?void 0:i.recover({accessToken:r,entropyId:u,entropyIdVerifier:P,recoveryPassword:l})),d(""),g?k(g):v({shouldCallAuthOnSuccess:!1}),h==null||h(t),x({eventName:"embedded_wallet_recovery_completed",payload:{walletAddress:t.address}})}catch($){I($)?d("Invalid recovery password, please try again."):d("An error has occurred, please try again.")}finally{w(!1)}},$hideAnimations:!u&&c,children:"Recover your account"})}),e.jsx(s.Watermark,{})]})]})}};let M=p.div`
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
`,K=p.div`
  line-height: 20px;
  height: 20px;
  font-size: 13px;
  color: var(--privy-color-error);
  text-align: left;
  margin-top: 0.5rem;
`,Y=p(V)`
  ${({$hideAnimations:o})=>o&&W`
      && {
        /* Remove animations because the recoverWallet task on the iframe partially
           blocks the renderer, so the animation stutters and doesn't look good */
        transition: none;
      }
    `}
`;export{re as PasswordRecoveryScreen,re as default};
