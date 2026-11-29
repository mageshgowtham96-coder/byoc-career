import React, { useId } from 'react';

type SudarshanaLogoProps = { size?: number | string; className?: string; title?: string };

const polar = (radius: number, degrees: number) => {
  const radians = (degrees - 90) * Math.PI / 180;
  return [60 + radius * Math.cos(radians), 60 + radius * Math.sin(radians)] as const;
};

export const SudarshanaLogo: React.FC<SudarshanaLogoProps> = ({ size = 36, className = '', title = 'Shree Sudarshana Chakra' }) => {
  const gradientId = useId().replace(/:/g, '');
  const triangles = Array.from({ length: 24 }, (_, index) => {
    const angle = index * 15;
    const [tipX, tipY] = polar(55, angle);
    const [leftX, leftY] = polar(45, angle - 5.5);
    const [rightX, rightY] = polar(45, angle + 5.5);
    return <polygon key={index} points={`${tipX},${tipY} ${leftX},${leftY} ${rightX},${rightY}`} fill={`url(#${gradientId})`} />;
  });
  const spokes = Array.from({ length: 12 }, (_, index) => {
    const [startX, startY] = polar(16, index * 30);
    const [endX, endY] = polar(35, index * 30);
    return <line key={index} x1={startX} y1={startY} x2={endX} y2={endY} stroke="#FBBF24" strokeWidth="2" strokeLinecap="round" />;
  });
  const petals = Array.from({ length: 8 }, (_, index) => (
    <path key={index} d="M60 45.5 C66 49 69 55 60 60 C51 55 54 49 60 45.5 Z" transform={`rotate(${index * 45} 60 60)`} fill="none" stroke="#F59E0B" strokeWidth="1.4" />
  ));
  return <svg width={size} height={size} viewBox="0 0 120 120" shapeRendering="geometricPrecision" className={className} role="img" aria-label={title} xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#FDE68A"/><stop offset="50%" stopColor="#F59E0B"/><stop offset="100%" stopColor="#D97706"/></linearGradient></defs>
    {triangles}
    <circle cx="60" cy="60" r="45" stroke={`url(#${gradientId})`} strokeWidth="2.8" fill="#0B0F24" />
    <circle cx="60" cy="60" r="35" stroke="#F59E0B" strokeWidth="1.6" fill="none" />
    {spokes}
    <circle cx="60" cy="60" r="16" stroke={`url(#${gradientId})`} strokeWidth="2.2" fill="#060812" />
    {petals}
    <circle cx="60" cy="60" r="5.5" fill={`url(#${gradientId})`} />
  </svg>;
};
