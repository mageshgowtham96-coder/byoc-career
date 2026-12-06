import React, { useState } from 'react';
import { getMatchWarningMessage } from '../../utils/matchWarning';
import { useWizardStore } from '../../store/useWizardStore';
import { useIndianLanguage } from '../../i18n/indianLanguages';
import {
  calculateHonestMatch,
  prepareSemanticMatch,
  sanitizeExternalHttpUrl,
  mergePortalShortcuts,
  buildPortalShortcutUrl,
  type JobSearchResult
} from '../../services/jobSearchService';
import type { JobPosting, ApplicationRecord, JobSourcePortal } from '../../types';
import { getOccupationSuggestions } from '../../services/roleSuggestions';
import { getCitySuggestions, type NominatimCityResult } from '../../services/citySuggestions';
import { importJobFromUrl, parsePastedJobDescription, cleanJobDescriptionHtml, structureJobDescription as structurePastedJobDescription } from '../../services/jobUrlImporter';
import { structureJobDescription } from '../../services/jobDescriptionStructure';
import { searchMultiAtsJobs, rankAtsJobs, hydrateMultiAtsJobDescription, expandOccupationSearchTermsLocally, parseCustomAtsBoardUrl, MULTI_ATS_BOARD_COUNT } from '../../services/multiAtsJobService';

import {
  Search,
  MapPin,
  DollarSign,
  PlusCircle,
  CheckCircle,
  AlertCircle,
  ArrowRight,
  Sparkles,
  FileText,
  Briefcase,
  TrendingUp,
  ShieldAlert,
  History,
  BookmarkCheck,
  Globe,
  RefreshCw,
  ExternalLink,
  Link2,
  Trash2,
  X
} from 'lucide-react';


const citySuggestionCache = new Map<string, NominatimCityResult[]>();


type MemoizedJobCardProps={job:JobPosting;renderCard:(job:JobPosting)=>React.ReactNode;expanded:boolean;selected:boolean;trackedRecord:ApplicationRecord|undefined;historyBadge:string;matchWarning:string|null|undefined;locationScope:string;previouslyTracked:boolean;upgrade:boolean;editing:boolean;editDraft:string;resumeIngested:boolean;translate:(key:string)=>string};
const MemoizedJobCard=React.memo((props:MemoizedJobCardProps)=>props.renderCard(props.job));

