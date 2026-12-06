import{r as t,L as ae,S as Q,l as te,O as ne,V as Z,j as r,a1 as b,i as S,W as ie,D as se,b as w}from"./index-QN0DldmJ.js";import{F as le}from"./EnvelopeIcon-Dl--HlVF.js";import{F as ce}from"./PhoneIcon-Py7dLIe-.js";import{o as de}from"./Layouts-CaU-iybi-DMYgGXvT.js";import{i as ue}from"./Link-BdDilT2T-Br4d2Cgy.js";import{a as pe}from"./shouldProceedtoEmbeddedWalletCreationFlow-CoX4qRaK-CWPukFHO.js";import{a as me}from"./ScreenLayout-BQM5J6cb-BCH7Kzno.js";import"./ModalHeader-B2GufAOu-BoG9ibNW.js";import"./Screen-BtnmuRv2-D-Itv5n9.js";import"./index-CWARkn2w-DBvGGDQz.js";function fe({title:o,titleId:m,...A},f){return t.createElement("svg",Object.assign({xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 20 20",fill:"currentColor","aria-hidden":"true","data-slot":"icon",ref:f,"aria-labelledby":m},A),o?t.createElement("title",{id:m},o):null,t.createElement("path",{fillRule:"evenodd",d:"M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z",clipRule:"evenodd"}))}const ve=t.forwardRef(fe),he=({contactMethod:o,authFlow:m,emailDomain:A,appName:f="Privy",whatsAppEnabled:D=!1,onBack:s,onCodeSubmit:T,onResend:L,errorMessage:C,success:y=!1,resendCountdown:M=0,onInvalidInput:N,onClearError:v,resetCodeSignal:k})=>{let[h,x]=t.useState(J);t.useEffect((()=>{x(J)}),[k]);let O=async u=>{var E;u.preventDefault();let l=u.currentTarget.value.replace(" ","");if(l==="")return;if(isNaN(Number(l)))return void(N==null?void 0:N("Code should be numeric"));v==null||v();let d=Number((E=u.currentTarget.name)==null?void 0:E.charAt(5)),a=[...l||[""]].slice(0,G-d),c=[...h.slice(0,d),...a,...h.slice(d+a.length)];x(c);let g=Math.min(Math.max(d+a.length,0),G-1);if(!isNaN(Number(u.currentTarget.value))){let n=document.querySelector(`input[name=code-${g}]`);n==null||n.focus()}if(c.every((n=>n&&!isNaN(+n)))){let n=document.querySelector(`input[name=code-${g}]`);n==null||n.blur(),await(T==null?void 0:T(c.join("")))}};return r.jsx(me,{title:"Enter confirmation code",subtitle:r.jsxs("span",m==="email"?{children:["Please check ",r.jsx(ee,{children:o})," for an email from"," ",A??"privy.io"," and enter your code below."]}:{children:["Please check ",r.jsx(ee,{children:o})," for a",D?" WhatsApp":""," message from ",f," and enter your code below."]}),icon:m==="email"?le:ce,onBack:s,showBack:!0,helpText:r.jsxs(Se,{children:[r.jsxs("span",{children:["Didn't get ",m==="email"?"an email":"a message","?"]}),M?r.jsxs(Ce,{children:[r.jsx(ve,{color:"var(--privy-color-foreground)",strokeWidth:1.33,height:"12px",width:"12px"}),r.jsx("span",{children:"Code sent"})]}):r.jsx(ue,{as:"button",size:"sm",onClick:L,children:"Resend code"})]}),children:r.jsx(ye,{children:r.jsx(de,{children:r.jsxs(Ee,{children:[r.jsx("div",{children:h.map(((u,l)=>r.jsx("input",{name:`code-${l}`,type:"text",value:h[l],onChange:O,onKeyUp:d=>{d.key==="Backspace"&&(a=>{if(v==null||v(),x([...h.slice(0,a),"",...h.slice(a+1)]),a>0){let c=document.querySelector(`input[name=code-${a-1}]`);c==null||c.focus()}})(l)},inputMode:"numeric",autoFocus:l===0,pattern:"[0-9]",className:`${y?"success":""} ${C?"fail":""}`,autoComplete:se.isMobile?"one-time-code":"off"},l)))}),r.jsx(be,{$fail:!!C,$success:y,children:r.jsx("span",{children:C==="Invalid or expired verification code"?"Incorrect code":C||(y?"Success!":"")})})]})})})})};let G=6,J=Array(6).fill("");var _,R,xe=((_=xe||{})[_.RESET_AFTER_DELAY=0]="RESET_AFTER_DELAY",_[_.CLEAR_ON_NEXT_VALID_INPUT=1]="CLEAR_ON_NEXT_VALID_INPUT",_),ge=((R=ge||{})[R.EMAIL=0]="EMAIL",R[R.SMS=1]="SMS",R);const Le={component:()=>{var U,P,W;let{navigate:o,lastScreen:m,navigateBack:A,setModalData:f,onUserCloseViaDialogOrKeybindRef:D}=ae(),s=Q(),{closePrivyModal:T,resendEmailCode:L,resendSmsCode:C,getAuthMeta:y,loginWithCode:M,updateWallets:N,createAnalyticsEvent:v}=te(),{authenticated:k,logout:h,user:x}=ne(),{whatsAppEnabled:O}=Q(),[u,l]=t.useState(!1),[d,a]=t.useState(null),[c,g]=t.useState(null),[E,n]=t.useState(0),[re,oe]=t.useState(0);D.current=()=>null;let j=(U=y())!=null&&U.email?0:1,$=j===0?((P=y())==null?void 0:P.email)||"":((W=y())==null?void 0:W.phoneNumber)||"",F=Z-500;return t.useEffect((()=>{if(E){let i=setTimeout((()=>{n(E-1)}),1e3);return()=>clearTimeout(i)}}),[E]),t.useEffect((()=>{if(k&&u&&x){if(s!=null&&s.legal.requireUsersAcceptTerms&&!x.hasAcceptedTerms){let i=setTimeout((()=>{o("AffirmativeConsentScreen")}),F);return()=>clearTimeout(i)}if(pe(x,s.embeddedWallets)){let i=setTimeout((()=>{f({createWallet:{onSuccess:()=>{},onFailure:p=>{console.error(p),v({eventName:"embedded_wallet_creation_failure_logout",payload:{error:p,screen:"AwaitingPasswordlessCodeScreen"}}),h()},callAuthOnSuccessOnClose:!0}}),o("EmbeddedWalletOnAccountCreateScreen")}),F);return()=>clearTimeout(i)}{N();let i=setTimeout((()=>T({shouldCallAuthOnSuccess:!0,isSuccess:!0})),Z);return()=>clearTimeout(i)}}}),[k,u,x]),t.useEffect((()=>{if(d&&c===0){let i=setTimeout((()=>{a(null),g(null),oe((I=>I+1));let p=document.querySelector("input[name=code-0]");p==null||p.focus()}),1400);return()=>clearTimeout(i)}}),[d,c]),r.jsx(he,{contactMethod:$,authFlow:j===0?"email":"sms",emailDomain:s==null?void 0:s.appearance.emailDomain,appName:s==null?void 0:s.name,whatsAppEnabled:O,onBack:()=>A(),onCodeSubmit:async i=>{var p,I,B,V,q,K,z,X,Y,H;try{await M(i),l(!0)}catch(e){if(e instanceof b&&e.privyErrorCode===S.INVALID_CREDENTIALS)a("Invalid or expired verification code"),g(0);else if(e instanceof b&&e.privyErrorCode===S.CANNOT_LINK_MORE_OF_TYPE)a(e.message);else{if(e instanceof b&&e.privyErrorCode===S.USER_LIMIT_REACHED)return console.error(new ie(e).toString()),void o("UserLimitReachedScreen");if(e instanceof b&&e.privyErrorCode===S.USER_DOES_NOT_EXIST)return void o("AccountNotFoundScreen");if(e instanceof b&&e.privyErrorCode===S.LINKED_TO_ANOTHER_USER)return f({errorModalData:{error:e,previousScreen:m??"AwaitingPasswordlessCodeScreen"}}),void o("ErrorScreen",!1);if(e instanceof b&&e.privyErrorCode===S.DISALLOWED_PLUS_EMAIL)return f({inlineError:{error:e}}),void o("ConnectOrCreateScreen",!1);if(e instanceof b&&e.privyErrorCode===S.ACCOUNT_TRANSFER_REQUIRED&&((I=(p=e.data)==null?void 0:p.data)!=null&&I.nonce))return f({accountTransfer:{nonce:(V=(B=e.data)==null?void 0:B.data)==null?void 0:V.nonce,account:$,displayName:(z=(K=(q=e.data)==null?void 0:q.data)==null?void 0:K.account)==null?void 0:z.displayName,linkMethod:j===0?"email":"sms",embeddedWalletAddress:(H=(Y=(X=e.data)==null?void 0:X.data)==null?void 0:Y.otherUser)==null?void 0:H.embeddedWalletAddress}}),void o("LinkConflictScreen");a("Issue verifying code"),g(0)}}},onResend:async()=>{n(30),j===0?await L():await C()},errorMessage:d||void 0,success:u,resendCountdown:E,onInvalidInput:i=>{a(i),g(1)},onClearError:()=>{c===1&&(a(null),g(null))},resetCodeSignal:re})}};let ye=w.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  margin: auto;
  gap: 16px;
  flex-grow: 1;
  width: 100%;
`,Ee=w.div`
  display: flex;
  flex-direction: column;
  width: 100%;
  gap: 12px;

  > div:first-child {
    display: flex;
    justify-content: center;
    gap: 0.5rem;
    width: 100%;
    border-radius: var(--privy-border-radius-sm);

    > input {
      border: 1px solid var(--privy-color-foreground-4);
      background: var(--privy-color-background);
      border-radius: var(--privy-border-radius-sm);
      padding: 8px 10px;
      height: 48px;
      width: 40px;
      text-align: center;
      font-size: 18px;
      font-weight: 600;
      color: var(--privy-color-foreground);
      transition: all 0.2s ease;
    }

    > input:focus {
      border: 1px solid var(--privy-color-foreground);
      box-shadow: 0 0 0 1px var(--privy-color-foreground);
    }

    > input:invalid {
      border: 1px solid var(--privy-color-error);
    }

    > input.success {
      border: 1px solid var(--privy-color-border-success);
      background: var(--privy-color-success-bg);
    }

    > input.fail {
      border: 1px solid var(--privy-color-border-error);
      background: var(--privy-color-error-bg);
      animation: shake 180ms;
      animation-iteration-count: 2;
    }
  }

  @keyframes shake {
    0% {
      transform: translate(1px, 0);
    }
    33% {
      transform: translate(-1px, 0);
    }
    67% {
      transform: translate(-1px, 0);
    }
    100% {
      transform: translate(1px, 0);
    }
  }
`,be=w.div`
  line-height: 20px;
  min-height: 20px;
  font-size: 14px;
  font-weight: 400;
  color: ${o=>o.$success?"var(--privy-color-success-dark)":o.$fail?"var(--privy-color-error-dark)":"transparent"};
  display: flex;
  justify-content: center;
  width: 100%;
  text-align: center;
`,Se=w.div`
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: center;
  width: 100%;
  color: var(--privy-color-foreground-2);
`,Ce=w.div`
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--privy-border-radius-sm);
  padding: 2px 8px;
  gap: 4px;
  background: var(--privy-color-background-2);
  color: var(--privy-color-foreground-2);
`,ee=w.span`
  font-weight: 500;
  word-break: break-all;
  color: var(--privy-color-foreground);
`;export{Le as AwaitingPasswordlessCodeScreen,he as AwaitingPasswordlessCodeScreenView,Le as default};
