import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import type { AtomItem } from "../../../api/modules/memoryDashboard";
import { memoryPortraitStyles as styles } from "./memoryPortraitStyles";

// One continuous edge gives the individual layers the same forehead, jaw and nape.
const profile =
  "M77 204 C96 194 103 181 99 165 C96 151 84 143 76 128 C62 104 63 77 75 56 C88 32 111 20 138 21 C167 21 188 32 196 53 C200 62 201 72 199 82 Q197 88 202 97 L212 112 Q215 118 208 120 L201 122 Q199 125 202 129 Q204 132 199 135 Q201 138 198 141 L195 144 Q196 156 185 160 Q173 164 159 160 C151 171 153 186 166 197 L176 206 Q134 225 77 204 Z";

// Shared cubic segments keep each memory point exactly on the corresponding seam.
function traceToPoint(y: number) {
  return `M48 ${y + 8} C74 ${y + 20} 102 ${y + 13} 128 ${y}`;
}

function tiltTowardPointer(event: PointerEvent<SVGSVGElement>) {
  if (
    event.pointerType !== "mouse" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const svg = event.currentTarget;
  const { left, top, width, height } = svg.getBoundingClientRect();
  const yaw = ((event.clientX - left) / width - 0.5) * 20;
  const pitch = (0.5 - (event.clientY - top) / height) * 12;
  svg.style.setProperty("--portrait-yaw", `${yaw.toFixed(1)}deg`);
  svg.style.setProperty("--portrait-pitch", `${pitch.toFixed(1)}deg`);
}

const levels = [16, 32, 48, 64, 80, 96, 112, 128, 144, 160, 176, 192, 208, 224];
const layers = levels.slice(0, -1).map((top, index) => {
  const bottom = levels[index + 1];
  return (
    <path
      key={top}
      style={{ "--layer-delay": `${index * 24}ms` } as CSSProperties}
      d={`${traceToPoint(top)} S185 ${top - 24} 220 ${top - 16} L220 ${
        bottom - 16
      } C185 ${bottom - 24} 154 ${bottom - 13} 128 ${bottom} S74 ${
        bottom + 20
      } 48 ${bottom + 8} Z`}
    />
  );
});

export default function PortraitFigure({
  records,
  selectedId,
  label,
}: {
  records: AtomItem[];
  selectedId?: string;
  label: string;
}) {
  const id = useId();
  const stage = useRef<HTMLDivElement>(null);
  const [presented, setPresented] = useState(false);
  useEffect(() => {
    const el = stage.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setPresented(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setPresented(true);
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The overview supplies up to two preferences and one current task.
  const preferences = records
    .filter((atom) => atom.kind !== "Task")
    .map((atom) => atom.id)
    .sort();
  return (
    <div ref={stage} className={styles.print} data-presented={presented}>
      <svg
        viewBox="0 0 272 244"
        role="img"
        aria-label={label}
        onPointerMove={tiltTowardPointer}
      >
        <defs>
          <path id={id + "-profile"} d={profile} />
          <clipPath id={id + "-clip"}>
            <use href={`#${id}-profile`} />
          </clipPath>
          <linearGradient
            id={id + "-ceramic"}
            x1="0%"
            y1="15%"
            x2="92%"
            y2="80%"
          >
            <stop stopColor="#8594a3" />
            <stop offset=".28" stopColor="#c0cbd3" />
            <stop offset=".62" stopColor="#ecf0ee" />
            <stop offset="1" stopColor="#c6cfd2" />
          </linearGradient>
          <linearGradient id={id + "-lip"} x2="0" y2="1">
            <stop stopColor="white" stopOpacity=".67" />
            <stop offset=".24" stopColor="white" stopOpacity=".19" />
            <stop offset=".68" stopColor="#475c70" stopOpacity="0" />
            <stop offset="1" stopColor="#43586d" stopOpacity=".34" />
          </linearGradient>
          <radialGradient id={id + "-shadow"}>
            <stop stopColor="currentColor" stopOpacity=".23" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="129" cy="225" rx="65" ry="7" fill={`url(#${id}-shadow)`} />
        <g className={styles.relief}>
          <use
            href={`#${id}-profile`}
            transform="translate(-6 2)"
            fill="#718091"
          />
          <use
            href={`#${id}-profile`}
            transform="translate(-3 1)"
            fill="#99a8b3"
          />
          <use href={`#${id}-profile`} fill={`url(#${id}-ceramic)`} />
          <g clipPath={`url(#${id}-clip)`}>
            <g className={styles.layers} fill={`url(#${id}-lip)`}>
              {layers}
            </g>
            {records.map((atom) => {
              const y =
                atom.kind === "Task"
                  ? 144
                  : preferences.indexOf(atom.id) === 0
                  ? 80
                  : 112;
              const active = atom.id === selectedId;
              return (
                <g
                  key={atom.id}
                  className={active ? styles.activeThread : styles.thread}
                >
                  <path
                    className={styles.trace}
                    d={traceToPoint(y)}
                    pathLength="1"
                  />
                  <circle
                    className={styles.point}
                    cx="128"
                    cy={y}
                    r={active ? 3.4 : 2}
                  />
                  {active && (
                    <circle className={styles.ripple} cx="128" cy={y} r="6.5" />
                  )}
                </g>
              );
            })}
          </g>
        </g>
      </svg>
    </div>
  );
}
