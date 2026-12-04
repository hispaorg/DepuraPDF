import React from 'react';

export const CyberBrandLogo: React.FC = () => {
  return (
    <div className="inline-flex items-center gap-3 select-none">
      {/* Geometric Cyber-Retro Hex-Document Emblem */}
      <svg
        width="34"
        height="34"
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 drop-shadow-[0_0_8px_rgba(34,211,238,0.55)]"
        aria-hidden="true"
      >
        <path
          d="M9 3H23L31 11V29L27 33H9L5 29V7L9 3Z"
          fill="#071329"
          stroke="#22D3EE"
          strokeWidth="1.75"
        />
        <path
          d="M22 3V12H31"
          stroke="#22D3EE"
          strokeWidth="1.5"
          strokeLinejoin="miter"
        />
        <path
          d="M11 16H21M11 21H17"
          stroke="#94A3B8"
          strokeWidth="1.75"
          strokeLinecap="square"
        />
        <path
          d="M10 27L26 27"
          stroke="#00E5FF"
          strokeWidth="2.2"
          strokeLinecap="square"
        />
        <rect x="23" y="19" width="4" height="4" fill="#00E5FF" />
      </svg>

      {/* Angular Tech Typography */}
      <span className="font-display text-xl sm:text-2xl font-bold tracking-[0.12em] uppercase text-slate-50 whitespace-nowrap drop-shadow-[0_0_12px_rgba(0,229,255,0.35)]">
        Depura<span className="text-cyan-400">PDF</span>
      </span>
    </div>
  );
};
