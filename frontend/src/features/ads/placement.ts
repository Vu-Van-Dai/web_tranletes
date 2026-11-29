import type { AdPage, AdSlot, AdUnit } from '@/types/api';
import { isAdcashBanner, isDirectBanner } from './providers';
import { parseDirectTag } from './directCreative';
export function dimensions(u:AdUnit):{width:number;height:number}|null {
  if(u.width&&u.height)return {width:u.width,height:u.height};
  const h=u.html??'',w=h.match(/['"]?width['"]?\s*:\s*(\d{2,4})\b/i),y=h.match(/['"]?height['"]?\s*:\s*(\d{2,4})\b/i);
  return w&&y?{width:Number(w[1]),height:Number(y[1])}:null;
}
/** Text-only sponsored links are not visual banner inventory. */
export function isVisualBanner(u:AdUnit):boolean {
  return u.format==='banner'&&adKind(u)!=='smartlink'&&
    (isAdcashBanner(u)||!!(u.imageUrl&&u.targetUrl)||!!(u.html&&!standaloneLink(u.html)));
}
export function fitsSlot(u:AdUnit,slot:AdSlot,width:number,viewport:number):boolean {
  if(!u.enabled||!isVisualBanner(u)||!u.slots?.includes(slot)||width<=0)return false;
  if(u.device==='mobile'&&viewport>=768||u.device==='desktop'&&viewport<768)return false;
  const d=dimensions(u);
  if(slot==='side_left'||slot==='side_right')return viewport>=1700&&!!d&&d.width<=width&&d.height<=600;
  return !d||d.width<=width;
}
// Each network HTML tag gets a single deterministic position per document.
const slotOrder:Record<AdPage,AdSlot[]>={
  home:['home_middle','home_extra','home_top','site_top','site_bottom','side_left','side_right'],
  comic:['comic_chapters','comic_top','site_top','site_bottom','side_left','side_right'],
  browse:['browse_top','site_top','site_bottom','side_left','side_right'],
  house:['house_top','site_top','site_bottom','side_left','side_right'],
  reader:['reader_top','reader_bottom'],library:[],other:[]
};
export function assignedBannerSlot(u:AdUnit,page:AdPage):AdSlot|undefined {
  if(u.format!=='banner')return undefined;
  if(isAdcashBanner(u))return slotOrder[page].find(slot=>u.slots?.includes(slot));
  if(!u.html||!/<script\b/i.test(u.html))return undefined;
  return slotOrder[page].find(slot=>u.slots?.includes(slot));
}
/** Reserve a distinct footer tag when multiple tags otherwise compete for
 * the same earlier slot. Only use configured positions, never duplicate a tag. */
export function footerBannerReservation(units:AdUnit[],page:AdPage,viewport:number):string|undefined {
  if(!slotOrder[page].includes('site_bottom')||viewport<=0)return undefined;
  const candidates=units.filter(u=>u.enabled&&isVisualBanner(u)&&(isAdcashBanner(u)||!!u.html&&/<script\b/i.test(u.html))&&
    !(u.device==='mobile'&&viewport>=768)&&!(u.device==='desktop'&&viewport<768));
  const creativeKey=(u:AdUnit)=>isAdcashBanner(u)?'adcash:'+u.placementId:(u.html??'unit:'+u.id);
  const unique=candidates.filter((u,i)=>candidates.findIndex(v=>creativeKey(v)===creativeKey(u))===i);
  if(unique.some(u=>assignedBannerSlot(u,page)==='site_bottom'))return undefined;
  // Keep the working Native Banner in its earlier slot whenever possible.
  const ordered=[...unique].sort((a,b)=>Number(/native/i.test(a.name))-Number(/native/i.test(b.name)));
  return ordered.find(u=>!!assignedBannerSlot(u,page)&&u.slots?.includes('site_bottom')&&
    (dimensions(u)?.width??0)<=Math.max(0,viewport-50)&&
    unique.some(v=>v.id!==u.id&&assignedBannerSlot(v,page)===assignedBannerSlot(u,page)&&
      (dimensions(v)?.width??0)<=Math.max(0,viewport-50)))?.id;
}
export function isKnownAdsterraTag(u:AdUnit):boolean {
  return u.provider==='adsterra'&&u.format==='banner'&&/https:\/\/bauval\.org\/(?:21|22)\/[a-f0-9]{32}/i.test(u.html??'');
}
export const PUBLIC_AD_PAGES:AdPage[]=['home','browse','comic','reader','house'];
// Only provider-issued HilltopAds Popunder Direct URL or direct sponsorships.
// Third-party URL must be confirmed by publisher to support this usage.
export function eligibleOnClickLink(u:AdUnit):boolean {
  if(u.format!=='newtab'||(u.provider!=='hilltopads'&&u.provider!=='direct')||!u.targetUrl)return false;
  try{const url=new URL(u.targetUrl);return url.protocol==='https:'&&!url.username&&!url.password;}catch{return false;}
}
export function isPublicContentClick(target:Element):boolean {
  if(target.closest('[data-ad], [data-ad-exclude], input, textarea, select, form, [contenteditable], [disabled], [aria-disabled="true"]'))return false;
  const anchor=target.closest('a[href]');
  if(anchor){
    const href=anchor.getAttribute('href')??'';
    if(anchor.hasAttribute('download')||anchor.getAttribute('target')==='_blank')return false;
    return /^\/(?:truyen|doc|the-loai|nhom-dich)(?:\/|[?#]|$)/.test(href)||/^\/(?:[?#].*)?$/.test(href);
  }
  return target.closest('[data-ad-trigger]')!==null;
}
export function weightedPick<T extends {weight?:number|null}>(units:T[],seed:number):T|undefined {
  const weights=units.map(u=>Math.max(1,Math.min(100,u.weight??1)));
  let x=Math.max(0,Math.min(0.999999999,seed))*weights.reduce((a,b)=>a+b,0);
  for(let i=0;i<units.length;i++){x-=weights[i]!;if(x<0)return units[i];}
  return units[0];
}
export function standaloneLink(html:string|null):{href:string;label:string}|null {
  if(!html)return null;
  const t=document.createElement('template');t.innerHTML=html.trim();
  const a=t.content.firstElementChild;
  if(t.content.childNodes.length!==1||!(a instanceof HTMLAnchorElement)||a.children.length||!/^https:\/\//i.test(a.getAttribute('href')??''))return null;
  if([...a.attributes].some(x=>!['href','target','rel','title','class'].includes(x.name)))return null;
  return {href:a.href,label:a.textContent?.trim()||'Xem quảng cáo'};
}
export type AdDiagnosticState='loading'|'element'|'no-element'|'script-error'|'injected'|'invalid-tag'|'duplicate'|'sync-limit'|'fallback'|'approval-required'|'library-error'|'zone-error';
type State=AdDiagnosticState;
export const diagnosticLabel:Record<State,string> = {
  loading:'Đang nạp',element:'Có phần tử quảng cáo (chưa xác nhận impression)', 'no-element':'Không phát hiện nội dung', 'script-error':'Lỗi tải script',injected:'Đã nạp mã mạng', 'invalid-tag':'Tag không tương thích',duplicate:'Trùng mã hoặc container', 'sync-limit':'Đã có banner đồng bộ trong tài liệu',fallback:'Đang dùng quảng cáo dự phòng','approval-required':'Tag Adsterra cần xác minh chế độ trực tiếp hoặc mã tương thích iframe','library-error':'Không tải được thư viện Adcash','zone-error':'Không khởi chạy được Adcash Display Zone'
};
/** Single external script from the provider; preserve all supplied attributes. */
export function singleNetworkScript(html:string|null):HTMLScriptElement|null {
  if(!html)return null;
  const t=document.createElement('template');t.innerHTML=html.trim();
  const node=t.content.firstElementChild;
  if(t.content.childNodes.length!==1||!(node instanceof HTMLScriptElement)||node.text.trim()||!/^https:\/\//i.test(node.getAttribute('src')??''))return null;
  try{const url=new URL(node.getAttribute('src')!);if(url.username||url.password||url.protocol!=='https:')return null;}catch{return null;}
  return node;
}
export function adsterraScriptPosition(u:AdUnit): 'head'|'body'|null {
  if(u.provider!=='adsterra'||u.format!=='script')return null;
  const script=singleNetworkScript(u.html);
  if(!script)return null;
  const url=new URL(script.getAttribute('src')!);
  // The two official tag families supplied by the publisher, without hardcoding account keys.
  if(url.hostname==='abscloud.org'&&/^\/1\/[a-f0-9]{32}$/i.test(url.pathname))return 'head';
  if(url.hostname==='bauval.org'&&/^\/14\/[a-f0-9]{32}$/i.test(url.pathname))return 'body';
  // Provider domains may change; use the explicit configured name for other single-script tags.
  if(/popunder/i.test(u.name))return 'head';
  if(/social\s*bar/i.test(u.name))return 'body';
  return null;
}
export function adKind(u:AdUnit): 'popunder'|'socialbar'|'smartlink'|'other' {
  if(u.provider==='hilltopads'||u.provider==='clickadu'){
    if(/popunder|onclick|tab[ -]?up|clickunder/i.test(u.name))return 'popunder';
    if(/social\s*bar|in[ -]?page/i.test(u.name))return 'socialbar';
    return 'other';
  }
  if(u.provider!=='adsterra')return 'other';
  const position=adsterraScriptPosition(u);
  if(position==='head')return 'popunder';
  if(position==='body')return 'socialbar';
  if(/popunder/i.test(u.name))return 'popunder';
  if(/social\s*bar/i.test(u.name))return 'socialbar';
  if(/smartlink/i.test(u.name))return 'smartlink';
  return 'other';
}
// Draft only: don't approve or enable a third-party script automatically.
export function suggestedPopunderTest(u:AdUnit):AdUnit {
  const kind=adKind(u);
  if(kind==='smartlink'||kind==='socialbar')return {...u,enabled:false};
  if(kind==='popunder'&&(u.format==='script'||eligibleOnClickLink(u)))return {...u,pages:[...PUBLIC_AD_PAGES],delaySeconds:0,frequencyMinutes:2,trigger:'content'};
  return u;
}
// A fallback must already be configured in this slot and be a direct image creative,
// not another paid network request. Never retry a failed script to generate impressions.
export function imageFallback(units:AdUnit[],failedId:string,seed:number):AdUnit|undefined {
  return weightedPick(units.filter(u=>u.id!==failedId&&u.provider==='direct'&&!!u.imageUrl&&!!u.targetUrl&&!u.html),seed);
}
/** The caller makes at most one fallback attempt per primary creative. */
export function bannerFallback(eligible:AdUnit[], failedId:string, seed:number):AdUnit|undefined {
  const failed = eligible.find(u => u.id === failedId);
  const alternatives = eligible.filter(u => u.id !== failedId && u.provider !== failed?.provider &&
    (!u.html || u.html !== failed?.html));
  return weightedPick(alternatives, seed) ?? imageFallback(eligible, failedId, seed);
}
export type AdDiagnostic={state:State;at:number;slot:string};
const KEY='rn_ad_diagnostics_v1';
export function readDiagnostics():Record<string,AdDiagnostic>{
  try{const value=JSON.parse(localStorage.getItem(KEY)??'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}
}
export function noteAd(id:string,slot:string,state:State){
  try{const data=readDiagnostics();data[id]={slot,state,at:Date.now()};localStorage.setItem(KEY,JSON.stringify(Object.fromEntries(Object.entries(data).sort((a,b)=>b[1].at-a[1].at).slice(0,50))));}catch{/* optional local diagnostics */}
}
export function suggestedAdsterraLayout(u:AdUnit):AdUnit{
  if(u.provider!=='adsterra')return u;
  const d=dimensions(u);
  if(u.format==='banner'&&d){
    const choices:Record<string,{slot:AdSlot;device:'mobile'|'desktop'|'all'}>={
      '728x90':{slot:'site_top',device:'desktop'},'320x50':{slot:'site_top',device:'mobile'},
      '300x250':{slot:'home_extra',device:'all'},'468x60':{slot:'comic_chapters',device:'all'},
      '160x600':{slot:'side_left',device:'desktop'},'160x300':{slot:'side_right',device:'desktop'}
    };
    const c=choices[d.width+'x'+d.height];
    if(c)return {...u,slots:[c.slot],device:c.device,width:d.width,height:d.height};
  }
  if(u.format==='banner'&&/native/i.test(u.name))return {...u,slots:['home_middle']};
  if(u.format==='banner'&&/smartlink/i.test(u.name))return {...u,slots:[]};
  return u;
}

// Runtime cooldown for provider-supported Direct URL navigation clicks.
// Persisted frequencyMinutes remains an integer for other ad formats.
export const ONCLICK_SECONDS=30;
export function onClickDeadlineFrom(last:number):number {return last+ONCLICK_SECONDS*1000;}
/** Draft only: retain tags and approvals, assign distinct banner placements. */
export function suggestedHilltopLayout(u:AdUnit):AdUnit {
  const kind=adKind(u);
  if(u.provider==='adsterra'&&(kind==='smartlink'||kind==='popunder'||kind==='socialbar'))return {...u,enabled:false};
  if(u.provider==='adsterra'&&u.format==='banner'&&/native/i.test(u.name))return {...u,slots:['home_middle','comic_chapters','reader_bottom']};
  // Keep the top slot reserved for distinct Hilltop tags in this preset.
  if(u.provider==='adsterra'&&u.format==='banner'&&u.slots?.includes('site_top')){
    const slots=u.slots.filter(slot=>slot!=='site_top');
    return {...u,slots,enabled:slots.length>0&&u.enabled};
  }
  if(u.provider!=='hilltopads')return u;
  if(eligibleOnClickLink(u))return {...u,pages:[...PUBLIC_AD_PAGES],delaySeconds:0,frequencyMinutes:u.frequencyMinutes??2,trigger:'content'};
  if(u.format==='banner'){
    const d=dimensions(u);
    if(u.placementId==='7669125'||/300\s*[x×]\s*250|banner desktop/i.test(u.name)||d?.width===300&&d.height===250)return {...u,slots:['site_top'],device:'desktop',width:300,height:250};
    if(u.placementId==='7669141'||/300\s*[x×]\s*100|banner mobile/i.test(u.name)||d?.width===300&&d.height===100)return {...u,slots:['site_top'],device:'mobile',width:300,height:100};
  }
  if(u.format==='script'||u.format==='popup')return {...u,enabled:false};
  return u;
}

/** Plan once per viewport/page using the actual configured slots. A tag, source URL,
 * container ID and the global synchronous script budget cannot be allocated twice.
 * The second pass reserves at most one distinct-provider fallback per slot. */
export function planBanners(units:AdUnit[],page:AdPage,viewport:number,seed:number):Partial<Record<AdSlot,AdUnit[]>> {
  const result:Partial<Record<AdSlot,AdUnit[]>>={};
  if(viewport<=0)return result;
  const order=slotOrder[page];
  const slots=page==='home'?(['home_middle','site_top','site_bottom','home_extra','home_top','side_left','side_right'] as AdSlot[]):order;
  const width=(s:AdSlot)=>s==='side_left'||s==='side_right'?162:Math.max(0,Math.min(viewport,s==='reader_top'||s==='reader_bottom'?900:1280)-(viewport<640?50:66));
  const inventory=units.filter(u=>u.enabled&&isVisualBanner(u)&&(!isKnownAdsterraTag(u)||isDirectBanner(u))).flatMap(u=>{
    const allowed=slots.filter(s=>fitsSlot(u,s,width(s),viewport));
    if(!allowed.length)return [];
    let keys=[u.id,...(u.html?['html:'+u.html]:[])],sync=false;
    if(isAdcashBanner(u)){
      keys.push('adcash-zone:'+u.placementId);
    }else if(isDirectBanner(u)){
      try{const tag=parseDirectTag(u.html!,u.provider);sync=tag.sync;keys=[...keys,...tag.urls.map(v=>'src:'+v),...[...tag.template.content.querySelectorAll('[id]')].map(v=>'container:'+v.id)];}catch{return [];}
    }
    return [{u,allowed,keys,sync}];
  });
  const used=new Set<string>();
  let syncUsed=false;
  const available=(v:typeof inventory[number])=>!v.keys.some(k=>used.has(k))&&(!v.sync||!syncUsed);
  const take=(v:typeof inventory[number])=>{v.keys.forEach(k=>used.add(k));syncUsed ||= v.sync;};
  for(const slot of slots){
    const candidates=inventory.filter(v=>v.allowed.includes(slot)&&available(v));
    if(!candidates.length)continue;
    const preferred=slot==='home_middle'?candidates.filter(v=>/native/i.test(v.u.name)): [];
    const pool=preferred.length?preferred:candidates;
    const min=Math.min(...pool.map(v=>v.allowed.length));
    const narrow=pool.filter(v=>v.allowed.length===min);
    const selected=weightedPick(narrow.map(v=>({...v,weight:v.u.weight})),seed);
    if(selected){take(selected);result[slot]=[selected.u];}
  }
  for(const slot of slots){
    const primary=result[slot]?.[0];if(!primary)continue;
    const candidates=inventory.filter(v=>v.allowed.includes(slot)&&available(v)&&v.u.provider!==primary.provider);
    const selected=weightedPick(candidates.map(v=>({...v,weight:v.u.weight})),seed);
    if(selected){take(selected);result[slot]!.push(selected.u);}
  }
  return result;
}

/** Rotation by least recently attempted eligible unit, with weights only breaking ties.
 * Callers must enforce the one-network-per-document rule and provider frequency caps. */
/** Prefer an approved official page-click Popunder tag when it is due. Direct URLs
 * remain a navigation-only alternative. The caller supplies eligible, due units;
 * never attach a paid Direct URL to blank areas or stack two popup listeners. */
export function isPageClickPopunder(u:AdUnit):boolean {
  return u.format==='script'&&u.scriptApproved===true&&!!u.html&&
    ((u.provider==='adsterra'&&adsterraScriptPosition(u)==='head'&&adKind(u)==='popunder')||
     (u.provider==='hilltopads'&&adKind(u)==='popunder'));
}
// Only an official, provider-configured tag may use this scope. A selector marker
// is not a sandbox and cannot constrain an unmodified global vendor listener.
export function isVerifiedBackgroundPopunder(u:AdUnit):boolean {
  return u.trigger==='background'&&u.provider==='adsterra'&&isPageClickPopunder(u);
}
// Adsterra's original page-wide Popunder and HilltopAds content Direct URL may
// be enabled together. Keep at most one opaque network script; the browser and
// vendor control actual popup delivery. No synthetic clicks or retry logic.
export function isAdsterraPagePopunder(u:AdUnit):boolean {
  return u.provider==='adsterra'&&isPageClickPopunder(u);
}
export function contentDirectForDelivery(delivery:AdUnit|undefined, units:AdUnit[], last:(id:string)=>number,seed:number):AdUnit|undefined {
  if(!delivery)return undefined;
  if(eligibleOnClickLink(delivery))return delivery;
  if(!isAdsterraPagePopunder(delivery))return undefined;
  return chooseNetworkUnit(units.filter(u=>u.provider==='hilltopads'&&eligibleOnClickLink(u)),last,seed);
}
export type HilltopOverlayLane = 'inpage' | 'video';
// Explicitly named, approved HilltopAds MultiTag script zones only. The provider
// still controls the formats inside each MultiTag (which can include Popup).
export function hilltopOverlayLane(u:AdUnit):HilltopOverlayLane|null {
  if(!u.enabled||u.provider!=='hilltopads'||u.format!=='script'||!u.scriptApproved||!u.html||!/multi[ -]?tag/i.test(u.name)||adKind(u)==='popunder')return null;
  if(/in[ -]?page/i.test(u.name)&&!/video|vast/i.test(u.name))return 'inpage';
  if(/video|vast/i.test(u.name)&&!/in[ -]?page/i.test(u.name))return 'video';
  return null;
}
export function chooseHilltopOverlays(units:AdUnit[],due:(u:AdUnit)=>boolean,last:(id:string)=>number,seed:number,viewport:number):AdUnit[] {
  const eligible=units.filter(u=>hilltopOverlayLane(u)!==null&&due(u)&&!(u.device==='mobile'&&viewport>=768)&&!(u.device==='desktop'&&viewport<768));
  const selected:AdUnit[]=[];
  for(const lane of ['inpage','video'] as const){
    const pick=chooseNetworkUnit(eligible.filter(u=>hilltopOverlayLane(u)===lane&&!selected.some(v=>v.id===u.id||v.html===u.html||(!!v.placementId&&v.placementId===u.placementId))),last,seed);
    if(pick)selected.push(pick);
  }
  return selected;
}
export type IndependentScriptLane = HilltopOverlayLane | 'adsterra-popunder';
export function independentScriptLane(u:AdUnit):IndependentScriptLane|null {
  if(u.enabled&&isAdsterraPagePopunder(u))return 'adsterra-popunder';
  return hilltopOverlayLane(u);
}
export function independentScriptMinutes(u:AdUnit):number {
  return independentScriptLane(u)==='adsterra-popunder'?Math.max(1,u.frequencyMinutes??30):u.frequencyMinutes??0;
}
export function chooseIndependentScripts(units:AdUnit[],due:(u:AdUnit)=>boolean,last:(id:string)=>number,seed:number,viewport:number):AdUnit[] {
  const eligible=units.filter(u=>independentScriptLane(u)!==null&&due(u)&&!(u.device==='mobile'&&viewport>=768)&&!(u.device==='desktop'&&viewport<768));
  const adsterra=chooseNetworkUnit(eligible.filter(u=>independentScriptLane(u)==='adsterra-popunder'),last,seed);
  const overlays=chooseHilltopOverlays(eligible.filter(u=>!adsterra||u.id!==adsterra.id&&u.html!==adsterra.html),due,last,seed,viewport);
  return adsterra?[adsterra,...overlays]:overlays;
}
// Reserve the primary channel for a navigation Direct URL when Adsterra
// Popunder is configured, regardless of that script's current cooldown.
export function primaryNetworkChoices(units:AdUnit[]):AdUnit[] {
  const adsterra=units.some(u=>independentScriptLane(u)==='adsterra-popunder');
  return units.filter(u=>!independentScriptLane(u)&&(eligibleOnClickLink(u)||(!adsterra&&u.format==='script')));
}
export function chooseNetworkDelivery(units:AdUnit[],last:(id:string)=>number,seed:number):AdUnit|undefined {
  units=units.filter(u=>!hilltopOverlayLane(u));
  const adsterra=units.filter(isAdsterraPagePopunder);
  const pageClick=units.filter(isPageClickPopunder);
  return chooseNetworkUnit(adsterra.length?adsterra:pageClick.length?pageClick:units,last,seed);
}

export function chooseNetworkUnit(units:AdUnit[],last:(id:string)=>number,seed:number):AdUnit|undefined {
  if(!units.length)return undefined;
  const oldest=Math.min(...units.map(u=>last(u.id)));
  return weightedPick(units.filter(u=>last(u.id)===oldest),seed);
}

/** Expand candidate slots explicitly in an admin draft; never approve or enable inventory. */
export function suggestedMultiProviderLayout(u:AdUnit):AdUnit {
  if(adKind(u)==='smartlink')return {...u,enabled:false,slots:[]};
  if(!isVisualBanner(u))return u;
  const d=dimensions(u);
  if(d&&d.width<=160&&d.height>=300)return {...u,slots:[d.height>=600?'side_left':'side_right'],device:'desktop'};
  const common:AdSlot[]=['site_top','home_top','home_middle','home_extra','site_bottom','comic_top','comic_chapters','browse_top','house_top','reader_top','reader_bottom'];
  return {...u,slots:common};
}
