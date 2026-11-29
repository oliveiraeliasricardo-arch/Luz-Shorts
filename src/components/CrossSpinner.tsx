import React from 'react';

interface CrossSpinnerProps {
  className?: string;
}

const CROSS_PATH =
  'M10.2 2.5H13.8V7H19.5V10.6H13.8V21.5H10.2V10.6H4.5V7H10.2Z';

export const CrossSpinner: React.FC<CrossSpinnerProps> = ({
  className = 'w-6 h-6 text-white',
}) => {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`gracaplay-cross-spinner ${className}`}
    >
      {/* Subtle upright cross silhouette */}
      <path
        d={CROSS_PATH}
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Continuous luminous trace gliding along the cross outline */}
      <path
        d={CROSS_PATH}
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="24 44"
        className="gracaplay-cross-trace"
      />
    </svg>
  );
};
