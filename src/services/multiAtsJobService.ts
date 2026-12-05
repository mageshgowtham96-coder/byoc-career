import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { JobPosting, MasterResume } from '../types';
import { isIndiaLocation } from './citySuggestions';
import { cleanJobDescriptionHtml } from './jobUrlImporter';
import { calculateHonestMatch, extractWorkAuthorizationEligibility, prepareSemanticMatch } from './jobSearchService';
import { synthesizeRoleQuery } from './roleQuerySynthesizer';
import type { SynthesizedRoleQuery } from './roleQuerySynthesizer';
import { structureJobDescription } from './jobDescriptionStructure';

export type AtsWave = 'wave1' | 'wave2';
export interface MultiAtsProgress {
  wave: AtsWave;
  completedBoards: number;
  totalBoards: number;
  jobs: JobPosting[];
  sources: string[];
}
export interface MultiAtsSearchResult {
  jobs: JobPosting[];
  loadedBoards: number;
  totalBoards: number;
  sources: string[];
}
interface Board { ats: 'greenhouse' | 'lever' | 'smartrecruiters' | 'ashby' | 'workday' | 'oracle' | 'workable' | 'recruitee' | 'arbeitnow'; slug: string; company: string; tenant?: string; site?: string; wd?: string; }
const WAVE1: Board[] = [
  ...['capco','ensono','razorpaysoftwareprivatelimited','bluevineindia'].map((slug): Board=>({ats:'greenhouse',slug,company:slug})),
  ...['weekdayworks','nium','paytmpayments','tala'].map((slug): Board=>({ats:'lever',slug,company:slug})),
  ...['BoschGroup','PHONEPELIMITED','Wise','WNSGlobalServices144','PentozTechnology','APACTalentAttraction'].map((slug): Board=>({ats:'smartrecruiters',slug,company:slug})),
  ...['sarvam','lyric','tilthq','Aspora'].map((slug): Board=>({ats:'ashby',slug,company:slug})),
  {ats:'arbeitnow',slug:'global',company:'Arbeitnow'}
];
const WORKDAY: Board[] = [
  {ats:'workday',slug:'barclays',company:'Barclays',wd:'wd3',tenant:'barclays',site:'External_Career_Site_Barclays'},
  {ats:'workday',slug:'ms',company:'Microsoft',wd:'wd5',tenant:'ms',site:'External'},
  {ats:'workday',slug:'wf',company:'Wells Fargo',wd:'wd1',tenant:'wf',site:'WellsFargoJobs'},
  {ats:'workday',slug:'ghr',company:'GHR Healthcare',wd:'wd1',tenant:'ghr',site:'lateral-ba_continuum'},
  {ats:'workday',slug:'peopleplus',company:'Standard Chartered',wd:'wd3',tenant:'peopleplus',site:'SCB_Careers'},
  {ats:'workday',slug:'paypal',company:'PayPal',wd:'wd1',tenant:'paypal',site:'jobs'},
  {ats:'workday',slug:'db',company:'Deutsche Bank',wd:'wd3',tenant:'db',site:'DBWebsite'},
  {ats:'workday',slug:'accenture',company:'Accenture',wd:'wd103',tenant:'accenture',site:'AccentureCareers'},
  {ats:'workday',slug:'hpe',company:'HPE',wd:'wd5',tenant:'hpe',site:'ACJobSite'},
  {ats:'workday',slug:'microchiphr',company:'Microchip Technology',wd:'wd5',tenant:'microchiphr',site:'External'},
  {ats:'workday',slug:'kbr',company:'KBR',wd:'wd5',tenant:'kbr',site:'KBR_Careers'},
  {ats:'workday',slug:'soti',company:'SOTI',wd:'wd3',tenant:'soti',site:'Careers'}
];
const ORACLE: Board = {ats:'oracle',slug:'jpmc',company:'JPMorgan Chase'};
export const MULTI_ATS_BOARD_COUNT = WAVE1.length + WORKDAY.length + 1;
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string,{at:number,result:MultiAtsSearchResult}>();
const IGNORE = new Set(['senior','junior','sr','jr','lead','associate','manager','and','of','for','in','the','a','an','to','with','or','ii','iii','iv']);
const GENERIC_ROLE_NOUNS = new Set(['analyst','engineer','developer','manager','specialist','associate','consultant','officer','lead','coordinator','executive','intern','director','architect','nurse','accountant','teacher','representative']);
const tokens = (value:string):string[] => value.toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu,' ').split(/\s+/).filter(x=>x.length>1&&!IGNORE.has(x));
const OCCUPATION_ALIASES: Record<string,string[]> = {fraud:['fraud detection','fraud investigation','financial crime','transaction monitoring','anti-money laundering','aml','kyc'],finance:['financial','accounting','accounts','treasury','bookkeeping'],account:['accounting','accounts payable','accounts receivable','bookkeeper'],data:['analytics','business intelligence','reporting','data insights'],hr:['human resources','people operations','talent acquisition','recruitment'],human:['hr','people operations','talent acquisition'],sales:['business development','revenue','account executive','sales representative'],marketing:['digital marketing','brand','growth','communications'],nursing:['nurse','clinical care','patient care','registered nurse'],teacher:['teaching','educator','instruction','instructor'],logistics:['supply chain','warehouse','transportation','distribution'],compliance:['regulatory','governance','risk controls','audit'],customer:['customer service','customer support','client services','call centre','contact center'],support:['customer service','customer support','technical support','help desk'],procurement:['purchasing','sourcing','vendor management','buyer'],electrician:['electrical technician','electrical maintenance'],mechanic:['maintenance technician','service technician'],care:['caregiver','healthcare assistant','nursing assistant'],security:['security guard','loss prevention','surveillance'],admin:['administration','administrative assistant','office coordinator'],design:['graphic designer','visual designer','creative design'],writing:['content writer','copywriter','editor'],research:['research analyst','scientist','investigator'],operations:['operations coordinator','process improvement','business operations']};
const ROLE_SYNONYM_GROUPS:string[][]=[['fraud analyst','fraud investigator','fraud detection analyst','financial crime analyst','transaction monitoring analyst','aml analyst','kyc analyst'],['accountant','accounting analyst','accounts executive','bookkeeper','accounts payable specialist','accounts receivable specialist'],['customer service representative','customer support agent','client services associate','call centre agent','contact center representative'],['data analyst','business intelligence analyst','reporting analyst','analytics specialist'],['human resources specialist','hr executive','people operations specialist','talent acquisition specialist','recruiter'],['sales executive','account executive','business development representative','sales representative'],['marketing executive','digital marketing specialist','growth marketer','brand executive'],['registered nurse','staff nurse','clinical nurse','patient care nurse'],['teacher','educator','instructor','faculty member'],['supply chain analyst','logistics coordinator','warehouse coordinator','transport planner'],['compliance officer','regulatory analyst','risk and controls analyst','governance specialist'],['administrative assistant','office administrator','office coordinator','admin executive'],['electrician','electrical technician','electrical maintenance technician'],['mechanic','automotive technician','service technician'],['caregiver','healthcare assistant','nursing assistant']];
function phraseAliases(query:string):string[]{const normalized=query.toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu,' ').trim();if(!normalized||GENERIC_ROLE_NOUNS.has(normalized))return [];const terms=new Set<string>();for(const group of ROLE_SYNONYM_GROUPS){if(group.some(term=>normalized===term||normalized.includes(term))){group.forEach(term=>terms.add(term));}}return [...terms];}
export function expandOccupationSearchTermsLocally(query:string):string[]{
  const qualifiers=tokens(query).filter(token=>!GENERIC_ROLE_NOUNS.has(token));
  const expanded=new Set<string>();
  for(const token of qualifiers){expanded.add(token);for(const alias of OCCUPATION_ALIASES[token]||[])expanded.add(alias);}
  phraseAliases(query).forEach(alias=>expanded.add(alias));
  return [...expanded];
}
function matchesRequiredOccupationQualifier(job:Pick<JobPosting,'title'|'jobDescriptionRaw'>,query:string,synth?:SynthesizedRoleQuery):boolean {
 if(synth){const title=job.title.toLowerCase();const titleMatch=synth.expandedTitles.some(candidate=>{const n=candidate.toLowerCase().trim();return n.length>2&&(title===n||title.includes(n)||n.includes(title));});const body=(job.title+' '+job.jobDescriptionRaw).toLowerCase();const anchors=synth.domainAnchors.filter(anchor=>body.includes(anchor.toLowerCase()));if(titleMatch||(!query.trim()&&anchors.length>0)||(anchors.length>=2&&synth.expandedTitles.some(x=>tokens(x).some(t=>tokens(job.title).includes(t)))))return true;}
  const core=tokens(query).filter(token=>!GENERIC_ROLE_NOUNS.has(token));
  if(!core.length)return false;
  const titleNormalized=job.title.toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu,' ').trim();
  const bodyNormalized=(job.jobDescriptionRaw||'').toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu,' ').trim();
  if(phraseAliases(query).some(alias=>titleNormalized.includes(alias)||bodyNormalized.includes(alias)))return true;
  const titleTokens=tokens(job.title);
  const titleText=' '+job.title.toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu,' ')+' ';
  const normalizedQuery=' '+query.toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu,' ').trim()+' ';
  if(titleText.includes(normalizedQuery))return true;
  const titleHits=core.filter(token=>titleTokens.includes(token)||(OCCUPATION_ALIASES[token]||[]).some(alias=>titleText.includes(' '+alias+' '))).length;
  if(titleHits>=Math.max(1,Math.ceil(core.length/2)))return true;
  const bodyTokens=new Set(tokens(job.jobDescriptionRaw||''));
  const bodyHits=core.filter(token=>bodyTokens.has(token)).length;
  return titleHits>=1&&bodyHits>=Math.max(1,Math.ceil(core.length/2));
}
function matchesRequestedLocation(job: Pick<JobPosting,'location'|'workplaceType'|'jobDescriptionRaw'>, city:string):boolean {
  const requested=city.trim().toLowerCase();
  if(!requested||/^(india|all|any|remote)$/i.test(requested))return true;
  const location=(job.location||'').toLowerCase();
  const remote=job.workplaceType==='Remote'||/\bremote\b/i.test(location+' '+(job.jobDescriptionRaw||''));
  return remote||location.includes(requested);
}
export function matchAtsRole(job: Pick<JobPosting,'title'|'jobDescriptionRaw'>, query:string): number {
  const terms=tokens(query).filter(term=>!GENERIC_ROLE_NOUNS.has(term));
  if(!terms.length)return 0;
  const expanded=[...new Set([...terms.flatMap(term=>[term,...(OCCUPATION_ALIASES[term]||[])]),...phraseAliases(query)])];
  const titleTokens=tokens(job.title),title=new Set(titleTokens),body=new Set(tokens(job.jobDescriptionRaw));
  const normalizedQuery=tokens(query).join(' '),normalizedTitle=titleTokens.join(' ');
  if(normalizedTitle===normalizedQuery)return 100;
  if(normalizedTitle.includes(normalizedQuery))return 95;
  const titleText=' '+job.title.toLowerCase()+' ';
  const bodyText=' '+(job.jobDescriptionRaw||'').toLowerCase()+' ';
  const titleHits=expanded.filter(term=>term.includes(' ')?titleText.includes(' '+term+' '):title.has(term)).length;
  const bodyHits=expanded.filter(term=>term.includes(' ')?bodyText.includes(' '+term+' '):body.has(term)).length;
  return Math.min(100,Math.round((titleHits/expanded.length)*75+(bodyHits/expanded.length)*25));
}
export function rankAtsJobs(jobs:JobPosting[], query:string, _city:string):JobPosting[]{
  const postedTime = (value:string):number => {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return [...jobs].sort((a,b)=>{
    const scoreA=a.fitScore??-1,scoreB=b.fitScore??-1;
    if(scoreA!==scoreB)return scoreB-scoreA;
    const roleA=matchAtsRole(a,query),roleB=matchAtsRole(b,query);
    if(roleA!==roleB)return roleB-roleA;
    const recencyA=postedTime(a.postedDate),recencyB=postedTime(b.postedDate);
    if(recencyA!==recencyB)return recencyB-recencyA;
    return a.title.localeCompare(b.title);
  });
}
export function paginateAtsJobs<T>(jobs:T[],page=1,pageSize=20):{jobs:T[];page:number;totalPages:number;total:number}{
  const size=Math.max(1,pageSize),total=jobs.length,totalPages=Math.max(1,Math.ceil(total/size)),current=Math.min(Math.max(1,page),totalPages);
  return {jobs:jobs.slice((current-1)*size,current*size),page:current,totalPages,total};
}
function timeout<T>(promise:Promise<T>,ms=8000):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Request timed out')),ms);
    promise.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
  });
}
async function request(url:string,method:'GET'|'POST'='GET',data?:unknown):Promise<any>{
  return timeout((async()=>{
    if(Capacitor.isNativePlatform()){
      const response=method==='POST'
        ? await CapacitorHttp.post({url,headers:{'Content-Type':'application/json','Accept':'application/json, text/html'},data,connectTimeout:8000,readTimeout:8000})
        : await CapacitorHttp.get({url,headers:{Accept:'application/json, text/html'},connectTimeout:8000,readTimeout:8000});
      if(response.status<200||response.status>=300)throw new Error('HTTP '+response.status);
      return response.data;
    }
    const response=await fetch(url,{method,headers:{Accept:'application/json, text/html','Content-Type':'application/json'},body:method==='POST'?JSON.stringify(data):undefined,signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw new Error('HTTP '+response.status);
    return response.json();
  })(),8000);
}
function text(value:unknown):string{return typeof value==='string'?value:'';}
export function cleanQualificationPillList(values:string[]):string[]{
  const genericWords=new Set(['and','the','with','from','this','that','are','was','will','must','have','has','our','your','their','you','we','for','of','in','to','a','an','is','be','as','on','by','or','at','experience','years','responsibilities','requirements','qualifications','skills','knowledge','ability','strong','excellent','good','preferred','required','role','job','team','candidate','company','position','work','working','including','communication','interpersonal','teamwork','player','problem','solving','equal','opportunity','employer','about','us','perks','benefits']);
  return [...new Map(values
    .map(value=>value.trim().replace(/\s+/g,' '))
    .filter(value=>value.length>=2&&value.length<=56&&value.split(/\s+/).length<=6)
    .filter(value=>{
      const words=value.toLowerCase().match(/[\p{L}\p{N}+#.-]+/gu)||[];
      return words.some(word=>!genericWords.has(word));
    })
    .map(value=>[value.toLowerCase(),value])
  ).values()].slice(0,16);
}
export function extractQualificationPills(description:string):string[]{
  const lines=stripNonEvaluativeSections(description).split(/\r?\n/);
  const candidates:string[]=[];
  const addRequirement=(value:string)=>{
    let phrase=value.trim().replace(/[.!?]+$/,'').trim();
    phrase=phrase.replace(/^(?:(?:candidates?|applicants?)\s+)?(?:must|should|will|have to)\s+(?:have\s+)?/i,'');
    const hasQualificationPrefix=/^(?:experience|proficiency|knowledge|familiarity|expertise|ability)\s+(?:with|in|of|to)\s+/i.test(phrase);
    phrase=phrase.replace(/^(?:experience|proficiency|knowledge|familiarity|expertise|ability)\s+(?:with|in|of|to)\s+/i,'');
    const pieces=hasQualificationPrefix?phrase.split(/\s+(?:and|or)\s+/i):[phrase];
    candidates.push(...pieces.map(item=>item.trim()));
  };
  let inRequirements=false;
  for(const raw of lines){
    const line=raw.trim();
    if(!line)continue;
    const heading=line.replace(/^#{1,6}\s*/,'').replace(/^\*\*(.*?)\*\*:?$/,'$1').replace(/:$/,'').trim();
    const isHeading=heading.length<=80&&!/[.!?]$/.test(heading)&&!/^[-•*]\s/.test(line)&&!/:\s+\S/.test(line)&&!/[,;|]/.test(line);
    if(isHeading){
      if(/(?:qualif|require|skill|competenc|experience|education|certification|knowledge|what you bring|what you need)/i.test(heading))inRequirements=true;
      else if(/(?:responsibilit|duties|about|company|benefit|perk|culture|application|how to apply|equal opportunity|privacy|social|job alert|compensation)/i.test(heading))inRequirements=false;
      continue;
    }
    const labeled=line.match(/\b(?:required|preferred|technical|core)?\s*(?:skills|competencies|qualifications|requirements)(?:\s*:\s*|\s+(include|are)\s+)([^.!?]+)(?:[.!?]|$)/i);
    if(labeled){const parts=labeled[1]?labeled[2].split(/[,;|]|\s+(?:and|or)\s+/i):labeled[2].split(/[,;|]/);candidates.push(...parts.map(item=>item.trim()));inRequirements=true;continue;}
    if(!inRequirements)continue;
    const bullet=line.match(/^(?:[-*•▪◦]|\d+[.)])\s+(.+)$/);
    if(bullet){addRequirement(bullet[1].trim());continue;}
    if(/[,;|]/.test(line)){candidates.push(...line.split(/[,;|]/).map(item=>item.trim()));continue;}
    if(/^(?:experience|proficiency|knowledge|familiarity|expertise|ability)\s+(?:with|in|of|to)\s+/i.test(line)||/^(?:(?:candidates?|applicants?)\s+)?(?:must|should|will|have to)\s+/i.test(line))addRequirement(line);
  }
  return cleanQualificationPillList(candidates);
}
export function parseCustomAtsBoardUrl(rawUrl:string):Board|null {
  try {
    const url=new URL(rawUrl.trim());if(url.protocol!=='https:'&&url.protocol!=='http:')return null;
    const host=url.hostname.toLowerCase(),parts=url.pathname.split('/').filter(Boolean);
    if((host==='boards.greenhouse.io'||host==='job-boards.greenhouse.io')&&parts[0])return {ats:'greenhouse',slug:parts[0],company:parts[0]};
    if((host==='jobs.lever.co'||host==='jobs.eu.lever.co')&&parts[0])return {ats:'lever',slug:parts[0],company:parts[0],tenant:host==='jobs.eu.lever.co'?'eu':undefined};
    if(host==='jobs.ashbyhq.com'&&parts[0])return {ats:'ashby',slug:parts[0],company:parts[0]};
    if((host==='jobs.smartrecruiters.com'||host==='careers.smartrecruiters.com')&&parts[0])return {ats:'smartrecruiters',slug:parts[0],company:parts[0]};
    if((host==='apply.workable.com'||host==='www.workable.com')&&parts[0])return {ats:'workable',slug:parts[0],company:parts[0]};
    if(host.endsWith('.recruitee.com')){const tenant=host.slice(0,-'.recruitee.com'.length);if(tenant&&tenant!=='www')return {ats:'recruitee',slug:tenant,company:tenant};}
    return null;
  }catch{return null;}
}
function mapJob(raw:any,board:Board):JobPosting|null{
  const title=text(raw?.title||raw?.text||raw?.name||raw?.jobTitle);
  const url=text(raw?.absolute_url||raw?.hostedUrl||raw?.careers_url||raw?.careers_apply_url||raw?.applyUrl||raw?.url||raw?.externalPath||raw?.shortlink);
  if(!title||!url)return null;
  const location=text(raw?.location?.name||raw?.categories?.location||raw?.location?.city||raw?.location||raw?.locations?.[0]?.name||raw?.locations?.[0]?.city||raw?.primaryLocation||'India / Remote');
  const description=htmlToPlainText([raw?.content,raw?.description,raw?.descriptionHtml,raw?.jobDescription,raw?.jobPostingDescription,raw?.externalDescription,raw?.requirements].filter(value=>typeof value==='string').join('\n'));
  const workplaceType=raw?.remote===true||/remote/i.test(location+' '+description)?'Remote':/hybrid/i.test(location+' '+description)?'Hybrid':/on.?site|office/i.test(location+' '+description)?'On-site':'Unspecified';
  const skills=extractQualificationPills(description);
  return {id:'ats-'+board.ats+'-'+board.slug+'-'+text(raw?.id||raw?.jobId||title).replace(/[^a-z0-9-]/gi,'-'),title,company:text(raw?.company?.name||raw?.companyName||raw?.company_name||board.company),location,workplaceType,salary:text(raw?.compensation?.summary||raw?.salary||'Undisclosed'),postedDate:text(raw?.updatedAt||raw?.createdAt||raw?.created_at||raw?.published_at||raw?.postedOn||'Current listing'),jobDescriptionRaw:description,url,source:board.ats+' · '+board.company,skillsRequired:skills,fitScore:null,matchedKeywords:[],missingKeywords:[],eligibility:extractWorkAuthorizationEligibility(description),experienceLevel:'Unspecified'};
}
async function fetchBoard(board:Board,query:string):Promise<JobPosting[]>{
  let data:any;
  switch(board.ats){
    case 'greenhouse': data=await request('https://boards-api.greenhouse.io/v1/boards/'+board.slug+'/jobs?content=true'); return (data.jobs||[]).map((x:any)=>mapJob(x,board)).filter((job:JobPosting|null):job is JobPosting=>job!==null);
    case 'lever': data=await request((board.tenant==='eu'?'https://api.eu.lever.co/v0/postings/':'https://api.lever.co/v0/postings/')+board.slug+'?mode=json'); return (Array.isArray(data)?data:[]).map((x:any)=>mapJob(x,board)).filter((job:JobPosting|null):job is JobPosting=>job!==null);
    case 'smartrecruiters': data=await request('https://api.smartrecruiters.com/v1/companies/'+board.slug+'/postings?limit=100'); return (data.content||[]).map((x:any)=>mapJob({...x,title:x.name||x.title,url:x.ref?.startsWith('http')?x.ref:'https://jobs.smartrecruiters.com/'+board.slug+'/'+x.id,location:x.location?.fullLocation||x.location?.city||x.location},board)).filter((job:JobPosting|null):job is JobPosting=>job!==null);
    case 'ashby': data=await request('https://api.ashbyhq.com/posting-api/job-board/'+board.slug+'?includeCompensation=true'); return (data.jobs||[]).map((x:any)=>mapJob(x,board)).filter((job:JobPosting|null):job is JobPosting=>job!==null);
    case 'workable': data=await request('https://www.workable.com/api/accounts/'+board.slug+'?details=true'); return (data.jobs||data.results||[]).map((x:any)=>mapJob({...x,company_name:x.company_name||board.company},board)).filter((job:JobPosting|null):job is JobPosting=>job!==null);
    case 'recruitee': data=await request('https://'+board.slug+'.recruitee.com/api/offers/'); return (data.offers||[]).map((x:any)=>mapJob({...x,company_name:x.company_name||board.company,description:[x.description,x.requirements].filter(Boolean).join('\n'),url:x.careers_url||x.careers_apply_url||x.url,location:x.locations?.map((item:any)=>[item.city,item.state,item.country].filter(Boolean).join(', ')).join('; ')||x.location},board)).filter((job:JobPosting|null):job is JobPosting=>job!==null);
    case 'arbeitnow': data=await request('https://www.arbeitnow.com/api/job-board-api?page=1'); return (data.data||[]).map((x:any)=>mapJob({...x,company_name:x.company_name||x.company,location:x.location,description:x.description,url:x.url},board)).filter((job:JobPosting|null):job is JobPosting=>job!==null);

    case 'workday': {
      const host='https://'+board.tenant+'.'+board.wd+'.myworkdayjobs.com';
      const base=host+'/wday/cxs/'+board.tenant+'/'+board.site;
      data=await request(base+'/jobs','POST',{appliedFacets:{},limit:20,offset:0,searchText:query+' India'});
      return (data.jobPostings||[]).map((raw:any)=>mapJob({...raw,url:host+'/'+board.site+basePath(raw.externalPath),location:raw.locationsText||raw.location,description:raw.jobDescription||raw.bulletFields?.join(' ')},board)).filter((job:JobPosting|null):job is JobPosting=>job!==null);
    }
    case 'oracle': {
      const url='https://jpmc.fa.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations,flexFieldsFacet.values&finder=findReqs;siteNumber=CX_1001,facetsList=LOCATIONS%3BWORK_LOCATIONS%3BTITLES%3BCATEGORIES%3BORGANIZATIONS%3BPOSTING_DATES%3BFLEX_FIELDS,limit=25,keyword='+encodeURIComponent(query);
      data=await request(url);
      return (data.items||data.requisitionList||[]).map((x:any)=>mapJob({...x,id:x.RequisitionId||x.Id||x.id||x.RequisitionNumber||x.jobId,title:x.Title||x.RequisitionTitle,company:'JPMorgan Chase',location:x.PrimaryLocation||x.LocationName,description:x.ExternalDescriptionText||x.ExternalDescription,url:x.ExternalUrl||x.ExternalApplyUrl||x.RequisitionUrl},board)).filter((job:JobPosting|null):job is JobPosting=>job!==null);
    }
  }
}
function basePath(path:string|undefined):string{return path?path.startsWith('/')?path:'/'+path:'/';}
function decodeHtmlEntities(value:string):string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|nbsp|lt|gt|quot|apos|#39);/gi,(match,entity:string)=>{
    const key=entity.toLowerCase();
    if(key==='amp')return '&';
    if(key==='nbsp')return ' ';
    if(key==='lt')return '<';
    if(key==='gt')return '>';
    if(key==='quot')return '"';
    if(key==='apos'||key==='#39')return "'";
    const code=key.startsWith('#x')?Number.parseInt(key.slice(2),16):Number.parseInt(key.slice(1),10);
    return Number.isFinite(code)&&code>=0&&code<=0x10ffff?String.fromCodePoint(code):match;
  });
}
const NON_EVALUATIVE_SECTION = /^(?:about (?:(?:the|our) )?(?:company|us|team)|company (?:overview|profile|background)|employer (?:overview|profile)|who we are|our company|our story|our culture|culture|benefits(?: and perks| & perks)?|perks|what we offer|why join us|job alerts?(?: prompts?)?|similar jobs|related jobs|recommended jobs|equal opportunity(?: employer)?|eeo(?: statement)?|privacy(?: notice| policy)?|application (?:form(?: fields?)?|questions|instructions)|how to apply|follow us(?: on social media)?|connect with us|social links|social media)$/i;
const EVALUATIVE_SECTION = /^(?:required skills|preferred skills|technical skills|core competencies|key qualifications|must-have qualifications|job (?:description|overview|summary)|role overview|position overview|responsibilities|what you(?:'|’)ll do|what you will do|duties|qualifications|requirements|required qualifications|minimum qualifications|preferred qualifications|what you bring|skills|experience|education|certifications|knowledge and skills|essential criteria|about the role)$/i;
function stripNonEvaluativeSections(value: string): string {
  let excluded = false;
  const output: string[] = [];
  for (const raw of value.split(/\r?\n/)) {
    const line = raw.trim().replace(/^#{1,6}\s*/, '').replace(/^\*\*(.*?)\*\*:?$/, '$1').trim();
    if (!line) { if (!excluded) output.push(''); continue; }
    const inline = line.match(/^(.{1,80}?):\s+(.+)$/);
    const heading = (inline?.[1] || line).replace(/:$/, '').trim();
    const isHeading = heading.length <= 90 && !/[.!?]$/.test(heading);
    if (isHeading && NON_EVALUATIVE_SECTION.test(heading)) { excluded = true; continue; }
    if (isHeading && EVALUATIVE_SECTION.test(heading)) {
      excluded = false;
      output.push(heading);
      if (inline?.[2]) output.push(inline[2].trim());
      continue;
    }
    if (!excluded) output.push(raw);
  }
  return output.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
export function htmlToPlainText(value:string):string { return cleanJobDescriptionHtml(value); }

/** Hydrate incomplete Workday and Oracle postings using their public posting endpoints. */
export async function hydrateMultiAtsJobDescription(job:JobPosting):Promise<JobPosting>{
  if((job.jobDescriptionRaw||'').trim().length>=180)return job;
  if(job.source.toLowerCase().startsWith('workday')){
    const board=WORKDAY.find(item=>job.source.toLowerCase().includes(item.company.toLowerCase()));
    if(!board?.tenant||!board.site||!board.wd)return job;
    const parsed=new URL(job.url);
    const prefix='/'+board.site;
    const externalPath=parsed.pathname.toLowerCase().startsWith(prefix.toLowerCase())?parsed.pathname.slice(prefix.length)||'/':parsed.pathname;
    const host='https://'+board.tenant+'.'+board.wd+'.myworkdayjobs.com';
    const detail=await request(host+'/wday/cxs/'+board.tenant+'/'+board.site+externalPath);
    const info=detail.jobPostingInfo||detail;
    const description=htmlToPlainText(text(info.jobDescription||info.description||detail.description));
    return description.length>(job.jobDescriptionRaw||'').length?{...job,jobDescriptionRaw:description,extractionSource:'hydrated-json'}:job;
  }
  if(job.source.toLowerCase().startsWith('smartrecruiters')){
    try{
      const board=WAVE1.find(item=>item.ats==='smartrecruiters'&&job.source.toLowerCase().includes(item.company.toLowerCase()));
      const postingId=new URL(job.url).pathname.split('/').filter(Boolean).pop();
      if(!board?.slug||!postingId)return job;
      const detail=await request('https://api.smartrecruiters.com/v1/companies/'+board.slug+'/postings/'+encodeURIComponent(postingId));
      const sections=detail.jobAd?.sections||{};
      const description=htmlToPlainText([text(sections.jobDescription?.text),text(sections.qualifications?.text)].filter(Boolean).join('\n\n'));
      return description.length>(job.jobDescriptionRaw||'').length?{...job,jobDescriptionRaw:description,extractionSource:'hydrated-json'}:job;
    }catch{return job;}
  }
  if(job.source.toLowerCase().startsWith('oracle')){
    try{
      const requisitionId=job.id.replace(/^ats-oracle-jpmc-/,'');
      if(!requisitionId||requisitionId===job.id)return job;
      const url='https://jpmc.fa.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?onlyData=true&expand=all&finder=findReqDetails;Id='+encodeURIComponent(requisitionId)+',siteNumber=CX_1001';
      const detail=await request(url);
      const item=detail.items?.[0]||detail;
      const description=htmlToPlainText(text(item.ExternalDescriptionText||item.ExternalDescription||item.externalDescription||item.Description||item.description));
      return description.length>(job.jobDescriptionRaw||'').length?{...job,jobDescriptionRaw:description,extractionSource:'hydrated-json'}:job;
    }catch{return job;}
  }
  return job;
}
export async function searchMultiAtsJobs(query:string,city:string,resume:MasterResume|null,onProgress?:(progress:MultiAtsProgress)=>void,matchOptions:{apiKey?:string;resumeId?:string;customBoardUrls?:string[]}={}):Promise<MultiAtsSearchResult>{
  const synthesized=resume?await synthesizeRoleQuery(resume,query,matchOptions.resumeId||'active-resume'):undefined;
  const searchTitles=synthesized?.expandedTitles.length?synthesized.expandedTitles:[query];
  const staticBoardKeys=new Set([...WAVE1,...WORKDAY,ORACLE].map(board=>board.ats+'::'+board.slug));
  const customBoardMap=new Map<string,Board>();
  for(const rawUrl of matchOptions.customBoardUrls||[]){const board=parseCustomAtsBoardUrl(rawUrl);if(board)customBoardMap.set(board.ats+'::'+board.slug,board);}
  const customBoards=[...customBoardMap.values()].filter(board=>!staticBoardKeys.has(board.ats+'::'+board.slug));
  const totalBoards=MULTI_ATS_BOARD_COUNT+customBoards.length;
  const key=query.trim().toLowerCase()+'|'+(synthesized?.expandedTitles.join('~')||'')+'|'+city.trim().toLowerCase()+'|'+(matchOptions.resumeId||'active')+'|'+(resume?.rawText||'')+'|'+customBoards.map(board=>board.ats+':'+board.slug).join(',');
  const cached=cache.get(key);if(cached&&Date.now()-cached.at<CACHE_MS){
    if(resume&&matchOptions.apiKey?.trim())for(let index=0;index<cached.result.jobs.length;index+=3)await Promise.all(cached.result.jobs.slice(index,index+3).filter(job=>job.skillsRequired.length>0).map(job=>prepareSemanticMatch(job,resume,matchOptions)));
    cached.result.jobs=cached.result.jobs.map(job=>{const st=structureJobDescription(job.jobDescriptionRaw);const enriched={...job,synthesizedTargetTitles:searchTitles,domainAnchors:synthesized?.domainAnchors||[],synthesizedSeniority:synthesized?.inferredSeniority,skillsRequired:st.mustHaveSkills.length?st.mustHaveSkills:job.skillsRequired};const match=calculateHonestMatch(enriched,resume,{...matchOptions,synthesizedTitles:searchTitles});return {...enriched,fitScore:match.score,matchedKeywords:match.matchedKeywords,missingKeywords:match.missingKeywords,matchedSkills:match.matchedSkills,missingSkills:match.missingSkills,fitSummary:match.fitSummary,fitStatusText:match.statusText,eligibility:match.eligibility};});
    onProgress?.({wave:'wave2',completedBoards:cached.result.loadedBoards,totalBoards:cached.result.totalBoards,jobs:cached.result.jobs,sources:cached.result.sources});return cached.result;
  }
  const collected:JobPosting[]=[];const sources:string[]=[];let loaded=0;
  const runWave=async(boards:Board[],wave:AtsWave)=>{
    const settled=await Promise.allSettled(boards.map(board=>fetchBoard(board,query)));
    settled.forEach((result,index)=>{if(result.status==='fulfilled'){loaded++;collected.push(...result.value);sources.push(boards[index].ats+':'+boards[index].company);}});
    if(wave==='wave2'){
      const topWorkday=collected.filter(job=>job.source.startsWith('workday · ')).sort((a,b)=>matchAtsRole(b,query)-matchAtsRole(a,query)).slice(0,10);
      await Promise.allSettled(topWorkday.map(async job=>{
        const board=WORKDAY.find(item=>job.source==='workday · '+item.company);
        if(!board?.tenant||!board.site)return;
        try{
          const parsed=new URL(job.url),prefix='/'+board.site,externalPath=parsed.pathname.toLowerCase().startsWith(prefix.toLowerCase())?parsed.pathname.slice(prefix.length)||'/':parsed.pathname;
          const detail=await request('https://'+board.tenant+'.'+board.wd+'.myworkdayjobs.com/wday/cxs/'+board.tenant+'/'+board.site+externalPath);
          const description=text(detail.jobPostingInfo?.jobDescription||detail.jobDescription||detail.description);
          if(description){const index=collected.findIndex(item=>item.id===job.id);if(index>=0)collected[index]={...collected[index],jobDescriptionRaw:htmlToPlainText(description)};}
        }catch{/* Keep the available Workday summary when detail endpoints reject the request. */}
      }));
    }
    const unique:JobPosting[]=[...new Map<string,JobPosting>(collected.map(job=>[job.company.toLowerCase()+'::'+job.title.toLowerCase(),job] as [string,JobPosting])).values()].filter(job=>(job.jobDescriptionRaw||'').trim().length>=180&&isIndiaLocation(job.location,job.jobDescriptionRaw)&&searchTitles.some(candidate=>matchesRequiredOccupationQualifier(job,candidate,synthesized))&&matchesRequestedLocation(job,city));
    if(resume&&matchOptions.apiKey?.trim()){
      for(let index=0;index<unique.length;index+=3)await Promise.all(unique.slice(index,index+3).filter(job=>job.skillsRequired.length>0).map(job=>prepareSemanticMatch(job,resume,matchOptions)));
    }
    const scored=unique.map(job=>{const st=structureJobDescription(job.jobDescriptionRaw);const enriched={...job,synthesizedTargetTitles:searchTitles,domainAnchors:synthesized?.domainAnchors||[],synthesizedSeniority:synthesized?.inferredSeniority,jobSections:st,skillsRequired:st.mustHaveSkills.length?st.mustHaveSkills:job.skillsRequired};const match=calculateHonestMatch(enriched,resume,{...matchOptions,synthesizedTitles:searchTitles});return {...enriched,fitScore:match.score,matchedKeywords:match.matchedKeywords,missingKeywords:match.missingKeywords,matchedSkills:match.matchedSkills,missingSkills:match.missingSkills,fitSummary:match.fitSummary,fitStatusText:match.statusText,eligibility:match.eligibility};});
    const ranked=rankAtsJobs(scored,query,city);
    onProgress?.({wave,completedBoards:loaded,totalBoards,jobs:ranked,sources:[...sources]});
  };
  await runWave([...WAVE1,...customBoards],'wave1');
  await runWave([...WORKDAY,ORACLE],'wave2');
  const unique=[...new Map(collected.map(job=>[job.company.toLowerCase()+'::'+job.title.toLowerCase(),job])).values()].filter(job=>(job.jobDescriptionRaw||'').trim().length>=180&&isIndiaLocation(job.location,job.jobDescriptionRaw)&&searchTitles.some(candidate=>matchesRequiredOccupationQualifier(job,candidate,synthesized))&&matchesRequestedLocation(job,city));
  const scored=unique.map(job=>{const st=structureJobDescription(job.jobDescriptionRaw);const enriched={...job,synthesizedTargetTitles:searchTitles,domainAnchors:synthesized?.domainAnchors||[],synthesizedSeniority:synthesized?.inferredSeniority,jobSections:st,skillsRequired:st.mustHaveSkills.length?st.mustHaveSkills:job.skillsRequired};const match=calculateHonestMatch(enriched,resume,{...matchOptions,synthesizedTitles:searchTitles});return {...enriched,fitScore:match.score,matchedKeywords:match.matchedKeywords,missingKeywords:match.missingKeywords,matchedSkills:match.matchedSkills,missingSkills:match.missingSkills,fitSummary:match.fitSummary,fitStatusText:match.statusText,eligibility:match.eligibility};
  });
  const jobs=rankAtsJobs(scored,query,city);
  const result={jobs,loadedBoards:loaded,totalBoards,sources};
  cache.set(key,{at:Date.now(),result});return result;
}
export function clearMultiAtsCache():void{cache.clear();}
