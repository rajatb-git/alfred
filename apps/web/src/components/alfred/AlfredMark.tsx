import { cn } from "@/lib/utils";

/** The shirt and jacket of the app's icon (public/icon.svg). The bow tie twirls while he works. */
export function AlfredMark({
  size,
  isWorking = false,
  className,
}: {
  size: number;
  isWorking?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 512 512"
      width={size}
      height={size}
      aria-hidden="true"
      data-working={isWorking}
      className={cn("alfred-mark", className)}
    >
      <rect width="512" height="512" fill="#132a30" />
      <path d="M57-100H455L256 470Z" fill="#f6ecd6" />
      <circle cx="256" cy="300" r="13" fill="#132a30" />
      <circle cx="256" cy="366" r="13" fill="#132a30" />
      <g className="alfred-mark__tie">
        <g transform="translate(256 170) scale(1.32)">
          <g fill="#dcb566" stroke="#dcb566" strokeWidth="16" strokeLinejoin="round">
            <path d="M-14-16-92-50Q-100 0-92 50L-14 16Z" />
            <path d="M14-16 92-50Q100 0 92 50L14 16Z" />
          </g>
          <rect x="-24" y="-29" width="48" height="58" rx="15" fill="#a97f35" />
        </g>
      </g>
    </svg>
  );
}