export const SourcingTab: React.FC<{ sharedPayload?: string | null; onSharedPayloadConsumed?: () => void }> = ({ sharedPayload, onSharedPayloadConsumed }) => {
  const { t } = useIndianLanguage();
  const {
    jobs,
    isAuthenticated,
    applications,
    applyForJob,
    updateApplicationStatus,
    setJobs,
    selectedJobId,
    setSelectedJobId,
    masterResume,
    savedResumeProfiles,
    activeResumeId,
    geminiApiKey,
    hasMasterResume,
    setActiveTab,
    addJob,
    checkRejectionCollision,
    isJobPreviouslyTracked,
    candidatePreferences,
    setCandidatePreferences,
    addPortalShortcut,
    removePortalShortcut,
    updateJobUrl,
    setTailoringJob,
    addToast
  } = useWizardStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  React.useEffect(() => { const timer=window.setTimeout(()=>setDebouncedSearchQuery(searchQuery),250); return ()=>window.clearTimeout(timer); },[searchQuery]);
  const workplaceFilter: 'All' | 'Remote' | 'Hybrid' | 'On-site' = 'All';
  const portalFilter: JobSourcePortal = 'All';
  const [optionalLocation, setOptionalLocation] = useState(
    candidatePreferences?.preferredLocations?.[0] || ''
  );
  const [debouncedLocationFilter,setDebouncedLocationFilter]=useState(candidatePreferences?.preferredLocations?.[0]||'');
  React.useEffect(()=>{const timer=window.setTimeout(()=>setDebouncedLocationFilter(optionalLocation),250);return()=>window.clearTimeout(timer);},[optionalLocation]);
  const [locationSuggestionsOpen, setLocationSuggestionsOpen] = useState(false);
  const [liveSearchReport, setLiveSearchReport] = useState<JobSearchResult | null>(null);
  const [showAddJobModal, setShowAddJobModal] = useState(false);
  const [occupationSuggestionsOpen,setOccupationSuggestionsOpen]=useState(false);
  const [activeSuggestionIndex,setActiveSuggestionIndex]=useState(0);
  const [isDiscoveringJobs,setIsDiscoveringJobs]=useState(false);
  const [atsLoadedBoards,setAtsLoadedBoards]=useState(0);
  const [atsTotalBoards,setAtsTotalBoards]=useState(MULTI_ATS_BOARD_COUNT);
  const [searchPage,setSearchPage]=useState(1);
  const searchRequestIdRef=React.useRef(0);
  const [jobUrlInput,setJobUrlInput]=useState('');
  const [isAutoImporting,setIsAutoImporting]=useState(false);
  const [jobImportStatus,setJobImportStatus]=useState('');
  const [customCareerBoardUrl,setCustomCareerBoardUrl]=useState('');
  React.useEffect(() => {
    if (isAuthenticated) return;
    ++searchRequestIdRef.current;
    setSearchQuery('');setDebouncedSearchQuery('');setOptionalLocation('');setDebouncedLocationFilter('');setExpandedJobId(null);setLocationSuggestionsOpen(false);setOccupationSuggestionsOpen(false);setActiveSuggestionIndex(0);
    setSearchPage(1);setLiveSearchReport(null);setJobUrlInput('');setJobImportStatus('');setCustomCareerBoardUrl('');setShowAddJobModal(false);setShowAddShortcutForm(false);setFocusPasteOnOpen(false);
    setIsDiscoveringJobs(false);setAtsLoadedBoards(0);setAtsTotalBoards(MULTI_ATS_BOARD_COUNT);setIsAutoImporting(false);
  },[isAuthenticated]);

  const saveCustomCareerBoard=()=>{
    const parsed=parseCustomAtsBoardUrl(customCareerBoardUrl);
    if(!parsed){addToast({type:'warning',title:'Unsupported Career Board',message:'Paste a public Greenhouse, Lever, Ashby, SmartRecruiters, Workable or Recruitee board URL.'});return;}
    const existing=candidatePreferences.customCareerBoardUrls||[];
    const normalized=customCareerBoardUrl.trim();
    if(existing.some(value=>parseCustomAtsBoardUrl(value)?.ats===parsed.ats&&parseCustomAtsBoardUrl(value)?.slug===parsed.slug)){addToast({type:'info',message:'This company career board is already saved.'});return;}
    setCandidatePreferences({customCareerBoardUrls:[...existing,normalized]});
    setCustomCareerBoardUrl('');
    addToast({type:'success',title:'Career Board Saved',message:parsed.company+' · '+parsed.ats+' will be included in explicit job searches.'});
  };
  const removeCustomCareerBoard=(url:string)=>setCandidatePreferences({customCareerBoardUrls:(candidatePreferences.customCareerBoardUrls||[]).filter(value=>value!==url)});

  const [focusPasteOnOpen,setFocusPasteOnOpen]=useState(false);

  // Portal Shortcut Builder & Inline Listing URL Editor
  const [showAddShortcutForm, setShowAddShortcutForm] = useState(false);
  const [shortcutName, setShortcutName] = useState('');
  const [shortcutUrl, setShortcutUrl] = useState('');
  const [editingUrlJobId, setEditingUrlJobId] = useState<string | null>(null);
  const [inlineUrlDraft, setInlineUrlDraft] = useState('');
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [hydratingJobIds, setHydratingJobIds] = React.useState<Record<string, boolean>>({});

  // Rejection collision alert modal state
  const [collisionRecord, setCollisionRecord] = useState<{ job: JobPosting; pastApp: ApplicationRecord } | null>(null);

  // New Custom Job Form State (clean unassumed inputs)
  const [customTitle, setCustomTitle] = useState('');
  const [customCompany, setCustomCompany] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customSource, setCustomSource] = useState('User Import');
  const [customLocation, setCustomLocation] = useState('');
  const [customWorkplace, setCustomWorkplace] = useState<'Remote' | 'Hybrid' | 'On-site' | 'Unspecified'>('Unspecified');
  const [customSalary, setCustomSalary] = useState('');
  const [customSkills, setCustomSkills] = useState('');
  const [customRawJD, setCustomRawJD] = useState('');

  const portalShortcuts = React.useMemo(
    () => mergePortalShortcuts(candidatePreferences?.portalShortcuts),
    [candidatePreferences?.portalShortcuts]
  );

  const resumeIngested = hasMasterResume();
  const locationCandidates = React.useMemo(()=>Array.from(new Set([
    ...jobs.map(j=>j.location.trim()),
    masterResume?.contactInfo.location || '',
    ...candidatePreferences.preferredLocations
  ].filter(Boolean))),[jobs,masterResume?.contactInfo.location,candidatePreferences.preferredLocations]);
  const [geocodedCitySuggestions, setGeocodedCitySuggestions] = useState<NominatimCityResult[]>([]);
  const locationSuggestions = getCitySuggestions(optionalLocation, locationCandidates, geocodedCitySuggestions);
  React.useEffect(() => {
    const query = optionalLocation.trim();
    if (query.length < 2) { setGeocodedCitySuggestions([]); return; }
    const cacheKey = query.toLowerCase();
    const cached = citySuggestionCache.get(cacheKey);
    if (cached?.length) { setGeocodedCitySuggestions(cached); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('countrycodes', 'in');
        url.searchParams.set('limit', '12');
        url.searchParams.set('addressdetails', '1');
        url.searchParams.set('featuretype', 'city');
        url.searchParams.set('extratags', '1');
        url.searchParams.set('q', query);
        const response = await fetch(url.toString(), { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!response.ok) return;
        const data = await response.json() as NominatimCityResult[];
        if (data.length) citySuggestionCache.set(cacheKey, data);
        setGeocodedCitySuggestions(data);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) setGeocodedCitySuggestions([]);
      }
    }, 1000);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [optionalLocation]);


  const occupationSuggestions=React.useMemo(()=>getOccupationSuggestions(searchQuery,masterResume?.experiences?.map(experience=>experience.role)||[],jobs.map(j=>j.title)),[searchQuery,masterResume?.experiences,jobs]);

  const commitNewJobToWorkspace = (job: JobPosting) => {
    setSearchQuery('');
    setOptionalLocation('');
    setSearchPage(1);
    addJob(job);
    setSelectedJobId(job.id);
  };
  const handleDiscoverJobs=async(title=searchQuery)=>{
    const role=title.trim();
    if(!role){addToast({type:'info',message:t('Enter a job title before searching.')});return;}
    const requestId=++searchRequestIdRef.current;
    const requestProfileId=activeResumeId;
    const retainedJobs=jobs.filter(job=>!(/^(greenhouse|lever|smartrecruiters|ashby|workday|oracle)/i.test(job.source)));
    setJobs(retainedJobs);
    setIsDiscoveringJobs(true);
    setSearchPage(1);
    setSearchQuery(role);
    setAtsLoadedBoards(0);
    setLiveSearchReport(null);
    try{
      const result=await searchMultiAtsJobs(role,optionalLocation,masterResume,progress=>{
        if(requestId!==searchRequestIdRef.current||useWizardStore.getState().activeResumeId!==requestProfileId)return;
        setAtsLoadedBoards(progress.completedBoards);setAtsTotalBoards(progress.totalBoards);
        setLiveSearchReport({jobs:progress.jobs,totalFound:progress.jobs.length,sourcesQueried:progress.sources,locationNotice:progress.wave==='wave1'?t('Fast employer boards loaded. Enterprise boards are loading in the background.'):t('All employer-board waves completed. Highest ATS match scores appear first; role relevance and recency break ties.'),lastUpdated:new Date().toISOString()});
        setJobs([...retainedJobs,...progress.jobs]);
      },{apiKey:geminiApiKey,resumeId:activeResumeId || undefined,customBoardUrls:candidatePreferences.customCareerBoardUrls||[]});
      if(requestId!==searchRequestIdRef.current||useWizardStore.getState().activeResumeId!==requestProfileId)return;
      setAtsLoadedBoards(result.loadedBoards);setAtsTotalBoards(result.totalBoards);
      setJobs([...retainedJobs,...result.jobs]);
      setLiveSearchReport({jobs:result.jobs,totalFound:result.jobs.length,sourcesQueried:result.sources,locationNotice:t('Highest ATS match scores appear first; role relevance and recency break ties.'),lastUpdated:new Date().toISOString()});
      addToast({type:result.jobs.length?'success':'info',title:result.jobs.length?t('Employer Jobs Loaded'):t('No Live Roles Found'),message:`${t('Loaded')} ${result.loadedBoards}/${result.totalBoards} ${t('employer boards')} · ${t('Found')} ${result.jobs.length} ${t('live roles')}`});
    }catch(err){if(requestId===searchRequestIdRef.current)addToast({type:'warning',message:err instanceof Error?err.message:t('Employer-board search unavailable.')});}
    finally{if(requestId===searchRequestIdRef.current)setIsDiscoveringJobs(false);}
  };
  const handleAutoImportUrl=async(url=jobUrlInput,fallback?:{title?:string;company?:string})=>{
    const importProfileId=activeResumeId;
    setIsAutoImporting(true);
    try{
      const cleanUrl=sanitizeExternalHttpUrl(url);
      const cached=cleanUrl?jobs.find(j=>sanitizeExternalHttpUrl(j.url)===cleanUrl&&(j.jobDescriptionRaw||'').trim().length>=500):undefined;
      if(cached){setSelectedJobId(cached.id);setJobUrlInput('');setJobImportStatus(t('Job already imported. Reused the locally cached description.'));addToast({type:'info',title:'Already Imported',message:'Reusing the locally cached job description; no page fetch was needed.'});return;}
      const extracted=await importJobFromUrl(url);
      const importState=useWizardStore.getState();if(!importState.isAuthenticated||importState.activeResumeId!==importProfileId)return;
      if(masterResume)await prepareSemanticMatch(extracted,masterResume,{apiKey:geminiApiKey,resumeId:activeResumeId || undefined});
      const currentState=useWizardStore.getState();if(!currentState.isAuthenticated||currentState.activeResumeId!==importProfileId)return;
      const match=calculateHonestMatch(extracted,masterResume,{apiKey:geminiApiKey,resumeId:activeResumeId || undefined});
      const fullJob={...extracted,fitScore:match.score,matchedKeywords:match.matchedKeywords,missingKeywords:match.missingKeywords,matchedSkills:match.matchedSkills,missingSkills:match.missingSkills,fitStatusText:match.statusText,eligibility:match.eligibility};
      // Imported opportunities use the shared workspace commit path.
      commitNewJobToWorkspace(fullJob);
      setJobUrlInput('');setJobImportStatus(t('Job imported successfully. Full description is available for on-device matching.'));
      addToast({type:'success',title:'Job Imported Automatically',message:`Retrieved the job description for ${fullJob.title}. Match score: ${match.score===null?'Unavailable':match.score+'%'}.`});
    }catch(err){
      const message='We could only read part of this page. Please paste the full job description below so your match score is accurate.';
      setJobImportStatus(t('Automatic reading failed. Paste the full job description below.'));
      addToast({type:'info',title:'Manual Description Needed',message});
      setCustomUrl(url);
      if (fallback) {
        setCustomTitle(fallback.title || '');
        setCustomCompany(fallback.company || '');
      }
      setFocusPasteOnOpen(true);
      setShowAddJobModal(true);
    }
    finally{setIsAutoImporting(false);}
  };

  const scoredJobs=React.useMemo(()=>jobs.map(job=>{
    const match=calculateHonestMatch(job,masterResume,{apiKey:geminiApiKey,resumeId:activeResumeId || undefined});
    return {...job,fitScore:masterResume?match.score:null,fitStatusText:match.statusText,matchedKeywords:match.matchedKeywords,missingKeywords:match.missingKeywords,matchedSkills:match.matchedSkills,missingSkills:match.missingSkills,fitSummary:match.fitSummary,eligibility:match.eligibility};
  }),[jobs,masterResume,activeResumeId,geminiApiKey]);
  const filteredJobs=React.useMemo(()=>{
    const requiredTerms=expandOccupationSearchTermsLocally(debouncedSearchQuery);
    const city=debouncedLocationFilter.trim().toLowerCase();
    const filtered=scoredJobs.filter(job=>{
      if(debouncedSearchQuery.trim()){
        if(!requiredTerms.length)return false;
        const words=new Set((job.title+' '+job.jobDescriptionRaw).toLocaleLowerCase().replace(/[^\\p{L}\\p{N}+#.]+/gu,' ').split(/\\s+/));
        const normalized=' '+(job.title+' '+job.jobDescriptionRaw).toLocaleLowerCase().replace(/[^\\p{L}\\p{N}+#.]+/gu,' ')+' ';
        if(!requiredTerms.some(term=>term.includes(' ')?normalized.includes(' '+term+' '):words.has(term)))return false;
      }
      if(!city||/^(all|any|india)$/i.test(city))return true;
      const location=(job.location||'').toLowerCase();
      const remote=job.workplaceType==='Remote'||/\\bremote\\b|anywhere|all[- ]india|india[- ]wide/i.test(location);
      return remote||location.includes(city);
    });
    return rankAtsJobs(filtered,debouncedSearchQuery,debouncedLocationFilter);
  },[scoredJobs,debouncedSearchQuery,debouncedLocationFilter]);
  const pagedJobs=React.useMemo(()=>({jobs:filteredJobs.slice(0,searchPage*20),page:searchPage,totalPages:Math.max(1,Math.ceil(filteredJobs.length/20)),total:filteredJobs.length}),[filteredJobs,searchPage]);
  React.useEffect(()=>{++searchRequestIdRef.current;setSearchPage(1);setExpandedJobId(null);setIsDiscoveringJobs(false);},[activeResumeId]);
  React.useEffect(()=>{setSearchPage(1);},[debouncedSearchQuery,debouncedLocationFilter]);


  const handleSelectJob = async (job: JobPosting) => {
    const check = checkRejectionCollision(job.company, job.title);
    if (check.isCollision && check.pastRecord) {
      setCollisionRecord({ job, pastApp: check.pastRecord });
      addToast({ type: 'warning', title: 'Previous Rejection History Located for this Role', message: `A past rejection was recorded for ${job.title} at ${job.company}. Review history logs to avoid wasteful repeated submissions.` });
      return;
    }
    setSelectedJobId(job.id);
    addToast({ type: 'info', title: 'Target Position Set', message: `Selected ${job.title} at ${job.company} for Vetting & Customization.` });
  };

  const ensureFullJobDescription = async (job: JobPosting): Promise<JobPosting> => {
    let resolved = job;
    if ((resolved.jobDescriptionRaw || '').trim().length < 180) {
      try {
        resolved = await hydrateMultiAtsJobDescription(resolved);
      } catch {
        // Continue to the general ATS/page importer when a provider-specific detail route is unavailable.
      }
    }
    if ((resolved.jobDescriptionRaw || '').trim().length < 180 && sanitizeExternalHttpUrl(resolved.url)) {
      try {
        const hydrated = await importJobFromUrl(resolved.url);
        if ((hydrated.jobDescriptionRaw || '').trim().length > (resolved.jobDescriptionRaw || '').trim().length) {
          resolved = { ...resolved, ...hydrated, id: job.id };
        }
      } catch {
        // The cached posting remains available; the user can paste the complete description manually.
      }
    }
    if (resolved.jobDescriptionRaw !== job.jobDescriptionRaw) {
      const liveJobs=useWizardStore.getState().jobs;
      setJobs(liveJobs.map((item) => item.id === job.id ? resolved : item));
    }
    return resolved;
  };

  const handleOpenTailor = async (job: JobPosting) => {
    const collision = checkRejectionCollision(job.company, job.title);
    if (collision.isCollision && collision.pastRecord) {
      setCollisionRecord({ job, pastApp: collision.pastRecord });
      return;
    }
    const selectedJob = await ensureFullJobDescription(job);
    if ((selectedJob.jobDescriptionRaw || '').trim().length < 180) {
      addToast({ type: 'info', title: 'Full description needed', message: 'Open See Details or paste the complete job description before generating a tailored resume.' });
    }
    setSelectedJobId(selectedJob.id);
    setTailoringJob(selectedJob);
  };

  const handleSaveJob = async (job: JobPosting) => {
    const collision = checkRejectionCollision(job.company, job.title);
    if (collision.isCollision && collision.pastRecord) {
      setCollisionRecord({ job, pastApp: collision.pastRecord });
      return;
    }
    const fullJob = await ensureFullJobDescription(job);
    const existing = applications.find((item) => item.jobId === fullJob.id);
    if (existing || isJobPreviouslyTracked(fullJob.company, fullJob.title)) {
      addToast({ type: 'info', message: 'This role is already in your tracker.' });
      return;
    }
    const saved = applyForJob(fullJob.id, 'Saved from Find Jobs.');
    if (saved) updateApplicationStatus(saved.id, 'Saved');
  };

  const handleToggleDetails = (job: JobPosting) => {
    if (expandedJobId === job.id) {
      setExpandedJobId(null);
      return;
    }
    setExpandedJobId(job.id);
    if ((job.jobDescriptionRaw || '').trim().length < 180 && !hydratingJobIds[job.id]) {
      setHydratingJobIds(prev => ({ ...prev, [job.id]: true }));
      void ensureFullJobDescription(job).finally(() => {
        setHydratingJobIds(prev => {
          const next = { ...prev };
          delete next[job.id];
          return next;
        });
      });
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) { addToast({ type: 'info', title: 'Clipboard Empty', message: 'Copy a job description first.' }); return; }
      setCustomRawJD(text);
      const parsed = parsePastedJobDescription(text);
      if (parsed.title) setCustomTitle(parsed.title);
      if (parsed.company) setCustomCompany(parsed.company);
      if (parsed.location) setCustomLocation(parsed.location);
      if (parsed.workplaceType && parsed.workplaceType !== 'Unspecified') setCustomWorkplace(parsed.workplaceType);
      if (parsed.skills.length) setCustomSkills(parsed.skills.join(', '));
      addToast({ type: 'success', title: 'Clipboard Pasted', message: 'Job details and skills were extracted locally without using AI tokens.' });
    } catch {
      addToast({ type: 'warning', title: 'Clipboard Access Unavailable', message: 'Clipboard permission was denied. Paste the text into the description field manually.' });
    }
  };
  React.useEffect(() => {
    if (!sharedPayload?.trim()) return;
    const payload = sharedPayload.trim();
    const parsed = parsePastedJobDescription(payload);
    const urlMatch = payload.match(/https?:\/\/[^\s<>"']+/i);
    const cleanUrl = urlMatch
      ? sanitizeExternalHttpUrl(urlMatch[0].replace(/[),.;!?]+$/, ''))
      : null;
    setActiveTab('sourcing');

    if (cleanUrl) {
      const sharedTextWithoutUrl = payload.replace(urlMatch?.[0] || '', ' ').trim();
      const firstUsefulLine = sharedTextWithoutUrl.split(/\r?\n/).map(line => line.trim()).find(Boolean) || '';
      const fallbackTitle = parsed.title || firstUsefulLine.replace(/^(job\s*title|position)\s*:\s*/i, '').slice(0, 120);
      if (fallbackTitle) setCustomTitle(fallbackTitle);
      if (parsed.company) setCustomCompany(parsed.company);
      setCustomUrl(cleanUrl);
      setJobUrlInput(cleanUrl);
      setShowAddJobModal(false);
      void handleAutoImportUrl(cleanUrl, { title: fallbackTitle, company: parsed.company });
      onSharedPayloadConsumed?.();
      return;
    }

    setCustomRawJD(payload);
    const firstLine = payload.split(/\r?\n/).map(line => line.trim()).find(Boolean) || '';
    const fallbackTitle = parsed.title || firstLine.replace(/^(job\s*title|position)\s*:\s*/i, '').slice(0, 120);
    if (fallbackTitle) setCustomTitle(fallbackTitle);
    if (parsed.company) setCustomCompany(parsed.company);
    if (parsed.location) setCustomLocation(parsed.location);
    if (parsed.skills.length) setCustomSkills(parsed.skills.join(', '));
    setFocusPasteOnOpen(true);
    setShowAddJobModal(true);
    addToast({ type: 'success', title: 'Shared Job Text Received', message: 'Details were parsed locally. Review and save the job description.' });
    onSharedPayloadConsumed?.();
  }, [sharedPayload, onSharedPayloadConsumed]);

  const handleCreateCustomJob = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customTitle.trim() || !customCompany.trim() || !customRawJD.trim()) {
      addToast({
        type: 'warning',
        message: 'Job Title, Company, and Raw Job Description are required.'
      });
      return;
    }

    const cleanedJD=cleanJobDescriptionHtml(customRawJD.trim()),jobSections=structurePastedJobDescription(cleanedJD);
    if(cleanedJD.length<180){
      addToast({type:'warning',title:'Incomplete Job Description',message:'BYOC will not save a partial JD or score it. Paste at least 180 characters of real responsibilities and qualifications, or use Share from the original job app.'});
      return;
    }

    // Check Rejection Collision for custom jobs as well
    const check = checkRejectionCollision(customCompany.trim(), customTitle.trim());
    if (check.isCollision && check.pastRecord) {
      addToast({
        type: 'warning',
        title: 'Previous Rejection History Located for this Role',
        message: `You previously recorded a rejection for this company and position on ${new Date(check.pastRecord.appliedDate).toLocaleDateString()}.`
      });
    }

    const rawUrlInput = customUrl.trim();
    const cleanListingUrl = rawUrlInput ? sanitizeExternalHttpUrl(rawUrlInput) : null;
    if (rawUrlInput && !cleanListingUrl) {
      addToast({
        type: 'warning',
        title: 'Invalid Listing URL',
        message: 'Listing URL must start with https:// or http:// (or leave blank to attach later).'
      });
      return;
    }

    const chosenSource = customSource.trim() || 'User Import';

    const skillsArray = customSkills
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const honest = calculateHonestMatch(
      {
        id: 'temp',
        title: customTitle.trim(),
        company: customCompany.trim(),
        location: customLocation.trim() || 'Location Unspecified',
        workplaceType: customWorkplace,
        salary: customSalary.trim() || 'Undisclosed',
        postedDate: 'Just now',
        source: chosenSource,
        url: cleanListingUrl || '#',
        skillsRequired: skillsArray,
        fitScore: null,
        matchedKeywords: [],
        missingKeywords: [],
        experienceLevel: 'Unspecified',
        jobDescriptionRaw: cleanedJD,
        jobSections
      },
      masterResume
    );

    const newJob: JobPosting = {
      id: 'custom-' + Date.now(),
      title: customTitle.trim(),
      company: customCompany.trim(),
      location: customLocation.trim() || 'Location Unspecified',
      workplaceType: customWorkplace,
      salary: customSalary.trim() || 'Undisclosed',
      postedDate: 'Just now',
      source: chosenSource,
      extractionSource: 'manual',
      url: cleanListingUrl || '#',
      skillsRequired: skillsArray,
      fitScore: honest.score,
      eligibility: honest.eligibility,
      matchedKeywords: honest.matchedKeywords,
      missingKeywords: honest.missingKeywords,
      experienceLevel: 'Unspecified',
      jobDescriptionRaw: cleanedJD, // Mandatory clean raw JD cache
      jobSections,
      matchedSkills:honest.matchedSkills,missingSkills:honest.missingSkills,fitSummary:honest.fitSummary
    };

    commitNewJobToWorkspace(newJob);
    setShowAddJobModal(false);
    setCustomTitle('');
    setCustomCompany('');
    setCustomUrl('');
    setCustomSource('User Import');
    setCustomLocation('');
    setCustomSalary('');
    setCustomWorkplace('Unspecified');
    setCustomRawJD('');
    setCustomSkills('');

    addToast({
      type: 'success',
      title: 'Custom Opportunity Ingested',
      message: `Cached raw text${cleanListingUrl ? ' and posting link' : ''} for ${newJob.title} at ${newJob.company}.`
    });
  };

  const handleSaveShortcut = (e: React.FormEvent) => {
    e.preventDefault();
    const ok = addPortalShortcut({
      name: shortcutName,
      searchUrlTemplate: shortcutUrl
    });
    if (ok) {
      setShortcutName('');
      setShortcutUrl('');
      setShowAddShortcutForm(false);
    }
  };

  const renderJobCardRef=React.useRef<(job:JobPosting)=>React.ReactNode>(()=>null);
  renderJobCardRef.current=(job:JobPosting)=>{

            const preferredCityToken=debouncedLocationFilter.split(',')[0].trim().toLowerCase();
            const locationScope=preferredCityToken&&job.location.toLowerCase().includes(preferredCityToken)?'Preferred City':/remote|anywhere|all[- ]india|india[- ]wide|^india$|india\s*\/\s*remote/i.test(job.location)?'India-wide / Remote':'Other City';
            const isSelected = selectedJobId === job.id;
            const isUpgrade = Boolean(job.isRoleUpgrade);
            const isPreviouslyTracked = isJobPreviouslyTracked(job.company, job.title);
            const trackedRecord = applications.find(app => app.company.trim().toLowerCase() === job.company.trim().toLowerCase() && app.role.trim().toLowerCase() === job.title.trim().toLowerCase());
            const isNotSelected = trackedRecord?.status === 'Rejected';
            const historyBadge = trackedRecord ? (t(isNotSelected ? 'Not Selected' : 'Previously Applied') + ' · ' + t('Applied') + ' ' + new Date(trackedRecord.appliedDate).toLocaleDateString()) : t('Previously Applied');
            const matchWarning = getMatchWarningMessage(job);

            return (
              <div
                className={`p-5 rounded-3xl border transition-all relative overflow-hidden ${
                  isPreviouslyTracked
                    ? 'border-slate-700/50 bg-slate-900/40 opacity-55 grayscale-[.15]'
                    : isUpgrade
                    ? 'border-amber-500/80 bg-gradient-to-br from-slate-800 via-slate-800/90 to-amber-950/30 shadow-xl shadow-amber-950/40'
                    : isSelected
                    ? 'border-amber-500 bg-slate-800 shadow-xl shadow-amber-950/30 ring-1 ring-amber-500/50'
                    : 'border-amber-500/20 bg-slate-800/70 hover:border-slate-700 hover:bg-[#0B0F24]/80'
                }`}
              >
                {/* Glowing Top Accent for Role Upgrade */}
                {isUpgrade && (
                  <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-500" />
                )}

                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <span className="text-xs font-mono font-bold text-amber-400">
                        {job.company}
                      </span>
                      <span className="text-slate-600">•</span>
                      <span className="text-[11px] text-slate-400">{job.postedDate}</span>

                      {/* Source Portal Chip */}
                      <span className="px-2 py-0.5 rounded-full bg-slate-700/60 text-slate-300 border border-slate-600/50 text-[10px] font-mono font-semibold flex items-center gap-1">
                        <Globe className="w-2.5 h-2.5 text-amber-400" />
                        <span>{job.source}</span>
                      </span>

                      {/* Sourcing Collision Filter Tag */}
                      {isPreviouslyTracked && (
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold font-mono tracking-wide flex items-center gap-1 shadow-sm">
                          <BookmarkCheck className="w-3 h-3 text-amber-400" />
                          <span>{historyBadge}</span>
                        </span>
                      )}

                      {/* Distinct Glowing Visual Badge for Role Upgrade */}
                      {isUpgrade && (
                        <span className="px-2.5 py-0.5 rounded-full bg-gradient-to-r from-amber-500/20 to-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold font-mono tracking-wide flex items-center gap-1 shadow-sm">
                          <TrendingUp className="w-3 h-3 text-amber-400" />
                          <span>⭐ Unlocked Career Upgrade</span>
                        </span>
                      )}

                      {isSelected && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-bold font-mono">
                          Target Selected
                        </span>
                      )}
                    </div>

                    <h3 className="text-base sm:text-lg font-bold text-white mb-2">
                      {job.title}
                    </h3>

                    {/* Metadata tags */}
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 mb-3">
                      <span className="flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-500" />
                        {job.location} ({job.workplaceType})
                      </span>
                      <span className="rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200">{t(locationScope)}</span>
                      <span className="flex items-center gap-1 text-emerald-400 font-medium">
                        <DollarSign className="w-3.5 h-3.5" />
                        {job.salary}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Level: {job.experienceLevel}
                      </span>
                    </div>
                  </div>

                  {/* Prototype percentage ring */}
                  <div className="flex shrink-0 items-center justify-center">
                    {resumeIngested && job.fitScore !== null ? (() => {
                      const score=job.fitScore;
                      const color=score>=70?'#10B981':'#F59E0B';
                      const circumference=144.51;
                      return <div className="flex flex-col items-center gap-1">
                        <div className="relative w-[58px] h-[58px]">
                        <svg viewBox="0 0 58 58" className="w-full h-full -rotate-90">
                          <circle cx="29" cy="29" r="23" fill="none" stroke="rgba(203,213,225,.15)" strokeWidth="5"/>
                          <circle cx="29" cy="29" r="23" fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference*(1-score/100)}/>
                        </svg>
                        <span title={t('ATS Match %')} aria-label={t('ATS Match %')} className="absolute inset-0 flex items-center justify-center text-sm font-bold tabular-nums" style={{color}}>{score}%</span>
                        </div>
                        <span className="text-[9px] text-slate-400">{t('ATS Match %')}</span>
                      </div>;
                    })() : <span className={job.fitStatusText==='No JD'?'rounded-full border border-slate-600 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300':'text-right text-xs text-amber-300 max-w-28'}>{t(job.fitStatusText || 'Score not available yet')}</span>}
                  </div>
                </div>
                {matchWarning && (
                  <div
                    role="status"
                    className="mt-4 mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                      <p className="leading-relaxed">{matchWarning}</p>
                    </div>
                    <p className="mt-1 pl-6 text-[11px] text-amber-200/80">
                      This is an advisory only. You can continue to My Resume or mark the job as Applied.
                    </p>
                  </div>
                )}

                {/* Role Upgrade Analytical Micro-Gap Analysis Overlay */}
                {isUpgrade && job.roleUpgradeReason && (
                  <div className="mb-4 p-3 rounded-2xl bg-amber-950/40 border border-amber-500/30 text-xs space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-amber-300 text-[11px]">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      <span>Role-Growth Analysis ({job.pastTitleMatchRef || 'Senior -> Staff Upgrade'})</span>
                    </div>
                    <p className="text-slate-200 leading-snug">
                      {job.roleUpgradeReason}
                    </p>
                    {job.roleUpgradeGapAnalysis && (
                      <p className="text-amber-300/80 text-[11px] pt-1 border-t border-amber-500/20">
                        <strong>Bridge Strategy:</strong> {job.roleUpgradeGapAnalysis}
                      </p>
                    )}
                  </div>
                )}

                {/* Skills tags */}
                <div className="flex flex-wrap gap-1.5 mb-4">
                  {job.skillsRequired.map((s, i) => {
                    const isMatched = job.matchedKeywords.includes(s);
                    return (
                      <span
                        key={i}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-mono border ${
                          isMatched
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : 'bg-slate-900 border-slate-700/80 text-slate-400'
                        }`}
                      >
                        {isMatched && '✓ '}
                        {s}
                      </span>
                    );
                  })}
                </div>

                {/* Raw JD Preview: hide the duplicate snippet while the full description is expanded */}
                {expandedJobId!==job.id&&<p className="text-xs text-slate-400 line-clamp-2 mb-4 leading-relaxed bg-slate-900/40 p-2.5 rounded-xl border border-amber-500/20">
                  {job.jobDescriptionRaw}
                </p>}

                <button type="button" onClick={() => handleToggleDetails(job)} aria-expanded={expandedJobId===job.id} className="w-full text-left flex items-center justify-between rounded-xl border border-amber-500/20 bg-amber-500/[.04] px-3 py-2 text-xs font-semibold text-amber-200 mb-2">
                  <span>{expandedJobId===job.id?t('Hide Details'):t('See Details')}</span><ArrowRight className={\`w-3.5 h-3.5 transition \${expandedJobId===job.id?'rotate-90':''}\`}/>
                </button>
                {expandedJobId===job.id && (() => {
                  const structured = structureJobDescription(job.jobDescriptionRaw || '');
                  const externalUrl = sanitizeExternalHttpUrl(job.url);
                  const isHydrating = Boolean(hydratingJobIds[job.id]);
                  return (
                    <div className="min-w-0 rounded-2xl border border-amber-500/20 bg-[#060812]/70 p-3 sm:p-4 mb-3 space-y-3 overflow-hidden">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-bold text-ivory">{t('Job Breakdown & Details')}</h4>
                        <span className="rounded-full border border-slate-600 px-2 py-1 text-[10px] text-slate-300">{job.extractionSource==='structured-json-ld'?'Verified from Official Job Schema':job.extractionSource==='hydrated-json'?'Verified from Embedded Job Data':job.extractionSource==='reader-markdown'?'Imported from Web Page — Cross-check recommended':job.extractionSource==='manual'?'Manually Pasted by You':'Source not recorded — cross-check recommended'}</span>
                      </div>
                      {isHydrating && (
                        <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200">
                          {t('Fetching full job description from source...')}
                        </p>
                      )}
                      {job.fitSummary && <p className="rounded-lg border border-indigo-400/30 bg-indigo-500/10 p-2 text-xs text-slate-200 break-words">{job.fitSummary}</p>}
                      {job.synthesizedTargetTitles && job.synthesizedTargetTitles.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          <span className="text-xs text-slate-400">Synthesized targets:</span>
                          {job.synthesizedTargetTitles.slice(0, 8).map(title => (
                            <span key={title} className="rounded-full border border-indigo-300/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-200 break-words">{title}</span>
                          ))}
                        </div>
                      )}
                      {externalUrl && (
                        <a href={externalUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300 hover:text-amber-200 break-all">
                          {t('Verify on Original Site')} ↗
                        </a>
                      )}
                      {structured.mustHaveSkills.length > 0 && (
                        <div className="rounded-xl border border-slate-700/70 bg-slate-900/50 p-2.5">
                          <h5 className="text-xs font-semibold text-sky-300 mb-1.5">{t('Must-Have Requirements')} ({structured.mustHaveSkills.length})</h5>
                          <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                            {structured.mustHaveSkills.slice(0, 12).map((item, idx) => (
                              <li key={\`must-\${idx}\`} className="break-words">{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {structured.coreResponsibilities.length > 0 && (
                        <div className="rounded-xl border border-slate-700/70 bg-slate-900/50 p-2.5">
                          <h5 className="text-xs font-semibold text-indigo-300 mb-1.5">{t('Core Responsibilities')} ({structured.coreResponsibilities.length})</h5>
                          <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                            {structured.coreResponsibilities.slice(0, 10).map((item, idx) => (
                              <li key={\`resp-\${idx}\`} className="break-words">{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {structured.preferredSkills.length > 0 && (
                        <div className="rounded-xl border border-slate-700/70 bg-slate-900/50 p-2.5">
                          <h5 className="text-xs font-semibold text-purple-300 mb-1.5">{t('Preferred / Bonus Qualifications')} ({structured.preferredSkills.length})</h5>
                          <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                            {structured.preferredSkills.slice(0, 8).map((item, idx) => (
                              <li key={\`pref-\${idx}\`} className="break-words">{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <details className="rounded-xl border border-slate-700/70 bg-slate-950/60 p-2.5">
                        <summary className="cursor-pointer text-xs font-semibold text-slate-300 select-none">
                          {t('Full Raw Job Description')}
                        </summary>
                        <p className="mt-2 text-xs text-slate-300 whitespace-pre-wrap break-words leading-relaxed">
                          {job.jobDescriptionRaw || t('No full job description was provided.')}
                        </p>
                      </details>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="min-w-0"><h5 className="text-xs font-semibold text-emerald-300 mb-1.5">{t('Matched Skills · Resume Evidence')}</h5><ul className="space-y-1 text-xs text-slate-300">{(job.matchedSkills||job.matchedKeywords).map(k=><li key={k} className="break-words">✓ {k}</li>)}</ul>{(job.matchedSkills||job.matchedKeywords).length===0&&<p className="text-xs text-slate-500">No supported skill matches found.</p>}</div>
                        <div className="min-w-0"><h5 className="text-xs font-semibold text-amber-300 mb-1.5">{t('Missing Skills · Not evidenced in Resume')}</h5><ul className="space-y-1 text-xs text-slate-300">{(job.missingSkills||job.missingKeywords).map(k=><li key={k} className="break-words">− {k}</li>)}</ul>{(job.missingSkills||job.missingKeywords).length===0&&<p className="text-xs text-slate-500">No extracted requirements are missing.</p>}</div>
                      </div>
                      <div className="flex flex-col sm:flex-row flex-wrap gap-2 pt-2 border-t border-slate-700/50">
                        {externalUrl && <a href={externalUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-bold text-amber-100">{t('Apply on Company Site')} ↗</a>}
                        <button type="button" disabled={isPreviouslyTracked} onClick={()=>{const existing=applications.find(app=>app.jobId===job.id);const app=existing||applyForJob(job.id,'Applied on the company site.');if(app){updateApplicationStatus(app.id,'Applied');setActiveTab('tracking')}}} className="min-h-10 flex-1 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-3 text-xs font-bold text-[#060812] disabled:opacity-40 disabled:cursor-not-allowed">{t('Mark as Applied')}</button>
                        <button type="button" onClick={()=>{setSelectedJobId(job.id);setActiveTab('vetting')}} className="min-h-10 flex-1 rounded-xl border border-slate-600 px-3 text-xs font-semibold text-slate-200">{t('Vetting Analysis')}</button>
                      </div>
                    </div>
                  );
                })()}
                {/* The job card has only the two primary actions; more context stays in See Details. */}
                {expandedJobId !== job.id && (
                  <div className="grid grid-cols-2 gap-2 border-t border-slate-700/50 pt-3">
                    <button type="button" onClick={() => void handleOpenTailor(job)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] px-3 text-xs font-bold text-[#060812] disabled:opacity-40">
                      <Sparkles className="h-3.5 w-3.5" /> {t('Tailor Resume')}
                    </button>
                    <button type="button" disabled={isPreviouslyTracked} onClick={() => void handleSaveJob(job)} className="min-h-11 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-100 disabled:opacity-40">
                      {t('Save Job')}
                    </button>
                  </div>
                )}

                {editingUrlJobId === job.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (updateJobUrl(job.id, inlineUrlDraft)) {
                        setEditingUrlJobId(null);
                        setInlineUrlDraft('');
                      }
                    }}
                    className="mt-2.5 flex items-center gap-2 pt-2.5 border-t border-slate-700/50"
                  >
                    <input
                      type="url"
                      value={inlineUrlDraft}
                      onChange={(e) => setInlineUrlDraft(e.target.value)}
                      placeholder="https://company.com/careers/role-id"
                      className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                      required
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] text-xs font-bold cursor-pointer"
                    >
                      Save Link
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingUrlJobId(null)}
                      className="px-2.5 py-1.5 rounded-lg text-slate-400 hover:text-white text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </form>
                )}
              </div>
            );
  };
  const renderMemoizedJobCard=React.useCallback((job:JobPosting)=>renderJobCardRef.current(job),[]);

  return (
    <div className="space-y-5 pb-20">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight flex items-center gap-2">
            <Briefcase className="w-6 h-6 text-amber-400" />
            <span>{t('Find Jobs')}</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            {t('Search jobs, save promising roles, and tailor your resume to them.')}
          </p>
        </div>


      </div>

      {/* Unified title + city search at the top */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-[#0B0F24]/80 border border-amber-500/20">
        <div className="relative">
          <label className="block text-[11px] font-semibold text-slate-300 mb-1.5">{t('Enter job title')}</label>
          <Search className="w-4 h-4 text-amber-400 absolute left-3 top-[2.35rem]" />
          <input type="text" role="combobox" aria-autocomplete="list" aria-expanded={occupationSuggestionsOpen&&occupationSuggestions.length>0} aria-controls="occupation-suggestions" aria-activedescendant={occupationSuggestionsOpen&&occupationSuggestions[activeSuggestionIndex]?'occupation-option-'+activeSuggestionIndex:undefined}
            value={searchQuery} onFocus={()=>setOccupationSuggestionsOpen(true)} onBlur={()=>setTimeout(()=>setOccupationSuggestionsOpen(false),150)} onChange={(e)=>{setSearchQuery(e.target.value);setSearchPage(1);setActiveSuggestionIndex(0);setOccupationSuggestionsOpen(true);}}
            onKeyDown={(e)=>{if(e.key==='Escape')setOccupationSuggestionsOpen(false);if(e.key==='ArrowDown'&&occupationSuggestionsOpen&&occupationSuggestions.length){e.preventDefault();setActiveSuggestionIndex(i=>Math.min(i+1,occupationSuggestions.length-1));}if(e.key==='ArrowUp'&&occupationSuggestionsOpen&&occupationSuggestions.length){e.preventDefault();setActiveSuggestionIndex(i=>Math.max(i-1,0));}if(e.key==='Enter'&&searchQuery.trim().length>=2){e.preventDefault();if(occupationSuggestionsOpen&&occupationSuggestions[activeSuggestionIndex])setSearchQuery(occupationSuggestions[activeSuggestionIndex]);setOccupationSuggestionsOpen(false);}}}
            placeholder={t('Enter job title')} className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-amber-500" />
          {occupationSuggestionsOpen&&occupationSuggestions.length>0&&<div id="occupation-suggestions" role="listbox" className="absolute z-30 top-full mt-1 left-0 right-0 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden">{occupationSuggestions.map((suggestion,i)=><button key={suggestion} type="button" role="option" id={'occupation-option-'+i} aria-selected={i===activeSuggestionIndex} onMouseEnter={()=>setActiveSuggestionIndex(i)} onClick={()=>{setSearchQuery(suggestion);setOccupationSuggestionsOpen(false);}} className="w-full text-left px-3 py-2 text-xs text-slate-200 hover:bg-amber-500/10 border-b border-amber-500/20 last:border-0">{suggestion}</button>)}</div>}
        </div>
        <div className="relative">
          <label className="block text-[11px] font-semibold text-slate-300 mb-1.5">{t('Enter preferred city')}</label>
          <MapPin className="w-4 h-4 text-amber-400 absolute left-3 top-[2.35rem]" />
          <input id="sourcing-location-filter" type="text" aria-label="Preferred city" value={optionalLocation} onFocus={()=>setLocationSuggestionsOpen(true)} onBlur={()=>setTimeout(()=>setLocationSuggestionsOpen(false),120)} onKeyDown={(e)=>{if(e.key==='Escape')setLocationSuggestionsOpen(false);}}
            onChange={(e)=>{const value=e.target.value;setOptionalLocation(value);setSearchPage(1);setCandidatePreferences({preferredLocations:value.trim()?[value.trim()]:[]});setLocationSuggestionsOpen(true);}}
            placeholder={t('Enter preferred city')} autoComplete="off" className="w-full pl-10 pr-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-amber-500" />
          {locationSuggestionsOpen&&locationSuggestions.length>0&&<div role="listbox" aria-label="City suggestions" className="absolute left-0 right-0 top-full z-30 mt-1 rounded-xl bg-[#0F1630] border border-amber-500/25 shadow-xl p-1">{locationSuggestions.map((city,i)=><button type="button" role="option" aria-selected={false} key={city} id={'city-option-'+i} onMouseDown={e=>e.preventDefault()} onClick={()=>{setOptionalLocation(city);setSearchPage(1);setCandidatePreferences({preferredLocations:[city]});setLocationSuggestionsOpen(false)}} className="block w-full text-left rounded-lg px-2.5 py-2 text-xs text-slate-200 hover:bg-amber-500/10">{city}</button>)}<span className="block px-2 py-1 text-[9px] text-slate-500">City results via OpenStreetMap</span></div>}
        </div>
        <button type="button" onClick={()=>void handleDiscoverJobs()} disabled={isDiscoveringJobs||!searchQuery.trim()} className="w-full sm:col-span-2 px-4 py-3 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:brightness-110 text-[#060812] text-sm font-extrabold shadow-lg shadow-amber-500/20 disabled:opacity-50">{isDiscoveringJobs?t('Loading employer boards…'):t('Search Jobs')}</button>
        <div className="sm:col-span-2 rounded-xl border border-slate-700 bg-slate-900/50 p-3 space-y-2">
          <label className="block text-xs font-semibold text-slate-300">Custom Company Career Boards</label>
          <div className="flex flex-col sm:flex-row gap-2"><input type="url" value={customCareerBoardUrl} onChange={event=>setCustomCareerBoardUrl(event.target.value)} placeholder="https://jobs.ashbyhq.com/company" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500"/><button type="button" onClick={saveCustomCareerBoard} disabled={!customCareerBoardUrl.trim()} className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200 disabled:opacity-40">Save Board</button></div>
          {(candidatePreferences.customCareerBoardUrls||[]).length>0&&<div className="flex flex-wrap gap-2">{candidatePreferences.customCareerBoardUrls!.map(url=><span key={url} className="inline-flex items-center gap-1 rounded-full border border-slate-700 px-2.5 py-1 text-[10px] text-slate-300">{parseCustomAtsBoardUrl(url)?.company||url}<button type="button" aria-label="Remove custom board" onClick={()=>removeCustomCareerBoard(url)} className="text-slate-400 hover:text-rose-300"><X className="h-3 w-3"/></button></span>)}</div>}
          <p className="text-[10px] text-slate-500">Supported public boards: Greenhouse, Lever, Ashby, SmartRecruiters, Workable and Recruitee. Saved locally in your encrypted preferences.</p>
        </div>
        <p className="sm:col-span-2 text-[11px] text-slate-400">Type at least 2 characters for city suggestions. {t('Search includes preferred-city, All-India and Remote employer roles.')}</p>
      </div>

      {/* Mandatory Resume Ingestion Warning Banner */}
      {!resumeIngested && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-xs font-bold text-amber-200">
                {t('Fit scores are unavailable until your master resume and job skill criteria exist.')}
              </h4>
              <p className="text-[11px] text-amber-300/80 mt-0.5">
                {t('Upload your resume in Intake (and ensure a posting lists required skills) to compute verified keyword matching and ATS gap metrics—never generic or invented scores.')}
              </p>
            </div>
          </div>
          <button
            onClick={() => setActiveTab('intake')}
            className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] font-bold text-xs transition cursor-pointer shrink-0"
          >
            {t('Add Master Resume')}
          </button>
        </div>
      )}

      {/* External Portal Shortcuts (Shortcut Only — No Live API) */}
        <div className="p-3.5 rounded-2xl bg-[#0B0F24]/80 border border-amber-500/20 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
                <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                <span>External Portal Shortcuts</span>
                <span className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-300">
                  Shortcut Only · No Live Feed
                </span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Opens the portal search in a new tab using your current query (BYOC never scrapes sites or fetches Glassdoor results without an official API).
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowAddShortcutForm(!showAddShortcutForm)}
              className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 text-xs font-semibold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 shrink-0"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>{showAddShortcutForm ? 'Close' : 'Add Portal Shortcut'}</span>
            </button>
          </div>

          {showAddShortcutForm && (
            <form onSubmit={handleSaveShortcut} className="p-3 rounded-xl bg-slate-900/90 border border-slate-700 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
              <div className="sm:col-span-4">
                <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">
                  Portal Name
                </label>
                <input
                  type="text"
                  value={shortcutName}
                  onChange={(e) => setShortcutName(e.target.value)}
                  placeholder="e.g. Wellfound or Company Careers"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#070B14] border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                  required
                />
              </div>
              <div className="sm:col-span-6">
                <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">
                  Search URL ({'{query}'} optional)
                </label>
                <input
                  type="url"
                  value={shortcutUrl}
                  onChange={(e) => setShortcutUrl(e.target.value)}
                  placeholder="https://wellfound.com/jobs?q={query}"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#070B14] border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] text-xs font-bold transition cursor-pointer"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {portalShortcuts.map((shortcut) => {
              const effectiveQuery =
                searchQuery.trim() ||
                candidatePreferences?.targetRole?.trim() ||
                candidatePreferences?.profession?.trim() ||
                masterResume?.headline?.trim() ||
                masterResume?.experiences?.[0]?.role?.trim() ||
                masterResume?.skills.technical[0] ||
                'software engineer';
              const targetHref = buildPortalShortcutUrl(shortcut.searchUrlTemplate, effectiveQuery);
              if (!targetHref) return null;

              return (
                <div
                  key={shortcut.id}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#0B0F24]/80 border border-slate-700/80 pl-2.5 pr-1.5 py-1 text-xs"
                  title={shortcut.note || shortcut.name}
                >
                  <a
                    href={targetHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-slate-200 hover:text-amber-300 font-semibold transition"
                  >
                    <span>{shortcut.name}</span>
                    {shortcut.id === 'portal-glassdoor' && (
                      <span className="text-[10px] font-mono text-amber-300/90">(External Only)</span>
                    )}
                    <ExternalLink className="w-3 h-3 text-amber-400" />
                  </a>
                  {!shortcut.isBuiltIn && (
                    <button
                      type="button"
                      aria-label={`Remove ${shortcut.name} shortcut`}
                      onClick={() => removePortalShortcut(shortcut.id)}
                      className="p-0.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

      <section className="p-3.5 rounded-2xl border border-amber-500/20 bg-[#0B0F24]/80 space-y-3">
        <h3 className="text-sm font-bold text-white">{t('Add a Job')}</h3>
        <div className="flex flex-col sm:flex-row gap-2">
          <Link2 className="w-4 h-4 text-amber-400 mt-2 shrink-0" />
          <input value={jobUrlInput} onChange={e=>setJobUrlInput(e.target.value)} placeholder={t('Paste a job link (URL)')} className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white" />
          <button type="button" disabled={isAutoImporting||!jobUrlInput.trim()} onClick={()=>void handleAutoImportUrl()} className="px-3 py-2 rounded-lg bg-gradient-to-r from-[#F59E0B] to-[#EA580C] text-[#060812] text-xs font-bold disabled:opacity-50">{isAutoImporting?t('Reading…'):t('Import Job')}</button>
        </div>
        {jobImportStatus&&<div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">{jobImportStatus}</div>}
        <div className="flex items-center gap-2 text-[11px] text-slate-500"><span className="h-px flex-1 bg-slate-800"/><span>{t('Or paste job description text')}</span><span className="h-px flex-1 bg-slate-800"/></div>
        <button type="button" onClick={()=>setShowAddJobModal(true)} className="w-full px-3 py-2 rounded-lg border border-amber-500/25 bg-amber-500/5 hover:bg-amber-500/10 text-amber-200 text-xs font-semibold">{t('Or paste job description text')}</button>
      </section>

      {/* Local Position Search Feedback */}
      {liveSearchReport && (
        <div
          className="p-3 rounded-xl border text-xs space-y-1 bg-slate-900/80 border-slate-700/80 text-slate-300"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-white">
              Sources Queried: {liveSearchReport.sourcesQueried.join(' · ')}
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              {new Date(liveSearchReport.lastUpdated).toLocaleTimeString()}
            </span>
          </div>
          <p className="text-[11px] text-slate-400">{liveSearchReport.locationNotice}</p>
          <p className="text-[10px] text-slate-400">{t('Loaded')} {atsLoadedBoards}/{atsTotalBoards} {t('employer boards')} · {t('Found')} {liveSearchReport.totalFound} {t('live roles')}</p>
          <p className="text-[10px] text-slate-400">{t('Highest ATS match scores first; role relevance and recency break ties.')}</p>
        </div>
      )}

      {/* Opportunities List */}
      <div className="space-y-4">
        {liveSearchReport&&<p className="text-[11px] text-amber-200">Loaded {atsLoadedBoards}/{MULTI_ATS_BOARD_COUNT} employer boards · Found {liveSearchReport.totalFound} live roles</p>}
        {resumeIngested&&<div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 px-4 py-3 text-sm font-semibold text-amber-100 shadow-sm"><span className="rounded-full bg-amber-400 p-1"><FileText className="h-3.5 w-3.5 text-slate-950"/></span><span>Active Resume: {savedResumeProfiles.find(profile=>profile.id===activeResumeId)?.resume.stats.sourceFileName||savedResumeProfiles.find(profile=>profile.id===activeResumeId)?.resume.contactInfo.name||savedResumeProfiles.find(profile=>profile.id===activeResumeId)?.resume.headline||'Current Resume'}</span></div>}
      {filteredJobs.length === 0 ? (
          jobs.length === 0 ? (
            <div className="p-10 rounded-3xl bg-slate-800/50 border border-slate-700/80 text-center max-w-xl mx-auto my-6">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto mb-4">
                <FileText className="w-7 h-7" />
              </div>
              <h3 className="text-base font-bold text-white mb-2">
                {liveSearchReport ? 'No matching stored positions found' : 'No job listings added yet'}
              </h3>
              <p className="text-xs text-slate-400 mb-6 leading-relaxed">
                {liveSearchReport
                  ? 'No saved or imported positions match your current filters. Adjust your keywords or location, or paste a job description from an external portal.'
                  : 'BYOC does not invent job postings. Paste a job description from an external portal to get started.'}
              </p>

            </div>
          ) : (
            <div className="p-8 rounded-3xl bg-[#0B0F24]/80 border border-amber-500/20 text-center">
              <p className="text-xs text-slate-400 mb-3">No matching opportunities found for your criteria.</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setOptionalLocation('');
                  setCandidatePreferences({ preferredLocations: [] });
                }}
                className="px-4 py-2 rounded-xl bg-[#0B0F24] border border-amber-500/20 hover:bg-amber-500/10 text-amber-200 text-xs font-semibold mr-2 cursor-pointer"
              >
                Reset Filters
              </button>

            </div>
          )
        ) : (
          pagedJobs.jobs.map(job=>{
          const preferredCityToken=debouncedLocationFilter.split(',')[0].trim().toLowerCase();
          const locationScope=preferredCityToken&&job.location.toLowerCase().includes(preferredCityToken)?'Preferred City':/remote|anywhere|all[- ]india|india[- ]wide|^india$|india\s*\/\s*remote/i.test(job.location)?'India-wide / Remote':'Other City';
          const trackedRecord=applications.find(app=>app.company.trim().toLowerCase()===job.company.trim().toLowerCase()&&app.role.trim().toLowerCase()===job.title.trim().toLowerCase());
          const isPreviouslyTracked=isJobPreviouslyTracked(job.company,job.title);
          const historyBadge=trackedRecord?(t(trackedRecord.status==='Rejected'?'Not Selected':'Previously Applied')+' · '+t('Applied')+' '+new Date(trackedRecord.appliedDate).toLocaleDateString()):t('Previously Applied');
          return <MemoizedJobCard key={job.id} job={job} renderCard={renderMemoizedJobCard} expanded={expandedJobId===job.id} selected={selectedJobId===job.id} trackedRecord={trackedRecord} historyBadge={historyBadge} matchWarning={getMatchWarningMessage(job)} locationScope={locationScope} previouslyTracked={isPreviouslyTracked} upgrade={Boolean(job.isRoleUpgrade)} editing={editingUrlJobId===job.id} editDraft={editingUrlJobId===job.id?inlineUrlDraft:''} resumeIngested={resumeIngested} translate={t}/>;
        })
        )}
        {filteredJobs.length>0&&<div className="flex items-center justify-center gap-4 py-3 border-t border-slate-800">
          <span className="text-xs text-slate-300">{t('Showing')} {pagedJobs.jobs.length} {t('of')} {pagedJobs.total}</span>
          {pagedJobs.page<pagedJobs.totalPages&&<button type="button" onClick={()=>setSearchPage(page=>Math.min(pagedJobs.totalPages,page+1))} className="px-4 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs font-semibold text-amber-200">{t('Load More')}</button>}
        </div>}
      </div>

      {/* Rejection Deduplication Collision Warning Modal */}
      {collisionRecord && (
        <div data-byoc-modal="true" className="fixed inset-0 z-[110] flex items-start sm:items-center bg-black/80 backdrop-blur-md p-4">
          <div className="w-full max-w-md bg-slate-800 border-2 border-rose-500/60 rounded-3xl p-6 shadow-2xl relative text-left">
            <button
              data-byoc-modal-close="true"
              onClick={() => setCollisionRecord(null)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white p-1 rounded-lg"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="p-3 rounded-2xl bg-rose-500/20 border border-rose-500/30 text-rose-400">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Rejection History Located</h3>
                <p className="text-xs text-rose-300 font-mono">Deduplication Guard Intercept</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed mb-4">
              You previously logged a rejection for <strong>{collisionRecord.job.title}</strong> at <strong>{collisionRecord.job.company}</strong> on{' '}
              {new Date(collisionRecord.pastApp.appliedDate).toLocaleDateString()}.
            </p>

            {collisionRecord.pastApp.rejectionReason && (
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-400 mb-4">
                <strong>Historical Reason:</strong> {collisionRecord.pastApp.rejectionReason}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <button
                onClick={() => {
                  setSelectedJobId(collisionRecord.job.id);
                  setCollisionRecord(null);
                  setActiveTab('tracking');
                }}
                className="w-full py-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold transition flex items-center justify-center gap-1.5"
              >
                <History className="w-4 h-4" />
                <span>Review Historical Timeline Logs in Tracking</span>
              </button>

              <button
                onClick={() => {
                  // Explicit user override
                  setSelectedJobId(collisionRecord.job.id);
                  setCollisionRecord(null);
                  addToast({ type: 'info', message: 'Target set despite past rejection history.' });
                }}
                className="w-full py-2.5 rounded-xl border border-slate-700 bg-slate-900 text-slate-400 hover:text-white text-xs font-semibold transition"
              >
                Proceed & Re-Target Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add a Job */}
      {showAddJobModal && (
        <div data-byoc-modal="true" className="fixed inset-0 z-[110] flex items-start sm:items-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-xl bg-slate-800 border border-slate-700 rounded-3xl p-6 shadow-2xl relative text-left my-8">
            <h3 className="text-lg font-bold text-white mb-1">
              Add Custom Job Description
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Raw JD will be cached permanently so you can access it even if the online posting expires.
            </p>

            <form onSubmit={handleCreateCustomJob} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Job Title *
                  </label>
                  <input
                    type="text"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder={t('Enter job title')}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Company Name *
                  </label>
                  <input
                    type="text"
                    value={customCompany}
                    onChange={(e) => setCustomCompany(e.target.value)}
                    placeholder="Enter company name"
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Original Listing URL (Optional, Recommended)
                  </label>
                  <input
                    type="url"
                    value={customUrl}
                    onChange={(e) => setCustomUrl(e.target.value)}
                    placeholder="Paste a job link (URL)"
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Portal Source Label
                  </label>
                  <select
                    value={customSource}
                    onChange={(e) => setCustomSource(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                  >
                    <option value="User Import">User Import (Direct Paste)</option>
                    {portalShortcuts.map((ps) => (
                      <option key={ps.id} value={ps.name}>
                        {ps.name}
                      </option>
                    ))}
                    <option value="Company Careers">Company Careers Page</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Workplace Type
                  </label>
                  <select
                    value={customWorkplace}
                    onChange={(e) => setCustomWorkplace(e.target.value as 'Remote' | 'Hybrid' | 'On-site' | 'Unspecified')}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                  >
                    <option value="Unspecified">Unspecified</option>
                    <option value="Remote">Remote</option>
                    <option value="Hybrid">Hybrid</option>
                    <option value="On-site">On-site</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Location
                  </label>
                  <input
                    type="text"
                    value={customLocation}
                    onChange={(e) => setCustomLocation(e.target.value)}
                    placeholder="Any city or Remote"
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Salary Band
                  </label>
                  <input
                    type="text"
                    value={customSalary}
                    onChange={(e) => setCustomSalary(e.target.value)}
                    placeholder="Salary (optional)"
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Required Skills (Comma separated)
                </label>
                <input
                  type="text"
                  value={customSkills}
                  onChange={(e) => setCustomSkills(e.target.value)}
                  placeholder="TypeScript, React, Node.js, GraphQL, Docker"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-slate-300">Raw Job Description Text *</label>
                  <button type="button" onClick={handlePasteFromClipboard} className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-amber-400 to-yellow-500 text-slate-950 text-xs font-bold shadow-sm shadow-amber-400/20 hover:brightness-110">Paste From Clipboard</button>
                </div>
                <textarea
                  id="paste-job-description"
                  autoFocus={focusPasteOnOpen}
                  rows={6}
                  value={customRawJD}
                  onChange={(e) => setCustomRawJD(e.target.value)}
                  placeholder={t('Or paste job description text')}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs leading-relaxed focus:outline-none focus:border-amber-500 font-mono"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-700/80">
                <button
                  type="button"
                  data-byoc-modal-close="true"
                  onClick={() => setShowAddJobModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:brightness-110 text-[#060812] text-xs font-bold shadow-md shadow-amber-500/20"
                >
                  Save & Cache Opportunity
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
