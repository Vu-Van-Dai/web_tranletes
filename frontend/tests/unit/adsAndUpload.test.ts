import { isAdcashBanner, isAllowedAdUnit, isDirectBanner, requiresDirectScript } from '@/features/ads/providers';
import { mountAdcashBanner, parseDirectTag } from '@/features/ads/directCreative';
import type { AdUnit } from '@/types/api';
import { describe, expect, it, vi } from 'vitest';
import { AD_TRIGGER_SELECTOR, isAdFreePath, pageGroupOf } from '@/features/ads/Ads';
import { comicLink, chapterLink, chapterRoute } from '@/app/paths';
import { chapterNumberFromName } from '@/features/house/BulkUploadDialog';

describe('public URL compatibility', () => {
  it('keeps old API responses usable and preserves decimal chapters', () => {
    expect(comicLink({ id: 'abc', slug: 'ten' })).toBe('/truyen/abc/ten');
    const comic = {id:'abc',slug:'ten',publicPath:'/truyen/nhom/ten'};
    expect(comicLink(comic)).toBe(comic.publicPath);
    expect(chapterLink({id:'def',number:1.5},comic)).toBe('/doc/nhom/ten/chuong-1.5');
    expect(chapterRoute('/doc/nhom/ten/chuong-1.5')).toEqual({house:'nhom',slug:'ten',number:'1.5'});
  });
});
describe('ad placement', () => {
  it('keeps the house workspace and the admin console ad-free', () => {
    expect(isAdFreePath('/quan-ly-nhom')).toBe(true);
    expect(isAdFreePath('/quan-ly-nhom/truyen/abc')).toBe(true);
    expect(isAdFreePath('/quan-tri/cai-dat')).toBe(true);
    expect(isAdFreePath('/')).toBe(false);
    expect(isAdFreePath('/doc/123')).toBe(false);
    expect(isAdFreePath('/quan-tri-vien')).toBe(false);
    for (const path of ['/dang-nhap', '/dang-ky', '/tu-truyen', '/lien-he']) expect(isAdFreePath(path)).toBe(true);
  });

  it('maps public URLs to page groups', () => {
    expect(pageGroupOf('/')).toBe('home');
    expect(pageGroupOf('/doc/0193')).toBe('reader');
    expect(pageGroupOf('/truyen/0193/ten-truyen')).toBe('comic');
    expect(pageGroupOf('/truyen')).toBe('browse');
    expect(isAdFreePath('/tim-kiem')).toBe(false);
    expect(pageGroupOf('/tim-kiem')).toBe('browse');
    expect(pageGroupOf('/the-loai/hai-huoc')).toBe('browse');
    expect(pageGroupOf('/nhom-dich/rong-nho')).toBe('house');
    expect(pageGroupOf('/tu-truyen')).toBe('library');
    expect(pageGroupOf('/dang-nhap')).toBe('other');
  });
});

describe('bulk upload chapter numbers', () => {
  it.each([
    ['Chapter 12.zip', 12],
    ['ch_012.5.cbz', 12.5],
    ['Chương 7 - Gặp lại.zip', 7],
    ['Tu ke bat chuoc - chap 3.zip', 3],
    ['15.zip', 15],
    ['Truyen 2 phan 4.zip', 4],
    ['10,5.zip', 10.5],
    ['khong-co-so.zip', null],
  ])('%s → %s', (name, expected) => {
    expect(chapterNumberFromName(name)).toBe(expected);
  });
});

describe('new-tab ad triggers', () => {
  it('treats story links, chapter links and marked buttons as content clicks', () => {
    document.body.innerHTML = `
      <a id="story" href="/truyen/0193/ten"><span id="inner">Truyện</span></a>
      <a id="chapter" href="/doc/0193">Chương 1</a>
      <a id="browse" href="/truyen">Danh sách</a>
      <button id="follow" data-ad-trigger>Theo dõi</button>
      <button id="theme">Đổi nền</button>`;
    const hit = (id: string) => document.getElementById(id)!.closest(AD_TRIGGER_SELECTOR) !== null;
    expect(hit('story')).toBe(true);
    expect(hit('inner')).toBe(true);
    expect(hit('chapter')).toBe(true);
    expect(hit('follow')).toBe(true);
    expect(hit('browse')).toBe(false);
    expect(hit('theme')).toBe(false);
  });
});

