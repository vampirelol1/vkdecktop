import { memo, useEffect, useState } from 'react';

interface Props {
  enabled: boolean;
  reducedEffects?: boolean;
}

const SEGMENT_WIDTH = 288;

const GarlandSegment = memo(function GarlandSegment({ idx }: { idx: number }) {
  const p = `vkg-${idx}`;
  return (
    <div className="vk-garland-part" aria-hidden="true">
      {/* Lamp 1: blue */}
      <svg className="vk-g-item vk-g-item1" width="64" height="20" viewBox="0 0 64 20" fill="none">
        <path d="M8 5c21.703 3.116 34.075 4 56 4" className="vk-g-wire" stroke="currentColor" />
        <g opacity=".82" filter={`url(#${p}-b1)`} style={{ color: '#2787F5' }}>
          <path
            className="vk-g-shadow"
            d="M9.5 14c-1.313 0-2.102-1-2.89-2.75-.745-1.655-1.056-3.784.54-4.75.713-.432 1.044-.5 2.35-.5s1.637.068 2.35.5c1.596.966 1.285 3.095.54 4.75C11.602 13 10.813 14 9.5 14z"
            fill="currentColor"
          />
        </g>
        <path
          className="vk-g-lamp vk-g-l1"
          style={{ color: '#2787F5' }}
          d="M9.5 13c-1.313 0-2.102-1-2.89-2.75-.745-1.655-1.056-3.784.54-4.75.713-.432 1.044-.5 2.35-.5s1.637.068 2.35.5c1.596.966 1.285 3.095.54 4.75C11.602 12 10.813 13 9.5 13z"
          fill="currentColor"
        />
        <defs>
          <filter id={`${p}-b1`} x="0" y="0" width="19" height="20" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feFlood floodOpacity="0" result="BackgroundImageFix" />
            <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
            <feGaussianBlur stdDeviation="3" result="blur" />
          </filter>
        </defs>
      </svg>

      {/* Lamp 2: pink */}
      <svg className="vk-g-item vk-g-item2" width="67" height="21" viewBox="0 0 67 21" fill="none">
        <path d="M66 3S31.925 7 10 7" className="vk-g-wire" stroke="currentColor" />
        <g opacity=".82" filter={`url(#${p}-b2)`} style={{ color: '#F679FF' }}>
          <path
            className="vk-g-shadow"
            d="M7.373 13.688c-1.114-.696-1.252-1.961-.993-3.863.245-1.798 1.109-3.768 2.974-3.742.835.011 1.151.13 2.258.821 1.108.692 1.352.925 1.729 1.67.841 1.665-.551 3.305-2.06 4.314-1.596 1.066-2.794 1.497-3.908.8z"
            fill="currentColor"
          />
        </g>
        <path
          className="vk-g-lamp vk-g-l2"
          style={{ color: '#F679FF' }}
          d="M7.903 12.84c-1.114-.695-1.252-1.961-.993-3.863.245-1.798 1.109-3.768 2.974-3.742.835.011 1.151.13 2.258.821 1.108.692 1.352.925 1.729 1.67.84 1.665-.551 3.305-2.06 4.314-1.596 1.066-2.794 1.497-3.908.8z"
          fill="currentColor"
        />
        <defs>
          <filter id={`${p}-b2`} x=".268" y=".082" width="19.326" height="19.945" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feFlood floodOpacity="0" result="BackgroundImageFix" />
            <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
            <feGaussianBlur stdDeviation="3" result="blur" />
          </filter>
        </defs>
      </svg>

      {/* Lamp 3: green */}
      <svg className="vk-g-item vk-g-item3" width="67" height="21" viewBox="0 0 67 21" fill="none">
        <path d="M10 8s28.088 2.196 56 3.334" className="vk-g-wire" stroke="currentColor" />
        <g opacity=".82" filter={`url(#${p}-b3)`} style={{ color: '#17D685' }}>
          <path
            className="vk-g-shadow"
            d="M13.466 14.144c-1.006.845-2.252.585-3.981-.249-1.634-.789-3.241-2.22-2.64-3.985.269-.79.479-1.055 1.479-1.894 1-.84 1.297-1 2.122-1.128 1.844-.285 2.973 1.546 3.466 3.292.521 1.847.56 3.12-.446 3.964z"
            fill="currentColor"
          />
        </g>
        <path
          className="vk-g-lamp vk-g-l3"
          style={{ color: '#17D685' }}
          d="M12.823 13.378c-1.006.844-2.252.585-3.98-.25C7.207 12.34 5.6 10.91 6.201 9.145c.269-.79.479-1.055 1.48-1.894 1-.84 1.296-1 2.121-1.128 1.844-.285 2.974 1.546 3.466 3.292.522 1.847.56 3.12-.446 3.964z"
          fill="currentColor"
        />
        <defs>
          <filter id={`${p}-b3`} x=".716" y=".859" width="19.556" height="19.805" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feFlood floodOpacity="0" result="BackgroundImageFix" />
            <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
            <feGaussianBlur stdDeviation="3" result="blur" />
          </filter>
        </defs>
      </svg>

      {/* Lamp 4: yellow */}
      <svg className="vk-g-item vk-g-item4" width="66" height="20" viewBox="0 0 66 20" fill="none">
        <path d="M9 9.334c9.757.398 19.493.666 28 .666 10.49 0 19.512-.09 28-.313" className="vk-g-wire" stroke="currentColor" />
        <g opacity=".82" filter={`url(#${p}-b4)`} style={{ color: '#FFD91D' }}>
          <path
            className="vk-g-shadow"
            d="M14.517 7.485c.677 1.126.225 2.316-.869 3.893-1.034 1.491-2.699 2.855-4.35 1.985-.737-.39-.966-.638-1.638-1.758-.673-1.119-.785-1.437-.782-2.272.006-1.866 1.992-2.695 3.794-2.908 1.906-.226 3.169-.066 3.845 1.06z"
            fill="currentColor"
          />
        </g>
        <path
          className="vk-g-lamp vk-g-l4"
          style={{ color: '#FFD91D' }}
          d="M13.66 8c.676 1.126.225 2.316-.869 3.893-1.034 1.491-2.699 2.855-4.35 1.985-.737-.39-.966-.638-1.638-1.758-.673-1.119-.785-1.437-.782-2.272.006-1.866 1.991-2.695 3.793-2.908 1.906-.226 3.17-.066 3.846 1.06z"
          fill="currentColor"
        />
        <defs>
          <filter id={`${p}-b4`} x=".878" y=".337" width="19.958" height="19.298" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feFlood floodOpacity="0" result="BackgroundImageFix" />
            <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
            <feGaussianBlur stdDeviation="3" result="blur" />
          </filter>
        </defs>
      </svg>

      {/* Lamp 5: purple */}
      <svg className="vk-g-item vk-g-item5" width="68" height="21" viewBox="0 0 68 21" fill="none">
        <path d="M67.5 7c-22.251 2.124-37.912 3.21-56 3.687" className="vk-g-wire" stroke="currentColor" />
        <g opacity=".82" filter={`url(#${p}-b5)`} style={{ color: '#AB47E9' }}>
          <path
            className="vk-g-shadow"
            d="M7.538 7.484c1.007-.845 2.253-.585 3.982.249 1.634.788 3.241 2.219 2.64 3.985-.27.79-.48 1.055-1.48 1.894-1 .84-1.297 1-2.121 1.128-1.844.285-2.974-1.546-3.467-3.292-.52-1.848-.56-3.12.446-3.964z"
            fill="currentColor"
          />
        </g>
        <path
          className="vk-g-lamp vk-g-l5"
          style={{ color: '#AB47E9' }}
          d="M8.181 8.25c1.006-.845 2.253-.585 3.981.249 1.635.788 3.242 2.219 2.64 3.985-.268.79-.478 1.055-1.479 1.894-1 .84-1.297 1-2.122 1.128-1.843.285-2.973-1.546-3.466-3.292-.52-1.847-.56-3.12.446-3.964z"
          fill="currentColor"
        />
        <defs>
          <filter id={`${p}-b5`} x=".732" y=".965" width="19.556" height="19.805" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feFlood floodOpacity="0" result="BackgroundImageFix" />
            <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
            <feGaussianBlur stdDeviation="3" result="blur" />
          </filter>
        </defs>
      </svg>
    </div>
  );
});

export const VkGarland = memo(function VkGarland({ enabled, reducedEffects = false }: Props) {
  const [count, setCount] = useState(() =>
    typeof window !== 'undefined' ? Math.ceil(window.innerWidth / SEGMENT_WIDTH) + 1 : 6
  );

  useEffect(() => {
    if (!enabled) return;
    const onResize = () => {
      setCount(Math.max(4, Math.ceil(window.innerWidth / SEGMENT_WIDTH) + 1));
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div
      className={`vk-garland-root ${reducedEffects ? 'static' : ''}`}
      aria-hidden="true"
    >
      {Array.from({ length: count }).map((_, i) => (
        <GarlandSegment key={i} idx={i} />
      ))}
    </div>
  );
});
