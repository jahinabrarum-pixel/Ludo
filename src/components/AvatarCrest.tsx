import React from 'react';
import { AvatarId } from '../game/types';

interface AvatarCrestProps {
  avatarId: AvatarId;
  size?: number;
  className?: string;
}

export const AVATAR_LABELS: Record<AvatarId, string> = {
  crown: 'Royal Crown',
  falcon: 'Gilded Falcon',
  lion: 'Sovereign Lion',
  griffin: 'Apex Crest',
  lotus: 'Ivory Lotus',
  compass: 'North Star',
};

export const AvatarCrest: React.FC<AvatarCrestProps> = ({ avatarId, size = 36, className = '' }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <circle cx="20" cy="20" r="19" fill="#131B2E" stroke="#D4AF37" strokeWidth="1.4" />
      <circle cx="20" cy="20" r="15.5" stroke="#D4AF37" strokeOpacity="0.25" strokeWidth="1" />
      {avatarId === 'crown' && (
        <path
          d="M11 26.5H29L30.5 16L24.5 20.5L20 12.5L15.5 20.5L9.5 16L11 26.5Z"
          fill="#D4AF37"
          fillOpacity="0.22"
          stroke="#F5D77F"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      )}
      {avatarId === 'falcon' && (
        <path
          d="M11 25C13 19 17 13 28 12C25 16 24 19 26 23C21 23 17 25 14 28L11 25Z"
          fill="#D4AF37"
          fillOpacity="0.22"
          stroke="#F5D77F"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      )}
      {avatarId === 'lion' && (
        <path
          d="M20 11L26 15L28 22L20 29L12 22L14 15L20 11Z M16.5 19H23.5L20 24.5L16.5 19Z"
          fill="#D4AF37"
          fillOpacity="0.22"
          stroke="#F5D77F"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      )}
      {avatarId === 'griffin' && (
        <path
          d="M20 11L28 19L20 29L12 19L20 11ZM20 15.5V24.5"
          fill="#D4AF37"
          fillOpacity="0.22"
          stroke="#F5D77F"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      )}
      {avatarId === 'lotus' && (
        <path
          d="M20 11C22.5 16 22.5 22 20 27C17.5 22 17.5 16 20 11ZM12 22C15 19 18 20 20 27C16 26.5 13.5 24.5 12 22ZM28 22C25 19 22 20 20 27C24 26.5 26.5 24.5 28 22Z"
          fill="#D4AF37"
          fillOpacity="0.22"
          stroke="#F5D77F"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      )}
      {avatarId === 'compass' && (
        <path
          d="M20 10L22.6 17.4L30 20L22.6 22.6L20 30L17.4 22.6L10 20L17.4 17.4L20 10Z"
          fill="#D4AF37"
          fillOpacity="0.25"
          stroke="#F5D77F"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
};
