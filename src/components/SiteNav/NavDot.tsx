import clsx from "clsx"

const RIPPLE_DELAYS = [0, 800]

const NavDot = ({ className, ripple }: { className: string; ripple: boolean }) => (
  <span aria-hidden="true" className={clsx("absolute size-2 rounded-full bg-fg", className)}>
    {ripple &&
      RIPPLE_DELAYS.map(delay => (
        <span
          key={delay}
          className="absolute inset-0 animate-ripple rounded-full bg-fg motion-reduce:hidden"
          style={{ animationDelay: `${delay}ms` }}
        ></span>
      ))}
  </span>
)

export default NavDot
