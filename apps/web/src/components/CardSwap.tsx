import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, RotateCcw } from 'lucide-react';

export interface CardSwapItem {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  imageSrc: string;
  imageAlt: string;
}

interface CardSwapProps {
  items: CardSwapItem[];
  intervalMs?: number;
  pauseOnHover?: boolean;
  className?: string;
}

/**
 * Zero-dependency 3D perspective stacked card showcase inspired by ReactBits Card Swap.
 * - GPU-only transform/opacity choreography (drop -> promote -> return)
 * - Auto-rotates calmly when motion is allowed; pauses on hover/focus
 * - Keyboard accessible & responsive down to 360px with zero horizontal overflow
 */
export function CardSwap({
  items,
  intervalMs = 4400,
  pauseOnHover = true,
  className = '',
}: CardSwapProps) {
  const [order, setOrder] = useState<number[]>(() => items.map((_, idx) => idx));
  const [droppingIdx, setDroppingIdx] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const swapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setOrder(items.map((_, idx) => idx));
    setDroppingIdx(null);
  }, [items.length]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  const clearSwapTimer = () => {
    if (swapTimerRef.current !== null) {
      window.clearTimeout(swapTimerRef.current);
      swapTimerRef.current = null;
    }
  };

  useEffect(() => clearSwapTimer, []);

  const swapNext = useCallback(() => {
    if (items.length < 2 || droppingIdx !== null) return;
    if (reducedMotion) {
      setOrder((prev) => {
        const [first, ...rest] = prev;
        return first === undefined ? prev : [...rest, first];
      });
      return;
    }
    const frontItemIdx = order[0];
    if (frontItemIdx === undefined) return;
    setDroppingIdx(frontItemIdx);
    clearSwapTimer();
    swapTimerRef.current = window.setTimeout(() => {
      setOrder((prev) => {
        const [first, ...rest] = prev;
        return first === undefined ? prev : [...rest, first];
      });
      setDroppingIdx(null);
      swapTimerRef.current = null;
    }, 360);
  }, [droppingIdx, items.length, order, reducedMotion]);

  const bringToFront = useCallback(
    (targetItemIdx: number) => {
      if (droppingIdx !== null) return;
      clearSwapTimer();
      setOrder((prev) => {
        const pos = prev.indexOf(targetItemIdx);
        if (pos <= 0) return prev;
        return [...prev.slice(pos), ...prev.slice(0, pos)];
      });
    },
    [droppingIdx],
  );

  const resetStack = useCallback(() => {
    clearSwapTimer();
    setDroppingIdx(null);
    setOrder(items.map((_, idx) => idx));
  }, [items]);

  useEffect(() => {
    if (paused || reducedMotion || items.length < 2 || droppingIdx !== null) return;
    const id = window.setInterval(swapNext, intervalMs);
    return () => window.clearInterval(id);
  }, [droppingIdx, intervalMs, items.length, paused, reducedMotion, swapNext]);

  const activeItemIdx = order[0] ?? 0;

  return (
    <div
      className={`card-swap-root ${className}`}
      onMouseEnter={pauseOnHover ? () => setPaused(true) : undefined}
      onMouseLeave={pauseOnHover ? () => setPaused(false) : undefined}
      onFocusCapture={pauseOnHover ? () => setPaused(true) : undefined}
      onBlurCapture={pauseOnHover ? () => setPaused(false) : undefined}
    >
      <div className="card-swap-stage" role="region" aria-label="Platform highlights showcase">
        {items.map((item, idx) => {
          const slot = order.indexOf(idx);
          const safeSlot = slot === -1 ? items.length - 1 : slot;
          const isDropping = droppingIdx === idx;
          const isFront = safeSlot === 0 && !isDropping;
          const visualSlot = isDropping ? 0 : droppingIdx !== null ? Math.max(0, safeSlot - 1) : safeSlot;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => (isFront ? swapNext() : bringToFront(idx))}
              className={`card-swap-card ${isFront ? 'is-front' : ''} ${isDropping ? 'is-dropping' : ''}`}
              style={{
                ['--swap-slot' as string]: visualSlot,
                zIndex: isDropping ? items.length + 2 : items.length - visualSlot,
              }}
              aria-label={`${item.title}${isFront ? ' — click for next feature' : ' — bring to front'}`}
            >
              <img src={item.imageSrc} alt={item.imageAlt} className="card-swap-img" loading="eager" />
              <div className="card-swap-scrim" aria-hidden="true" />
              <div className="card-swap-body">
                <span className="card-swap-eyebrow">{item.eyebrow}</span>
                <strong className="card-swap-title">{item.title}</strong>
                <span className="card-swap-desc">{item.description}</span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="card-swap-controls">
        <div className="card-swap-dots" role="tablist" aria-label="Choose feature card">
          {items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={activeItemIdx === idx}
              aria-label={`Show ${item.title}`}
              className={`card-swap-dot ${activeItemIdx === idx ? 'is-active' : ''}`}
              onClick={() => bringToFront(idx)}
            />
          ))}
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="card-swap-ctrl-btn"
            onClick={resetStack}
            aria-label="Reset card showcase"
            title="Reset showcase"
          >
            <RotateCcw size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="card-swap-ctrl-btn"
            onClick={swapNext}
            aria-label="Next feature card"
          >
            <span>Next</span>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