describe('ad provider controls', () => {
  const script = { id:'script',enabled:true,format:'script',provider:'custom',scriptApproved:true } as AdUnit;
  const config = {enabled:true,units:[script]};
  it('requires global and per-script permission and respects the provider kill switch', () => {
    expect(isAllowedAdUnit(config,script)).toBe(false);
    expect(isAllowedAdUnit({...config,allowDirectScripts:true},script)).toBe(true);
    expect(isAllowedAdUnit({...config,allowDirectScripts:true,providerEnabled:{custom:false}},script)).toBe(false);
    expect(isAllowedAdUnit({...config,allowDirectScripts:true},{...script,scriptApproved:false})).toBe(false);
  });
});

describe('approved direct banners', () => {
  const banner = {id:'bn',enabled:true,format:'banner',provider:'adsterra',html:'<script async src="https://example.com/ad.js"></script><div id="container"></div>',scriptApproved:true} as AdUnit;
  it('defaults to isolation, requires global permission for direct execution', () => {
    expect(isDirectBanner(banner)).toBe(true);
    expect(requiresDirectScript(banner)).toBe(true);
    expect(isAllowedAdUnit({enabled:true,units:[banner]},banner)).toBe(false);
    expect(isAllowedAdUnit({enabled:true,units:[banner],allowDirectScripts:true},banner)).toBe(true);
    expect(isAllowedAdUnit({enabled:true,units:[banner],allowDirectScripts:true,providerEnabled:{adsterra:false}},banner)).toBe(false);
    expect(isAllowedAdUnit({enabled:true,units:[banner]},{...banner,scriptApproved:false})).toBe(true);
  });
  it('accepts official async and sync tag shapes, rejects duplicate and non-HTTPS scripts', () => {
    expect(parseDirectTag(banner.html!).sync).toBe(false);
    expect(parseDirectTag('<script>atOptions={}</script><script src="https://example.com/ad.js"></script>').sync).toBe(true);
    expect(() => parseDirectTag('<script src="http://example.com/ad.js"></script>')).toThrow();
    expect(() => parseDirectTag('<script src="https://example.com/ad.js"></script><script src="https://example.com/ad.js"></script>')).toThrow();
    expect(() => parseDirectTag('<div><script src="https://example.com/ad.js"></script></div>')).toThrow();
  });
});

import { dimensions, fitsSlot, weightedPick, standaloneLink, suggestedAdsterraLayout } from '@/features/ads/placement';
describe('Adcash Display zones', () => {
  const banner = {
    id: 'adcash-display-test', name: 'Adcash Display', provider: 'adcash', format: 'banner',
    enabled: true, scriptApproved: true, placementId: '12501966',
    width: 300, height: 250, slots: ['reader_bottom'], html: null, imageUrl: null, targetUrl: null,
  } as AdUnit;

  it('requires a numeric Zone ID and both direct-script approval gates', () => {
    expect(isAdcashBanner(banner)).toBe(true);
    expect(isDirectBanner(banner)).toBe(true);
    expect(requiresDirectScript(banner)).toBe(true);
    expect(isAllowedAdUnit({enabled:true,units:[banner]},banner)).toBe(false);
    expect(isAllowedAdUnit({enabled:true,units:[banner],allowDirectScripts:true},banner)).toBe(true);
    expect(isAllowedAdUnit({enabled:true,units:[banner],allowDirectScripts:true,providerEnabled:{adcash:false}},banner)).toBe(false);
    const malformed = {...banner, placementId:'dngpgvphye'};
    expect(isAdcashBanner(malformed)).toBe(false);
    expect(isAllowedAdUnit({enabled:true,units:[malformed],allowDirectScripts:true},malformed)).toBe(false);
  });

  it('allocates the Display zone to its configured reader slot without parsing HTML', () => {
    expect(isVisualBanner(banner)).toBe(true);
    expect(assignedBannerSlot(banner,'reader')).toBe('reader_bottom');
    const plan = planBanners([banner],'reader',1280,0);
    expect(plan.reader_bottom?.[0]?.id).toBe(banner.id);
    expect(plan.reader_top).toBeUndefined();
  });

  it('calls the official shared aclib API with a scoped render container and rejects duplicate zones', async () => {
    const host = document.createElement('div');
    host.id = 'adcash-display-test-container';
    document.body.appendChild(host);
    const runBanner = vi.fn();
    window.aclib = { runBanner };
    const beforeRun = vi.fn();
    const onFailure = vi.fn();
    try {
      const ok = await mountAdcashBanner(host,'adcash-display-test','987654321','#adcash-display-test-container',
        new AbortController().signal,beforeRun,onFailure);
      expect(ok).toBe(true);
      expect(runBanner).toHaveBeenCalledWith({zoneId:'987654321',renderIn:'#adcash-display-test-container'});
      expect(beforeRun).toHaveBeenCalledOnce();
      expect(host.dataset.rnAdcashZone).toBe('987654321');

      const duplicate = document.createElement('div');
      document.body.appendChild(duplicate);
      const second = await mountAdcashBanner(duplicate,'adcash-display-test-duplicate','987654321','#duplicate',
        new AbortController().signal,vi.fn(),onFailure);
      expect(second).toBe(false);
      expect(onFailure).toHaveBeenCalledWith('duplicate');
      duplicate.remove();
    } finally {
      host.remove();
      delete window.aclib;
    }
  });
});

