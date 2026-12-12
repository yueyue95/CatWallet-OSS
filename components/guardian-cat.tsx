import Image from "next/image";

const assets = {
  full: "/guardian-cat.svg",
  navigation: "/guardian-cat-nav.svg",
} as const;

export function GuardianCat({
  variant = "full",
  size,
  className,
}: {
  variant?: keyof typeof assets;
  size: number;
  className?: string;
}) {
  return (
    <Image
      src={assets[variant]}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      unoptimized
      className={className}
    />
  );
}
