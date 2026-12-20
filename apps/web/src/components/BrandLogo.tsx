const BRAND = import.meta.env.VITE_BRAND_NAME || 'GYMPULSE';

interface BrandLogoProps {
  variant?: 'dark' | 'light' | 'icon';
  size?: number;
  showWordmark?: boolean;
  subtitle?: string;
}

/**
 * Official GYMPULSE Master Brand Identity mark (circular G + ECG pulse wave).
 * - `dark`: reverse lockup for Deep Midnight Navy (#0B132B) sidebar/surfaces
 * - `light`: primary horizontal lockup for white/light surfaces
 * - `icon`: standalone rounded app-icon badge
 */
export function BrandLogo({
  variant = 'light',
  size = 34,
  showWordmark = true,
  subtitle,
}: BrandLogoProps) {
  const isDark = variant === 'dark';
  const isIcon = variant === 'icon';

  const outerRingColor = '#00D8FF';
  const innerRingColor = isDark ? '#FFFFFF' : '#0B132B';
  const wordmarkColor = isDark ? '#FFFFFF' : '#0B132B';
  const subtitleColor = isDark ? '#94A3B8' : '#475569';

  const mark = isIcon ? (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect width="64" height="64" rx="14" fill="#0B132B" />
      <path
        d="M49.5 18.8 A23 23 0 1 0 54.6 32.5 H38.5"
        stroke="#00D8FF"
        strokeWidth="4.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.5 32.5 H20 L25 18 L31.2 46 L36.6 25.5 L40.2 32.5 H48"
        stroke="#00D8FF"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      {/* Outer Electric Cyan halo arc */}
      <path
        d="M48.5 12.2 A26.5 26.5 0 1 0 58.1 35.8"
        stroke={outerRingColor}
        strokeWidth="4.8"
        strokeLinecap="round"
      />
      {/* Inner G-ring + crossbar */}
      <path
        d="M46.8 20.6 A19.8 19.8 0 1 0 51.6 33 H38.6"
        stroke={innerRingColor}
        strokeWidth="4.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* ECG pulse wave: cyan entry -> navy/white exit into crossbar */}
      <path
        d="M16.2 33 H21.4 L25.6 19.8 L30.8 44.5"
        stroke={outerRingColor}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M30.8 44.5 L35.2 27.6 L38.6 33 H44.2"
        stroke={innerRingColor}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

  if (isIcon || !showWordmark) {
    return mark;
  }

  const fontSize = Math.max(15, Math.round(size * 0.52));

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: Math.max(8, Math.round(size * 0.28)) }}>
      {mark}
      <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.08 }}>
        <span
          style={{
            fontWeight: 800,
            fontSize,
            letterSpacing: '0.03em',
            color: wordmarkColor,
          }}
        >
          {BRAND}
        </span>
        {subtitle && (
          <span
            style={{
              fontSize: Math.max(9.5, Math.round(size * 0.26)),
              fontWeight: 600,
              letterSpacing: '0.06em',
              color: subtitleColor,
              marginTop: 2,
            }}
          >
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}
