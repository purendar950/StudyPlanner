/** The full seal needs room for the lettering. Use the compact mark in navigation. */
export function BrandLogo({ className, emblem = false }: { className: string; emblem?: boolean }) {
  const size = emblem ? 180 : 46;
  return (
    <picture className={`sp-logo ${className}`}>
      <source
        media="(prefers-reduced-motion: reduce)"
        srcSet={emblem ? "/sp-emblem-still.png" : "/icon.svg?v=3"}
      />
      <img
        src={emblem ? "/sp-emblem.svg?v=3" : "/sp-logo.svg?v=3"}
        alt=""
        width={size}
        height={size}
      />
    </picture>
  );
}
