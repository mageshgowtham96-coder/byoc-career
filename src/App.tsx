/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useCallback, useEffect, useRef } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { useWizardStore } from './store/useWizardStore';
import { LocalAuthGate } from './components/LocalAuthGate';
import { BiometricSecurityGate } from './components/BiometricSecurityGate';
import { HeaderBar } from './components/HeaderBar';
import { NavigationShell } from './components/NavigationShell';
import { ToastContainer } from './components/ToastContainer';
import { ResumeHub } from './components/resume/ResumeHub';
import { SourcingTab } from './components/sourcing/SourcingTab';
import { VettingTab } from './components/vetting/VettingTab';

import { TrackingTab } from './components/tracking/TrackingTab';
import { PrepZone } from './pages/PrepZone';
import { TailorResumeView } from './components/tailoring/TailorResumeView';
import { SettingsTab } from './components/settings/SettingsTab';
import { WifiOff } from 'lucide-react';
import { IndianLanguageProvider } from './i18n/indianLanguages';

declare global { interface Window { __BYOC_SHARED_TEXT__?: string } }

export default function App() {
 const {activeTab,setActiveTab,isAuthenticated,user,tailoringJob,setTailoringJob}=useWizardStore();
 const [isOffline,setIsOffline]=React.useState(!navigator.onLine);
 const [sharedPayload,setSharedPayload]=React.useState<string|null>(() => {
  const initial = typeof window !== 'undefined' ? window.__BYOC_SHARED_TEXT__?.trim() : '';
  if (initial) window.__BYOC_SHARED_TEXT__ = undefined;
  return initial || null;
 });
 const consumeSharedPayload=useCallback(()=>setSharedPayload(null),[]);
 useEffect(()=>{
  const initial=window.__BYOC_SHARED_TEXT__;
  if(initial){setSharedPayload(initial);window.__BYOC_SHARED_TEXT__=undefined;}
  const receive=(event:Event)=>{
   const detail=(event as CustomEvent<{text?:string}>).detail;
   if(detail?.text){setSharedPayload(detail.text);window.__BYOC_SHARED_TEXT__=undefined;}
  };
  window.addEventListener('byoc-shared-text',receive);
  return()=>window.removeEventListener('byoc-shared-text',receive);
 },[]);
 useEffect(()=>{window.scrollTo({top:0,behavior:'instant' as ScrollBehavior})},[activeTab]);
 useEffect(()=>{if(activeTab==='dashboard')setActiveTab('intake')},[activeTab,setActiveTab]);
 useEffect(()=>{
  const online=()=>setIsOffline(false),offline=()=>setIsOffline(true);
  window.addEventListener('online',online);window.addEventListener('offline',offline);
  return()=>{window.removeEventListener('online',online);window.removeEventListener('offline',offline)};
 },[]);
 const lastBackPressAt = useRef(0);
 useEffect(() => {
  let mounted = true;
  let appBackListener: { remove: () => Promise<void> } | null = null;
  const pushShellEntry = () => window.history.pushState({ byocShell: true }, '');
  const handleBack = () => {
   const store = useWizardStore.getState();
   if (store.tailoringJob) {
    store.setTailoringJob(null);
    pushShellEntry();
    return;
   }
   const modal = document.querySelector('[data-byoc-modal="true"]');
   if (modal) {
    const closeButton = modal.querySelector('[data-byoc-modal-close="true"]') as HTMLElement | null;
    if (closeButton) closeButton.click();
    else modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    pushShellEntry();
    return;
   }
   if (store.activeTab === 'vetting') {
    store.setActiveTab('intake');
    pushShellEntry();
    return;
   }
   if (store.activeTab !== 'intake') {
    store.setActiveTab('intake');
    pushShellEntry();
    return;
   }
   const now = Date.now();
   if (now - lastBackPressAt.current <= 2000) {
    lastBackPressAt.current = 0;
    if (Capacitor.isNativePlatform()) void CapApp.exitApp();
    else pushShellEntry();
    return;
   }
   lastBackPressAt.current = now;
   store.addToast({ type: 'info', title: 'Press back again to exit', message: 'Press back once more within 2 seconds to exit BYOC.' });
   pushShellEntry();
  };
  pushShellEntry();
  const handlePopState = () => handleBack();
  window.addEventListener('popstate', handlePopState);
  void CapApp.addListener('backButton', handleBack).then((listener) => {
   if (mounted) appBackListener = listener;
   else void listener.remove();
  }).catch(() => {
   // Browser builds do not expose the native hardware-back listener.
  });
  return () => {
   mounted = false;
   window.removeEventListener('popstate', handlePopState);
   if (appBackListener) void appBackListener.remove();
  };
 }, []);
 return <IndianLanguageProvider><LocalAuthGate><BiometricSecurityGate>
  <div className="min-h-screen byoc-cosmic-canvas text-slate-100 flex flex-col font-sans selection:bg-amber-500 selection:text-[#060812] relative">
   {isOffline&&<div className="bg-amber-500 text-[#060812] px-4 py-1.5 text-xs font-bold text-center flex items-center justify-center gap-2 sticky top-0 z-50"><WifiOff className="w-4 h-4"/><span>Offline Mode — your saved information is available on this device</span></div>}
   <ToastContainer/><HeaderBar/>
   <div className="flex-1 flex w-full max-w-[1440px] mx-auto"><NavigationShell/>
    <main style={{paddingBottom:'calc(5rem + env(safe-area-inset-bottom,0px))'}} className="flex-1 min-w-0 px-4 pt-5 sm:px-6 lg:px-8 md:pb-10">
     <div className={activeTab==='intake'?'block animate-in fade-in duration-150':'hidden'}><ResumeHub/></div>
     <div className={activeTab==='sourcing'?'block animate-in fade-in duration-150':'hidden'}><SourcingTab sharedPayload={isAuthenticated && user ? sharedPayload : null} onSharedPayloadConsumed={consumeSharedPayload}/></div>
     <div className={activeTab==='vetting'?'block animate-in fade-in duration-150':'hidden'}><VettingTab/></div>

     <div className={activeTab==='tracking'?'block animate-in fade-in duration-150':'hidden'}><TrackingTab/></div>
     <div className={activeTab==='prepzone'?'block animate-in fade-in duration-150':'hidden'}><PrepZone/></div>
     <div className={activeTab==='settings'?'block animate-in fade-in duration-150':'hidden'}><SettingsTab/></div>
    </main>
   </div>
   {tailoringJob && <TailorResumeView job={tailoringJob} onClose={() => setTailoringJob(null)} />}
  </div>
 </BiometricSecurityGate></LocalAuthGate></IndianLanguageProvider>;
}
