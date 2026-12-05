import React from 'react';

/** Marca sobria: icono de documento con banda inferior tachada + nombre en texto plano. */
export const BrandLogo: React.FC = () => {
  return (
    <div className="inline-flex items-center gap-2 select-none text-fg">
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <path
          d="M6 2.75h8.25L19 7.5v12.25c0 .83-.67 1.5-1.5 1.5h-11c-.83 0-1.5-.67-1.5-1.5V4.25c0-.83.67-1.5 1.5-1.5Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path d="M14 3v4.5h4.75" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M8 11h8M8 14h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M8 18h8" stroke="var(--success)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 2" />
      </svg>
      <span className="text-sm font-semibold whitespace-nowrap">
        Depura<span className="text-fg-muted font-normal">PDF</span>
      </span>
    </div>
  );
};
