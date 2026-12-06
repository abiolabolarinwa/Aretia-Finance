import{L as T,S as I,l as C,r as u,V as w,j as t,D as h,A as O,b as n}from"./index-QN0DldmJ.js";import{h as q}from"./CopyToClipboard-i_OQSBJr-BTo8yg3J.js";import{n as B}from"./OpenLink-CUpJ1mOr-ByNwmx5d.js";import{$ as E}from"./QrCode-DfzyyKYn-B132Gxd5.js";import{a as A}from"./ScreenLayout-BQM5J6cb-BCH7Kzno.js";import{l as x}from"./farcaster-DPlSjvF5-BNfVlNSl.js";import"./dijkstra-COg3n3zL.js";import"./ModalHeader-B2GufAOu-BoG9ibNW.js";import"./Screen-BtnmuRv2-D-Itv5n9.js";import"./index-CWARkn2w-DBvGGDQz.js";let y="#8a63d2";const L=({appName:d,loading:m,success:i,errorMessage:e,connectUri:r,onBack:s,onClose:c,onOpenFarcaster:o})=>t.jsx(A,h.isMobile||m?h.isIOS?{title:e?e.message:"Add a signer to Farcaster",subtitle:e?e.detail:`This will allow ${d} to add casts, likes, follows, and more on your behalf.`,icon:x,iconVariant:"loading",iconLoadingStatus:{success:i,fail:!!e},primaryCta:r&&o?{label:"Open Farcaster app",onClick:o}:void 0,onBack:s,onClose:c,watermark:!0}:{title:e?e.message:"Requesting signer from Farcaster",subtitle:e?e.detail:"This should only take a moment",icon:x,iconVariant:"loading",iconLoadingStatus:{success:i,fail:!!e},onBack:s,onClose:c,watermark:!0,children:r&&h.isMobile&&t.jsx(M,{children:t.jsx(B,{text:"Take me to Farcaster",url:r,color:y})})}:{title:"Add a signer to Farcaster",subtitle:`This will allow ${d} to add casts, likes, follows, and more on your behalf.`,onBack:s,onClose:c,watermark:!0,children:t.jsxs(_,{children:[t.jsx(R,{children:r?t.jsx(E,{url:r,size:275,squareLogoElement:x}):t.jsx(N,{children:t.jsx(O,{})})}),t.jsxs(V,{children:[t.jsx(D,{children:"Or copy this link and paste it into a phone browser to open the Farcaster app."}),r&&t.jsx(q,{text:r,itemName:"link",color:y})]})]})});let M=n.div`
  margin-top: 24px;
`,_=n.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 24px;
`,R=n.div`
  padding: 24px;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 275px;
`,V=n.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
`,D=n.div`
  font-size: 0.875rem;
  text-align: center;
  color: var(--privy-color-foreground-2);
`,N=n.div`
  position: relative;
  width: 82px;
  height: 82px;
`;const Y={component:()=>{let{lastScreen:d,navigateBack:m,data:i}=T(),e=I(),{requestFarcasterSignerStatus:r,closePrivyModal:s}=C(),[c,o]=u.useState(void 0),[k,v]=u.useState(!1),[b,S]=u.useState(!1),g=u.useRef([]),a=i==null?void 0:i.farcasterSigner;u.useEffect((()=>{let j=Date.now(),l=setInterval((async()=>{if(!(a!=null&&a.public_key))return clearInterval(l),void o({retryable:!0,message:"Connect failed",detail:"Something went wrong. Please try again."});a.status==="approved"&&(clearInterval(l),v(!1),S(!0),g.current.push(setTimeout((()=>s({shouldCallAuthOnSuccess:!1,isSuccess:!0})),w)));let p=await r(a==null?void 0:a.public_key),F=Date.now()-j;p.status==="approved"?(clearInterval(l),v(!1),S(!0),g.current.push(setTimeout((()=>s({shouldCallAuthOnSuccess:!1,isSuccess:!0})),w))):F>3e5?(clearInterval(l),o({retryable:!0,message:"Connect failed",detail:"The request timed out. Try again."})):p.status==="revoked"&&(clearInterval(l),o({retryable:!0,message:"Request rejected",detail:"The request was rejected. Please try again."}))}),2e3);return()=>{clearInterval(l),g.current.forEach((p=>clearTimeout(p)))}}),[]);let f=(a==null?void 0:a.status)==="pending_approval"?a.signer_approval_url:void 0;return t.jsx(L,{appName:e.name,loading:k,success:b,errorMessage:c,connectUri:f,onBack:d?m:void 0,onClose:()=>s(),onOpenFarcaster:()=>{f&&(window.location.href=f)}})}};export{Y as FarcasterSignerStatusScreen,L as FarcasterSignerStatusView,Y as default};