describe('responsive ad slots',()=>{
  const wide={id:'wide',name:'Banner 728x90',format:'banner',provider:'adsterra',enabled:true,scriptApproved:false,html:"<script>atOptions={'width':728,'height':90}</script>",slots:['home_top']} as AdUnit;
  it('reads fixed dimensions and preserves approval while assigning a desktop slot',()=>{
    expect(dimensions(wide)).toEqual({width:728,height:90});
    const result=suggestedAdsterraLayout(wide);
    expect(result.slots).toEqual(['site_top']);
    expect(result.scriptApproved).toBe(false);
    expect(fitsSlot(result,'site_top',340,390)).toBe(false);
    expect(fitsSlot(result,'site_top',1000,1280)).toBe(true);
  });
  it('requires enough space for side rails',()=>{
    const rail={...wide,width:160,height:600,slots:['side_left']} as AdUnit;
    expect(fitsSlot(rail,'side_left',162,1600)).toBe(false);
    expect(fitsSlot(rail,'side_left',162,1700)).toBe(true);
  });
  it('rotates by relative weight and recognizes only an explicit safe link',()=>{
    expect(weightedPick([{id:'a',weight:1},{id:'b',weight:3}],0.5)?.id).toBe('b');
    expect(standaloneLink('<a href="https://example.com">Ad</a>')?.label).toBe('Ad');
    expect(standaloneLink('<a href="https://example.com" onclick="alert(1)">Ad</a>')).toBeNull();
  });
});

import { directTagKind } from '@/features/ads/directCreative';
import { adKind, suggestedPopunderTest, imageFallback } from '@/features/ads/placement';
describe('network ad compatibility',()=>{
  it('allows independent async option queues while keeping sync/global configs conservative',()=>{
    expect(directTagKind('<script>atAsyncOptions.push({key:"a"})</script><script async src="//example.com/a.js"></script><div id="a"></div>')).toBe('async');
    expect(directTagKind('<script>atOptions={}</script><script async src="https://example.com/a.js"></script>')).toBe('sync');
    expect(directTagKind('<script src="http://example.com/a.js"></script>')).toBe('invalid');
  });
  it('prepares a popunder test without approving or enabling code',()=>{
    const pop={id:'pop',name:'Adsterra - Popunder',provider:'adsterra',format:'script',enabled:false,scriptApproved:false} as AdUnit;
    expect(adKind(pop)).toBe('popunder');
    expect(suggestedPopunderTest(pop)).toMatchObject({enabled:false,scriptApproved:false,pages:['home','browse','comic','reader','house'],frequencyMinutes:2});
    expect(suggestedPopunderTest({...pop,name:'Adsterra - Smartlink',format:'banner',enabled:true}).enabled).toBe(false);
  });
  it('does not request another paid network as a fallback',()=>{
    const ad={id:'first',provider:'adsterra',html:'<script></script>'} as AdUnit;
    const own={id:'own',provider:'direct',imageUrl:'https://example.com/a.webp',targetUrl:'https://example.com',html:null} as AdUnit;
    expect(imageFallback([ad],ad.id,0)).toBeUndefined();
    expect(imageFallback([ad,own],ad.id,0)?.id).toBe('own');
  });
});

