import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Languages } from 'lucide-react';
import { INDIAN_LANGUAGES, useIndianLanguage } from '../../i18n/indianLanguages';

export const LanguageSwitcher: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { language, setLanguage } = useIndianLanguage();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const active = INDIAN_LANGUAGES.find(item => item.code === language) ?? INDIAN_LANGUAGES[0];

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeEscape); };
  }, [open]);

  return <div ref={rootRef} className={`relative inline-block ${className}`}>
    <button type="button" aria-label="Language" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}
      className="inline-flex items-center gap-2 rounded-lg border border-amber-500/35 bg-[#0B0F24] px-3 py-2 text-xs font-medium text-slate-50 shadow-sm hover:border-amber-400/60 focus:outline-none focus:ring-2 focus:ring-amber-500/40">
      <Languages className="h-4 w-4 text-amber-400" /><span>{active.nativeName}</span><ChevronDown className={`h-3.5 w-3.5 text-amber-300 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    {open && <div role="menu" className="absolute right-0 z-[100] mt-2 min-w-[12rem] overflow-hidden rounded-xl border border-amber-500/35 bg-[#0B0F24] p-1 shadow-xl shadow-black/40">
      {INDIAN_LANGUAGES.map(item => <button key={item.code} type="button" role="menuitem" onClick={() => { setLanguage(item.code); setOpen(false); }}
        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-slate-50 hover:bg-amber-500/10 focus:bg-amber-500/10 focus:outline-none">
        <span>{item.nativeName}</span>{item.code === language && <Check className="h-4 w-4 text-amber-400" />}
      </button>)}
    </div>}
  </div>;
};
