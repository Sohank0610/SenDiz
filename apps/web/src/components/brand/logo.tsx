import Image from 'next/image';
import Link from 'next/link';
import { cn } from '@sendiz/ui';

/** SenDiz logo for dark surfaces: the S mark plus the wordmark (dark-mode variant of the supplied logo). */
export function Logo({
  href = '/',
  size = 'md',
  markOnly = false,
  className,
}: {
  href?: string;
  size?: 'sm' | 'md' | 'lg';
  markOnly?: boolean;
  className?: string;
}) {
  const h = size === 'sm' ? 24 : size === 'lg' ? 40 : 30;
  return (
    <Link href={href} className={cn('inline-flex items-center gap-2.5 rounded-sm', className)} aria-label="SenDiz home">
      <Image src="/brand/sendiz-mark.png" alt="" width={Math.round((h * 148) / 256)} height={h} priority />
      {!markOnly && (
        <Image
          src="/brand/sendiz-wordmark.png"
          alt="SenDiz"
          width={Math.round((h * 0.72 * 538) / 128)}
          height={Math.round(h * 0.72)}
          priority
        />
      )}
    </Link>
  );
}

export const TAGLINE = 'Plan it. Schedule it. SenDiz it.';
