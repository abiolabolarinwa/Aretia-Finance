import{r as i,S as T,aC as V,aF as d,aG as z,aH as E,aI as U,aJ as L,j as r,aK as p,b as v}from"./index-QN0DldmJ.js";import{a as R,n as q}from"./ModalHeader-B2GufAOu-BoG9ibNW.js";import{r as D}from"./PhoneCountryDropdown-ByTf_otu-D3nsBTsd.js";import{n as I}from"./Chip-CZKIKt9K-BrJNrgEG.js";const O=i.forwardRef(((e,w)=>{let c=T(),[y,C]=i.useState(!1),{accountType:k}=V(),[n,s]=i.useState(""),[a,S]=i.useState(e.defaultCountry??(c==null?void 0:c.intl.defaultCountry)??"US"),$=d(n,a),h=z(a),j=E(a),N=U(a),g=!$,[x,b]=i.useState(!1),P=N.length,f=o=>{let t=o.target.value;S(t),s(""),e.onChange&&e.onChange({rawPhoneNumber:n,qualifiedPhoneNumber:p(n,t),countryCode:t,isValid:d(n,a)})},m=(o,t)=>{try{let l=o.replace(/\D/g,"")===n.replace(/\D/g,"")?o:h.input(o);s(l),e.onChange&&e.onChange({rawPhoneNumber:l,qualifiedPhoneNumber:p(o,t),countryCode:t,isValid:d(o,t)})}catch(l){console.error("Error processing phone number:",l)}},u=()=>{b(!0);let o=p(n,a);e.onSubmit({rawPhoneNumber:n,qualifiedPhoneNumber:o,countryCode:a,isValid:d(n,a)}).finally((()=>b(!1)))};return i.useEffect((()=>{if(e.defaultValue){let o=L(e.defaultValue);h.reset(),f({target:{value:o.countryCode}}),m(o.phone,o.countryCode)}}),[e.defaultValue]),r.jsxs(r.Fragment,{children:[r.jsx(B,{children:r.jsxs(F,{$callingCodeLength:P,$stacked:e.stacked,children:[r.jsx(D,{value:a,onChange:f}),r.jsx("input",{ref:w,id:"phone-number-input",className:"login-method-button",type:"tel",placeholder:j,onFocus:()=>C(!0),onChange:o=>{m(o.target.value,a)},onKeyUp:o=>{o.key==="Enter"&&u()},value:n,autoComplete:"tel"}),k!=="phone"||y||e.hideRecent?e.stacked||e.noIncludeSubmitButton?r.jsx("span",{}):r.jsx(R,{isSubmitting:x,onClick:u,disabled:g,children:"Submit"}):r.jsx(I,{color:"gray",children:"Recent"})]})}),e.stacked&&!e.noIncludeSubmitButton?r.jsx(q,{loading:x,loadingText:null,onClick:u,disabled:g,children:"Submit"}):null]})}));let B=v.div`
  width: 100%;
`,F=v.label`
  --country-code-dropdown-width: calc(54px + calc(12 * ${e=>e.$callingCodeLength}px));
  --phone-input-extra-padding-left: calc(12px + calc(3 * ${e=>e.$callingCodeLength}px));
  display: block;
  position: relative;
  width: 100%;

  /* Tablet and Up */
  @media (min-width: 441px) {
    --country-code-dropdown-width: calc(52px + calc(10 * ${e=>e.$callingCodeLength}px));
  }

  && > select {
    font-size: 16px;
    height: 24px;
    position: absolute;
    margin: 13px calc(var(--country-code-dropdown-width) / 4);
    line-height: 24px;
    width: var(--country-code-dropdown-width);
    background-color: var(--privy-color-background);
    background-size: auto;
    background-position-x: right;
    cursor: pointer;

    /* Tablet and Up */
    @media (min-width: 441px) {
      font-size: 14px;
      width: var(--country-code-dropdown-width);
    }

    :focus {
      outline: none;
      box-shadow: none;
    }
  }

  && > input {
    font-size: 16px;
    line-height: 24px;
    color: var(--privy-color-foreground);

    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;

    padding: 12px 88px 12px
      calc(var(--country-code-dropdown-width) + var(--phone-input-extra-padding-left));
    padding-right: ${e=>e.$stacked?"16px":"88px"};
    flex-grow: 1;
    background: var(--privy-color-background);
    border: 1px solid var(--privy-color-foreground-4);
    border-radius: var(--privy-border-radius-md);
    width: 100%;

    :focus {
      outline: none;
      border-color: var(--privy-color-accent);
    }

    :autofill,
    :-webkit-autofill {
      background: var(--privy-color-background);
    }

    /* Tablet and Up */
    @media (min-width: 441px) {
      font-size: 14px;
      padding-right: 78px;
    }
  }

  && > :last-child {
    right: 16px;
    position: absolute;
    top: 50%;
    transform: translate(0, -50%);
  }

  && > button:last-child {
    right: 0;
    line-height: 24px;
    padding: 13px 17px;

    :focus {
      outline: none;
      border-color: var(--privy-color-accent);
    }
  }

  && > input::placeholder {
    color: var(--privy-color-foreground-3);
  }
`;export{O as v};
