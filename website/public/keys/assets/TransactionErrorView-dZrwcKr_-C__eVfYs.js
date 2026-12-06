import{r as f,b as m,l as Xe,ac as _e,bR as ue,j as e,S as pe,aW as G,aM as ge,d1 as Ke}from"./index-QN0DldmJ.js";import{p as W,i as Qe,n as $,h as fe,a as Ye}from"./ModalHeader-B2GufAOu-BoG9ibNW.js";import{e as n,t as U,s,n as i,a as Ze}from"./Value-DTgR824E-DDw9aOuI.js";import{e as q}from"./ErrorMessage-D8VaAP5m-qLiWze4h.js";import{r as E}from"./LabelXs-oqZNqbm_-D5E2daWt.js";import{r as ye}from"./Subtitle-CV-2yKE4-DU_aMa3E.js";import{e as we}from"./Title-BnzYV3Is-CsmvuBTN.js";import{p as d}from"./Address-CMil2hOW-DYkYooQf.js";import{j as Ge}from"./WalletInfoCard-B8sIBpRh-BPv0d4Si.js";import{i as ve}from"./LoadingSkeleton-BMsgO5PV-DT-A2k9r.js";import{d as We}from"./shared-FM0rljBt-CTx3JfYB.js";import{o as $e,F as er}from"./Checkbox-D1EDeo41-0nYceuUN.js";import{i as rr}from"./ErrorBanner-BcpGRt0h-BSCJ66ly.js";import{t as sr}from"./WarningBanner-ZZqCEtZK-Dp4AVmzM.js";import{i as ke}from"./JsonTree-BHzNC-ic-B8_xvWVm.js";import{F as nr}from"./ExclamationCircleIcon-UsSMRO0K.js";import{F as be}from"./ChevronDownIcon-DKUo9XoY.js";import{a as ir}from"./index.browser-3OnccV2W.js";function tr({title:a,titleId:o,...t},u){return f.createElement("svg",Object.assign({xmlns:"http://www.w3.org/2000/svg",fill:"none",viewBox:"0 0 24 24",strokeWidth:1.5,stroke:"currentColor","aria-hidden":"true","data-slot":"icon",ref:u,"aria-labelledby":o},t),a?f.createElement("title",{id:o},a):null,f.createElement("path",{strokeLinecap:"round",strokeLinejoin:"round",d:"M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3"}))}const or=f.forwardRef(tr);function ar({title:a,titleId:o,...t},u){return f.createElement("svg",Object.assign({xmlns:"http://www.w3.org/2000/svg",fill:"none",viewBox:"0 0 24 24",strokeWidth:1.5,stroke:"currentColor","aria-hidden":"true","data-slot":"icon",ref:u,"aria-labelledby":o},t),a?f.createElement("title",{id:o},a):null,f.createElement("path",{strokeLinecap:"round",strokeLinejoin:"round",d:"m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"}))}const Te=f.forwardRef(ar);function lr({title:a,titleId:o,...t},u){return f.createElement("svg",Object.assign({xmlns:"http://www.w3.org/2000/svg",fill:"none",viewBox:"0 0 24 24",strokeWidth:1.5,stroke:"currentColor","aria-hidden":"true","data-slot":"icon",ref:u,"aria-labelledby":o},t),a?f.createElement("title",{id:o},a):null,f.createElement("path",{strokeLinecap:"round",strokeLinejoin:"round",d:"M8.25 7.5V6.108c0-1.135.845-2.098 1.976-2.192.373-.03.748-.057 1.123-.08M15.75 18H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08M15.75 18.75v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5A3.375 3.375 0 0 0 6.375 7.5H5.25m11.9-3.664A2.251 2.251 0 0 0 15 2.25h-1.5a2.251 2.251 0 0 0-2.15 1.586m5.8 0c.065.21.1.433.1.664v.75h-6V4.5c0-.231.035-.454.1-.664M6.75 7.5H4.875c-.621 0-1.125.504-1.125 1.125v12c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V16.5a9 9 0 0 0-9-9Z"}))}const dr=f.forwardRef(lr),H=m(n)`
  cursor: pointer;
  display: inline-flex;
  gap: 8px;
  align-items: center;
  color: var(--privy-color-accent);
  svg {
    fill: var(--privy-color-accent);
  }
`;var le=({iconUrl:a,value:o,symbol:t,usdValue:u,nftName:M,nftCount:w,decimals:x,$isLoading:l})=>{if(l)return e.jsx(de,{$isLoading:l});let S=o&&u&&x?(function(v,k,C){let b=parseFloat(v),h=parseFloat(C);if(b===0||h===0||Number.isNaN(b)||Number.isNaN(h))return v;let g=Math.ceil(-Math.log10(.01/(h/b))),p=Math.pow(10,g=Math.max(g=Math.min(g,k),1)),T=+(Math.floor(b*p)/p).toFixed(g).replace(/\.?0+$/,"");return Intl.NumberFormat(void 0,{maximumFractionDigits:k}).format(T)})(o,x,u):o;return e.jsxs("div",{children:[e.jsxs(de,{$isLoading:l,children:[a&&e.jsx(xr,{src:a,alt:"Token icon"}),w&&w>1?w+"x":void 0," ",M,S," ",t]}),u&&e.jsxs(cr,{$isLoading:l,children:["$",u]})]})};let de=m.span`
  color: var(--privy-color-foreground);
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.375rem;
  word-break: break-all;
  text-align: right;
  display: flex;
  justify-content: flex-end;

  /**
   * @NOTE This is a code smell anti-pattern for styling components.
   * We are mixing JSX definitions with styled-components CSS definitions.
   * This is not ideal and should be refactored in the future to separate concerns.
   * This is also hard to read, as it makes it difficult to understand the structure
   * of the component and its styles by viewing the JSX.
   */

  ${ve}
`;const cr=m.span`
  color: var(--privy-color-foreground-2);
  font-size: 12px;
  font-weight: 400;
  line-height: 18px;
  word-break: break-all;
  text-align: right;
  display: flex;
  justify-content: flex-end;

  ${ve}
`;let xr=m.img`
  height: 14px;
  width: 14px;
  margin-right: 4px;
  object-fit: contain;
`;const hr=a=>{var l,S,v,k,C,b,h,g;let{chain:o,transactionDetails:t,isTokenContractInfoLoading:u,symbol:M}=a,{action:w,functionName:x}=t;return e.jsx(We,{children:e.jsxs(U,{children:[w!=="transaction"&&e.jsxs(s,{children:[e.jsx(n,{children:"Action"}),e.jsx(i,{children:x})]}),x==="mint"&&"args"in t&&t.args.filter((p=>p)).map(((p,T)=>{var c,I;return e.jsxs(s,{children:[e.jsx(n,{children:`Param ${T}`}),e.jsx(i,{children:typeof p=="string"&&Ke(p)?e.jsx(d,{address:p,url:(I=(c=o==null?void 0:o.blockExplorers)==null?void 0:c.default)==null?void 0:I.url,showCopyIcon:!1}):p==null?void 0:p.toString()})]},T)})),x==="setApprovalForAll"&&t.operator&&e.jsxs(s,{children:[e.jsx(n,{children:"Operator"}),e.jsx(i,{children:e.jsx(d,{address:t.operator,url:(S=(l=o==null?void 0:o.blockExplorers)==null?void 0:l.default)==null?void 0:S.url,showCopyIcon:!1})})]}),x==="setApprovalForAll"&&t.approved!==void 0&&e.jsxs(s,{children:[e.jsx(n,{children:"Set approval to"}),e.jsx(i,{children:t.approved?"true":"false"})]}),x==="transfer"||x==="transferWithMemo"||x==="transferFrom"||x==="safeTransferFrom"||x==="approve"?e.jsxs(e.Fragment,{children:["formattedAmount"in t&&t.formattedAmount&&e.jsxs(s,{children:[e.jsx(n,{children:"Amount"}),e.jsxs(i,{$isLoading:u,children:[t.formattedAmount," ",M]})]}),"tokenId"in t&&t.tokenId&&e.jsxs(s,{children:[e.jsx(n,{children:"Token ID"}),e.jsx(i,{children:t.tokenId.toString()})]})]}):null,x==="safeBatchTransferFrom"&&e.jsxs(e.Fragment,{children:["amounts"in t&&t.amounts&&e.jsxs(s,{children:[e.jsx(n,{children:"Amounts"}),e.jsx(i,{children:t.amounts.join(", ")})]}),"tokenIds"in t&&t.tokenIds&&e.jsxs(s,{children:[e.jsx(n,{children:"Token IDs"}),e.jsx(i,{children:t.tokenIds.join(", ")})]})]}),x==="approve"&&t.spender&&e.jsxs(s,{children:[e.jsx(n,{children:"Spender"}),e.jsx(i,{children:e.jsx(d,{address:t.spender,url:(k=(v=o==null?void 0:o.blockExplorers)==null?void 0:v.default)==null?void 0:k.url,showCopyIcon:!1})})]}),(x==="transferFrom"||x==="safeTransferFrom"||x==="safeBatchTransferFrom")&&t.transferFrom&&e.jsxs(s,{children:[e.jsx(n,{children:"Transferring from"}),e.jsx(i,{children:e.jsx(d,{address:t.transferFrom,url:(b=(C=o==null?void 0:o.blockExplorers)==null?void 0:C.default)==null?void 0:b.url,showCopyIcon:!1})})]}),(x==="transferFrom"||x==="safeTransferFrom"||x==="safeBatchTransferFrom")&&t.transferTo&&e.jsxs(s,{children:[e.jsx(n,{children:"Transferring to"}),e.jsx(i,{children:e.jsx(d,{address:t.transferTo,url:(g=(h=o==null?void 0:o.blockExplorers)==null?void 0:h.default)==null?void 0:g.url,showCopyIcon:!1})})]})]})})},mr=({variant:a,setPreventMaliciousTransaction:o,colorScheme:t="light",preventMaliciousTransaction:u})=>a==="warn"?e.jsx(ce,{children:e.jsxs(sr,{theme:t,children:[e.jsx("span",{style:{fontWeight:"500"},children:"Warning: Suspicious transaction"}),e.jsx("br",{}),"This has been flagged as a potentially deceptive request. Approving could put your assets or funds at risk."]})}):a==="error"?e.jsx(e.Fragment,{children:e.jsxs(ce,{children:[e.jsx(rr,{theme:t,children:e.jsxs("div",{children:[e.jsx("strong",{children:"This is a malicious transaction"}),e.jsx("br",{}),"This transaction transfers tokens to a known malicious address. Proceeding may result in the loss of valuable assets."]})}),e.jsxs(jr,{children:[e.jsx($e,{color:"var(--privy-color-error)",checked:!u,readOnly:!0,onClick:()=>o(!u)}),e.jsx("span",{children:"I understand and want to proceed anyways."})]})]})}):null;let ce=m.div`
  margin-top: 1.5rem;
`,jr=m.div`
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.75rem;
`;const ur=({transaction:a})=>e.jsx(pr,{as:"pre","aria-label":"Raw transaction data",tabIndex:0,children:ir().decode(a)});let pr=m(ke)`
  && {
    margin-top: 1rem;
  }

  min-width: 0;
  max-width: 100%;
  overflow: auto;
  overflow-wrap: anywhere;
`;const gr=({transactionRequest:a})=>e.jsx(fr,{as:"pre","aria-label":"Raw transaction data",tabIndex:0,children:JSON.stringify(a,((o,t)=>typeof t=="bigint"?t.toString():t),2)});let fr=m(ke)`
  && {
    margin-top: 1rem;
  }

  min-width: 0;
  max-width: 100%;
  overflow: auto;
  overflow-wrap: anywhere;
`;const yr=({transactionIndex:a,maxIndex:o})=>typeof a!="number"||o===0?"":` (${a+1} / ${o+1})`,Zr=({img:a,submitError:o,prepareError:t,onClose:u,action:M,title:w,subtitle:x,txValue:l,rawTransaction:S,to:v,tokenAddress:k,network:C,missingFunds:b,fee:h,from:g,cta:p,disabled:T,chain:c,isSubmitting:I,isPreparing:O,isTokenPriceLoading:L,isTokenContractInfoLoading:B,isSponsored:P,symbol:V,balance:D,onClick:z,transactionDetails:F,transactionIndex:N,maxIndex:J,onBack:X,chainName:r,validation:y,hasScanDetails:ee,setIsScanDetailsOpen:Fe,preventMaliciousTransaction:Ee,setPreventMaliciousTransaction:Oe,tokensSent:_,tokensReceived:K,isScanning:Ne,isCancellable:De,functionName:Le})=>{var re,se,ne,ie,te,oe;let[Q,Re]=f.useState(!1),{showTransactionDetails:Y,setShowTransactionDetails:Be,hasMoreDetails:Pe,isErc20Ish:Ve}=(j=>{let[R,He]=f.useState(!1),Z=!0,ae=!1;return(!j||j.isErc20Ish||j.action==="transaction")&&(Z=!1),Z&&(ae=Object.entries(j||{}).some((([Ue,Je])=>Je&&!["action","isErc20Ish","isNFTIsh"].includes(Ue)))),{showTransactionDetails:R,setShowTransactionDetails:He,hasMoreDetails:Z&&ae,isErc20Ish:j==null?void 0:j.isErc20Ish}})(F),ze=pe(),qe=Ve&&B||O||L||Ne;return e.jsxs(e.Fragment,{children:[e.jsx(W,{onClose:u,backFn:X}),a&&e.jsx(Ce,{children:a}),e.jsxs(we,{style:{marginTop:a?"1.5rem":0},children:[w,e.jsx(yr,{maxIndex:J,transactionIndex:N})]}),e.jsx(ye,{children:x}),Q&&S&&e.jsx(gr,{transactionRequest:S}),e.jsxs(U,{style:{marginTop:"1rem",display:Q?"none":void 0},children:[l!==void 0&&BigInt(l)!==0n&&e.jsxs(s,{children:[e.jsx(n,{children:"Value"}),e.jsxs(i,{children:[G({amount:BigInt(l),decimals:(c==null?void 0:c.nativeCurrency.decimals)??18})," ",(c==null?void 0:c.nativeCurrency.symbol)??"ETH"]})]}),(!!_[0]||qe)&&e.jsxs(s,{children:[K.length>0?e.jsx(n,{children:"Send"}):e.jsx(n,{children:M==="approve"?"Approval amount":"Amount"}),e.jsxs("div",{className:"flex flex-col",children:[_.length===0&&e.jsx(i,{children:"--"}),_.map(((j,R)=>e.jsx(le,{iconUrl:j.iconUrl,value:Le==="setApprovalForAll"?"All":j.value,usdValue:j.usdValue,symbol:j.symbol,nftName:j.nftName,nftCount:j.nftCount,decimals:j.decimals},R)))]})]}),K.length>0&&e.jsxs(s,{children:[e.jsx(n,{children:"Receive"}),e.jsx("div",{className:"flex flex-col",children:K.map(((j,R)=>e.jsx(le,{iconUrl:j.iconUrl,value:j.value,usdValue:j.usdValue,symbol:j.symbol,nftName:j.nftName,nftCount:j.nftCount,decimals:j.decimals},R)))})]}),F&&"spender"in F&&(F!=null&&F.spender)?e.jsxs(s,{children:[e.jsx(n,{children:"Spender"}),e.jsx(i,{children:e.jsx(d,{address:F.spender,url:(se=(re=c==null?void 0:c.blockExplorers)==null?void 0:re.default)==null?void 0:se.url})})]}):null,v&&e.jsxs(s,{children:[e.jsx(n,{children:"To"}),e.jsx(i,{children:e.jsx(d,{address:v,url:(ie=(ne=c==null?void 0:c.blockExplorers)==null?void 0:ne.default)==null?void 0:ie.url,showCopyIcon:!0})})]}),k&&e.jsxs(s,{children:[e.jsx(n,{children:"Token address"}),e.jsx(i,{children:e.jsx(d,{address:k,url:(oe=(te=c==null?void 0:c.blockExplorers)==null?void 0:te.default)==null?void 0:oe.url})})]}),e.jsxs(s,{children:[e.jsx(n,{children:"Network"}),e.jsx(i,{children:C})]}),e.jsxs(s,{children:[e.jsx(n,{children:"Estimated fee"}),e.jsx(i,{$isLoading:O||L||P===void 0,children:P?e.jsxs(Ae,{children:[e.jsxs(Me,{children:["Sponsored by ",ze.name]}),e.jsx(Te,{height:16,width:16})]}):h})]}),Pe&&!ee&&e.jsxs(e.Fragment,{children:[e.jsx(s,{className:"cursor-pointer",onClick:()=>Be(!Y),children:e.jsxs(Ze,{className:"flex items-center gap-x-1",children:["Details"," ",e.jsx(be,{style:{width:"0.75rem",marginLeft:"0.25rem",transform:Y?"rotate(180deg)":void 0}})]})}),Y&&F&&e.jsx(hr,{action:M,chain:c,transactionDetails:F,isTokenContractInfoLoading:B,symbol:V})]}),ee&&e.jsx(s,{children:e.jsxs(H,{onClick:()=>Fe(!0),children:[e.jsx("span",{className:"text-color-primary",children:"Details"}),e.jsx(or,{height:"14px",width:"14px",strokeWidth:"2"})]})})]}),S&&e.jsx(s,{style:{marginTop:"0.5rem"},children:e.jsx(H,{as:"button",type:"button",onClick:()=>Re((j=>!j)),children:Q?"View formatted":"View raw"})}),e.jsx(ge,{}),o?e.jsx(q,{style:{marginTop:"2rem"},children:o.message}):t&&N===0?e.jsx(q,{style:{marginTop:"2rem"},children:t.shortMessage??Se}):null,e.jsx(mr,{variant:y,preventMaliciousTransaction:Ee,setPreventMaliciousTransaction:Oe}),e.jsx(Ie,{$useSmallMargins:!(!t&&!o&&y!=="warn"&&y!=="error"),address:g,balance:D,errMsg:O||t||o||!b?void 0:`Add funds on ${(c==null?void 0:c.name)??r} to complete transaction.`}),e.jsx($,{style:{marginTop:"1rem"},loading:I,disabled:T||O,onClick:z,children:p}),De&&e.jsx(Ye,{style:{marginTop:"1rem"},onClick:u,isSubmitting:!1,children:"Not now"}),e.jsx(fe,{})]})},Gr=({rawTransaction:a,img:o,title:t,subtitle:u,cta:M,instructions:w,network:x,blockExplorerUrl:l,isMissingFunds:S,submitError:v,parseError:k,total:C,swap:b,transactingWalletAddress:h,fee:g,balance:p,disabled:T,isSubmitting:c,isPreparing:I,isTokenPriceLoading:O,onClick:L,onClose:B,onBack:P,isSponsored:V})=>{let D=I||O,[z,F]=f.useState(!1),[N,J]=f.useState(!1),X=pe();return e.jsxs(e.Fragment,{children:[e.jsx(W,{onClose:B,backFn:P}),o&&e.jsx(Ce,{children:o}),e.jsx(we,{style:{marginTop:o?"1.5rem":0},children:t}),e.jsx(ye,{children:u}),N&&e.jsx(ur,{transaction:a}),e.jsxs(U,{style:{marginTop:"1rem",marginBottom:".5rem",display:N?"none":void 0},children:[(C||D)&&e.jsxs(s,{children:[e.jsx(n,{children:"Amount"}),e.jsx(i,{$isLoading:D,children:C})]}),b&&e.jsxs(s,{children:[e.jsx(n,{children:"Swap"}),e.jsx(i,{children:b})]}),x&&e.jsxs(s,{children:[e.jsx(n,{children:"Network"}),e.jsx(i,{children:x})]}),(g||D||V!==void 0)&&e.jsxs(s,{children:[e.jsx(n,{children:"Estimated fee"}),e.jsx(i,{$isLoading:D,children:V&&!D?e.jsxs(Ae,{children:[e.jsxs(Me,{children:["Sponsored by ",X.name]}),e.jsx(Te,{height:16,width:16})]}):g})]})]}),e.jsx(s,{style:{display:N?"none":void 0},children:e.jsxs(H,{onClick:()=>F((r=>!r)),children:[e.jsx("span",{children:"Advanced"}),e.jsx(be,{height:"16px",width:"16px",strokeWidth:"2",style:{transition:"all 300ms",transform:z?"rotate(180deg)":void 0}})]})}),!N&&z&&e.jsx(e.Fragment,{children:w.map(((r,y)=>r.type==="sol-transfer"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsxs(E,{children:["Transfer ",r.withSeed?"with seed":""]})}),e.jsxs(s,{children:[e.jsx(n,{children:"Amount"}),e.jsxs(i,{children:[G({amount:r.value,decimals:r.token.decimals})," ",r.token.symbol]})]}),!!r.toAccount&&e.jsxs(s,{children:[e.jsx(n,{children:"Destination"}),e.jsx(i,{children:e.jsx(d,{address:r.toAccount,url:l})})]})]},y):r.type==="spl-transfer"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsxs(E,{children:["Transfer ",r.token.symbol]})}),e.jsxs(s,{children:[e.jsx(n,{children:"Amount"}),e.jsx(i,{children:r.value.toString()})]}),!!r.fromAta&&e.jsxs(s,{children:[e.jsx(n,{children:"Source"}),e.jsx(i,{children:e.jsx(d,{address:r.fromAta,url:l})})]}),!!r.toAta&&e.jsxs(s,{children:[e.jsx(n,{children:"Destination"}),e.jsx(i,{children:e.jsx(d,{address:r.toAta,url:l})})]}),!!r.token.address&&e.jsxs(s,{children:[e.jsx(n,{children:"Token"}),e.jsx(i,{children:e.jsx(d,{address:r.token.address,url:l})})]})]},y):r.type==="ata-creation"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsx(E,{children:"Create token account"})}),e.jsxs(s,{children:[e.jsx(n,{children:"Program ID"}),e.jsx(i,{children:e.jsx(d,{address:r.program,url:l})})]}),!!r.owner&&e.jsxs(s,{children:[e.jsx(n,{children:"Owner"}),e.jsx(i,{children:e.jsx(d,{address:r.owner,url:l})})]})]},y):r.type==="create-account"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsxs(E,{children:["Create account ",r.withSeed?"with seed":""]})}),!!r.account&&e.jsxs(s,{children:[e.jsx(n,{children:"Account"}),e.jsx(i,{children:e.jsx(d,{address:r.account,url:l})})]}),e.jsxs(s,{children:[e.jsx(n,{children:"Amount"}),e.jsxs(i,{children:[G({amount:r.value,decimals:9})," SOL"]})]})]},y):r.type==="spl-init-account"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsx(E,{children:"Initialize token account"})}),!!r.account&&e.jsxs(s,{children:[e.jsx(n,{children:"Account"}),e.jsx(i,{children:e.jsx(d,{address:r.account,url:l})})]}),!!r.mint&&e.jsxs(s,{children:[e.jsx(n,{children:"Mint"}),e.jsx(i,{children:e.jsx(d,{address:r.mint,url:l})})]}),!!r.owner&&e.jsxs(s,{children:[e.jsx(n,{children:"Owner"}),e.jsx(i,{children:e.jsx(d,{address:r.owner,url:l})})]})]},y):r.type==="spl-close-account"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsx(E,{children:"Close token account"})}),!!r.source&&e.jsxs(s,{children:[e.jsx(n,{children:"Source"}),e.jsx(i,{children:e.jsx(d,{address:r.source,url:l})})]}),!!r.destination&&e.jsxs(s,{children:[e.jsx(n,{children:"Destination"}),e.jsx(i,{children:e.jsx(d,{address:r.destination,url:l})})]}),!!r.owner&&e.jsxs(s,{children:[e.jsx(n,{children:"Owner"}),e.jsx(i,{children:e.jsx(d,{address:r.owner,url:l})})]})]},y):r.type==="spl-sync-native"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsx(E,{children:"Sync native"})}),e.jsxs(s,{children:[e.jsx(n,{children:"Program ID"}),e.jsx(i,{children:e.jsx(d,{address:r.program,url:l})})]})]},y):r.type==="raydium-swap-base-input"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsxs(E,{children:["Raydium swap"," ",r.tokenIn&&r.tokenOut?`${r.tokenIn.symbol} → ${r.tokenOut.symbol}`:""]})}),e.jsxs(s,{children:[e.jsx(n,{children:"Amount in"}),e.jsx(i,{children:r.amountIn.toString()})]}),e.jsxs(s,{children:[e.jsx(n,{children:"Minimum amount out"}),e.jsx(i,{children:r.minimumAmountOut.toString()})]}),r.mintIn&&e.jsxs(s,{children:[e.jsx(n,{children:"Token in"}),e.jsx(i,{children:e.jsx(d,{address:r.mintIn,url:l})})]}),r.mintOut&&e.jsxs(s,{children:[e.jsx(n,{children:"Token out"}),e.jsx(i,{children:e.jsx(d,{address:r.mintOut,url:l})})]})]},y):r.type==="raydium-swap-base-output"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsxs(E,{children:["Raydium swap"," ",r.tokenIn&&r.tokenOut?`${r.tokenIn.symbol} → ${r.tokenOut.symbol}`:""]})}),e.jsxs(s,{children:[e.jsx(n,{children:"Max amount in"}),e.jsx(i,{children:r.maxAmountIn.toString()})]}),e.jsxs(s,{children:[e.jsx(n,{children:"Amount out"}),e.jsx(i,{children:r.amountOut.toString()})]}),r.mintIn&&e.jsxs(s,{children:[e.jsx(n,{children:"Token in"}),e.jsx(i,{children:e.jsx(d,{address:r.mintIn,url:l})})]}),r.mintOut&&e.jsxs(s,{children:[e.jsx(n,{children:"Token out"}),e.jsx(i,{children:e.jsx(d,{address:r.mintOut,url:l})})]})]},y):r.type==="jupiter-swap-shared-accounts-route"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsxs(E,{children:["Jupiter swap"," ",r.tokenIn&&r.tokenOut?`${r.tokenIn.symbol} → ${r.tokenOut.symbol}`:""]})}),e.jsxs(s,{children:[e.jsx(n,{children:"In amount"}),e.jsx(i,{children:r.inAmount.toString()})]}),e.jsxs(s,{children:[e.jsx(n,{children:"Quoted out amount"}),e.jsx(i,{children:r.quotedOutAmount.toString()})]}),r.mintIn&&e.jsxs(s,{children:[e.jsx(n,{children:"Token in"}),e.jsx(i,{children:e.jsx(d,{address:r.mintIn,url:l})})]}),r.mintOut&&e.jsxs(s,{children:[e.jsx(n,{children:"Token out"}),e.jsx(i,{children:e.jsx(d,{address:r.mintOut,url:l})})]})]},y):r.type==="jupiter-swap-exact-out-route"?e.jsxs(A,{children:[e.jsx(s,{children:e.jsxs(E,{children:["Jupiter swap"," ",r.tokenIn&&r.tokenOut?`${r.tokenIn.symbol} → ${r.tokenOut.symbol}`:""]})}),e.jsxs(s,{children:[e.jsx(n,{children:"Quoted in amount"}),e.jsx(i,{children:r.quotedInAmount.toString()})]}),e.jsxs(s,{children:[e.jsx(n,{children:"Amount out"}),e.jsx(i,{children:r.outAmount.toString()})]}),r.mintIn&&e.jsxs(s,{children:[e.jsx(n,{children:"Token in"}),e.jsx(i,{children:e.jsx(d,{address:r.mintIn,url:l})})]}),r.mintOut&&e.jsxs(s,{children:[e.jsx(n,{children:"Token out"}),e.jsx(i,{children:e.jsx(d,{address:r.mintOut,url:l})})]})]},y):e.jsxs(A,{children:[e.jsxs(s,{children:[e.jsx(n,{children:"Program ID"}),e.jsx(i,{children:e.jsx(d,{address:r.program,url:l})})]}),e.jsxs(s,{children:[e.jsx(n,{children:"Data"}),e.jsx(i,{children:r.discriminator})]})]},y)))}),e.jsx(s,{style:{marginTop:"0.5rem"},children:e.jsx(H,{as:"button",type:"button",onClick:()=>J((r=>!r)),children:N?"View formatted":"View raw"})}),e.jsx(ge,{}),v?e.jsx(q,{style:{marginTop:"2rem"},children:v.message}):k?e.jsx(q,{style:{marginTop:"2rem"},children:Se}):null,e.jsx(Ie,{$useSmallMargins:!(!k&&!v),title:"",address:h,balance:p,errMsg:I||k||v||!S?void 0:"Add funds on Solana to complete transaction."}),e.jsx($,{style:{marginTop:"1rem"},loading:c,disabled:T||I,onClick:L,children:M}),e.jsx(fe,{})]})};let Ie=m(Ge)`
  ${a=>a.$useSmallMargins?"margin-top: 0.5rem;":"margin-top: 2rem;"}
`,A=m(U)`
  margin-top: 0.5rem;
  border: 1px solid var(--privy-color-foreground-4);
  border-radius: var(--privy-border-radius-sm);
  padding: 0.5rem;
`,Se="There was an error preparing your transaction. Your transaction request will likely fail.",Ce=m.div`
  display: flex;
  width: 100%;
  justify-content: center;
  max-height: 40px;

  > img {
    object-fit: contain;
    border-radius: var(--privy-border-radius-sm);
  }
`,Ae=m.span`
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
`,Me=m.span`
  font-size: 14px;
  font-weight: 500;
  color: var(--privy-color-foreground);
`,xe=a=>(a==null?void 0:a.code)===ue.COMPLIANCE_BLOCKED,wr=()=>e.jsxs(Tr,{children:[e.jsx(Sr,{}),e.jsx(Ir,{})]});const Wr=({transactionError:a,chainId:o,onClose:t,onRetry:u,chainType:M,transactionHash:w})=>{let{chains:x}=Xe(),[l,S]=f.useState(!1),{errorCode:v,errorMessage:k}=((h,g)=>{if(h instanceof _e&&h.code===ue.MISSING_MFA_ENROLLMENT)return{errorCode:"MFA enrollment required",errorMessage:h.message};if(g==="ethereum")return xe(h)?{errorCode:"Transaction blocked",errorMessage:h.message}:{errorCode:h.details??h.message,errorMessage:h.shortMessage};let p=h.txSignature,T=(h==null?void 0:h.transactionMessage)||"Something went wrong.";if(Array.isArray(h.logs)){let c=h.logs.find((I=>/insufficient (lamports|funds)/gi.test(I)));c&&(T=c)}return{transactionHash:p,errorMessage:T}})(a,M),C=xe(a),b=(({chains:h,chainId:g,chainType:p,transactionHash:T})=>{var c,I;return p==="ethereum"?((I=(c=h.find((O=>O.id===g)))==null?void 0:c.blockExplorers)==null?void 0:I.default.url)??"https://etherscan.io":(function(O,L){return`https://explorer.solana.com/tx/${O}?chain=${L}`})(T||"",g)})({chains:x,chainId:o,chainType:M,transactionHash:w});return e.jsxs(e.Fragment,{children:[e.jsx(W,{onClose:t}),e.jsxs(vr,{children:[e.jsx(wr,{}),e.jsx(kr,{children:v}),e.jsx(br,{children:C?"This transaction cannot be completed.":"Please try again."}),e.jsxs(me,{children:[e.jsx(he,{children:"Error message"}),e.jsx(je,{$clickable:!1,children:k})]}),w&&e.jsxs(me,{children:[e.jsx(he,{children:"Transaction hash"}),e.jsxs(Ar,{children:["Copy this hash to view details about the transaction on a"," ",e.jsx("u",{children:e.jsx("a",{href:b,children:"block explorer"})}),"."]}),e.jsxs(je,{$clickable:!0,onClick:async()=>{await navigator.clipboard.writeText(w),S(!0)},children:[w,e.jsx(Er,{clicked:l})]})]}),!C&&e.jsx(Cr,{onClick:()=>u({resetNonce:!!w}),children:"Retry transaction"})]}),e.jsx(Qe,{})]})};let vr=m.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
`,kr=m.span`
  color: var(--privy-color-foreground);
  font-size: 1.125rem;
  font-weight: 500;
  line-height: 1.25rem; /* 111.111% */
  text-align: center;
  margin: 10px;
