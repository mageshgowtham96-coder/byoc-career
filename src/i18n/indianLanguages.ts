import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type IndianLanguage = 'en' | 'ta' | 'hi' | 'te' | 'kn' | 'ml' | 'bn' | 'mr';
export const INDIAN_LANGUAGES: ReadonlyArray<{ code: IndianLanguage; label: string; nativeName: string }> = [
  { code: 'en', label: 'English', nativeName: 'English' },
  { code: 'ta', label: 'Tamil', nativeName: 'தமிழ்' },
  { code: 'hi', label: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'te', label: 'Telugu', nativeName: 'తెలుగు' },
  { code: 'kn', label: 'Kannada', nativeName: 'ಕನ್ನಡ' },
  { code: 'ml', label: 'Malayalam', nativeName: 'മലയാളം' },
  { code: 'bn', label: 'Bengali', nativeName: 'বাংলা' },
  { code: 'mr', label: 'Marathi', nativeName: 'मराठी' }
];
const STORAGE_KEY = 'byoc_ui_language';
const DICTIONARY: Record<IndianLanguage, Record<string, string>> = {
 en: {},
 ta: { Home:'முகப்பு', 'My Resume':'என் சுயவிவரம்', 'Find Jobs':'வேலை தேடுங்கள்', 'My Applications':'என் விண்ணப்பங்கள்', Settings:'அமைப்புகள்', 'Log Out':'வெளியேறு', 'Build Your Own Career':'உங்கள் தொழிலை நீங்களே உருவாக்குங்கள்', 'Enter your password':'உங்கள் கடவுச்சொல்லை உள்ளிடவும்', 'Log In':'உள்நுழை', 'Create Account':'கணக்கை உருவாக்கு', 'Your Job Journey':'உங்கள் வேலைப் பயணம்', 'Saved Jobs':'சேமித்த வேலைகள்', Applied:'விண்ணப்பித்தவை', 'Follow-Ups Due':'தொடர்பு கொள்ள வேண்டியவை', 'Master Resume':'முதன்மை சுயவிவரம்', 'Tailored for Job':'வேலைக்கு ஏற்ப மாற்றப்பட்டது', 'Enter job title':'வேலைப் பெயரை உள்ளிடவும்', 'Any city or Remote':'எந்த நகரம் அல்லது தொலைநிலை', 'Mark as Applied':'விண்ணப்பித்ததாக குறிக்கவும்', 'Tailor Resume':'சுயவிவரத்தை மாற்றவும்', 'Not Selected':'தேர்வு செய்யப்படவில்லை', 'Previously Applied':'முன்பு விண்ணப்பித்தது' },
 hi: { Home:'होम', 'My Resume':'मेरा रिज़्यूमे', 'Find Jobs':'नौकरी खोजें', 'My Applications':'मेरे आवेदन', Settings:'सेटिंग्स', 'Log Out':'लॉग आउट', 'Build Your Own Career':'अपना करियर खुद बनाएं', 'Enter your password':'अपना पासवर्ड दर्ज करें', 'Log In':'लॉग इन', 'Create Account':'खाता बनाएं', 'Your Job Journey':'आपकी नौकरी यात्रा', 'Saved Jobs':'सहेजी गई नौकरियां', Applied:'आवेदन किए', 'Follow-Ups Due':'फॉलो-अप बाकी', 'Master Resume':'मुख्य रिज़्यूमे', 'Tailored for Job':'नौकरी के अनुसार', 'Enter job title':'नौकरी का नाम लिखें', 'Any city or Remote':'कोई शहर या रिमोट', 'Mark as Applied':'आवेदन किया चिह्नित करें', 'Tailor Resume':'रिज़्यूमे अनुकूलित करें', 'Not Selected':'चयन नहीं हुआ', 'Previously Applied':'पहले आवेदन किया' },
 te: { Home:'హోమ్', 'My Resume':'నా రెజ్యూమే', 'Find Jobs':'ఉద్యోగాలు వెతకండి', 'My Applications':'నా దరఖాస్తులు', Settings:'సెట్టింగ్‌లు', 'Log Out':'లాగ్ అవుట్', 'Build Your Own Career':'మీ కెరీర్‌ను మీరే నిర్మించుకోండి', 'Enter your password':'పాస్‌వర్డ్ నమోదు చేయండి', 'Log In':'లాగిన్', 'Create Account':'ఖాతా సృష్టించండి', 'Your Job Journey':'మీ ఉద్యోగ ప్రయాణం', 'Saved Jobs':'సేవ్ చేసిన ఉద్యోగాలు', Applied:'దరఖాస్తు చేసినవి', 'Follow-Ups Due':'ఫాలో-అప్‌లు', 'Master Resume':'మాస్టర్ రెజ్యూమే', 'Tailored for Job':'ఉద్యోగానికి అనుగుణంగా', 'Enter job title':'ఉద్యోగ పేరు నమోదు చేయండి', 'Any city or Remote':'ఏ నగరం లేదా రిమోట్', 'Mark as Applied':'దరఖాస్తు చేసినట్లు గుర్తించండి', 'Tailor Resume':'రెజ్యూమే మార్చండి', 'Not Selected':'ఎంపిక కాలేదు', 'Previously Applied':'ఇంతకు ముందు దరఖాస్తు' },
 kn: { Home:'ಮುಖಪುಟ', 'My Resume':'ನನ್ನ ರೆಸ್ಯೂಮ್', 'Find Jobs':'ಉದ್ಯೋಗ ಹುಡುಕಿ', 'My Applications':'ನನ್ನ ಅರ್ಜಿಗಳು', Settings:'ಸೆಟ್ಟಿಂಗ್‌ಗಳು', 'Log Out':'ಲಾಗ್ ಔಟ್', 'Build Your Own Career':'ನಿಮ್ಮ ವೃತ್ತಿಯನ್ನು ನೀವೇ ನಿರ್ಮಿಸಿ', 'Enter your password':'ಪಾಸ್‌ವರ್ಡ್ ನಮೂದಿಸಿ', 'Log In':'ಲಾಗಿನ್', 'Create Account':'ಖಾತೆ ರಚಿಸಿ', 'Your Job Journey':'ನಿಮ್ಮ ಉದ್ಯೋಗ ಪ್ರಯಾಣ', 'Saved Jobs':'ಉಳಿಸಿದ ಉದ್ಯೋಗಗಳು', Applied:'ಅರ್ಜಿ ಸಲ್ಲಿಸಿದವು', 'Follow-Ups Due':'ಫಾಲೋ-ಅಪ್ ಬಾಕಿ', 'Master Resume':'ಮುಖ್ಯ ರೆಸ್ಯೂಮ್', 'Tailored for Job':'ಉದ್ಯೋಗಕ್ಕೆ ಹೊಂದಿಸಿದ', 'Enter job title':'ಉದ್ಯೋಗದ ಹೆಸರು ನಮೂದಿಸಿ', 'Any city or Remote':'ಯಾವುದೇ ನಗರ ಅಥವಾ ರಿಮೋಟ್', 'Mark as Applied':'ಅರ್ಜಿ ಸಲ್ಲಿಸಿದಂತೆ ಗುರುತಿಸಿ', 'Tailor Resume':'ರೆಸ್ಯೂಮ್ ಹೊಂದಿಸಿ', 'Not Selected':'ಆಯ್ಕೆಯಾಗಿಲ್ಲ', 'Previously Applied':'ಹಿಂದೆ ಅರ್ಜಿ ಸಲ್ಲಿಸಲಾಗಿದೆ' },
 ml: { Home:'ഹോം', 'My Resume':'എന്റെ റെസ്യൂമെ', 'Find Jobs':'ജോലി കണ്ടെത്തുക', 'My Applications':'എന്റെ അപേക്ഷകൾ', Settings:'ക്രമീകരണങ്ങൾ', 'Log Out':'ലോഗ് ഔട്ട്', 'Build Your Own Career':'നിങ്ങളുടെ കരിയർ സ്വയം നിർമ്മിക്കുക', 'Enter your password':'പാസ്‌വേഡ് നൽകുക', 'Log In':'ലോഗിൻ', 'Create Account':'അക്കൗണ്ട് സൃഷ്ടിക്കുക', 'Your Job Journey':'നിങ്ങളുടെ തൊഴിൽ യാത്ര', 'Saved Jobs':'സേവ് ചെയ്ത ജോലികൾ', Applied:'അപേക്ഷിച്ചവ', 'Follow-Ups Due':'ഫോളോ-അപ്പ് ബാക്കി', 'Master Resume':'മാസ്റ്റർ റെസ്യൂമെ', 'Tailored for Job':'ജോലിക്ക് അനുയോജ്യമാക്കി', 'Enter job title':'ജോലി പേര് നൽകുക', 'Any city or Remote':'ഏതെങ്കിലും നഗരം അല്ലെങ്കിൽ റിമോട്ട്', 'Mark as Applied':'അപേക്ഷിച്ചതായി അടയാളപ്പെടുത്തുക', 'Tailor Resume':'റെസ്യൂമെ മാറ്റുക', 'Not Selected':'തിരഞ്ഞെടുത്തില്ല', 'Previously Applied':'മുമ്പ് അപേക്ഷിച്ചു' },
 bn: { Home:'হোম', 'My Resume':'আমার রেজুমে', 'Find Jobs':'চাকরি খুঁজুন', 'My Applications':'আমার আবেদন', Settings:'সেটিংস', 'Log Out':'লগ আউট', 'Build Your Own Career':'নিজের ক্যারিয়ার নিজে গড়ুন', 'Enter your password':'পাসওয়ার্ড লিখুন', 'Log In':'লগ ইন', 'Create Account':'অ্যাকাউন্ট তৈরি করুন', 'Your Job Journey':'আপনার চাকরির যাত্রা', 'Saved Jobs':'সংরক্ষিত চাকরি', Applied:'আবেদন করা হয়েছে', 'Follow-Ups Due':'ফলো-আপ বাকি', 'Master Resume':'মূল রেজুমে', 'Tailored for Job':'চাকরির জন্য সাজানো', 'Enter job title':'চাকরির নাম লিখুন', 'Any city or Remote':'যেকোনো শহর বা রিমোট', 'Mark as Applied':'আবেদন করা হয়েছে চিহ্নিত করুন', 'Tailor Resume':'রেজুমে সাজান', 'Not Selected':'নির্বাচিত হয়নি', 'Previously Applied':'আগে আবেদন করা হয়েছে' },
 mr: { Home:'मुख्यपृष्ठ', 'My Resume':'माझा रेझ्युमे', 'Find Jobs':'नोकरी शोधा', 'My Applications':'माझे अर्ज', Settings:'सेटिंग्ज', 'Log Out':'लॉग आउट', 'Build Your Own Career':'तुमचे करिअर स्वतः घडवा', 'Enter your password':'पासवर्ड टाका', 'Log In':'लॉग इन', 'Create Account':'खाते तयार करा', 'Your Job Journey':'तुमचा नोकरी प्रवास', 'Saved Jobs':'जतन केलेल्या नोकऱ्या', Applied:'अर्ज केले', 'Follow-Ups Due':'फॉलो-अप बाकी', 'Master Resume':'मुख्य रेझ्युमे', 'Tailored for Job':'नोकरीसाठी जुळवले', 'Enter job title':'नोकरीचे नाव टाका', 'Any city or Remote':'कोणतेही शहर किंवा रिमोट', 'Mark as Applied':'अर्ज केल्याचे चिन्हांकित करा', 'Tailor Resume':'रेझ्युमे जुळवा', 'Not Selected':'निवडले नाही', 'Previously Applied':'पूर्वी अर्ज केला' }
};
type LanguageContextValue = { language: IndianLanguage; setLanguage: (language: IndianLanguage) => void; t: (label: string) => string };
const LanguageContext = createContext<LanguageContextValue | null>(null);
export const IndianLanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
 const [language, setLanguageState] = useState<IndianLanguage>(() => {
  try { const stored = localStorage.getItem(STORAGE_KEY); return INDIAN_LANGUAGES.some(x=>x.code===stored) ? stored as IndianLanguage : 'en'; } catch { return 'en'; }
 });
 const setLanguage = (next: IndianLanguage) => { setLanguageState(next); try { localStorage.setItem(STORAGE_KEY,next); } catch { /* storage unavailable */ } };
 const value = useMemo(() => ({ language, setLanguage, t: (label: string) => DICTIONARY[language][label] || label }), [language]);
 return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};
export const useIndianLanguage = (): LanguageContextValue => {
 const value = useContext(LanguageContext);
 if (!value) throw new Error('useIndianLanguage must be used inside IndianLanguageProvider');
 return value;
};
