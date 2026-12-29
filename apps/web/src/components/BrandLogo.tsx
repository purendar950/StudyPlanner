/** Decorative mark beside the wordmark or within a labelled home link. */
export function BrandLogo({ className, emblem = false }: { className: string; emblem?: boolean }) {
  return (
    <picture className={`sp-logo ${className}`}>
      <source media="(prefers-reduced-motion: reduce)" srcSet="/icon.svg?v=2" />
      <img
        src={emblem ? "/sp-emblem.svg" : "/sp-logo.svg"}
        alt=""
        width={emblem ? 320 : 240}
        height={emblem ? 320 : 195}
      />
    </picture>
  );
}
