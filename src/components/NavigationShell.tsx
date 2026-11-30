import React from 'react';
import { useWizardStore } from '../store/useWizardStore';
import { useIndianLanguage } from '../i18n/indianLanguages';
import type { ActiveTab } from '../types';
import { Home, FileText, Search, BriefcaseBusiness } from 'lucide-react';

type NavItem = { id: ActiveTab; label: string; ariaLabel: string; icon: React.ElementType };
export const NavigationShell: React.FC = () => {
 const {activeTab,setActiveTab,masterResume,applications,jobs}=useWizardStore();
 const {t}=useIndianLanguage();
 const hasResume=Boolean(masterResume&&(masterResume.rawText.length>20||masterResume.experiences.length>0));
 const navItems:NavItem[]=[
  {id:'dashboard',label:t('NavHome'),ariaLabel:'Home',icon:Home},
  {id:'intake',label:t('NavResume'),ariaLabel:'My Resume',icon:FileText},
  {id:'sourcing',label:t('NavJobs'),ariaLabel:'Find Jobs',icon:Search},
  {id:'tracking',label:t('NavApplied'),ariaLabel:'My Applications',icon:BriefcaseBusiness}
 ];
 const isActive=(id:ActiveTab)=>activeTab===id||(id==='intake'&&activeTab==='customization')||(id==='sourcing'&&activeTab==='vetting')||(id==='dashboard'&&activeTab==='prepzone');
 return <>
  <aside aria-label="Main navigation" className="hidden md:flex md:flex-col md:w-56 md:shrink-0 md:sticky md:top-[60px] md:h-[calc(100vh-60px)] md:overflow-y-auto bg-[#0B0F24]/90 border-r border-amber-500/15 p-4">
   <div className="text-[11px] uppercase tracking-[.16em] font-semibold text-amber-300/80 px-2 mb-3">BYOC · Career Journey</div>
   <div className="space-y-1.5">{navItems.map(item=>{const Icon=item.icon;const active=isActive(item.id);return <button key={item.id} type="button" aria-label={item.ariaLabel} onClick={()=>setActiveTab(item.id)} className={`w-full flex items-center gap-3 px-3 py-3 rounded-xl text-sm font-semibold transition ${active?'bg-amber-500/10 text-amber-200 border border-amber-400/40 shadow-[0_0_22px_rgba(245,158,11,.08)]':'text-slate-400 hover:text-slate-100 hover:bg-white/[.04] border border-transparent'}`}><Icon className={`w-4 h-4 ${active?'text-amber-400':'text-slate-400'}`}/><span>{item.label}</span>{item.id==='intake'&&!hasResume&&<span className="ml-auto text-amber-400">•</span>}{item.id==='sourcing'&&jobs.length>0&&<span className="ml-auto text-xs text-slate-500">{jobs.length}</span>}{item.id==='tracking'&&applications.length>0&&<span className="ml-auto text-xs text-slate-500">{applications.length}</span>}</button>})}</div>
  </aside>
  <nav aria-label="Mobile navigation" style={{paddingBottom:'max(.35rem,env(safe-area-inset-bottom,0px))'}} className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-[#060812]/95 backdrop-blur-xl border-t border-amber-500/20 px-2 pt-1">
   <div className="max-w-lg mx-auto grid grid-cols-4 gap-1 px-1.5">{navItems.map(item=>{const Icon=item.icon;const active=isActive(item.id);return <button key={item.id} type="button" aria-label={item.ariaLabel} onClick={()=>setActiveTab(item.id)} className={`min-w-0 flex flex-col items-center justify-center min-h-[48px] py-1 rounded-xl ${active?'text-[#F59E0B]':'text-slate-400'}`}><Icon className="w-5 h-5"/><span className="block w-full truncate text-center text-[10px] leading-tight mt-1">{item.label}</span></button>})}</div>
  </nav>
 </>;
};