import { singleNetworkScript, adsterraScriptPosition } from '@/features/ads/placement';
describe('Adsterra publisher tag placement',()=>{
  const tag=(src:string)=>'<script data-cfasync="false" src="'+src+'"></script>';
  const script={id:'example',name:'Network',provider:'adsterra',format:'script',enabled:true} as AdUnit;
  it('routes the supplied tag families to their documented positions without executing them',()=>{
    const pop={...script,html:tag('https://abscloud.org/1/'+'a'.repeat(32))};
    const social={...script,html:tag('https://bauval.org/14/'+'b'.repeat(32))};
    expect(adsterraScriptPosition(pop)).toBe('head');
    expect(adsterraScriptPosition(social)).toBe('body');
    expect(adKind(pop)).toBe('popunder');
    expect(adKind(social)).toBe('socialbar');
    expect(singleNetworkScript(pop.html)?.getAttribute('data-cfasync')).toBe('false');
    expect(adsterraScriptPosition({...pop,provider:'custom'})).toBeNull();
    expect(adsterraScriptPosition({...pop,html:pop.html+'<div></div>'})).toBeNull();
    expect(singleNetworkScript('<script>alert(1)</script>')).toBeNull();
    expect(singleNetworkScript(tag('http://example.com/ad.js'))).toBeNull();
  });
  it('classifies all six fixed banner shapes as sync, regardless of key or size',()=>{
    for(const [width,height] of [[468,60],[300,250],[160,600],[160,300],[320,50],[728,90]]){
      const html='<script>atOptions={key:"example",format:"iframe",height:'+height+',width:'+width+',params:{}}</script><script data-cfasync="false" src="https://bauval.org/22/example"></script>';
      expect(directTagKind(html)).toBe('sync');
      expect(dimensions({...script,format:'banner',html})).toEqual({width,height});
    }
  });
});

import { assignedBannerSlot, isKnownAdsterraTag, eligibleOnClickLink, isPublicContentClick } from '@/features/ads/placement';
describe('public ad placements and opt-in OnClick',()=>{
  it('assigns a reused native tag to one preferred slot on each page',()=>{
    const n={provider:'adsterra',format:'banner',html:'<script async src="https://bauval.org/21/'+ 'a'.repeat(32)+'"></script>',slots:['site_top','home_top','home_middle','comic_chapters','reader_bottom']} as AdUnit;
    expect(assignedBannerSlot(n,'home')).toBe('home_middle');
    expect(assignedBannerSlot(n,'comic')).toBe('comic_chapters');
    expect(assignedBannerSlot(n,'reader')).toBe('reader_bottom');
    expect(isKnownAdsterraTag(n)).toBe(true);
  });
  it('only accepts supported HTTPS new-tab URLs',()=>{
    const ad={provider:'hilltopads',format:'newtab',targetUrl:'https://example.com/pop'} as AdUnit;
    expect(eligibleOnClickLink(ad)).toBe(true);
    expect(eligibleOnClickLink({...ad,provider:'adsterra'})).toBe(false);
    expect(eligibleOnClickLink({...ad,targetUrl:'javascript:alert(1)'})).toBe(false);
  });
  it('limits clicks to public content and excludes management and forms',()=>{
    document.body.innerHTML='<a id="logo" href="/">Logo</a><a id="list" href="/truyen">All</a><a id="house" href="/nhom-dich/rong-nho">House</a><a id="admin" href="/quan-tri">Admin</a><a id="studio" href="/quan-ly-nhom">Studio</a><button id="genre" data-ad-trigger>Genre</button><form><button id="form" data-ad-trigger>Form</button></form><div data-ad><a id="ad" href="/truyen">Ad</a></div>';
    for(const id of ['logo','list','house','genre'])expect(isPublicContentClick(document.getElementById(id)!)).toBe(true);
    for(const id of ['admin','studio','form','ad'])expect(isPublicContentClick(document.getElementById(id)!)).toBe(false);
  });
});


