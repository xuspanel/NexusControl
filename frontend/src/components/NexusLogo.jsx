import React from 'react';

/**
 * Unified NexusControl geometric 'N' mark (32x32 viewBox)
 * Synced with https://nexusctl.com "Precision Infrastructure" design system.
 */
export default function NexusLogo({ className = 'w-8 h-8' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {/* Rounded square container: dark #09090B/#27272A, light #FFFFFF/#E4E4E7 */}
      <rect
        x="0.75"
        y="0.75"
        width="30.5"
        height="30.5"
        rx="7"
        className="fill-[#FFFFFF] stroke-[#E4E4E7] dark:fill-[#09090B] dark:stroke-[#27272A]"
        strokeWidth="1.5"
      />
      {/* Left & right vertical pillars */}
      <line
        x1="9"
        y1="9"
        x2="9"
        y2="23"
        className="stroke-[#09090B] dark:stroke-[#F4F4F5]"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <line
        x1="23"
        y1="9"
        x2="23"
        y2="23"
        className="stroke-[#09090B] dark:stroke-[#F4F4F5]"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      {/* Cyan diagonal */}
      <line
        x1="9"
        y1="9"
        x2="23"
        y2="23"
        stroke="#06B6D4"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      {/* Live-status emerald dot */}
      <circle cx="23" cy="9" r="2.4" fill="#10B981" />
    </svg>
  );
}
