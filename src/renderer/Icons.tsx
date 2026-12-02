import type { LiveStatus } from '../shared/types';

type P = { size?: number };

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const Sun = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <circle cx="8" cy="8" r="2.8" />
    <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" />
  </svg>
);
export const Clock = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <circle cx="8" cy="8" r="5.6" />
    <path d="M8 5v3.2l2 1.3" />
  </svg>
);
export const Search = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <circle cx="7" cy="7" r="4.2" />
    <path d="M10.2 10.2 13.5 13.5" />
  </svg>
);
export const Plus = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} strokeWidth={1.8} aria-hidden="true">
    <path d="M8 3.2v9.6M3.2 8h9.6" />
  </svg>
);
export const Sliders = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M2.5 5h6.5M12 5h1.5M2.5 11h1.5M7 11h6.5" />
    <circle cx="10.5" cy="5" r="1.5" />
    <circle cx="5.5" cy="11" r="1.5" />
  </svg>
);
export const Chevron = ({ open, size = 12 }: P & { open: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 12 12" {...stroke} aria-hidden="true" style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 120ms ease' }}>
    <path d="M4.5 3l3 3-3 3" />
  </svg>
);
export const Folder = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h4.5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" />
  </svg>
);
export const Branch = ({ size = 14 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <circle cx="4.5" cy="3.8" r="1.6" />
    <circle cx="4.5" cy="12.2" r="1.6" />
    <circle cx="11.5" cy="5.5" r="1.6" />
    <path d="M4.5 5.4v5.2M11.5 7.1c0 2.4-3 2.4-5.6 3.9" />
  </svg>
);
export const Panel = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <rect x="2.5" y="3" width="11" height="10" rx="1.6" />
    <path d="M10 3v10" />
  </svg>
);
export const SplitIcon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <rect x="2.5" y="3" width="11" height="10" rx="1.6" />
    <path d="M8 3v10" />
  </svg>
);
export const Restart = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M3 8a5 5 0 1 0 1.6-3.7" />
    <path d="M3 2.8v2.6h2.6" />
  </svg>
);
export const Close = ({ size = 14 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} strokeWidth={1.8} aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);
export const Play = ({ size = 12 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4.5 3v10l8.5-5z" fill="currentColor" />
  </svg>
);
export const Star = ({ size = 14, filled }: P & { filled: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M8 2.2l1.75 3.6 3.95.55-2.87 2.78.69 3.94L8 11.2l-3.52 1.87.69-3.94L2.3 6.35l3.95-.55z"
      fill={filled ? 'var(--yellow)' : 'none'}
      stroke={filled ? 'var(--yellow)' : 'currentColor'}
      strokeWidth="1.3"
      strokeLinejoin="round"
    />
  </svg>
);
export const Bolt = ({ size = 14 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M9 1.8 3.5 9h4l-1 5.2L12.5 7h-4z" />
  </svg>
);
export const Trash = ({ size = 14 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
  </svg>
);
/** A W drawn with one rope that ends in a knot, as in the app icon. */
export const Logo = ({ size = 22 }: P) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
    <rect x="1" y="1" width="18" height="18" rx="5.5" fill="var(--text)" />
    <path
      d="M3.9 7.1c.7-.6 1.5-.4 1.8.7l1.8 5.6c.2.6.8.6 1 0L10 9.4l1.5 4c.2.6.8.6 1 0l1.8-5.6c.4-1 1-1.6 1.8-1.8"
      fill="none"
      stroke="var(--chrome)"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="16.1" cy="6" r="1.4" fill="var(--claude)" />
  </svg>
);

export const TerminalIcon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M3.5 5 6.5 8l-3 3M8.5 11.2h4" />
  </svg>
);
export const ClaudeIcon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} strokeWidth={1.5} aria-hidden="true">
    <path d="M8 2.2v11.6M2.2 8h11.6M3.9 3.9l8.2 8.2M12.1 3.9l-8.2 8.2" />
  </svg>
);

export const STATUS_LABEL: Record<LiveStatus, string> = {
  sleeping: 'asleep',
  shell: 'terminal',
  working: 'working',
  blocked: 'needs you',
  idle: 'ready',
  exited: 'closed',
};

export const STATUS_COLOR: Record<LiveStatus, string> = {
  sleeping: 'var(--dim)',
  shell: 'var(--dim)',
  working: 'var(--yellow)',
  blocked: 'var(--red)',
  idle: 'var(--muted)',
  exited: 'var(--dim)',
};

