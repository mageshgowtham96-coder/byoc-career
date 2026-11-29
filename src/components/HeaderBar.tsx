import React from 'react';
import { useWizardStore } from '../store/useWizardStore';
import { ChakraLogo } from './ChakraLogo';
import { useIndianLanguage, INDIAN_LANGUAGES } from '../i18n/indianLanguages';
import { Settings, LogOut, ChevronDown } from 'lucide-react';

export const HeaderBar: React.FC = () => {
 const {setActiveTab,signOut}=useWizardStore();
 const {language,setLanguage,t}=useIndianLanguage();
 return <header style={{paddingTop:'max(.5rem,env(safe-area-inset-top,0px)'}} className="sticky top-0 z-40 w-full bg-[#060812]/90 backdrop-blur-xl border-b border-amber-500/20 px-3 pb-2.5">
  <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
   <button type="button" onClick={()=>setActiveTab('dashboard')} className="flex items-center gap-2 group text-left shrink-0">
    <ChakraLogo size={34} spin={false} glow/>
    <span className="font-extrabold text-base tracking-[.08em] text-amber-100 group-hover:text-amber-300">BYOC</span>
   </button>
   <div className="flex items-center gap-1.5">
    <label className="sr-only" htmlFor="byoc-language">{t('Language')}</label>
    <div className="relative">
     <select id="byoc-language" aria-label="Language" value={language} onChange={e=>setLanguage(e.target.value as typeof language)} className="appearance-none max-w-[132px] bg-[#0F1630] text-ivory border border-amber-500/25 rounded-xl pl-2.5 pr-7 py-2 text-xs font-semibold focus:border-amber-400">
      {INDIAN_LANGUAGES.map(l=><option key={l.code} value={l.code}>{l.nativeName}</option>)}
     </select><ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-amber-400"/>
    </div>
    <button type="button" onClick={()=>setActiveTab('settings')} aria-label={t('Settings')} title={t('Settings')} className="min-h-10 min-w-10 flex items-center justify-center rounded-xl border border-amber-500/20 bg-white/[.03] text-slate-300 hover:text-amber-300"><Settings className="w-4 h-4"/></button>
    <button type="button" onClick={()=>signOut()} aria-label={t('Log Out')} title={t('Log Out')} className="min-h-10 min-w-10 flex items-center justify-center rounded-xl border border-amber-500/20 bg-white/[.03] text-slate-300 hover:text-amber-300"><LogOut className="w-4 h-4"/></button>
   </div>
  </div>
 </header>;
};