describe('HilltopAds MultiTag bootstrap compatibility',()=>{
  const bootstrap=(url:string)=>'<script>(function(ctpa){var d = document, s = d.createElement("script"), l = d.currentScript || d.scripts[d.scripts.length - 1]; s.settings = ctpa || {}; s.src = '+JSON.stringify(url).replaceAll('/','\\/')+'; s.async = true; s.referrerPolicy = "no-referrer-when-downgrade"; l.parentNode.insertBefore(s, l);})({});</script>';
  it('recognizes the supplied inline bootstrap without executing it',()=>{
    const tag=bootstrap('//same-upstairs.com/example/zone-a');
    expect(directTagKind(tag,'hilltopads')).toBe('async');
    expect(parseDirectTag(tag,'hilltopads').urls).toEqual(['https://same-upstairs.com/example/zone-a']);
    expect(directTagKind(tag,'adsterra')).toBe('invalid');
  });
  it('rejects unrecognized or insecure inline-only scripts',()=>{
    expect(directTagKind(bootstrap('http://same-upstairs.com/a'),'hilltopads')).toBe('invalid');
    expect(directTagKind(bootstrap('//example.com/a'),'hilltopads')).toBe('invalid');
    expect(directTagKind('<script>alert(1)</script>','hilltopads')).toBe('invalid');
    expect(directTagKind(bootstrap('//same-upstairs.com/a')+'<script>alert(1)</script>','hilltopads')).toBe('invalid');
  });
});

import { suggestedHilltopLayout, ONCLICK_SECONDS, onClickDeadlineFrom } from '@/features/ads/placement';
describe('HilltopAds home layout preset',()=>{
  it('uses independent top banners and the middle native banner, without approving anything',()=>{
    const h={provider:'hilltopads',format:'banner',name:'RongNho - Banner Desktop',placementId:'7669125',enabled:false,scriptApproved:false} as AdUnit;
    expect(suggestedHilltopLayout(h)).toMatchObject({slots:['site_top'],device:'desktop',width:300,height:250,enabled:false,scriptApproved:false});
    expect(suggestedHilltopLayout({...h,name:'RongNho - Banner Mobile',placementId:'7669141'})).toMatchObject({slots:['site_top'],device:'mobile',width:300,height:100});
    expect(suggestedHilltopLayout({...h,provider:'adsterra',name:'Native Banner'}).slots).toContain('home_middle');
    expect(suggestedHilltopLayout({...h,provider:'adsterra',name:'Smartlink',enabled:true}).enabled).toBe(false);
    expect(suggestedHilltopLayout({...h,provider:'adsterra',format:'script',name:'Popunder',enabled:true}).enabled).toBe(false);
    expect(suggestedHilltopLayout({...h,format:'newtab',targetUrl:'https://example.com/official',name:'OnClick'}).frequencyMinutes).toBe(h.frequencyMinutes??2);
    expect(suggestedHilltopLayout({...h,provider:'adsterra',name:'Banner 728x90',slots:['site_top'],enabled:true}).enabled).toBe(false);
    expect(ONCLICK_SECONDS).toBe(30);
    expect(onClickDeadlineFrom(1000)).toBe(31000);
  });
});

import { bannerFallback } from '@/features/ads/placement';
describe('cross-provider banner fallback',()=>{
  it('prefers a distinct provider and does not retry the failed creative',()=>{
    const ad={id:'a',provider:'adsterra',html:'<script src="https://example.com/a"></script>',format:'banner',enabled:true} as AdUnit;
    const other={...ad,id:'b',provider:'hilltopads',html:'<script src="https://example.com/b"></script>'} as AdUnit;
    expect(bannerFallback([ad,{...ad,id:'same'},other],ad.id,0)?.id).toBe('b');
    expect(bannerFallback([ad,{...other,html:ad.html}],ad.id,0)).toBeUndefined();
    expect(bannerFallback([ad],ad.id,0)).toBeUndefined();
  });
});

