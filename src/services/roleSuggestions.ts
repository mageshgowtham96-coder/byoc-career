/** Cross-industry occupation suggestions. Resume prose and skill lists are never indexed. */
const OCCUPATIONS = [
  // Software, IT, infrastructure and security
  'Software Engineer','Software Developer','Frontend Developer','Backend Developer','Full Stack Developer','Mobile App Developer','Android Developer','iOS Developer','Web Developer','Application Developer','DevOps Engineer','Site Reliability Engineer','Cloud Engineer','Cloud Architect','IT Support Specialist','Help Desk Technician','System Administrator','Network Engineer','Network Administrator','IT Manager','Solutions Architect','Technical Support Engineer','QA Engineer','Quality Assurance Analyst','Test Engineer','Test Automation Engineer','Manual Tester','Performance Tester','Cybersecurity Analyst','Security Engineer','Information Security Analyst','SOC Analyst','Penetration Tester','Database Administrator','Database Developer','Technical Writer',
  // Data and AI
  'Data Analyst','Business Intelligence Analyst','BI Developer','Data Scientist','Machine Learning Engineer','AI Engineer','AI Research Scientist','Data Engineer','Analytics Engineer','Statistician','Research Analyst','Data Quality Analyst',
  // Banking and financial services
  'Bank Teller','Banking Operations Analyst','Branch Manager','Relationship Manager','Loan Officer','Credit Analyst','Underwriter','Investment Analyst','Financial Advisor','Wealth Manager','Financial Planner','Treasury Analyst','Payments Analyst','KYC Analyst','AML Analyst','Transaction Monitoring Analyst','Fraud Analyst','Fraud Risk Analyst','Risk Analyst','Risk Manager','Compliance Analyst','Regulatory Compliance Officer','Insurance Claims Analyst','Actuary',
  // Healthcare, nursing and allied health
  'Registered Nurse','Staff Nurse','Nurse Practitioner','Nursing Assistant','Medical Assistant','Physician','General Practitioner','Surgeon','Dentist','Pharmacist','Pharmacy Technician','Physiotherapist','Occupational Therapist','Radiology Technician','Medical Laboratory Technician','Lab Technician','Medical Coder','Medical Billing Specialist','Clinical Research Coordinator','Healthcare Administrator','Hospital Administrator','Patient Care Coordinator','Caregiver','Health Information Manager','Public Health Specialist','Dietitian','Psychologist',
  // Engineering, construction and manufacturing
  'Mechanical Engineer','Electrical Engineer','Electronics Engineer','Civil Engineer','Chemical Engineer','Industrial Engineer','Production Engineer','Manufacturing Engineer','Process Engineer','Automation Engineer','Robotics Engineer','Quality Engineer','Quality Inspector','Quality Control Technician','Manufacturing Technician','Production Technician','Production Supervisor','Plant Manager','Maintenance Engineer','Maintenance Technician','Safety Officer','HSE Officer','Construction Manager','Site Engineer','Project Engineer','Architect','CAD Designer','Design Engineer','Electrician','Plumber','Carpenter','Welder','Mechanic','HVAC Technician','Surveyor',
  // Sales and business development
  'Sales Associate','Sales Representative','Sales Executive','Account Executive','Key Account Manager','Account Manager','Business Development Representative','Business Development Manager','Sales Manager','Regional Sales Manager','Inside Sales Representative','Field Sales Representative','Pre Sales Engineer','Customer Success Manager','Channel Partner Manager',
  // Marketing, communications and design
  'Marketing Specialist','Marketing Manager','Digital Marketing Specialist','Digital Marketing Manager','SEO Specialist','SEM Specialist','Content Writer','Copywriter','Content Strategist','Social Media Manager','Social Media Specialist','Brand Manager','Public Relations Specialist','Communications Manager','Market Research Analyst','Graphic Designer','UI Designer','UX Designer','Product Designer','Visual Designer','Video Editor','Photographer',
  // Human resources and recruitment
  'Human Resources Assistant','HR Assistant','HR Generalist','HR Manager','HR Business Partner','Recruiter','Technical Recruiter','Talent Acquisition Specialist','Talent Acquisition Manager','Learning and Development Specialist','Training Manager','Payroll Specialist','Compensation Analyst','Employee Relations Specialist',
  // Operations, logistics and supply chain
  'Operations Analyst','Operations Associate','Operations Manager','Operations Coordinator','Business Analyst','Project Coordinator','Project Manager','Program Manager','Product Manager','Product Owner','Process Improvement Analyst','Logistics Coordinator','Logistics Manager','Supply Chain Analyst','Supply Chain Manager','Warehouse Associate','Warehouse Manager','Inventory Manager','Inventory Associate','Procurement Specialist','Purchasing Manager','Buyer','Transport Manager','Fleet Manager','Delivery Driver','Dispatch Coordinator',
  // Finance and accounting
  'Accountant','Accounting Assistant','Accounts Payable Specialist','Accounts Receivable Specialist','Bookkeeper','Auditor','Internal Auditor','Tax Analyst','Tax Accountant','Financial Analyst','Finance Manager','Controller','Cost Accountant','Billing Specialist',
  // Legal
  'Lawyer','Attorney','Legal Counsel','Legal Assistant','Paralegal','Legal Secretary','Contract Manager','Contract Analyst','Compliance Officer',
  // Education
  'Teacher','Primary School Teacher','Secondary School Teacher','Teaching Assistant','School Administrator','Academic Coordinator','Tutor','Instructional Designer','Professor','Lecturer','Education Counselor','Special Education Teacher',
  // Customer support and service
  'Customer Service Representative','Customer Support Specialist','Customer Support Agent','Call Center Agent','Contact Center Representative','Technical Support Representative','Service Desk Analyst','Customer Experience Specialist',
  // Hospitality, tourism and food service
  'Hotel Manager','Front Desk Agent','Front Office Manager','Guest Relations Officer','Housekeeping Supervisor','Restaurant Manager','Chef','Cook','Food and Beverage Manager','Barista','Waiter','Event Coordinator','Tour Guide','Travel Consultant',
  // Retail and administration
  'Retail Associate','Store Manager','Retail Operations Manager','Merchandiser','Cashier','Visual Merchandiser','Office Administrator','Administrative Assistant','Executive Assistant','Receptionist','Data Entry Operator','Document Controller'
];
const SHORT_FORMS: Record<string,string[]> = {
  hr:['Human Resources Assistant','HR Generalist','Recruiter','Talent Acquisition Specialist'],
  qa:['QA Engineer','Quality Assurance Analyst','Test Automation Engineer','Quality Inspector'],
  ops:['Operations Analyst','Operations Manager','Retail Operations Manager','Logistics Coordinator'],
  admin:['Administrative Assistant','Office Administrator','Executive Assistant'],
  acct:['Accountant','Accounting Assistant','Financial Analyst'],
  csr:['Customer Service Representative','Customer Support Specialist'],
  bd:['Business Development Representative','Account Executive'],
  dev:['Software Engineer','Frontend Developer','Backend Developer'],
  rn:['Registered Nurse'],
  pm:['Project Manager','Product Manager','Program Manager'],
  ba:['Business Analyst','Banking Operations Analyst'],
  ae:['Account Executive'],
  ta:['Talent Acquisition Specialist','Recruiter']
};
const normalize = (s:string) => s.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const ROLE_ALIASES: Record<string,string[]> = {
 'fraud risk analyst':['fraud analyst','fraud detection analyst','fraud investigator','risk analyst'],
 'fraud analyst':['fraud risk analyst','fraud detection analyst','fraud investigator'],
 'hr':['human resources','human resources assistant','hr generalist','recruiter','talent acquisition'],
 'human resources':['hr','hr generalist','recruiter','talent acquisition'],
 'customer support':['customer service','customer service representative','customer support specialist','support agent'],
 'customer service':['customer support','customer support specialist','customer service representative','support agent'],
 'qa':['quality assurance','quality assurance analyst','qa engineer','test engineer'],
 'quality assurance':['qa','qa engineer','quality assurance analyst','test engineer'],
 'ops':['operations','operations analyst','operations manager'],
 'operations':['ops','operations analyst','operations manager'],
 'data analyst':['data analytics','business analyst'],
 'business analyst':['business analysis','data analyst'],
 'software developer':['software engineer','programmer','application developer'],
 'software engineer':['software developer','programmer','application developer'],
 'accountant':['accounting','accounts specialist'],
 'nurse':['registered nurse','nursing'],
 'sales representative':['sales executive','sales associate'],
 'admin':['administration','administrative assistant','office administrator']
};
export function expandOccupationSearchTermsLocally(query:string):string[] {
 const normalized=normalize(query);
 const aliases=ROLE_ALIASES[normalized]||[];
 const reverse=Object.entries(ROLE_ALIASES).filter(([,values])=>values.some(v=>normalize(v)===normalized)).map(([key])=>key);
 return [...new Set([query.trim(),...aliases,...reverse].filter(Boolean))].slice(0,6);
}
function distance(a:string,b:string):number {
  const prev=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    let diag=prev[0]; prev[0]=i;
    for(let j=1;j<=b.length;j++){const old=prev[j];prev[j]=Math.min(prev[j]+1,prev[j-1]+1,diag+(a[i-1]===b[j-1]?0:1));diag=old;}
  }
  return prev[b.length];
}
const SENTENCE_START = /^(maintained|managed|led|developed|created|implemented|provided|achieved|improved|delivered|coordinated|supported|responsible for|worked on|built|handled|ensured|conducted|performed|executed|increased|decreased|reduced|resolved|processed|trained|assisted|collaborated|analysed|analyzed|reviewed|prepared|facilitated|streamlined|generated|monitored|tracked|completed|utilized|leveraged)\b/i;
export function isConciseJobTitle(value:string):boolean {
 const title=value.trim();
 return title.length>=2&&title.length<=55&&!/[.:;!?\n\r\u2022]/.test(title)&&!SENTENCE_START.test(title);
}
export function getOccupationSuggestions(query:string, experienceRoles:string[] = [], cachedJobTitles:string[]=[]):string[] {
  const q=normalize(query); if(q.length<2)return [];
  const candidates=[...OCCUPATIONS,...cachedJobTitles,...experienceRoles];
  const expanded=[...(SHORT_FORMS[q]||[]),...expandOccupationSearchTermsLocally(query)];
  const unique=[...new Set([...candidates,...expanded].map(x=>x.trim()).filter(isConciseJobTitle))];
  return unique.map(title=>{
    const n=normalize(title), words=n.split(' ');
    const prefix=n.startsWith(q)?0:words.some(w=>w.startsWith(q))?1:2;
    const typo=Math.min(distance(q,n),...words.map(w=>distance(q,w)));
    const contains=n.includes(q)||q.split(' ').every(w=>n.includes(w));
    return {title,score:expanded.includes(title)?-1000+(contains?prefix*100+typo:typo*100+prefix):(contains?prefix*100+typo:typo*100+prefix)};
  }).filter(x=>normalize(x.title)!==q).filter(x=>normalize(x.title).includes(q)||distance(q,normalize(x.title))<=1||normalize(x.title).split(' ').some(w=>distance(q,w)<=1)||expanded.includes(x.title))
    .sort((a,b)=>a.score-b.score||a.title.localeCompare(b.title)).slice(0,9).map(x=>x.title);
}
export const OCCUPATION_CATALOG = OCCUPATIONS;
