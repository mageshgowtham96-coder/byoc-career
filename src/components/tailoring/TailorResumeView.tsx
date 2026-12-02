import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ArrowLeft, Download, ExternalLink, FileText, Loader2, RefreshCw, Share2 } from 'lucide-react';
import type { JobPosting, TailoredArtifact } from '../../types';
import { useWizardStore } from '../../store/useWizardStore';
import { useIndianLanguage } from '../../i18n/indianLanguages';
import { tailorResumeWithGemini } from '../../services/geminiService';
import { calculateHonestMatch, sanitizeExternalHttpUrl } from '../../services/jobSearchService';
import { dispatchExportFile, generateDocxResume, generatePdfResume, previewPdfOnDevice } from '../../services/exporterService';
import { validateTailoredResumeStructure } from '../../utils/tailoredResumeGuard';

interface TailorResumeViewProps {
  job: JobPosting;
  onClose: () => void;
}

export const TailorResumeView: React.FC<TailorResumeViewProps> = ({ job, onClose }) => {
  const { t } = useIndianLanguage();
  const {
    masterResume, geminiApiKey, tailoredArtifacts, saveTailoredArtifact,
    applyForJob, updateApplicationStatus, applications, addToast, recordExportedMaterial, setActiveTab
  } = useWizardStore();
  const [artifact, setArtifact] = useState<TailoredArtifact | null>(() => tailoredArtifacts[job.id] || null);
  const [selectedVariantId, setSelectedVariantId] = useState(() => tailoredArtifacts[job.id]?.selectedVariantId || 'variant-a');
  const [showTailoredBullets, setShowTailoredBullets] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [nativePreviewOpened, setNativePreviewOpened] = useState(false);
  const [hasClickedApply, setHasClickedApply] = useState(false);
  const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const [showCoverLetter, setShowCoverLetter] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const handleBack = () => onCloseRef.current();
    if (!window.history.state?.byocTailorResume) window.history.pushState({ ...(window.history.state || {}), byocTailorResume: true }, '');
    window.addEventListener('popstate', handleBack);
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('popstate', handleBack);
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
  const match = masterResume ? calculateHonestMatch(job, masterResume) : null;
  const safeApplyUrl = sanitizeExternalHttpUrl(job.url);

  const handleGenerate = async () => {
    if (!masterResume) {
      addToast({ type: 'warning', message: t('Add your master resume before tailoring.') });
      return;
    }
    if (!geminiApiKey.trim()) {
      addToast({ type: 'warning', message: t('Add your Gemini API key in Settings to generate a tailored resume.') });
      return;
    }
    if ((job.jobDescriptionRaw || '').trim().length < 180) {
      addToast({ type: 'warning', message: t('A complete job description is required before tailoring.') });
      return;
    }
    setIsGenerating(true);
    setPdfUrl((current) => { if (current) URL.revokeObjectURL(current); return null; });
    setNativePreviewOpened(false);
    try {
      const generated = await tailorResumeWithGemini(job, masterResume, geminiApiKey);
      const checks = generated.variants.map((item) => ({
        variant: item.name,
        result: validateTailoredResumeStructure(masterResume, item.optimizedBullets, [item.tailoredSummary, item.coverLetter], item.highlightedSkills)
      }));
      const failed = checks.find((item) => !item.result.valid);
      if (failed) {
        addToast({
          type: 'warning',
          title: t('Review required'),
          message: failed.result.issues.slice(0, 2).join(' ')
        });
        return;
      }
      const selected = generated.variants.find((item) => item.id === generated.selectedVariantId) || generated.variants[0];
      setArtifact(generated);
      setSelectedVariantId(selected.id);
      saveTailoredArtifact(job.id, generated);
      addToast({ type: 'success', title: t('Tailored resume ready'), message: t('Review every change before exporting or applying.') });
    } catch (error) {
      addToast({ type: 'warning', message: error instanceof Error ? error.message : t('Resume tailoring failed. Please try again.') });
    } finally {
      setIsGenerating(false);
    }
  };

  const chooseVariant = (id: string) => {
    setSelectedVariantId(id);
    setPdfUrl((current) => { if (current) URL.revokeObjectURL(current); return null; });
    setNativePreviewOpened(false);
    if (artifact) {
      const next = { ...artifact, selectedVariantId: id };
      setArtifact(next);
      saveTailoredArtifact(job.id, next);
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
        setPdfUrl((current) => { if (current) URL.revokeObjectURL(current); return null; });
        setNativePreviewOpened(true);
      } else {
        setNativePreviewOpened(false);
        setPdfUrl((current) => { if (current) URL.revokeObjectURL(current); return preview.blobUrl; });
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
        recordExportedMaterial(job.id, {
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

  const close = () => {
    if (window.history.state?.byocTailorResume) window.history.back();
    else onClose();
  };

  return (
    <div data-byoc-tailor-resume="true" className="fixed inset-0 z-[100] overflow-y-auto bg-[#060812] text-slate-100">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-amber-500/20 bg-[#060812]/95 px-4 py-3 backdrop-blur-xl">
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
              <p className="text-2xl font-bold text-amber-300">{match?.score == null ? '—' : `${match.score}%`}</p>
            </div>
            <button type="button" onClick={() => void handleGenerate()} disabled={isGenerating || isExporting || !masterResume} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 text-sm font-bold text-[#060812] disabled:opacity-50">
              {isGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {artifact ? t('Regenerate Tailored Resume') : t('Generate Tailored Resume')}
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">{t('Your master resume remains unchanged. Review all tailored wording before exporting.')}</p>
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
                <h3 className="text-sm font-bold text-white">{t('Experience bullet review')}</h3>
                <button type="button" onClick={() => setShowTailoredBullets((value) => !value)} className="min-h-10 rounded-lg border border-amber-500/30 px-3 text-xs font-semibold text-amber-200">{showTailoredBullets ? t('Show Original') : t('Show Tailored')}</button>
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
                    <button type="button" onClick={() => setShowCoverLetter((value) => !value)} className="min-h-11 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-100">{t('Generate Cover Letter')}</button>
                  </div>
                  {showCoverLetter && <div className="whitespace-pre-wrap rounded-xl border border-slate-700 bg-slate-950/60 p-4 text-sm leading-relaxed text-slate-200">{variant.coverLetter || t('No cover letter was generated.')}</div>}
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
