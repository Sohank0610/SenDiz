const COLORS: Record<string, string> = {
  x: 'bg-black text-white ring-1 ring-white/20', linkedin: 'bg-[#0a66c2] text-white', bluesky: 'bg-[#1185fe] text-white',
  mastodon: 'bg-[#6364ff] text-white', telegram: 'bg-[#26a5e4] text-white', discord: 'bg-[#5865f2] text-white', instagram: 'bg-[#d62976] text-white', facebook: 'bg-[#1877f2] text-white',
};
const LETTER: Record<string, string> = { x: '𝕏', linkedin: 'in', bluesky: 'bs', mastodon: 'M', telegram: 'tg', discord: 'D', instagram: 'ig', facebook: 'f' };

export function PlatformIcon({ platform, className = '' }: { platform: string; className?: string }) {
  return (
    <span aria-hidden className={`inline-flex size-6 shrink-0 items-center justify-center rounded text-[10px] font-bold ${COLORS[platform] ?? 'bg-muted'} ${className}`}>
      {LETTER[platform] ?? platform.slice(0, 2)}
    </span>
  );
}
