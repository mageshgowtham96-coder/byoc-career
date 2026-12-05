import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ArrowLeft, Download, ExternalLink, FileText, Loader2, RefreshCw, Share2 } from 'lucide-react';
import type { JobPosting, TailoredArtifact } from '../../types';
import { useWizardStore } from '../../store/useWizardStore';
import { useIndianLanguage } from '../../i18n/indianLanguages';
import { formatGeminiError, generateCoverLetterWithGemini, tailorResumeWithGemini } from '../../services/geminiService';
import { calculateHonestMatch, prepareSemanticMatch, sanitizeExternalHttpUrl } from '../../services/jobSearchService';
import { dispatchExportFile, generateDocxResume, generatePdfResume, previewPdfOnDevice } from '../../services/exporterService';
import { validateTailoredResumeStructure } from '../../utils/tailoredResumeGuard';
import { copyTextToClipboard } from '../../utils/clipboard';
import { importJobFromUrl } from '../../services/jobUrlImporter';

interface TailorResumeViewProps {
  job: JobPosting;
  onClose: () => void;
}

export const TailorResumeView: React.FC<TailorResumeViewProps> = ({ job, onClose }) => {
  const { t } = useIndianLanguage();
  const {
    masterResume, activeResumeId, geminiApiKey, tailoredArtifacts, saveTailoredArtifact, jobs, setJobs, setTailoringJob,
    applyForJob, updateApplicationStatus, applications, addToast, recordExportedMaterial, setActiveTab
  } = useWizardStore();
  const profileArtifactKey = (activeResumeId || 'legacy-profile') + '::' + job.id;
  const profileArtifact = tailoredArtifacts[profileArtifactKey] || null;
  const [artifact, setArtifact] = useState<TailoredArtifact | null>(() => profileArtifact || null);
  const [selectedVariantId, setSelectedVariantId] = useState(() => profileArtifact?.selectedVariantId || 'variant-a');
  const [showTailoredBullets, setShowTailoredBullets] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [jobDescriptionDraft, setJobDescriptionDraft] = useState(job.jobDescriptionRaw || '');
  const [tailorError, setTailorError] = useState<string | null>(() => {
    if (!masterResume) return t('Add your master resume before tailoring.');
    if (!geminiApiKey.trim()) return t('Add your Gemini API key in Settings to generate a tailored resume.');
    if ((job.jobDescriptionRaw || '').trim().length < 80) return t('Paste the full job description before tailoring.');
    if ((job.jobDescriptionRaw || '').trim().length < 180) return t('A complete job description of at least 180 characters is required before tailoring.');
    return null;
  });
  const isMountedRef = useRef(true);
  const [nativePreviewOpened, setNativePreviewOpened] = useState(false);
  const [hasClickedApply, setHasClickedApply] = useState(false);
  const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const [showCoverLetter, setShowCoverLetter] = useState(false);
  const [isGeneratingCoverLetter, setIsGeneratingCoverLetter] = useState(false);
  const [retryAction, setRetryAction] = useState<'tailor' | 'cover-letter' | null>(null);
  const [semanticMatchRevision, setSemanticMatchRevision] = useState(0);
  useEffect(() => {
    let mounted = true;
    if (masterResume && geminiApiKey.trim() && (job.jobDescriptionRaw||'').trim().length >= 180 && job.skillsRequired.length > 0) {
      void prepareSemanticMatch(job, masterResume, { apiKey: geminiApiKey, resumeId: activeResumeId || 'active-resume' }).then(() => {
        if (mounted) setSemanticMatchRevision(revision => revision + 1);
      });
    }
    return () => { mounted = false; };
  }, [job.id, job.jobDescriptionRaw, job.skillsRequired, masterResume, activeResumeId, geminiApiKey]);


  useEffect(() => { setArtifact(profileArtifact || null); setSelectedVariantId(profileArtifact?.selectedVariantId || 'variant-a'); }, [profileArtifactKey]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const setPdfUrlIfMounted = (next: React.SetStateAction<string | null>) => {
    if (isMountedRef.current) setPdfUrl(next);
  };

  useEffect(() => {
    isMountedRef.current = true;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      isMountedRef.current = false;
      window.removeEventListener('keydown', handleKey);
    };
  }, []);

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  }, [pdfUrl]);

  const variant = useMemo(
    () => artifact?.variants.find((item) => item.id === selectedVariantId) || artifact?.variants[0] || null,
    [artifact, selectedVariantId]
  );
  const handleCopyCoverLetter = async () => {
    if (!variant?.coverLetter) return;
    const copied = await copyTextToClipboard(variant.coverLetter);
    addToast(copied
      ? { type: 'success', message: 'Cover letter copied to clipboard.' }
      : { type: 'warning', message: 'Clipboard is unavailable. Select and copy the cover letter manually.' });
  };

  const handleGenerateCoverLetter = async () => {
    if (!masterResume || !geminiApiKey.trim() || !artifact || !variant) return;
    setIsGeneratingCoverLetter(true);
    setShowCoverLetter(true);
    setTailorError(null);
    try {
      const coverLetter = await generateCoverLetterWithGemini({ ...job, jobDescriptionRaw: jobDescriptionDraft }, masterResume, geminiApiKey);
      const next = { ...artifact, coverLetter, variants: artifact.variants.map(item => item.id === variant.id ? { ...item, coverLetter } : item) };
      setArtifact(next);
      saveTailoredArtifact(profileArtifactKey, next);
      setShowCoverLetter(true);
      setRetryAction(null);
    } catch (error) {
      setRetryAction('cover-letter');
      const message = formatGeminiError(error, t('Cover letter generation failed. Please retry.'));
      setTailorError(message);
      addToast({ type: 'warning', message });
    } finally {
      setIsGeneratingCoverLetter(false);
    }
  };

  const exportArtifact = useMemo(() => {
    if (!artifact || !variant) return null;
    return {
      ...artifact,
      selectedVariantId: variant.id,
      tailoredSummary: variant.tailoredSummary,
      highlightedSkills: variant.highlightedSkills,
      optimizedBullets: variant.optimizedBullets,
      coverLetter: variant.coverLetter,
      interviewPrepQuestions: variant.interviewPrepQuestions
    };
  }, [artifact, variant]);
  const match = masterResume ? calculateHonestMatch(job, masterResume, { apiKey: geminiApiKey, resumeId: activeResumeId || 'active-resume' }) : null;
  void semanticMatchRevision;
  const safeApplyUrl = sanitizeExternalHttpUrl(job.url);

  useEffect(() => {
    setJobDescriptionDraft(job.jobDescriptionRaw || '');
  }, [job.id, job.jobDescriptionRaw]);

  useEffect(() => {
    if ((job.jobDescriptionRaw || '').trim().length >= 180 || !safeApplyUrl) return;
    let cancelled = false;
    void importJobFromUrl(safeApplyUrl).then((hydrated) => {
      if (cancelled || !isMountedRef.current || (hydrated.jobDescriptionRaw || '').trim().length <= (job.jobDescriptionRaw || '').trim().length) return;
      const hydratedJob = { ...hydrated, id: job.id, url: job.url, source: job.source, postedDate: job.postedDate };
      setJobDescriptionDraft(hydratedJob.jobDescriptionRaw);
      setTailoringJob(hydratedJob);
      setJobs(jobs.map((item) => item.id === job.id ? hydratedJob : item));
      if (!masterResume) setTailorError(t('Add your master resume before tailoring.'));
      else if (!geminiApiKey.trim()) setTailorError(t('Add your Gemini API key in Settings to generate a tailored resume.'));
      else setTailorError(null);
    }).catch(() => {
      if (!cancelled && isMountedRef.current && masterResume && geminiApiKey.trim()) setTailorError('The full job description could not be retrieved automatically. Paste the complete description below.');
    });
    return () => { cancelled = true; };
  }, [job.id, job.jobDescriptionRaw, safeApplyUrl]);

  const handleGenerate = async () => {
    if (!masterResume) {
      setTailorError(t('Add your master resume before tailoring.'));
      return;
    }
    if (!geminiApiKey.trim()) {
      setTailorError(t('Add your Gemini API key in Settings to generate a tailored resume.'));
      return;
    }
    if (jobDescriptionDraft.trim().length < 180) {
      setTailorError(t('A complete job description of at least 180 characters is required before tailoring.'));
      return;
    }
    setTailorError(null);
    setIsGenerating(true);
    setPdfUrlIfMounted((current) => { if (current) URL.revokeObjectURL(current); return null; });
    setNativePreviewOpened(false);
    try {
      const generated = await tailorResumeWithGemini({ ...job, jobDescriptionRaw: jobDescriptionDraft }, masterResume, geminiApiKey);
      const checks = generated.variants.map((item) => ({
        variant: item.name,
        result: validateTailoredResumeStructure(masterResume, item.optimizedBullets, [item.tailoredSummary, item.coverLetter], item.highlightedSkills)
      }));
      const failed = checks.find((item) => !item.result.valid);
      if (failed) {
        setTailorError(failed.result.issues.slice(0, 3).join(' '));
        addToast({
          type: 'warning',
          title: t('Review required'),
          message: failed.result.issues.slice(0, 2).join(' ')
        });
        return;
      }
      const selected = generated.variants.find((item) => item.id === generated.selectedVariantId) || generated.variants[0];
      setArtifact(generated);
      setRetryAction(null);
      setSelectedVariantId(selected.id);
      saveTailoredArtifact(profileArtifactKey, generated);
      addToast({ type: 'success', title: t('Tailored resume ready'), message: t('Review every change before exporting or applying.') });
    } catch (error) {
      const message = formatGeminiError(error, t('Resume tailoring failed. Please try again.'));
      setRetryAction('tailor');
      setTailorError(message);
      addToast({ type: 'warning', message });
    } finally {
      setIsGenerating(false);
    }
  };

  const chooseVariant = (id: string) => {
    setSelectedVariantId(id);
    setPdfUrlIfMounted((current) => { if (current) URL.revokeObjectURL(current); return null; });
    setNativePreviewOpened(false);
    if (artifact) {
      const next = { ...artifact, selectedVariantId: id };
      setArtifact(next);
      saveTailoredArtifact(profileArtifactKey, next);
    }
  };

  const handlePreview = async () => {
    if (!masterResume || !exportArtifact) return;
    setIsExporting(true);
    try {
      const blob = await generatePdfResume(exportArtifact, masterResume);
      const fileName = `BYOC-${job.company.replace(/[^a-z0-9]+/gi, '-')}-Resume.pdf`;
      const preview = await previewPdfOnDevice(blob, fileName);
      if (preview.mode === 'native') {
        setPdfUrlIfMounted((current) => { if (current) URL.revokeObjectURL(current); return null; });
        setNativePreviewOpened(true);
      } else {
        setNativePreviewOpened(false);
        setPdfUrlIfMounted((current) => { if (current) URL.revokeObjectURL(current); return preview.blobUrl; });
      }
    } catch (error) {
      addToast({ type: 'warning', message: error instanceof Error ? error.message : t('PDF preview could not be created.') });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExport = async (format: 'pdf' | 'docx') => {
    if (!masterResume || !exportArtifact) return;
    setIsExporting(true);
    try {
      const blob = format === 'pdf'
        ? await generatePdfResume(exportArtifact, masterResume)
        : await generateDocxResume(exportArtifact, masterResume);
      const fileName = `BYOC-${job.company.replace(/[^a-z0-9]+/gi, '-')}-Resume.${format}`;
      const mime = format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const dispatched = await dispatchExportFile(blob, fileName, mime);
      if (dispatched) {
        recordExportedMaterial(profileArtifactKey, {
          format: format.toUpperCase() as 'PDF' | 'DOCX',
          fileName,
          exportedAt: new Date().toISOString(),
          variantId: variant?.id,
          variantName: variant?.name
        });
        addToast({ type: 'success', message: format === 'pdf' ? t('PDF saved and ready to share.') : t('DOCX saved and ready to share.') });
      } else {
        addToast({ type: 'warning', message: t('The file could not be shared or downloaded.') });
      }
    } catch (error) {
      addToast({ type: 'warning', message: error instanceof Error ? error.message : t('The file could not be exported.') });
    } finally {
      setIsExporting(false);
    }
  };

  const handleApplied = () => {
    const existing = applications.find((item) => item.jobId === job.id ||
      (item.company.trim().toLowerCase() === job.company.trim().toLowerCase() &&
       item.role.trim().toLowerCase() === job.title.trim().toLowerCase()));
    if (existing) {
      updateApplicationStatus(existing.id, 'Applied');
    } else {
      const created = applyForJob(job.id, 'Marked as applied from the tailored resume review.');
      if (created) updateApplicationStatus(created.id, 'Applied');
    }
    addToast({ type: 'success', title: t('Application updated'), message: t('Your application is now in the tracker.') });
    close();
    setActiveTab('tracking');
  };

  const close = () => onClose();

  return (
    <div data-byoc-tailor-resume="true" className="fixed inset-0 z-[100] overflow-y-auto bg-[#060812] text-slate-100">
      <header style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0px))' }} className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-amber-500/20 bg-[#060812]/95 px-4 pb-3 backdrop-blur-xl">
        <button type="button" onClick={close} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-amber-200 hover:bg-white/5">
          <ArrowLeft className="h-4 w-4" /> {t('Back')}
        </button>
        <div className="min-w-0 text-right">
          <p className="truncate text-xs font-bold text-white">{job.title}</p>
          <p className="truncate text-[11px] text-slate-400">{job.company}</p>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 p-4 pb-10 sm:p-6">
        <section className="rounded-2xl border border-amber-500/20 bg-[#0B0F24] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs text-slate-400">{t('ATS Match')}</p>
              <p className="text-2xl font-bold text-amber-300">{match?.statusText === 'No JD' ? 'No JD' : match?.score == null ? '—' : `${match.score}%`}</p>
            </div>
            <button type="button" onClick={() => void handleGenerate()} disabled={isGenerating || isExporting || !masterResume} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 text-sm font-bold text-[#060812] disabled:opacity-50">
              {isGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {artifact ? t('Regenerate Tailored Resume') : t('Generate Tailored Resume')}
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">{t('Your master resume remains unchanged. Review all tailored wording before exporting.')}</p>
          {!safeApplyUrl && <p role="status" className="mt-3 text-xs text-slate-400">{t('No external URL saved for this posting')}</p>}
          {tailorError && <div role="alert" className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">
            <p>{tailorError}</p>
            {masterResume && geminiApiKey.trim() && jobDescriptionDraft.trim().length >= 180 && <button type="button" onClick={() => retryAction === 'cover-letter' ? void handleGenerateCoverLetter() : void handleGenerate()} disabled={isGenerating || isGeneratingCoverLetter} className="mt-2 min-h-10 rounded-lg border border-amber-500/40 px-3 text-xs font-bold text-amber-200 disabled:opacity-50">{isGenerating || isGeneratingCoverLetter ? t('Retrying…') : t('Retry')}</button>}
            {!geminiApiKey.trim() && <button type="button" onClick={() => { onClose(); setActiveTab('settings'); }} className="mt-2 min-h-10 rounded-lg border border-amber-500/40 px-3 text-xs font-bold text-amber-200">{t('Open Settings')}</button>}
            {jobDescriptionDraft.trim().length < 180 && <div className="mt-3 space-y-1"><label className="block text-xs font-semibold text-slate-200">{t('Paste Full Job Description')}</label><textarea value={jobDescriptionDraft} onChange={(event) => { setJobDescriptionDraft(event.target.value); if (event.target.value.trim().length >= 180 && masterResume && geminiApiKey.trim()) setTailorError(null); }} rows={6} className="w-full rounded-lg border border-amber-500/30 bg-slate-950 p-3 text-xs text-white" placeholder={t('Paste the complete job description here')} /></div>}
          </div>}
          {masterResume && masterResume.experiences.length === 0 && <p role="status" className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">{t('No work experience entries are saved in your Master Resume. Add experience before generating tailored experience bullets.')}</p>}
        </section>

        {artifact && variant && exportArtifact && (
          <>
            <section className="space-y-3 rounded-2xl border border-slate-700 bg-[#0B0F24] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white">{t('Choose a resume emphasis')}</h2>
                <span className="text-[11px] text-slate-400">{t('Original / Tailored bullets')}</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {artifact.variants.map((item) => (
                  <button key={item.id} type="button" onClick={() => chooseVariant(item.id)} aria-pressed={variant.id === item.id} className={`rounded-xl border px-3 py-3 text-left text-xs ${variant.id === item.id ? 'border-amber-400 bg-amber-500/10 text-amber-100' : 'border-slate-700 text-slate-300'}`}>
                    <span className="block font-bold">{item.name}</span>
                    <span className="mt-1 block text-slate-400">{item.badge}</span>
                  </button>
                ))}
              </div>
              <div className="rounded-xl border border-slate-700/70 bg-slate-950/50 p-3">
                <h3 className="mb-2 text-xs font-bold text-amber-200">{t('Professional Summary')}</h3>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-200">{variant.tailoredSummary}</p>
                <h3 className="mb-2 mt-4 text-xs font-bold text-amber-200">{t('Prioritized Skills')}</h3>
                <div className="flex flex-wrap gap-1.5">{variant.highlightedSkills.map((skill) => <span key={skill} className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-2 py-1 text-xs text-amber-100">{skill}</span>)}</div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2"><h3 className="text-sm font-bold text-white">{t('Experience bullet review')}</h3><span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-200">{variant.optimizedBullets.length} {t('tailored bullets')}</span></div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setShowTailoredBullets((value) => !value)} className="min-h-10 rounded-lg border border-amber-500/30 px-3 text-xs font-semibold text-amber-200">{showTailoredBullets ? t('Show Original') : t('Show Tailored')}</button>
                  {variant.coverLetter && <button type="button" onClick={() => void handleCopyCoverLetter()} className="min-h-10 rounded-lg border border-amber-500/30 px-3 text-xs font-semibold text-amber-100">{t('Copy Cover Letter')}</button>}
                </div>
              </div>
              {masterResume?.experiences.map((experience) => (
                <div key={experience.id} className="space-y-2 rounded-xl border border-slate-800 p-3">
                  <p className="text-xs font-bold text-slate-200">{experience.role} · {experience.company}</p>
                  {experience.bullets.map((original, index) => {
                    const mapped = variant.optimizedBullets.find((item) => item.experienceId === experience.id && item.originalBullet.trim() === original.trim());
                    return (
                      <div key={experience.id + '-' + index} className="grid gap-2 rounded-lg bg-slate-900/70 p-3 sm:grid-cols-[1fr_auto_1fr]">
                        <p className="text-xs leading-relaxed text-slate-400">{original}</p>
                        <span className="hidden self-center text-amber-500 sm:block">→</span>
                        <p className="text-xs leading-relaxed text-slate-100">{showTailoredBullets && mapped ? mapped.tailoredBullet : original}</p>
                      </div>
                    );
                  })}
                </div>
              ))}
            </section>

            <section className="space-y-3 rounded-2xl border border-slate-700 bg-[#0B0F24] p-4">
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void handlePreview()} disabled={isExporting} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-amber-500/40 px-4 text-sm font-semibold text-amber-100 disabled:opacity-50"><FileText className="h-4 w-4" />{t(isNativeAndroid ? 'Open PDF to Review' : 'Preview PDF')}</button>
                {isNativeAndroid && <p className="basis-full text-xs leading-relaxed text-slate-400">{t('Select Drive PDF Viewer or Chrome to inspect your resume layout, then return here to confirm.')}</p>}
              </div>
              {nativePreviewOpened && (
                <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm leading-relaxed text-emerald-200">
                  {t('PDF opened in your device viewer. Confirm below once you have reviewed every section.')}
                </p>
              )}
              {pdfUrl && <p className="text-xs text-emerald-300">{t('Review the full PDF below. Confirm only after checking that every section is correct.')}</p>}
              {pdfUrl && <iframe title={t('Full-screen PDF preview')} src={pdfUrl} className="h-[72vh] w-full rounded-xl border border-slate-700 bg-white" />}
              {(pdfUrl || nativePreviewOpened) && (
                <>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void handleExport('pdf')} disabled={isExporting} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 text-sm font-bold text-[#060812] disabled:opacity-50"><Share2 className="h-4 w-4" />{t('Confirm & Save / Share PDF')}</button>
                    <button type="button" onClick={() => void handleExport('docx')} disabled={isExporting} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-100 disabled:opacity-50"><Download className="h-4 w-4" />{t('Download DOCX')}</button>
                    <button type="button" onClick={() => void handleGenerateCoverLetter()} disabled={isGeneratingCoverLetter || !geminiApiKey.trim()} className="min-h-11 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-100 disabled:opacity-50">{isGeneratingCoverLetter ? t('Generating Cover Letter…') : t('Generate Cover Letter')}</button>
                  </div>
                  {showCoverLetter && (variant.coverLetter
                    ? <div className="whitespace-pre-wrap rounded-xl border border-slate-700 bg-slate-950/60 p-4 text-sm leading-relaxed text-slate-200">{variant.coverLetter}</div>
                    : <p role="status" className="rounded-xl border border-slate-700 bg-slate-950/60 p-4 text-sm text-slate-300">{isGeneratingCoverLetter ? t('Generating your cover letter…') : t('Your cover letter will appear here after generation.')}</p>)}
                </>
              )}
            </section>

            {(pdfUrl || nativePreviewOpened) && (
              <section className="flex flex-col gap-2 rounded-2xl border border-amber-500/20 bg-[#0B0F24] p-4 sm:flex-row">
                {safeApplyUrl && <a href={safeApplyUrl} onClick={() => setHasClickedApply(true)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 text-sm font-bold text-[#060812]">{t('Apply on Company Site')} <ExternalLink className="h-4 w-4" /></a>}
                <div className="flex flex-1 flex-col gap-2">
                  {hasClickedApply && <p role="status" className="text-xs leading-relaxed text-amber-200">{t('Finished applying on the company site? Tap Mark as Applied to track it.')}</p>}
                  <button type="button" onClick={handleApplied} className="min-h-12 w-full rounded-xl border border-amber-500/40 px-4 text-sm font-semibold text-amber-100">{t('Mark as Applied')}</button>
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
};