import { isVisualBanner, footerBannerReservation } from '@/features/ads/placement';
describe('visual footer banner inventory',()=>{
  const banner={id:'a',name:'Native Banner',provider:'adsterra',format:'banner',enabled:true,html:'<script src="https://example.com/a.js"></script>',slots:['home_middle','site_bottom']} as AdUnit;
  const link={...banner,id:'link',name:'Adsterra Smartlink',html:'<a href="https://example.com">Ad</a>',slots:['site_bottom']} as AdUnit;
  it('does not allocate Smartlink or plain hyperlinks to banner slots',()=>{
    expect(isVisualBanner(link)).toBe(false);
    expect(fitsSlot(link,'site_bottom',1000,1280)).toBe(false);
    expect(isVisualBanner({...link,provider:'custom',name:'Text link'})).toBe(false);
    expect(fitsSlot(banner,'site_bottom',1000,1280)).toBe(true);
    expect(suggestedAdsterraLayout(link).slots).toEqual([]);
  });
  it('reserves a separate footer tag only when an earlier slot has spare inventory',()=>{
    const other={...banner,id:'b',name:'Hilltop Banner',provider:'hilltopads',html:'<script src="https://example.com/b.js"></script>'} as AdUnit;
    expect(footerBannerReservation([banner,link],'home',1280)).toBeUndefined();
    expect(footerBannerReservation([banner,{...other,html:banner.html}],'home',1280)).toBeUndefined();
    expect(footerBannerReservation([banner,other],'home',1280)).toBe('b');
    expect(footerBannerReservation([banner,{...other,slots:['site_bottom']}],'home',1280)).toBeUndefined();
    expect(footerBannerReservation([banner,other],'reader',1280)).toBeUndefined();
  });
});

import { planBanners, chooseNetworkUnit, chooseNetworkDelivery, isPageClickPopunder, suggestedMultiProviderLayout } from '@/features/ads/placement';
describe('page-wide banner allocation',()=>{
  const tag=(id:string,provider:AdUnit['provider'],slots:AdUnit['slots'],name=id)=>({id,name,provider,slots,format:'banner',enabled:true,scriptApproved:true,html:'<script async src="https://example.com/'+id+'.js"></script>'} as AdUnit);
  it('preserves native in middle and assigns independent providers to other configured slots',()=>{
    const native=tag('native','adsterra',['home_middle','site_top','site_bottom'],'Native Banner');
    const top=tag('top','hilltopads',['site_top','site_bottom']);
    const bottom=tag('bottom','hilltopads',['site_bottom']);
    const plan=planBanners([native,top,bottom],'home',1280,0);
    expect(plan.home_middle?.[0]?.id).toBe('native');
    expect(plan.site_top?.[0]?.id).toBe('top');
    expect(plan.site_bottom?.[0]?.id).toBe('bottom');
  });
  it('never reserves the same tag or second synchronous global script',()=>{
    const a={...tag('sync-a','adsterra',['site_top']),html:'<script>atOptions={}</script><script src="https://example.com/a.js"></script>'};
    const b={...tag('sync-b','adsterra',['home_extra']),html:'<script>atOptions={}</script><script src="https://example.com/b.js"></script>'};
    const other=tag('other','hilltopads',['home_extra','site_bottom']);
    const clone={...other,id:'clone',slots:['site_bottom'] as AdUnit['slots']};
    const plan=planBanners([a,b,other,clone],'home',1280,0);
    const all=Object.values(plan).flat();
    expect(all.filter(u=>u.id.startsWith('sync')).length).toBe(1);
    expect(all.filter(u=>u.html===other.html).length).toBe(1);
  });
  it('reserves an unused different-provider fallback and excludes Smartlinks',()=>{
    const a=tag('a','adsterra',['home_middle']);
    const b=tag('b','hilltopads',['home_middle']);
    const link={...a,id:'smart',name:'Smartlink',html:'<a href="https://example.com">Ad</a>'};
    const plan=planBanners([a,b,link],'home',1280,0);
    expect(plan.home_middle?.map(u=>u.id)).toEqual(['a','b']);
    expect(suggestedMultiProviderLayout({...b,enabled:false,scriptApproved:false})).toMatchObject({enabled:false,scriptApproved:false});
    expect(suggestedMultiProviderLayout(b).slots).toContain('site_bottom');
  });
  it('chooses the least recently attempted network instead of permanently preferring direct links',()=>{
    const a=tag('a','adsterra',[]),b=tag('b','hilltopads',[]);
    expect(chooseNetworkUnit([a,b],id=>id==='a'?500:0,0)?.id).toBe('b');
    expect(chooseNetworkUnit([a,b],id=>id==='b'?500:0,0)?.id).toBe('a');
  });
});


