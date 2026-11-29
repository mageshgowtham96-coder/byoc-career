import React from 'react';
import { useWizardStore } from '../../store/useWizardStore';
import { ChakraLogo } from '../ChakraLogo';
import { useIndianLanguage } from '../../i18n/indianLanguages';
import {
  ArrowRight,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Clock,
  TrendingUp,
  Inbox,
  RefreshCw,
  Shield,
  FileKey2,
  BookOpen,
  X
} from 'lucide-react';
import type { ApplicationRecord } from '../../types';
import { calculateHonestMatch } from '../../services/jobSearchService';
import { getApplicationCheckInStage } from '../../utils/applicationLifecycle';
import { hasActiveVaultKey, readStoredVaultEnvelope } from '../../utils/cryptoVault';

export const DashboardTab: React.FC = () => {
  const { t } = useIndianLanguage();
  const {
    user,
    masterResume,
    selectedJobId,
    jobs,
    applications,
    tailoredArtifacts,
    unsavedQueue,
    setActiveTab,
    setSettingsFocusSection,
    geminiApiKey,
    candidatePreferences,
    getFollowUpRequiredApplications,
    generateFollowUpEmailContent,
    acknowledgeApplicationCheckIn,
    updateApplicationStatus,
    addToast
  } = useWizardStore();

  const [activeFollowUpApp, setActiveFollowUpApp] = React.useState<ApplicationRecord | null>(null);
  const [copiedFollowUp, setCopiedFollowUp] = React.useState(false);
  const [isRefreshingJobs, setIsRefreshingJobs] = React.useState(false);

  const handleLocalJobRefresh = async () => {
    setIsRefreshingJobs(true);
    try {
      const { jobSearchEngine } = await import('../../services/jobSearchService');
      const searchRes = await jobSearchEngine.executeLiveSearch(
        {
          location: candidatePreferences.preferredLocations?.[0]?.trim() || undefined,
          workplaceType: candidatePreferences.workplaceTypePreference
        },
        masterResume,
        jobs
      );
      addToast({
        type: searchRes.jobs.length > 0 ? 'success' : 'info',
        title: searchRes.jobs.length > 0 ? 'Stored Positions Checked' : 'No Stored Positions Found',
        message: searchRes.jobs.length > 0
          ? `${searchRes.jobs.length} saved or imported position(s) match your preferences.`
          : 'Add a job description in Sourcing to build your local position list.'
      });
    } catch (err: unknown) {
      addToast({
        type: 'warning',
        message: err instanceof Error ? err.message : 'Could not refresh stored positions.'
      });
    } finally {
      setIsRefreshingJobs(false);
    }
  };

  const selectedJob = jobs.find((j) => j.id === selectedJobId) || null;
  const selectedJobMatch = selectedJob ? calculateHonestMatch(selectedJob, masterResume) : null;
  const hasResume = Boolean(masterResume && (masterResume.rawText.length > 20 || masterResume.experiences.length > 0));
  const hasJob = Boolean(selectedJob);
  const hasTailored = Boolean(selectedJobId && tailoredArtifacts[selectedJobId]);
  const storedVaultEnvelope = readStoredVaultEnvelope();
  const isVaultEncryptedActive = Boolean(storedVaultEnvelope && hasActiveVaultKey());

  // Metric stats
  const upgradeJobsCount = jobs.filter((j) => j.isRoleUpgrade).length;
  const followUpApps = getFollowUpRequiredApplications();

  const nextActionTab = !hasResume
    ? 'intake'
    : !hasJob
    ? 'sourcing'
    : !hasTailored
    ? 'customization'
    : 'tracking';
  const nextActionLabel = !hasResume
    ? 'Add Resume'
    : !hasJob
    ? 'Find Jobs'
    : !hasTailored
    ? 'Tailor Resume'
    : 'Track Applications';

  return (
    <div className="space-y-6 pb-8">
      {/* Hero Welcome Slab */}
      <section className="relative rounded-2xl bg-[#0B0F24]/80 border border-amber-500/20 p-6 sm:p-8 shadow-xl overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-br from-amber-500/10 to-amber-600/10 rounded-full blur-3xl pointer-events-none -mr-16 -mt-16" />

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 mb-2.5 flex-wrap">
              <span className="text-amber-400 font-semibold uppercase tracking-wider">Saved on this device</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className={geminiApiKey ? 'text-emerald-400' : 'text-amber-400'}>
                {geminiApiKey ? 'Gemini BYOK Ready' : 'Gemini BYOK Key Pending'}
              </span>
              {user?.biometricEnabled && (
                <>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="text-amber-300">Session Guard Configured</span>
                </>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              BYOC
            </h1>
            <p className="text-sm font-semibold text-amber-400 mt-0.5">
              Build Your Own Career
            </p>
            <p className="text-xs sm:text-sm text-slate-300 mt-2 leading-relaxed">
              {user?.name ? `Welcome back, ${user.name}. ` : ''}Your information is available on this device. Add your resume, find jobs, check how your experience fits, and prepare your application.
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveTab(nextActionTab)}
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] font-bold text-xs shadow-lg shadow-amber-600/20 transition cursor-pointer flex items-center gap-2"
              >
                <span>{nextActionLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('prepzone')}
                className="px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 font-semibold text-xs transition cursor-pointer"
              >
                Open Prep-Zone
              </button>
            </div>
          </div>

          <div className="shrink-0 hidden sm:flex items-center justify-center">
            <ChakraLogo size={72} spin={false} glow={true} />
          </div>
        </div>
      </section>

      {/* Unsaved Applications Alert Queue Banner */}
      {unsavedQueue.length > 0 && (
        <div className="p-4 sm:p-5 rounded-2xl bg-[#0B0F24]/80 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-300 flex items-center justify-center shrink-0">
              <Inbox className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="text-xs font-bold text-white tabular-nums">
                  {unsavedQueue.length} External Applications Discovered in Mail
                </h4>
                <span className="text-[10px] font-mono font-semibold text-amber-300 uppercase tracking-wider">
                  Mail Confirmation Sync
                </span>
              </div>
              <p className="text-[11px] text-slate-300 mt-0.5">
                New confirmations from {unsavedQueue[0].company} ({unsavedQueue[0].infrastructure}). Review and approve in Tracking.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('tracking')}
            className="self-start sm:self-auto px-4 py-2 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] font-bold text-xs transition cursor-pointer shrink-0"
          >
            Review Queue
          </button>
        </div>
      )}

      {/* Automated 7-Day Follow-Up Prompting Banner */}
      {followUpApps.length > 0 && (
        <div className="p-4 sm:p-5 rounded-2xl bg-[#0B0F24]/80 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-300 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="text-xs font-bold text-amber-200">
                  {getApplicationCheckInStage(followUpApps[0])===14?'14-Day Status Check-In':'7-Day Follow-Up Ready'}
                </h4>
                <span className="text-[10px] font-bold font-mono tracking-wide text-amber-400 tabular-nums">
                  {followUpApps.length} Role{followUpApps.length > 1 ? 's' : ''} Pending Update
                </span>
              </div>
              <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                <strong>{followUpApps[0].company} ({followUpApps[0].role})</strong> has remained in Applied status. Check in, update the status, or draft a follow-up grounded in your profile preferences.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => { acknowledgeApplicationCheckIn(followUpApps[0].id,getApplicationCheckInStage(followUpApps[0]) as 7|14); setActiveFollowUpApp(followUpApps[0]); }}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] font-bold text-xs transition cursor-pointer"
            >
              Generate Follow-Up
            </button>
            <button type="button" onClick={()=>updateApplicationStatus(followUpApps[0].id,'Interview')} className="px-3 py-2 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] text-xs font-bold">Moved to Interview</button>
            <button type="button" onClick={()=>updateApplicationStatus(followUpApps[0].id,'Rejected',{reason:'Did not progress',notes:''})} className="px-3 py-2 rounded-xl border border-rose-500/40 text-rose-300 text-xs font-semibold">Not Selected</button>
            <button
              type="button"
              onClick={() => setActiveTab('tracking')}
              className="px-3 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-amber-300 text-xs font-semibold transition cursor-pointer"
            >
              My Applications
            </button>
          </div>
        </div>
      )}

      {/* Role Upgrade Spotlight Banner */}
      {upgradeJobsCount > 0 && (
        <div className="p-4 rounded-2xl bg-[#0B0F24]/80 border border-amber-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-300 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs font-bold text-amber-200 tabular-nums">
                Step-Up Opportunities Detected ({upgradeJobsCount})
              </h4>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Your verified accomplishments align with higher-scope roles discovered in Sourcing.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('sourcing')}
            className="self-start sm:self-auto px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] font-bold text-xs transition cursor-pointer shrink-0"
          >
            View Roles
          </button>
        </div>
      )}

      {/* Prototype 4-step job journey + factual counters */}
      {(() => {
        const appliedStatuses = ['Applied','Screening','Interview','Offer','Rejected'];
        const appliedCount = applications.filter(app=>appliedStatuses.includes(app.status)).length;
        const steps = [
          {title:t('Add your resume'),description:t('Upload a resume or build one step by step.'),done:hasResume,tab:'intake' as const},
          {title:t('Find a job'),description:t('Choose a job that fits your experience.'),done:hasJob,tab:'sourcing' as const},
          {title:t('Tailor your resume'),description:t('Review a version made for the job.'),done:hasTailored,tab:'customization' as const},
          {title:t('Apply and track'),description:t('Record applications and follow-ups.'),done:appliedCount>0,tab:'tracking' as const}
        ];
        const done=steps.filter(s=>s.done).length;
        const next=steps.find(s=>!s.done);
        const counters=[
          {label:t('Saved Jobs'),value:jobs.length,tab:'sourcing' as const},
          {label:t('Applied'),value:appliedCount,tab:'tracking' as const},
          {label:t('Follow-Ups Due'),value:followUpApps.length,tab:'tracking' as const}
        ];
        return <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
          <div className="relative overflow-hidden byoc-glass rounded-3xl p-5 sm:p-6">
            <div className="absolute inset-0 byoc-gold-grid opacity-50 pointer-events-none"/>
            <div className="relative">
              <div className="text-[10px] uppercase tracking-[.18em] text-amber-300 font-mono">{t('Your Job Journey')}</div>
              <h2 className="font-display text-2xl font-semibold mt-1"><span className="text-amber-400">{done} of 4</span> {t('Completed')}</h2>
              <div className="grid grid-cols-4 gap-1.5 mt-3" aria-label={`${done} of 4 steps completed`}>{steps.map((s,i)=><span key={i} className={`h-2 rounded-full ${s.done?'bg-gradient-to-r from-amber-400 to-orange-600':'bg-white/10'}`}/>)}</div>
              <ol className="mt-5 space-y-2.5">{steps.map((s,i)=><li key={s.title}><button type="button" onClick={()=>setActiveTab(s.tab)} className={`w-full text-left flex items-center gap-3 rounded-2xl p-3.5 border transition ${!s.done&&next===s?'border-amber-400/50 bg-amber-500/10':'border-white/5 bg-black/15 hover:border-amber-500/25'}`}>
                <span className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 font-display text-lg font-bold ${s.done?'bg-emerald-500/15 border border-emerald-500/35 text-emerald-300':next===s?'bg-gradient-to-br from-amber-400 to-orange-600 text-[#060812]':'bg-white/5 text-slate-500 border border-white/10'}`}>{s.done?'✓':i+1}</span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ivory">{s.title}</span><span className="block text-xs text-slate-400 mt-0.5">{s.description}</span></span>
                <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">{s.done?t('Done'):next===s?t('Next'):t('To do')}</span>
              </button></li>)}</ol>
              {next&&<button type="button" onClick={()=>setActiveTab(next.tab)} className="byoc-primary rounded-xl min-h-12 px-4 mt-4 w-full flex items-center justify-center gap-2">{t(next.title)} <ArrowRight className="w-4 h-4"/></button>}
              {!next&&<p className="mt-4 text-sm text-emerald-300 text-center">{t('All four steps complete. Keep track of your follow-ups.')}</p>}
            </div>
          </div>
          <div className="grid grid-cols-3 lg:grid-cols-1 gap-2.5">
            {counters.map(k=><button key={k.label} type="button" onClick={()=>setActiveTab(k.tab)} className="byoc-glass rounded-2xl p-3.5 text-left hover:border-amber-400/40 transition">
              <div className="font-display text-2xl font-bold text-ivory tabular-nums">{k.value}</div><div className="text-[11px] text-slate-400 mt-1">{k.label}</div>
            </button>)}
          </div>
        </section>;
      })()}

      {/* Backup & Recovery Shortcut Card */}
      <section className="p-5 sm:p-6 rounded-2xl bg-[#0B0F24]/80 border border-amber-500/20 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-400 shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-white">{t('Backup & Recovery')}</h2>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[10px] font-mono font-semibold">
                {t(isVaultEncryptedActive ? 'Protected on this device' : 'Saved information')}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              {t('Your information is protected on this device. Keep your recovery code somewhere safe.')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSettingsFocusSection('backup');
              setActiveTab('settings');
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:brightness-110 text-[#060812] text-xs font-bold transition cursor-pointer"
          >
            <FileKey2 className="w-3.5 h-3.5" />
            <span>{t('Download Backup')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSettingsFocusSection('recovery-help');
              setActiveTab('settings');
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-700 bg-[#0B0F24] hover:bg-amber-500/10 border-amber-500/20 text-slate-200 text-xs font-semibold transition cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-amber-400" />
            <span>{t('Recovery Help')}</span>
          </button>
        </div>
      </section>

      {/* Active Target Spotlight or Next Action Prompt */}
      {selectedJob ? (
        <section className="p-5 sm:p-6 rounded-2xl bg-[#0B0F24]/80 border border-amber-500/20 shadow-lg">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <span className="text-[10px] font-mono font-bold text-amber-400 uppercase tracking-wider block">
                Active Target Position
              </span>
              <h3 className="text-lg font-bold text-white mt-0.5">
                {selectedJob.title} — <span className="text-slate-400">{selectedJob.company}</span>
              </h3>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('vetting')}
                className="px-3.5 py-1.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs font-semibold transition cursor-pointer"
              >
                Review Vetting
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('customization')}
                className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] text-xs font-bold shadow-md shadow-amber-600/20 transition cursor-pointer flex items-center gap-1.5"
              >
                <span>Customize Kit</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed bg-slate-900/80 p-3 rounded-xl border border-amber-500/20">
            {selectedJob.jobDescriptionRaw}
          </p>
        </section>
      ) : (
        <section className="p-6 rounded-2xl bg-[#0B0F24]/80 border border-amber-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-white mb-1">
              {t('Ready to target your next opportunity?')}
            </h3>
            <p className="text-xs text-slate-400">
              {t('Browse external job portals using the Sourcing shortcuts, then import a job description to compare it with your verified profile.')}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('sourcing')}
              className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:brightness-110 text-[#060812] text-xs font-bold transition shadow-md cursor-pointer"
            >
              {t('Explore Opportunities')}
            </button>
          </div>
        </section>
      )}

      {/* Follow-Up Outreach Generator Modal */}
      {activeFollowUpApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
          <div className="w-full max-w-lg bg-[#0B0F24]/80 border border-amber-500/40 rounded-2xl p-6 shadow-2xl relative text-left">
            <div className="flex items-start justify-between gap-3 mb-4 pb-3 border-b border-amber-500/20">
              <div>
                <span className="text-[10px] font-mono font-bold text-amber-400 uppercase tracking-wider block">
                  7-Day Follow-Up Outreach
                </span>
                <h3 className="text-base font-bold text-white mt-0.5">
                  {activeFollowUpApp.company}
                </h3>
                <span className="text-xs text-slate-400">
                  {activeFollowUpApp.role} · Applied on {new Date(activeFollowUpApp.appliedDate).toLocaleDateString()}
                </span>
              </div>
              <button
                type="button"
                aria-label="Close follow-up modal"
                onClick={() => {
                  setActiveFollowUpApp(null);
                  setCopiedFollowUp(false);
                }}
                className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const emailContent = generateFollowUpEmailContent(activeFollowUpApp);
              return (
                <div className="space-y-3.5 text-xs">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Subject Line
                    </label>
                    <div className="p-2.5 rounded-xl bg-slate-900 border border-amber-500/20 text-white font-mono text-xs select-all">
                      {emailContent.subject}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Outreach Message (Grounded in Candidate Preferences)
                    </label>
                    <textarea
                      rows={9}
                      readOnly
                      value={emailContent.body}
                      className="w-full p-3 rounded-xl bg-slate-900 border border-amber-500/20 text-slate-200 text-xs leading-relaxed font-sans resize-none select-all focus:outline-none"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <span className="text-[10px] text-slate-500 font-mono">
                      Includes your saved availability & compensation preferences
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(`${emailContent.subject}

${emailContent.body}`);
                        setCopiedFollowUp(true);
                        setTimeout(() => setCopiedFollowUp(false), 2000);
                        addToast({ type: 'success', message: 'Full follow-up email copied to clipboard!' });
                      }}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] font-bold text-xs transition cursor-pointer flex items-center gap-1.5 shadow-md"
                    >
                      <span>{copiedFollowUp ? 'Copied to Clipboard!' : 'Copy Outreach Email'}</span>
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};
