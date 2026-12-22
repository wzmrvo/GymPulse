import { BadgeCheck } from 'lucide-react';
import { useId } from 'react';

const DEFAULT_COLORS: Record<string, string> = {
  solo_gym: '#111827',
  multi_branch: '#0066FF',
  enterprise: '#D4AF37',
};

const GOLD_HEXES = new Set(['#D4AF37', '#C99200', '#B45309', '#B37E08', '#EAB308', '#F59E0B']);

export function resolvePlanAccent(code?: string | null, badgeColor?: string | null): {
  accentColor: string;
  checkColor: string;
  badgeBackground: string;
  isGold: boolean;
} {
  const fallback = (code && DEFAULT_COLORS[code]) || '#111827';
  const raw = (badgeColor?.trim() || fallback).toUpperCase();
  const isGold = GOLD_HEXES.has(raw) || (code === 'enterprise' && !badgeColor);

  if (isGold) {
    return {
      accentColor: '#D4AF37',
      checkColor: '#B37E08',
      badgeBackground: 'linear-gradient(135deg, #E2BE48 0%, #B37E08 100%)',
      isGold: true,
    };
  }

  return {
    accentColor: raw,
    checkColor: raw,
    badgeBackground: raw,
    isGold: false,
  };
}

/**
 * Icon-only verified seal checkmark colored by plan tier (no "Verified" text):
 * Solo Gym = Black (#111827), Multi-Branch = Blue (#0066FF), Enterprise = Gold (#D4AF37).
 */
export function VerifiedCheck({
  code,
  color,
  label,
  size = 18,
}: {
  code?: string | null;
  color?: string | null;
  label?: string | null;
  size?: number;
}) {
  const gradId = useId();
  const { accentColor, isGold } = resolvePlanAccent(code, color);
  const title = label || (code === 'enterprise' ? 'Enterprise' : code === 'multi_branch' ? 'Multi-Branch' : 'Solo Gym');

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role="img"
      aria-label={title}
      style={{ display: 'inline-block', verticalAlign: 'middle', flexShrink: 0 }}
    >
      <title>{title}</title>
      {isGold && (
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F0CE59" />
            <stop offset="55%" stopColor="#D4AF37" />
            <stop offset="100%" stopColor="#A67408" />
          </linearGradient>
        </defs>
      )}
      <path
        d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"
        fill={isGold ? `url(#${gradId})` : accentColor}
      />
      <path
        d="m8.7 12.2 2.2 2.2 4.6-4.7"
        stroke="#FFFFFF"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PlanBadge({
  code,
  label,
  color,
  size = 'sm',
}: {
  code?: string | null;
  label: string;
  color?: string | null;
  size?: 'sm' | 'md';
}) {
  const { badgeBackground, isGold } = resolvePlanAccent(code, color);
  const iconSize = size === 'md' ? 15 : 13;

  return (
    <span
      className={`plan-verified-badge ${size === 'md' ? 'is-md' : ''} ${isGold ? 'is-gold' : ''}`}
      style={{ background: badgeBackground }}
      title={label}
    >
      <BadgeCheck size={iconSize} strokeWidth={2.3} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
