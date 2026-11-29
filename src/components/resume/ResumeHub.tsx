import React from 'react';
import { useWizardStore } from '../../store/useWizardStore';
import { useIndianLanguage } from '../../i18n/indianLanguages';
import { IntakeTab } from '../intake/IntakeTab';
import { CustomizationTab } from '../customization/CustomizationTab';

export const ResumeHub: React.FC = () => {
 const {activeTab,setActiveTab,selectedJobId}=useWizardStore();
 const {t}=useIndianLanguage();
 const tailored=activeTab==='customization';
 return <section className="space-y-4">
  <div className="byoc-glass rounded-2xl p-2 flex gap-2" role="tablist" aria-label={t('Resume sections')}>
   <button role="tab" aria-selected={!tailored} onClick={()=>setActiveTab('intake')} className={`flex-1 min-h-11 rounded-xl text-sm font-semibold ${!tailored?'bg-gradient-to-r from-amber-500 to-orange-600 text-[#060812] shadow':'text-slate-300 hover:bg-white/5'}`}>{t('Master Resume')}</button>
   <button role="tab" aria-selected={tailored} onClick={()=>setActiveTab('customization')} className={`flex-1 min-h-11 rounded-xl text-sm font-semibold ${tailored?'bg-gradient-to-r from-amber-500 to-orange-600 text-[#060812] shadow':'text-slate-300 hover:bg-white/5'}`}>{t('Tailored for Job')}</button>
  </div>
  {tailored&&!selectedJobId&&<div className="byoc-glass rounded-2xl p-4 text-sm text-slate-300"><p className="mb-3">{t('Choose a job in Find Jobs to tailor your resume.')}</p><button onClick={()=>setActiveTab('sourcing')} className="byoc-primary rounded-xl px-4 py-2">{t('Find Jobs')}</button></div>}
  <div className={tailored?'hidden':'block'}><IntakeTab/></div>
  <div className={tailored?'block':'hidden'}><CustomizationTab/></div>
 </section>;
};
