import React from 'react';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  title?: string;
}

const Card: React.FC<CardProps> = ({ children, className = '', title }) => {
  return (
    <div
      className={`bg-white dark:bg-[#111827] rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-saas-xs dark:shadow-none p-5 sm:p-6 transition-colors ${className}`}
    >
      {title && (
        <h3 className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 mb-4">
          {title}
        </h3>
      )}
      {children}
    </div>
  );
};

export default Card;
