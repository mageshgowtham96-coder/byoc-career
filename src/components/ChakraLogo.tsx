import React from 'react';
interface ChakraLogoProps { className?: string; size?: number | string; spin?: boolean; glow?: boolean; withTitle?: boolean; subtitle?: string; }
export const ChakraLogo: React.FC<ChakraLogoProps> = ({className='',size=36,spin=false,glow=true,withTitle=false,subtitle='Build Your Own Career'}) => (
 <div className={`inline-flex items-center gap-3 ${className}`}>
  <div className="relative flex items-center justify-center select-none" style={{width:size,height:size}}>
   {glow && <div className="absolute inset-0 rounded-full blur-md opacity-75 bg-gradient-to-tr from-amber-400/60 via-amber-500/35 to-orange-600/45 animate-pulse pointer-events-none" style={{transform:'scale(.85)'}}/>}
   <svg viewBox="0 0 200 200" role="img" aria-label="Shree Sudarshana Chakra" className={`relative z-10 w-full h-full drop-shadow-md ${spin?'animate-[spin_12s_linear_infinite]':''}`} fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="solarChakraGradient" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor="#FBBF24"/><stop offset="52%" stopColor="#F59E0B"/><stop offset="100%" stopColor="#EA580C"/></linearGradient><radialGradient id="solarChakraAura"><stop offset="0%" stopColor="#F59E0B" stopOpacity=".3"/><stop offset="100%" stopColor="#060812" stopOpacity="0"/></radialGradient></defs>
    <circle cx="100" cy="100" r="88" fill="url(#solarChakraAura)"/>
    <g transform="translate(100 100)" fill="url(#solarChakraGradient)" stroke="#F59E0B" strokeWidth="1.5">{[...Array(16)].map((_,i)=><path key={i} d="M0 -92 L8 -75 L2 -67 Z" transform={`rotate(${i*22.5})`}/>)}</g>
    <circle cx="100" cy="100" r="69" stroke="#F59E0B" strokeWidth="2"/><circle cx="100" cy="100" r="62" stroke="#EA580C" strokeWidth="1.2" strokeDasharray="3 4"/>
    <g transform="translate(100 100)" fill="rgba(245,158,11,.08)" stroke="url(#solarChakraGradient)" strokeWidth="1.5">{[...Array(8)].map((_,i)=><path key={i} d="M0 -57 C11 -51 13 -39 0 -33 C-13 -39 -11 -51 0 -57 Z" transform={`rotate(${i*45})`}/>)}</g>
    <circle cx="100" cy="100" r="31" stroke="#F59E0B" strokeWidth="2"/><circle cx="100" cy="100" r="21" stroke="#EA580C" strokeWidth="1.5" strokeDasharray="4 3"/>
    <polygon points="100,88 112,100 100,112 88,100" fill="url(#solarChakraGradient)"/><circle cx="100" cy="100" r="3.5" fill="#FFF7ED"/>
   </svg>
  </div>
  {withTitle && <div className="flex flex-col"><span className="font-extrabold tracking-tight text-white text-base leading-none font-mono">BYOC</span>{subtitle&&<span className="text-[11px] text-slate-400 font-medium tracking-wide">{subtitle}</span>}</div>}
 </div>
);