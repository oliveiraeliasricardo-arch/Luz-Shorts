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
      {/* Subtle transparent cross outline */}
      <path
        d={CROSS_PATH}
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* Continuous luminous chasing trace gliding cleanly around the cross */}
      <path
        d={CROSS_PATH}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.35"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="18 16"
        className="gracaplay-cross-trace"
      />
    </svg>
  );
};