describe('provider-controlled page-click Popunder',()=>{
  it('prefers due approved official Popunder scripts, without turning Direct URLs into blank-area links',()=>{
    const direct={id:'direct',name:'OnClick',format:'newtab',provider:'hilltopads',targetUrl:'https://example.com/official'} as AdUnit;
    const pop={id:'pop',name:'Adsterra Popunder',format:'script',provider:'adsterra',scriptApproved:true,html:'<script data-cfasync="false" src="https://abscloud.org/1/'+ 'a'.repeat(32)+'"></script>'} as AdUnit;
    const hill={...pop,id:'hill',provider:'hilltopads',name:'HilltopAds Popunder',html:'<script src="https://example.com/official.js"></script>'} as AdUnit;
    expect(isPageClickPopunder(direct)).toBe(false);
    expect(isPageClickPopunder({...pop,scriptApproved:false})).toBe(false);
    expect(isPageClickPopunder(pop)).toBe(true);
    expect(isPageClickPopunder(hill)).toBe(true);
    expect(chooseNetworkDelivery([direct,pop],id=>id==='pop'?500:0,0)?.id).toBe('pop');
    expect(chooseNetworkDelivery([direct,pop,hill],id=>id==='pop'?500:0,0)?.id).toBe('pop');
    expect(chooseNetworkDelivery([direct],()=>0,0)?.id).toBe('direct');
  });
});


import { isVerifiedBackgroundPopunder, contentDirectForDelivery } from '@/features/ads/placement';
describe('provider-confirmed background scope',()=>{
  it('permits approved Adsterra Popunder with HilltopAds navigation, with or without verified background scope',()=>{
    const pop={id:'pop',name:'Adsterra Popunder',format:'script',provider:'adsterra',scriptApproved:true,html:'<script src="https://abscloud.org/1/'+ 'a'.repeat(32)+'"></script>'} as AdUnit;
    const direct={id:'content',name:'HilltopAds OnClick',format:'newtab',provider:'hilltopads',targetUrl:'https://example.com/official'} as AdUnit;
    const scoped={...pop,trigger:'background' as const};
    expect(isVerifiedBackgroundPopunder(pop)).toBe(false);
    expect(contentDirectForDelivery(pop,[direct],()=>0,0)?.id).toBe('content');
    expect(contentDirectForDelivery({...pop,scriptApproved:false},[direct],()=>0,0)).toBeUndefined();
    expect(contentDirectForDelivery({...pop,provider:'hilltopads'},[direct],()=>0,0)).toBeUndefined();
    expect(contentDirectForDelivery({...pop,name:'Social Bar',html:'<script src="https://bauval.org/14/'+ 'a'.repeat(32)+'"></script>'},[direct],()=>0,0)).toBeUndefined();
    expect(isVerifiedBackgroundPopunder({...scoped,scriptApproved:false})).toBe(false);
    expect(isVerifiedBackgroundPopunder({...scoped,provider:'hilltopads'})).toBe(false);
    expect(isVerifiedBackgroundPopunder(scoped)).toBe(true);
    expect(contentDirectForDelivery(scoped,[direct],()=>0,0)?.id).toBe('content');
    expect(contentDirectForDelivery(direct,[direct],()=>0,0)?.id).toBe('content');
  });
});


