import{O,l as U,L as A,r as o,aq as k,K as b,be as E,bf as C,j as a,V as q,ac as z,bR as F,b as u,Y as P,bS as V,bT as $}from"./index-QN0DldmJ.js";import{h as H}from"./CopyToClipboard-i_OQSBJr-BTo8yg3J.js";import{d as J}from"./Layouts-CaU-iybi-DMYgGXvT.js";import{a as K,i as G}from"./JsonTree-BHzNC-ic-B8_xvWVm.js";import{a as Q}from"./ScreenLayout-BQM5J6cb-BCH7Kzno.js";import{c as W}from"./createLucideIcon-6NwTXbxZ.js";import"./ModalHeader-B2GufAOu-BoG9ibNW.js";import"./Screen-BtnmuRv2-D-Itv5n9.js";import"./index-CWARkn2w-DBvGGDQz.js";/**
 * @license lucide-react v0.554.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Y=[["path",{d:"M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7",key:"1m0v6g"}],["path",{d:"M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z",key:"ohrbg2"}]],B=W("square-pen",Y),X=u.img`
  && {
    height: ${e=>e.size==="sm"?"65px":"140px"};
    width: ${e=>e.size==="sm"?"65px":"140px"};
    border-radius: 16px;
    margin-bottom: 12px;
  }
`;let Z=e=>{if(!P(e))return e;try{let i=V(e);return i.includes("�")?e:i}catch{return e}},I=e=>{try{let i=$.decode(e),n=new TextDecoder().decode(i);return n.includes("�")?e:n}catch{return e}},ee=e=>{let{types:i,primaryType:n,...l}=e.typedData;return a.jsxs(a.Fragment,{children:[a.jsx(ie,{data:l}),a.jsx(H,{text:(r=e.typedData,JSON.stringify(r,null,2)),itemName:"full payload to clipboard"})," "]});var r};const te=({method:e,messageData:i,copy:n,iconUrl:l,isLoading:r,success:p,walletProxyIsLoading:g,errorMessage:m,isCancellable:x,onSign:c,onCancel:y,onClose:d})=>a.jsx(Q,{title:n.title,subtitle:n.description,showClose:!0,onClose:d,icon:B,iconVariant:"subtle",helpText:m?a.jsx(se,{children:m}):void 0,primaryCta:{label:n.buttonText,onClick:c,disabled:r||p||g,loading:r},secondaryCta:x?{label:"Not now",onClick:y,disabled:r||p||g}:void 0,watermark:!0,children:a.jsxs(J,{children:[l?a.jsx(X,{style:{alignSelf:"center"},size:"sm",src:l,alt:"app image"}):null,a.jsxs(ae,{children:[e==="personal_sign"&&a.jsx(w,{children:Z(i)}),e==="eth_signTypedData_v4"&&a.jsx(ee,{typedData:i}),e==="solana_signMessage"&&a.jsx(w,{children:I(i)})]})]})}),me={component:()=>{let{authenticated:e}=O(),{initializeWalletProxy:i,closePrivyModal:n}=U(),{navigate:l,data:r,onUserCloseViaDialogOrKeybindRef:p}=A(),[g,m]=o.useState(!0),[x,c]=o.useState(""),[y,d]=o.useState(),[f,T]=o.useState(null),[R,S]=o.useState(!1);o.useEffect((()=>{e||l("LandingScreen")}),[e]),o.useEffect((()=>{i(k).then((s=>{m(!1),s||(c("An error has occurred, please try again."),d(new b(new E(x,C.E32603_DEFAULT_INTERNAL_ERROR.eipCode))))}))}),[]);let{method:j,data:v,confirmAndSign:L,onSuccess:D,onFailure:N,uiOptions:t}=r.signMessage,M={title:(t==null?void 0:t.title)||"Sign message",description:(t==null?void 0:t.description)||"Signing this message will not cost you any fees.",buttonText:(t==null?void 0:t.buttonText)||"Sign and continue"},h=s=>{s?D(s):N(y||new b(new E("The user rejected the request.",C.E4001_USER_REJECTED_REQUEST.eipCode))),n({shouldCallAuthOnSuccess:!1}),setTimeout((()=>{T(null),c(""),d(void 0)}),200)};return p.current=()=>{h(f)},a.jsx(te,{method:j,messageData:v,copy:M,iconUrl:t!=null&&t.iconUrl&&typeof t.iconUrl=="string"?t.iconUrl:void 0,isLoading:R,success:f!==null,walletProxyIsLoading:g,errorMessage:x,isCancellable:t==null?void 0:t.isCancellable,onSign:async()=>{S(!0),c("");try{let s=await L();T(s),S(!1),setTimeout((()=>{h(s)}),q)}catch(s){console.error(s);let _=s instanceof z&&s.code===F.MISSING_MFA_ENROLLMENT?s.message:"An error has occurred, please try again.";c(_),d(new b(new E(_,C.E32603_DEFAULT_INTERNAL_ERROR.eipCode))),S(!1)}},onCancel:()=>h(null),onClose:()=>h(f)})}};let ae=u.div`
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 16px;
`,se=u.p`
  && {
    margin: 0;
    width: 100%;
    text-align: center;
    color: var(--privy-color-error-dark);
    font-size: 14px;
    line-height: 22px;
  }
`,ie=u(K)`
  margin-top: 0;
`,w=u(G)`
  margin-top: 0;
`;export{me as SignRequestScreen,te as SignRequestView,me as default};