`,br=m.span`
  margin-top: 4px;
  margin-bottom: 10px;
  color: var(--privy-color-foreground-3);
  text-align: center;

  font-size: 0.875rem;
  font-style: normal;
  font-weight: 400;
  line-height: 20px; /* 142.857% */
  letter-spacing: -0.008px;
`,Tr=m.div`
  position: relative;
  width: 60px;
  height: 60px;
  margin: 10px;
  display: flex;
  justify-content: center;
  align-items: center;
`,Ir=m(nr)`
  position: absolute;
  width: 35px;
  height: 35px;
  color: var(--privy-color-error);
`,Sr=m.div`
  position: absolute;
  width: 60px;
  height: 60px;
  border-radius: 50%;
  background-color: var(--privy-color-error);
  opacity: 0.1;
`,Cr=m($)`
  && {
    margin-top: 24px;
  }
  transition:
    color 350ms ease,
    background-color 350ms ease;
`,he=m.span`
  width: 100%;
  text-align: left;
  font-size: 0.825rem;
  color: var(--privy-color-foreground);
  padding: 4px;
`,me=m.div`
  width: 100%;
  margin: 5px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
`,Ar=m.text`
  position: relative;
  width: 100%;
  padding: 5px;
  font-size: 0.8rem;
  color: var(--privy-color-foreground-3);
  text-align: left;
  overflow-wrap: break-word;
`,je=m.span`
  position: relative;
  width: 100%;
  background-color: var(--privy-color-background-2);
  padding: 8px 12px;
  border-radius: 10px;
  margin-top: 5px;
  font-size: 14px;
  color: var(--privy-color-foreground-3);
  text-align: left;
  overflow-wrap: break-word;
  ${a=>a.$clickable&&`cursor: pointer;
  transition: background-color 0.3s;
  padding-right: 45px;

  &:hover {
    background-color: var(--privy-color-foreground-4);
  }`}
`,Mr=m(dr)`
  position: absolute;
  top: 13px;
  right: 13px;
  width: 24px;
  height: 24px;
`,Fr=m(er)`
  position: absolute;
  top: 13px;
  right: 13px;
  width: 24px;
  height: 24px;
`,Er=({clicked:a})=>e.jsx(a?Fr:Mr,{});export{Wr as h,Gr as n,Zr as r};
