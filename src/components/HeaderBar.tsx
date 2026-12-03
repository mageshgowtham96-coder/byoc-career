import React from 'react';
import { useWizardStore } from '../store/useWizardStore';
import { SudarshanaLogo } from './common/SudarshanaLogo';
import { LanguageSwitcher } from './common/LanguageSwitcher';
import { useIndianLanguage } from '../i18n/indianLanguages';
import { Settings, LogOut } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

export const HeaderBar: React.FC = () => {
 const {setActiveTab,signOut}=useWizardStore();
 const {t}=useIndianLanguage();
 return <header style={{paddingTop:'max(.5rem,env(safe-area-inset-top,0px))'}} className="sticky top-0 z-40 w-full bg-[#060812]/90 backdrop-blur-xl border-b border-amber-500/20 px-3 pb-2.5">
  <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
   <button type="button" onClick={()=>setActiveTab('intake')} className="flex items-center gap-2 group text-left shrink-0">
    <SudarshanaLogo size={34}/>
    <span className="font-extrabold text-base tracking-[.08em] text-amber-100 group-hover:text-amber-300">BYOC</span>
   </button>
   <div className="flex items-center gap-1.5">
    <LanguageSwitcher />
    <div className="hidden md:flex"><PWAInstallButton /></div>
    <button type="button" onClick={()=>setActiveTab('settings')} aria-label="Open quick settings" title={t('Settings')} className="hidden md:flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-amber-500/20 bg-white/[.03] text-slate-300 hover:text-amber-300"><Settings className="w-4 h-4"/></button>
    <button type="button" onClick={()=>signOut()} aria-label={t('Log Out')} title={t('Log Out')} className="min-h-10 min-w-10 flex items-center justify-center rounded-xl border border-amber-500/20 bg-white/[.03] text-slate-300 hover:text-amber-300"><LogOut className="w-4 h-4"/></button>
   </div>
  </div>
 </header>;
};