/** One glyph per state, told apart by shape as well as colour. */
export function StatusIcon({ status, unseen, restored, size = 16 }: { status: LiveStatus; unseen?: boolean; restored?: boolean; size?: number }) {
  if (status === 'working') {
    return (
      <svg className="spin" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" fill="none" stroke="var(--spin-track)" strokeWidth="2" />
        <path d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" fill="none" stroke="var(--yellow)" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  if (status === 'blocked') {
    return (
      <svg className="pulse" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="none" stroke="var(--red)" strokeOpacity="0.45" />
        <circle cx="8" cy="8" r="3.8" fill="var(--red)" />
      </svg>
    );
  }
  if (unseen) {
    // Finished work nobody has looked at yet breathes until it is opened.
    return (
      <svg className="pulse-done" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="var(--green)" />
        <path d="M5.3 8.2l1.8 1.8 3.6-3.8" fill="none" stroke="var(--chrome)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (restored) return <RestoredIcon size={size} />;
  if (status === 'idle') {
    // Claude is in the terminal and waits for a message.
    return (
      <span style={{ color: 'var(--claude)', display: 'inline-flex' }}>
        <ClaudeIcon size={size} />
      </span>
    );
  }
  if (status === 'shell') {
    return (
      <span style={{ color: 'var(--muted)', display: 'inline-flex' }}>
        <TerminalIcon size={size} />
      </span>
    );
  }
  if (status === 'exited') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <rect x="4" y="4" width="8" height="8" rx="2" fill="none" stroke="var(--dim)" strokeWidth="1.5" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" fill="none" stroke="var(--dim)" strokeWidth="1.5" strokeDasharray="2.2 2.2" />
    </svg>
  );
}

export const TicketIcon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M2.5 5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1.6a1.5 1.5 0 0 0 0 2.8V11a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V9.4a1.5 1.5 0 0 0 0-2.8z" />
    <path d="M9.5 4.5v7" strokeDasharray="1.2 1.6" />
  </svg>
);
export const PrIcon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <circle cx="4.5" cy="3.8" r="1.6" />
    <circle cx="4.5" cy="12.2" r="1.6" />
    <circle cx="11.5" cy="12.2" r="1.6" />
    <path d="M4.5 5.4v5.2M11.5 10.6V7.2a2 2 0 0 0-2-2H7.2M8.6 3.6 7 5.2l1.6 1.6" />
  </svg>
);
export const StackIcon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <rect x="2.5" y="2.8" width="11" height="4.4" rx="1.2" />
    <rect x="2.5" y="8.8" width="11" height="4.4" rx="1.2" />
    <path d="M5 5h.01M5 11h.01" />
  </svg>
);
export const Moon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M12.8 9.6A5.2 5.2 0 0 1 6.4 3.2a5.2 5.2 0 1 0 6.4 6.4z" />
  </svg>
);
export const External = ({ size = 13 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M9 3h4v4M13 3 7.5 8.5M11.5 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1h2.5" />
  </svg>
);
/** Three steps joined: a research pipeline. */
export const PipelineIcon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <rect x="1.8" y="5.8" width="3.4" height="4.4" rx="1" />
    <rect x="6.3" y="5.8" width="3.4" height="4.4" rx="1" />
    <rect x="10.8" y="5.8" width="3.4" height="4.4" rx="1" />
    <path d="M5.2 8h1.1M9.7 8h1.1" />
  </svg>
);
export const Caret = ({ size = 12 }: P) => (
  <svg width={size} height={size} viewBox="0 0 12 12" {...stroke} aria-hidden="true">
    <path d="M3 4.5l3 3 3-3" />
  </svg>
);
/** A session that came back after a restart and waits to be looked at. */
export const RestoredIcon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6" fill="none" stroke="var(--dim)" strokeWidth="1.4" />
    <path d="M6.6 5.9v4.2M9.4 5.9v4.2" fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export const HistoryIcon = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M2.8 8a5.2 5.2 0 1 0 1.6-3.8" />
    <path d="M2.6 2.9v2.7h2.7" />
    <path d="M8 5.4V8l1.9 1.2" />
  </svg>
);
export const Refresh = ({ size = 14 }: P) => (
  <svg width={size} height={size} viewBox="0 0 16 16" {...stroke} aria-hidden="true">
    <path d="M13 8a5 5 0 1 1-1.5-3.6" />
    <path d="M13 3v2.6h-2.6" />
  </svg>
);