import { hilltopOverlayLane, chooseHilltopOverlays } from '@/features/ads/placement';
describe('independent HilltopAds MultiTag overlays',()=>{
  const make=(id:string,name:string,extra:Partial<AdUnit>={}):AdUnit=>({id,name,provider:'hilltopads',format:'script',enabled:true,scriptApproved:true,html:'<script src="https://example.com/'+id+'.js"></script>',...extra} as AdUnit);
  it('allocates one InPage and one Video without consuming the primary Popunder or Direct URL choice',()=>{
    const inpage=make('inpage','HilltopAds - InPage MultiTag');
    const video=make('video','HilltopAds - Video MultiTag VAST');
    const pop=make('pop','Adsterra Popunder',{provider:'adsterra',html:'<script src="https://abscloud.org/1/'+ 'a'.repeat(32)+'"></script>'});
    const direct=make('direct','OnClick',{format:'newtab',targetUrl:'https://example.com/direct'});
    const all=[inpage,video,pop,direct];
    expect(chooseHilltopOverlays(all,()=>true,()=>0,0,1024).map(u=>u.id)).toEqual(['inpage','video']);
    expect(chooseNetworkDelivery(all,()=>0,0)?.id).toBe('pop');
    expect(contentDirectForDelivery(pop,all,()=>0,0)?.id).toBe('direct');
    expect(chooseHilltopOverlays(all,u=>u.id!=='inpage',()=>0,0,1024).map(u=>u.id)).toEqual(['video']);
  });
  it('respects approval, provider, device, per-zone due status and deduplicates tag and placement',()=>{
    const inpage=make('inpage','HilltopAds - InPage MultiTag',{placementId:'one'});
    const video=make('video','HilltopAds - Video MultiTag VAST',{device:'desktop'});
    expect(hilltopOverlayLane({...inpage,scriptApproved:false})).toBeNull();
    expect(hilltopOverlayLane({...inpage,enabled:false})).toBeNull();
    expect(hilltopOverlayLane({...inpage,provider:'clickadu'})).toBeNull();
    expect(hilltopOverlayLane(make('vast','Video VAST 3.0'))).toBeNull();
    expect(chooseHilltopOverlays([inpage,video],()=>true,()=>0,0,375).map(u=>u.id)).toEqual(['inpage']);
    expect(chooseHilltopOverlays([inpage,{...video,html:inpage.html}],()=>true,()=>0,0,1024)).toHaveLength(1);
    expect(chooseHilltopOverlays([inpage,{...video,placementId:'one'}],()=>true,()=>0,0,1024)).toHaveLength(1);
  });
});

import { independentScriptLane, independentScriptMinutes, chooseIndependentScripts, primaryNetworkChoices } from '@/features/ads/placement';
describe('independent Adsterra Popunder and Hilltop Direct URL',()=>{
  const pop={id:'pop',name:'Adsterra Popunder',format:'script',provider:'adsterra',enabled:true,scriptApproved:true,frequencyMinutes:1,html:'<script src="https://abscloud.org/1/'+ 'a'.repeat(32)+'"></script>'} as AdUnit;
  const direct={id:'direct',name:'HilltopAds OnClick',format:'newtab',provider:'hilltopads',enabled:true,targetUrl:'https://example.com/direct'} as AdUnit;
  it('does not lock the Adsterra lane to the selected Direct URL while waiting for its own deadline',()=>{
    const all=[pop,direct];
    expect(primaryNetworkChoices(all)).toEqual([direct]);
    expect(chooseIndependentScripts(all,()=>false,()=>0,0,1024)).toEqual([]);
    expect(primaryNetworkChoices(all)).toEqual([direct]);
    expect(chooseIndependentScripts(all,u=>u.id==='pop',()=>0,0,1024)).toEqual([pop]);
    expect(independentScriptMinutes(pop)).toBe(1);
    expect(independentScriptMinutes({...pop,frequencyMinutes:0})).toBe(1);
  });
  it('preserves approval and independent overlay lanes',()=>{
    const inpage={...pop,id:'inpage',provider:'hilltopads',name:'HilltopAds - InPage MultiTag',html:'<script src="https://example.com/inpage.js"></script>',frequencyMinutes:5} as AdUnit;
    const video={...inpage,id:'video',name:'HilltopAds - Video MultiTag VAST',html:'<script src="https://example.com/video.js"></script>'};
    expect(independentScriptLane({...pop,scriptApproved:false})).toBeNull();
    expect(chooseIndependentScripts([pop,direct,inpage,video],()=>true,()=>0,0,1024).map(u=>u.id)).toEqual(['pop','inpage','video']);
    expect(chooseIndependentScripts([pop,direct,inpage,video],u=>u.id!=='pop',()=>0,0,1024).map(u=>u.id)).toEqual(['inpage','video']);
    expect(primaryNetworkChoices([pop,direct,inpage,video])).toEqual([direct]);
  });
});
