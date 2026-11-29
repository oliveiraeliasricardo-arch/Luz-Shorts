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
      {/* Subtle transparent cross silhouette */}
      <path
        d={CROSS_PATH}
        pathLength={100}
        fill="currentColor"
        fillOpacity="0.08"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {/* Dual luminous chasing segments gliding seamlessly around the cross outline */}
      <path
        d={CROSS_PATH}
        pathLength={100}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="24 26"
        className="gracaplay-cross-trace"
      />
    </svg>
  );
};
