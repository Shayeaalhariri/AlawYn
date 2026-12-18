import React, { useState } from 'react';
import brandMarkImg from '../assets/images/alawayn_brand_mark_1797395133676.jpg';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showSubtitle?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  showSubtitle = false,
}) => {
  const [imgError, setImgError] = useState(false);

  const dims =
    size === 'sm'
      ? 'h-9 w-9 rounded-xl'
      : size === 'lg'
      ? 'h-14 w-14 rounded-2xl'
      : 'h-11 w-11 rounded-xl';

  return (
    <div className="flex items-center gap-3 shrink-0">
      {!imgError ? (
        <img
          src={brandMarkImg}
          alt="شعار على وين"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={`${dims} object-cover ring-1 ring-teal-900/15 dark:ring-teal-400/25 shrink-0`}
        />
      ) : (
        <div
          className={`${dims} bg-gradient-to-br from-teal-700 to-teal-900 text-amber-300 flex items-center justify-center font-display font-extrabold text-lg shrink-0 ring-1 ring-teal-500/20`}
        >
          ع
        </div>
      )}
      <div className="min-w-0">
        <div className="flex items-baseline gap-2 whitespace-nowrap">
          <span
            className={`font-display font-extrabold tracking-tight text-slate-900 dark:text-white ${
              size === 'lg' ? 'text-2xl' : size === 'sm' ? 'text-base' : 'text-lg'
            }`}
          >
            على وين
          </span>
          <span className="text-xs font-semibold text-teal-700 dark:text-teal-400">
            Ala Wayn
          </span>
        </div>
        {showSubtitle && (
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            شبكة النقل الذكية في مدينة عدن
          </p>
        )}
      </div>
    </div>
  );
};
